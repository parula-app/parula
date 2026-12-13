import type { Account } from "../../Abstract/Account";
import { ConnectError, LoginError, PermissionMissing } from "../../Abstract/Account";
import type { OAuth2 } from "../../Auth/OAuth2";
import type { TGoogleErrorResponse, TGooglePage } from "./TGoogleGeneric";
import { appGlobal } from "../../app";
import { appName, appVersion } from "../../build";
import { LoopGuard } from "../../util/flow/LoopGuard";
import { Semaphore } from "../../util/flow/Semaphore";
import { Throttle } from "../../util/flow/Throttle";
import { isTransientError } from "../../util/netUtil";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { assert, sleep, waitTime } from "../../util/util";
import { gt } from "../../../l10n/l10n";

/** The REST APIs of Google, e.g. Drive and Calendar, for one Google login.
 * Each account has its own object, which uses only the login of its Google mail account.
 * <https://developers.google.com/workspace/drive/api/guides/handle-errors> */
export class GoogleAPI {
  readonly account: Account;
  /** Google allows between 10 and 200 requests per second and user, depending on the API.
   * It answers more with 429, or 403 `userRateLimitExceeded`. */
  protected readonly throttle = new Throttle(10, 1);
  protected readonly requestSemaphore = new Semaphore(4);
  /** How many rate limits came in a row, for the backoff */
  protected rateLimits = 0;
  logging = false;

  constructor(account: Account) {
    this.account = account;
  }

  /** The login of the Google mail account */
  get oAuth2(): OAuth2 {
    let oAuth2 = this.account.mainAccount?.oAuth2 as OAuth2;
    assert(oAuth2, this.account.name + `: ` + gt`Need OAuth2 configuration`);
    return oAuth2;
  }

  /** Tries again after network errors and rate limits, and with a new access token after a 401
   * @returns the response body, as JSON, unless `options.result` says otherwise */
  async call(method: HTTPMethod, url: string, options: GoogleCallOptions = {}): Promise<any> {
    return await this.withRetry(async () => {
      let ky = await this.ky(options, true);
      await this.throttle.throttle();
      let lock = await this.requestSemaphore.lock();
      try {
        if (this.logging) {
          console.log("Google", method, url, options.params);
        }
        // JPC turns undefined into null, which ky throws on, but leaves out undefined properties
        let result = await ky[method.toLowerCase()](GoogleAPI.urlWithParams(url, options.params), { json: options.json, body: options.body });
        this.rateLimits = 0;
        return result;
      } catch (ex) {
        await this.httpError(ex);
      } finally {
        lock.release();
      }
    });
  }

  /** For the calls whose status and headers we need, e.g. the resumable upload.
   * Does not try again: The caller knows whether that is safe.
   * @returns the response, for 2xx and 308
   * @throws like `call()`, for other statuses */
  async callForResponse(method: HTTPMethod, url: string, options: GoogleCallOptions = {}): Promise<Response> {
    let ky = await this.ky(options, false);
    await this.throttle.throttle();
    let lock = await this.requestSemaphore.lock();
    let response: Response;
    try {
      response = await ky[method.toLowerCase()](GoogleAPI.urlWithParams(url, options.params), { json: options.json, body: options.body });
    } catch (ex) {
      await this.httpError(ex);
    } finally {
      lock.release();
    }
    // From the backend, `response` is a remote object, so every property needs `await`
    let status = await response.status;
    if (status < 200 || status > 299 && status != 308) {
      let headers = await response.headers;
      await this.httpError(Object.assign(new Error(`HTTP ${method} <${url}> failed with ${status}`), {
        name: "HTTPError", // like `HTTPFetchError` from the backend
        httpCode: status,
        retryAfterSeconds: parseInt(await headers.get("Retry-After")) || undefined,
        responseBody: await response.text(),
      }));
    }
    this.rateLimits = 0;
    return response;
  }

  /** Gets all pages of a list, e.g. `files.list`
   * @param listName The property that holds the items in each page, e.g. `files`
   * @returns the items of all pages, and the last page, e.g. with `newStartPageToken` or `nextSyncToken` */
  async getAll<T, Page extends TGooglePage = TGooglePage>(url: string, params: GoogleCallOptions["params"], listName: string): Promise<{ items: T[], lastPage: Page }> {
    let items: T[] = [];
    let lastPage: Page;
    let pageToken = params.pageToken;
    const kMaxPages = 10000; // 10 million items, with 1000 per page
    let loop = new LoopGuard(kMaxPages, () =>
      this.account.errorCallback(new Error(`${this.account.name}: The server keeps sending more pages. Stopped.`)));
    while (loop.nextRound()) {
      lastPage = await this.call(HTTPMethod.GET, url, { params: { ...params, pageToken } });
      items.push(...sanitize.array(lastPage[listName], []));
      pageToken = sanitize.nonemptystring(lastPage.nextPageToken, null);
      if (!pageToken || loop.isSameAsLastRound(pageToken)) {
        break;
      }
    }
    return { items, lastPage };
  }

  /** The only place that makes the HTTP client, so that a network session per account changes only this */
  protected async ky(options: GoogleCallOptions, throwHttpErrors: boolean) {
    if (!this.account.isLoggedIn) {
      await this.account.login(false); // e.g. the access token expired, or the app just started
    }
    return await appGlobal.remoteApp.kyCreate({
      headers: {
        "Accept": "application/json",
        "User-Agent": `${appName}/${appVersion} (gzip)`, // Google compresses only for a User-Agent with `gzip`
        ...options.headers,
        "Authorization": this.oAuth2.authorizationHeader,
      },
      timeout: (options.timeoutSec ?? 60) * 1000,
      retry: 0, // We try again ourselves, with our throttle
      throwHttpErrors,
      result: throwHttpErrors ? options.result ?? "json" : undefined,
    });
  }

