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

/**
 * Used by the front end to tell whether this is Hotmail or Office 365.
 * @returns HTTP `Authentication` header
 */
export function getAnyScrapedAuth(partition: string): string {
  return scrapedAuth[partition];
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

export async function fetchCloud(partition: string, url: string, options: any) {
  let result = {
    ok: false,
    status: 0,
    statusText: '',
    url: '',
    contentType: '',
    json: null,
  };
  let session = Session.fromPartition(partition);
  let response = await session.fetch(url, options);
  result.ok = response.ok;
  result.status = response.status;
  result.statusText = response.statusText;
  result.url = response.url;
  result.contentType = response.headers.get('Content-Type');
  result.text = await response.text();
  if (result.text) {
    try {
      result.json = JSON.parse(result.text);
    } catch (ex) {
      result.ok = false;
      result.statusText = ex.message;
    }
  }
  return result;
}

export async function fetchEvents(partition: string, url: string, options: any) {
  let result = {
    ok: false,
    status: 0,
    statusText: '',
    abort: new AbortController(),
  };
  options.signal = result.abort.signal;
  let session = Session.fromPartition(partition);
  let response = await session.fetch(url, options);
  result.ok = response.ok;
  result.status = response.status;
  result.statusText = response.statusText;
  result.body = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream(new EventDecoder()));
  return result;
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
  let session = Session.fromPartition(partition);
  session.webRequest.onSendHeaders(null);
  await session.clearStorageData();
}

function newEventMessage() {
  return {
    name: "message",
    data: "",
    id: "",
    retry: 0,
  };
}

/**
 * Implements a stream decoder for an EventSource from an HTTP server
 * Similar to logic/util/eventSource.ts but adapted for use with JPC.
 */
class EventDecoder {
  data = "";
  event = newEventMessage();

  transform(chunk: string, controller: TransformStreamDefaultController) {
    this.data += chunk;
    let lines = this.data.split(/\r\n?|\n/);
    this.data = lines.pop();
    for (let line of lines) {
      if (!line) {
        this.event.data = this.event.data.slice(0, -1);
        controller.enqueue(this.event);
        this.event = newEventMessage();
        continue;
      }
      let value = "";
      let pos = line.indexOf(":");
      if (pos != -1) {
        value = line.slice(pos + 1);
        if (value[0] == " ") {
          value = value.slice(1);
        }
        line = line.slice(0, pos);
      }
      switch (line) {
        case "event":
          this.event.name = value;
          break;
        case "data":
          this.event.data += value + "\n";
          break;
        case "id":
          this.event.id = value;
          break;
        case "retry":
          if (Number.isInteger(value)) {
            this.event.retry = Number(value);
          }
          break;
      }
    }
  }
}
