import { ExchangeMailAccount } from "../EWS/ExchangeMailAccount";
import { AuthMethod } from "../../Abstract/Account";
import { Provider } from "../../Auth/OAuth2URLs";
import { GraphFolder } from "./GraphFolder";
import { GraphSearchEMail } from "./GraphSearchEMail";
import { GraphFilterRule } from "./GraphFilterRule";
import type { FilterRuleAction } from "../FilterRules/FilterRuleAction";
import { GraphAutoResponder } from "./GraphAutoResponder";
import { GraphTags } from "./GraphTags";
import type { TGraphFolder } from "./TGraphMail";
import type { UUID, TGraphBatchRequest, TGraphBatchResponse } from "./TGraphGeneric";
import type { EMail } from "../EMail";
import { ConnectError, LoginError } from "../../Abstract/Account";
import type { GraphChatAccount } from "../../Chat/Graph/GraphChatAccount";
import { newAddressbookForProtocol } from "../../Contacts/AccountsList/Addressbooks";
import { newCalendarForProtocol } from "../../Calendar/AccountsList/Calendars";
import { newChatAccountForProtocol } from "../../Chat/AccountsList/ChatAccounts";
import { CreateMIME } from "../SMTP/CreateMIME";
import { ensureLicensed } from "../../util/LicenseClient";
import { logErrorToServer } from "../../util/error";
import { appGlobal } from "../../app";
import { appName, appVersion } from "../../build";
import { LoopGuard } from "../../util/flow/LoopGuard";
import { RunOnce } from "../../util/flow/RunOnce";
import { Semaphore } from "../../util/flow/Semaphore";
import { Throttle } from "../../util/flow/Throttle";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { assert, sleep, waitTime, type URLString } from "../../util/util";
import { blobToBase64 } from "../../util/blob";
import { gt } from "../../../l10n/l10n";
import { ArrayColl } from "svelte-collections";

export class GraphAccount extends ExchangeMailAccount {
  readonly protocol: string = "graph";
  accountID: string;
  userID: UUID;
  /** if polling is enabled, how often to poll.
   * In minutes. 0 or null = polling disabled */
  pollIntervalMinutes = 10;
  logging = false;
  protected loginRunOnce = new RunOnce();
  protected startupRunOnce = new RunOnce();
  /** Outlook allows only 4 concurrent requests per app and mailbox, and answers more with 429 */
  protected readonly requestSemaphore = new Semaphore(4);
  /** Outlook allows only 10000 requests in 10 minutes per app and mailbox */
  protected readonly throttle = new Throttle(1000, 60);

  constructor() {
    super();
    assert(appGlobal.remoteApp.kyCreate, "Graph: Need backend");
  }

  get isLoggedIn(): boolean {
    return this.oAuth2?.isLoggedIn;
  }

  async login(interactive: boolean): Promise<void> {
    await this.loginRunOnce.runOnce(async () => {
      await ensureLicensed();
      await super.login(interactive);
      if (!this.dbID) {
        await this.storage.saveAccount(this);
      }
      await this.storage.readFolderHierarchy(this);
      assert([AuthMethod.OAuth2].includes(this.authMethod), "MS Graph supports only OAuth2");

      await this.loginOAuth2(interactive);
    });
  }

  async syncOnStartup() {
    await this.startupRunOnce.runOnce(async () => {
      try {
        await super.syncOnStartup();
        let inbox = this.inbox as GraphFolder;
        assert(inbox, "Inbox not found");
        inbox.startPolling();
        this.tags.load()
          .catch(logErrorToServer);

        await this.createDefaultDependentAccounts();
      } finally { // Even when the mail folders failed, so that calendar and addressbook still work
        await this.startupDependentAccounts();
      }
    });
  }

  async verifyLogin(): Promise<void> {
    await this.loginOAuth2(true);
    await this.graphGet1("mailFolders", { $top: 1 });
    await this.logout();
  }

  protected async loginOAuth2(interactive: boolean): Promise<void> {
    assert(this.oAuth2, this.name + `: ` + gt`Need OAuth2 configuration`);
    if (!this.oAuth2.isLoggedIn) {
      await this.oAuth2.login(interactive);
      assert(this.oAuth2.isLoggedIn, this.name + `: ` + gt`OAuth2: Login failed`);
    }
  }

  needsLicense(): boolean {
    return true;
  }

  provider(): Provider {
    return Provider.Office365;
  }