  protected async withRetry<T>(func: () => Promise<T>): Promise<T> {
    const kAttempts = 5;
    const kRateLimitAttempts = 7; // about 1 minute, because Google's limits are per minute
    let newToken = false;
    for (let attempt = 1; ; attempt++) {
      try {
        return await func();
      } catch (ex) {
        if (ex.httpCode == 401 && !newToken) {
          // Google revoked the access token, or it expired early. The refresh token may still work.
          newToken = true;
          this.oAuth2.accessToken = undefined;
          await this.oAuth2.login(false); // throws `OAuth2LoginNeeded`, if the user needs to log in again
          continue;
        }
        if (!isTransientError(ex) || attempt >= (ex instanceof RateLimited ? kRateLimitAttempts : kAttempts)) {
          throw ex;
        }
        await sleep((ex instanceof RateLimited ? ex.waitSeconds : 2 * attempt) * waitTime.factor); // tests wait less
      }
    }
  }

  /** @throws an appropriate exception (always throws) */
  protected async httpError(ex: Error) {
    if (ex.name != "HTTPError") {
      throw ex;
    }
    // HTTPFetchError from backend.ts
    let ext = ex as any;
    let msg: string = null;
    let retryDelay: string = null;
    try {
      let json = JSON.parse(ext.responseBody) as TGoogleErrorResponse;
      msg = sanitize.nonemptylabel(json.error.message, null);
      ext.code = sanitize.alphanumdash(json.error.errors?.[0]?.reason, null);
      retryDelay = sanitize.nonemptystring(sanitize.array(json.error.details, []).find(detail => detail?.["@type"] == "type.googleapis.com/google.rpc.RetryInfo")?.retryDelay, null);
    } catch (ex2) { // not JSON, e.g. from a proxy
    }
    if (ext.httpCode == 401) {
      throw new LoginError(ex, msg);
    }
    if (ext.httpCode == 403 && ext.code == "insufficientPermissions") {
      throw new PermissionMissing(ex, msg); // The user unticked this API on the consent page of Google
    }
    if (ext.httpCode == 429 || ext.httpCode == 403 && ["rateLimitExceeded", "userRateLimitExceeded"].includes(ext.code)) {
      // `RetryInfo` is a `Duration` in seconds, e.g. "1.5s"
      let serverSeconds = retryDelay?.endsWith("s") ? Number(retryDelay.slice(0, -1)) : ext.retryAfterSeconds;
      let waitSeconds = GoogleAPI.rateLimitWait(serverSeconds, this.rateLimits++);
      this.throttle.waitForSecond(waitSeconds);
      throw new RateLimited(ex, msg, waitSeconds);
    }
    if (isTransientError(ext)) {
      const kDefaultBackoffSec = 5;
      const kMaxBackoffSec = 60;
      this.throttle.waitForSecond(Math.min(ext.retryAfterSeconds ?? kDefaultBackoffSec, kMaxBackoffSec));
    }
    throw new ConnectError(ex, msg);
  }

  /** How long to wait after a rate limit: At least as long as the server says, and exponential backoff with jitter,
   * as Google says <https://developers.google.com/workspace/drive/api/guides/limits#exponential>
   * and <https://github.com/googleapis/googleapis/blob/master/google/rpc/error_details.proto> `RetryInfo`
   * @param serverSeconds From the server, so it may be anything
   * @param rateLimits How many rate limits came in a row before this one
   * @returns seconds, from 1 to 64 */
  static rateLimitWait(serverSeconds: any, rateLimits: number): number {
    const kMaxSeconds = 64;
    let backoff = 2 ** rateLimits + Math.random(); // so that the requests don't all come back at the same time
    return Math.min(Math.max(Number.isFinite(serverSeconds) ? serverSeconds : 0, backoff), kMaxSeconds);
  }

  /** Adds the `params` to the URL query, without those that are null or undefined */
  static urlWithParams(url: string, params: GoogleCallOptions["params"] = {}): string {
    let query = new URLSearchParams();
    for (let [name, value] of Object.entries(params)) {
      if (value != null) {
        query.append(name, String(value));
      }
    }
    let queryStr = query.toString();
    return queryStr ? url + (url.includes("?") ? "&" : "?") + queryStr : url;
  }
}

/** Google says that we send too many requests: 429, or 403 `rateLimitExceeded` or `userRateLimitExceeded` */
export class RateLimited extends ConnectError {
  isTransient = true;
  /** Before the next request */
  waitSeconds: number;

  constructor(ex: Error, message: string, waitSeconds: number) {
    super(ex, message);
    this.waitSeconds = waitSeconds;
  }
}

export enum HTTPMethod {
  GET = "GET",
  POST = "POST",
  PATCH = "PATCH",
  PUT = "PUT",
  DELETE = "DELETE",
}

export interface GoogleCallOptions {
  /** URL query parameters */
  params?: Record<string, string | number | boolean | null | undefined>;
  /** Request body, as JSON */
  json?: any;
  /** Request body, binary. Buffer, because JPC needs it. */
  body?: Uint8Array;
  headers?: Record<string, string>;
  /** Default: `json` */
  result?: "json" | "text" | "arrayBuffer";
  /** Default: 60 */
  timeoutSec?: number;
}
