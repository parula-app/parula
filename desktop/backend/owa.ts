import { session as Session, net as Net } from "electron";
import { text as textFromStream } from 'node:stream/consumers';

const kCanaryName = "X-OWA-CANARY";
const kHotmailServer = "outlook.live.com";

/**
 * To log in to Hotmail or Office 365 environments, we need to
 * scrape the Authorization header from the startupdata request.
 *
 * Cookie partition name -> HTTP `Authentication` header
 */
let scrapedAuth: Record<string, string> = {};
/** Cookie partition name -> HTTP `X-AnchorMailbox` header of the same request */
let scrapedAnchorMailbox: Record<string, string> = {};

/**
 * Used by the front end to tell whether this is Hotmail or Office 365.
 * @returns HTTP `Authentication` header
 */
export function getAnyScrapedAuth(partition: string): string {
  return scrapedAuth[partition];
}

export function getScrapedAnchorMailbox(partition: string): string {
  return scrapedAnchorMailbox[partition];
}

/**
 * Used by the front end to start watching for startupdata requests.
 */
export function scrapeStartupDataAuth(partition: string) {
  let session = Session.fromPartition(partition);
  session.webRequest.onSendHeaders({
    urls: ["https://*/*startupdata*"],
  }, async (details: { requestHeaders: Record<string, string>, frame: { executeJavaScript: (code : string) => Promise<any> } }) => {
    // Note: this differs from the browser.webRequest.onSendHeaders API!
    for (let name in details.requestHeaders) { // before the front end learns of the login below
      if (name.toLowerCase() == "x-anchormailbox") {
        scrapedAnchorMailbox[partition] = details.requestHeaders[name];
      }
    }
    for (let name in details.requestHeaders) {
      if (/^Authorization$/i.test(name)) {
        scrapedAuth[partition] = details.requestHeaders[name];
        // We need to notify the front end. It's already listening for
        // load events, so this is the easiest way.
        await details.frame.executeJavaScript("document.location = 'about:blank';");
      }
    }
  });
}

export async function fetchJSON(partition: string, url: string, options: any) {
  let result = {
    ok: false,
    status: 0,
    statusText: '',
    url: '',
    contentType: '',
    json: null,
  };
  let session = Session.fromPartition(partition);
  let cookies = await session.cookies.get({ name: kCanaryName });
  if (!cookies.length) {
    result.status = 401;
    return result;
  }
  if (options) {
    options.headers ??= {};
    options.headers[kCanaryName] = cookies[0].value;
  } else {
    url += cookies[0].value;
  }
  let response = await session.fetch(url, options);
  result.ok = response.ok;
  result.status = response.status;
  result.statusText = response.statusText;
  result.url = response.url;
  result.contentType = response.headers.get('Content-Type');
  if (options) {
    result.text = await response.text();
    try {
      result.json = JSON.parse(result.text);
    } catch (ex) {
      result.ok = false;
      result.statusText = ex.message;
    }
  } else {
    result.body = response.body.pipeThrough(new TextDecoderStream());
  }
  return result;
}

/** `fetch()` with the cookies, HTTP cache and connections of this partition. The caller does the rest. */
export async function fetchInSession(partition: string, url: string, options: RequestInit) {
  let abort = new AbortController();
  let response = await Session.fromPartition(partition).fetch(url, { ...options, signal: abort.signal });
  return {
    ok: response.ok,
    status: response.status,
    statusText: response.statusText,
    url: response.url,
    headers: Object.fromEntries(response.headers),
    text: () => response.text(),
    textStream: () => response.body.pipeThrough(new TextDecoderStream()),
    abort: () => abort.abort(),
  };
}

/**
 * Fetches an HTTPS URL using a specific electron partition.
 * @param partition {string}
 * @param url       {string}
 * @param data?     {Dict<string>}
 *
 * TODO: Use options parameter, which can contain:
 * - body {Dict<string>|Buffer|string}
 * - cache {'default'|'no-store'|'reload'|'no-cache'|'force-cache'}
 * - credentials {'include'|'omit'|'same-origin'} [currently always 'include']
 * - headers {Dict<string>}
 * - method {string} [currently autodetects 'GET' or 'POST']
 * - origin {string}
 * - redirect {'follow'|'manual'|'error'} [currently always 'follow']
 * - result {'text'|'bytes'|'json'|'stream'} [currently always 'text']
 */
export async function fetchText(partition: string, url: string, data?: Dict<string>) {
  //console.log("fetchText partition", partition, "URL", url, "Data", data);
  return new Promise((resolve, reject) => {
    let options = {
      method: data ? 'POST' : 'GET',
      url: url,
      partition: partition,
      credentials: 'include',
      redirect: 'manual',
    };
    let request = Net.request(options);
    request.on('response', message => {
      if ([101, 204, 205, 304].includes(message.statusCode)) {
        resolve({
          ok: (message.statusCode >= 200 && message.statusCode <= 299),
          status: message.statusCode,
          statusText: message.statusMessage,
          text: '',
          url: url,
        });
      } else {
        textFromStream(message).then(text => resolve({
          ok: (message.statusCode >= 200 && message.statusCode <= 299),
          status: message.statusCode,
          statusText: message.statusMessage,
          text: text,
          url: url,
        })).catch(reject);
      }
    });
    request.on('error', reject);
    request.on('redirect', (statusCode, method, redirectUrl, responseHeaders) => {
      url = redirectUrl;
      request.followRedirect();
    });
    request.end(data ? new URLSearchParams(data).toString() : '');
  });
}

export async function clearStorageData(partition: string) {
  delete scrapedAuth[partition];
  delete scrapedAnchorMailbox[partition];
  let session = Session.fromPartition(partition);
  session.webRequest.onSendHeaders(null);
  await session.clearStorageData();
}