  /**
   * @param path The function and object to call. This is the part of the URL path *after* the user.
   * @param args URL query parameters. Will be appended after "?"
   * @returns The single object that the server returned in `.value`, or null
   */
  async graphGet1<T>(path: string, args?: Record<string, any>): Promise<T | null> {
    let responses = await this.graphGet<T>(path, args);
    assert(responses.length <= 1, this.name + ": " + `${path} returned multiple results, but only 1 was expected`);
    return responses[0];
  }

  /**
   * @param path The function and object to call. This is the part of the URL path *after* the user.
   * @param args URL query parameters, e.g. `{ $top: 100 }`. Will be appended after "?". Optional.
   * @param options @see graphCall()
   * @returns The list of objects that the server returned in `.value`, as array
   *   If not the entire list was returned, `.nextURL` contains the URL to retrieve the next batch.
   *   Otherwise, `.deltaURL` (optional) contains the URL to retrieve changes in the future.
   */
  async graphGet<T>(path: string, args?: Record<string, any>, options?: any): Promise<T[]> {
    for (let name in args) {
      // Avoid using options.searchParams, because it deletes all existing ones in the URL
      path += (path.includes("?") ? "&" : "?") + name + "=" + encodeURIComponent(args[name]);
    }

    let responses = await this.graphCall(path, options);
    this.getMyID(responses);
    let array = responses.value;
    assert(Array.isArray(array), this.name + ": " + `${path} did not return a result`);
    let extra = array as any;
    extra.nextURL = responses["@odata.nextLink"];
    extra.deltaURL = responses["@odata.deltaLink"];
    return array;
  }

  /**
   * Same as graphGet(), but when there are many results and only partial results are returned,
   * iterate through the remaining results, to get all results, and then return them.
   */
  async graphGetAll<T>(path: string, args?: Record<string, any>, options?: any): Promise<T[]> {
    let allResults = new ArrayColl<T>();
    let firstResults = await this.graphGet<T>(path, args, options);
    allResults.addAll(firstResults);
    let deltaURL: URLString = (firstResults as any).deltaURL;
    let nextURL = (firstResults as any).nextURL;
    let loop = new LoopGuard(30000, () =>
      this.errorCallback(new Error(`${this.name}: The server keeps returning more results. Stopped.`)));
    while (nextURL && loop.nextRound()) {
      if (loop.isSameAsLastRound(nextURL)) {
        break;
      }
      // nextURL already includes the $select. And ky searchParams would overwrite the skip token.
      let nextResults = await this.graphGet<T>(nextURL);
      allResults.addAll(nextResults);
      nextURL = (nextResults as any).nextURL;
      deltaURL = (nextResults as any).deltaURL;
    }
    let array = allResults.contents;
    (array as any).deltaURL = deltaURL;
    return array;
  }

  /**
   * @param path The function and object to call. This is the part of the URL path *after* the user.
   * @param sendJSON HTTP request body, as JSON
   * @param options @see graphCall()
   * @returns JSON result
   */
  async graphPost(path: string, sendJSON: any, options?: any): Promise<any> {
    options ??= {};
    options.method = "post";
    options.json = sendJSON;
    return await this.graphCall(path, options);
  }

  /**
   * @param path The function and object to call. This is the part of the URL path *after* the user.
   * @param sendJSON HTTP request body, as JSON
   * @param options @see graphCall()
   * @returns JSON result
   */
  async graphPatch(path: string, sendJSON: any, options?: any): Promise<any> {
    options ??= {};
    options.method = "patch";
    options.json = sendJSON;
    return await this.graphCall(path, options);
  }

  async graphDelete(path: string): Promise<any> {
    return await this.graphCall(path, { method: "delete" });
  }

  /**
   * Sends many requests in a few HTTP calls, using JSON batching.
   * The requests run one after the other, in order.
   * @returns The response bodies, in the order of the requests
   * @throws The error of the first request that failed. The requests after it did not run.
   */
  async graphBatch(requests: TGraphBatchRequest[]): Promise<any[]> {
    if (this.oAuth2 && !this.oAuth2.isLoggedIn) {
      await this.oAuth2.login(false);
    }
    const kMaxRequestsPerBatch = 20;
    let results: any[] = [];
    for (let i = 0; i < requests.length; i += kMaxRequestsPerBatch) {
      results.push(...await this.graphBatchInOrder(requests.slice(i, i + kMaxRequestsPerBatch)));
    }
    return results;
  }

  /**
   * One `$batch` call, in which each request depends on the previous one.
   * Graph then runs them one at a time, so the batch takes only 1 of the 4 slots of `requestSemaphore`.
   * <https://learn.microsoft.com/en-us/graph/throttling-limits#outlook-service-limits>
   */
  protected async graphBatchInOrder(requests: TGraphBatchRequest[]): Promise<any[]> {
    const kMaxRounds = 5;
    const kDefaultBackoffSec = 5;
    const kMaxBackoffSec = 20;
    let results: any[] = [];
    let pending = requests;
    let waitSeconds = 0;
    let throttledError: Error;
    for (let round = 1; round <= kMaxRounds; round++) {
      if (round > 1) {
        await sleep(waitSeconds * waitTime.factor);
      }
      let batch = pending.map((request, i) => {
        let batchRequest: any = {
          id: String(i + 1),
          method: request.method,
          url: "/me/" + request.path,
        };
        if (i > 0) {
          batchRequest.dependsOn = [String(i)];
        }
        if (request.body) {
          batchRequest.headers = { "Content-Type": "application/json" };
          batchRequest.body = request.body;
        }
        return batchRequest;
      });
      let json = await this.httpCall(`${this.url}/v1.0/$batch`, {
        method: "post",
        json: { requests: batch },
        timeout: kRequestTimeoutMS * batch.length,
      });
      let responses = sanitize.array(json?.responses, []) as TGraphBatchResponse[];
      let succeeded = 0;
      for (; succeeded < pending.length; succeeded++) {
        let response = responses.find(response => response?.id == String(succeeded + 1));
        let status = sanitize.integer(response?.status, 0);
        if (status == 429) {
          throttledError = this.batchResponseError(status, response, pending[succeeded]);
          let headers = sanitize.object(response.headers, {});
          let retryAfter = Object.entries(headers).find(([name]) => name.toLowerCase() == "retry-after")?.[1];
          waitSeconds = Math.min(sanitize.integer(retryAfter, kDefaultBackoffSec), kMaxBackoffSec);
          break;
        }
        if (status < 200 || status > 299) {
          throw this.batchResponseError(status, response, pending[succeeded]);
        }
        results.push(response.body);
      }
      if (succeeded == pending.length) {
        return results;
      }
      pending = pending.slice(succeeded);
    }
    throw throttledError;
  }

  protected batchResponseError(status: number, response: TGraphBatchResponse, request: TGraphBatchRequest): Error {
    let message = sanitize.label(response?.body?.error?.message, null);
    let ex = new Error(`HTTP ${request.method} ${request.path} failed with ${status}` + (message ? `: ${message}` : "")) as any;
    ex.code = sanitize.string(response?.body?.error?.code, null);
    ex.httpCode = status;
    if (status == 401) {
      return new LoginError(ex, null);
    } else if (status >= 400 && status < 500) {
      return ex;
    } else {
      return new ConnectError(ex, null);
    }
  }

  /**
   * @param path The function and object to call. This is the part of the URL path *after* the user.
   * @param options {
   *   user: string - ID of other user to access the resource of. Optional, defaults to self (logged-in user).
   *   beta: boolean - Use the beta API of MS Graph. Needed for some functions. Optional, defaults to production version (1.0).
   *   // from @see httpCall()
   *   json: any, // send JSON as HTTP request body
   *   body: any, // send binary as HTTP request body
   *   method: string = "get", // "post", "patch", "put", "head", ...
   *   result: string = "json", // "text", "..."
   * }
   * @returns JSON result
   */
  async graphCall(path: string, options?: any): Promise<any> {
    if (path.startsWith("https://")) {
      return await this.httpCall(path, options);
    }
    if (this.oAuth2 && !this.oAuth2.isLoggedIn) {
      await this.oAuth2.login(false);
    }

    let user = options?.user ? "user/" + options.user : "me";
    let version = options?.beta ? "beta" : "v1.0";
    return await this.httpCall(`${this.url}/${version}/${user}/${path}`, options);
  }

  protected async ky(options: Record<string, any> = {}) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "User-Agent": `${appName}/${appVersion}`,
    };
    for (let name in options.headers) {
      headers[name] = options.headers[name];
    }

    // Auth
    assert(this.oAuth2?.isLoggedIn, this.name + `: ` + gt`OAuth: Need login`);
    headers.Authorization = this.oAuth2.authorizationHeader;
    // console.log("Headers", headers);

    return appGlobal.remoteApp.kyCreate({
    // return ky.create({
      result: options.result ?? "json",
      headers: headers,
      timeout: options.timeout ?? kRequestTimeoutMS,
    });
  }

  /**
   *
   * @param url
   * @param options {
   *   json: any, // send JSON as HTTP request body
   *   body: any, // send binary as HTTP request body
   *   method: string = "get", // "post", "patch", "put", "head", ...
   *   result: string = "json", // "text", "..."
   *   timeout: number, // in milliseconds. Optional, defaults to 3 seconds.
   * }
   * @returns
   */
  async httpCall(url: string, options?: any): Promise<any> {
    let ky = await this.ky(options);
    let lock = await this.requestSemaphore.lock();
    try {
      await this.throttle.throttle();
      let method = options?.method?.toLowerCase() ?? "get";
      if (this.logging) {
        console.log("Calling <" + url + ">", method.toUpperCase(), "with options", options);
      }
      // options: JPC turns undefined into null, which ky throws on
      return await ky[method](url, { json: options?.json, body: options?.body });
    } catch (ex) {
      await this.httpError(ex);
    } finally {
      lock.release();
    }
  }

  /** @throws an appropriate exception (always throws) */
  protected async httpError(ex: Error) {
    if (ex.name == "HTTPError") {
      // HTTPFetchError from backend.ts
      let ext = ex as any;
      let msg: string;
      try {
        // <https://learn.microsoft.com/en-us/graph/errors#json-representation>
        let json = JSON.parse(ext.responseBody);
        msg = sanitize.nonemptylabel(json.error.message, null);
        ext.code = sanitize.nonemptystring(json.error.code, null);
      } catch (ex2) { // not JSON, e.g. from a proxy
      }
      if (ext.httpCode == 401) {
        throw new LoginError(ex, msg);
      }
      throw new ConnectError(ex, msg);
    }
    throw ex;
  }

  async listFolders(): Promise<void> {
    await this.storage.readFolderHierarchy(this);
    let currentFolders = new Map<string, GraphFolder>();
    let oldFolders = this.getAllFolders();

    await this.listSubFolders(null, currentFolders);

    for (let folder of oldFolders) {
      if (!currentFolders.has(folder.id)) {
        await folder.deleteItLocally();
      }
    }
    for (let folder of currentFolders.values()) {
      if (folder.dbID) {
        await this.storage.saveFolderProperties(folder);
      } else {
        await this.storage.saveFolder(folder);
      }
    }
  }

  /** List the subfolders of the given parent (or root, if null).
   * Also query all descendant folders, recursively.
   * @param currentFolders All folders that the server listed, filled in by us */
  protected async listSubFolders(parentFolder: GraphFolder | null, currentFolders: Map<string, GraphFolder>): Promise<void> {
    let foldersJSON = await this.graphGetAll<TGraphFolder>(
      parentFolder ? `mailFolders/${parentFolder.id}/childFolders` : `mailFolders`,
      { $top: kMaxFetchCount },
      { beta: true }
    );
    let parentFolders = parentFolder ? parentFolder.subFolders : this.rootFolders;
    for (let folderJSON of foldersJSON) {
      let folder = parentFolders.find(folder => folder.id == folderJSON.id) as GraphFolder;
      if (!folder) {
        // We may already have the folder from our database, or it moved
        folder = this.findFolder(folder => folder.id == folderJSON.id) as GraphFolder ?? this.newFolder();
        let oldParentFolders = folder.parent?.subFolders ?? this.rootFolders;
        oldParentFolders.remove(folder);
        folder.parent = parentFolder;
        parentFolders.add(folder);
      }
      folder.fromGraph(folderJSON);
      currentFolders.set(folder.id, folder);

      // Query decendants
      await this.listSubFolders(folder, currentFolders);
    }
  }

  getMyID(json: any) {
    if (this.userID) {
      return;
    }
    let url = json["@odata.context"];
    this.userID = url.replace(/.*metadata#users\('/, "").replace(/'\)\/.*/, "");
    // console.log("my user id", this.userID);
  }

  async createToplevelFolder(name: string): Promise<GraphFolder> {
    let newFolder = await super.createToplevelFolder(name) as GraphFolder;
    let newFolderJSON = await this.graphPost("mailFolders", {
      displayName: name,
    });
    newFolder.fromGraph(newFolderJSON);
    console.log("Folder created", name);
    await newFolder.listMessages();
    return newFolder;
  }

  protected stopPolling() {
    for (let folder of this.getAllFolders()) {
      (folder as GraphFolder).stopPolling();
    }
  }

  async disconnect(): Promise<void> {
    this.stopPolling();
  }

  async send(email: EMail): Promise<void> {
    /*
    let outboxFolder = this.getSpecialFolder(SpecialFolder.Outbox) ??
      this.getSpecialFolder(SpecialFolder.Drafts);
    let sentFolder = email.folder ??
      this.getSpecialFolder(SpecialFolder.Sent);
    await outboxFolder.addMessage(email);
    */

    let mime = await CreateMIME.getMIME(email);
    // Graph takes the recipients from the To, Cc and Bcc headers.
    // The MIME has no Bcc header, because over SMTP, all recipients would see it.
    let bcc = email.bcc.hasItems
      ? "Bcc: " + email.bcc.contents.map(person => sanitize.emailAddress(person.emailAddress)).join(",\r\n ") + "\r\n"
      : "";
    let base64 = await blobToBase64(new Blob([bcc, mime]));

    let sendResponse = await this.graphCall("sendMail", {
      method: "post",
      body: base64,
      headers: {
        "Content-Type": "text/plain",
      },
    });
    console.log("send response", sendResponse);
  }

  protected async createDefaultDependentAccounts() {
    /*
    let haveAddressbook = appGlobal.addressbooks.find(acc => acc.mainAccount == this);
    if (!haveAddressbook) {
      let addressbook = newAddressbookForProtocol("addressbook-graph") as GraphAddressbook;
      addressbook.name = this.name;
      addressbook.url = this.url;
      addressbook.initFromMainAccount(this);
      await addressbook.save();
      appGlobal.addressbooks.add(addressbook);
    }

    let haveCalendar = appGlobal.chatAccounts.find(acc => acc.mainAccount == this);
    if (!haveCalendar) {
      let calendar = newCalendarForProtocol("calendar-graph") as GraphCalendar;
      calendar.initFromMainAccount(this);
      await calendar.save();
      appGlobal.calendars.add(calendar);
    }
    */

    let haveChatAccount = appGlobal.chatAccounts.find(acc => acc.mainAccount == this);
    if (!haveChatAccount) {
      let chatAccount = newChatAccountForProtocol("chat-graph") as GraphChatAccount;
      chatAccount.initFromMainAccount(this);
      await chatAccount.save();
      appGlobal.chatAccounts.add(chatAccount);
    }
  }

  get canServerFilterRules(): boolean {
    return !this.isDependentAccount;
  }

  newServerFilterRule(json: any): GraphFilterRule {
    return new GraphFilterRule(this, json);
  }

  protected async fetchServerFilterRules(): Promise<FilterRuleAction[]> {
    let rules = await this.graphGetAll<any>("mailFolders/inbox/messageRules");
    return rules
      .map(json => this.newServerFilterRule(json))
      .sort((a, b) => a.priority - b.priority);
  }

  protected async uploadServerFilterRules(rules: GraphFilterRule[], deletedIDs: string[]): Promise<void> {
    for (let id of deletedIDs) {
      await this.graphDelete("mailFolders/inbox/messageRules/" + id);
    }
    for (let [i, rule] of rules.entries()) {
      let serverRule = this.newServerFilterRule(rule.json);
      let changed = serverRule.withChangesFrom(rule, i + 1) as GraphFilterRule;
      if (!rule.serverID) {
        let created = await this.graphPost("mailFolders/inbox/messageRules", changed.newProperties);
        rule.serverID = this.newServerFilterRule(created).id;
      } else if (changed.isChangedFrom(serverRule)) {
        await this.graphPatch("mailFolders/inbox/messageRules/" + rule.serverID, changed.changedProperties(serverRule));
      }
    }
  }

  fromConfigJSON(config: any) {
    super.fromConfigJSON(config);
    this.pollIntervalMinutes = sanitize.integer(config.pollIntervalMinutes, this.pollIntervalMinutes);
  }
  toConfigJSON(): any {
    let json = super.toConfigJSON();
    json.pollIntervalMinutes = this.pollIntervalMinutes;
    return json;
  }

  newFolder(): GraphFolder {
    return new GraphFolder(this);
  }

  newSearch(): GraphSearchEMail {
    return new GraphSearchEMail();
  }

  newAutoResponder(): GraphAutoResponder {
    return new GraphAutoResponder(this);
  }

  newTags(): GraphTags {
    return new GraphTags(this);
  }
}

export const kMaxFetchCount = 1000;
const kRequestTimeoutMS = 3000;
