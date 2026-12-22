import http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A mock Exchange server for `Subscribe` and `GetStreamingEvents` over real HTTP,
 * with the timing and answers of a real Exchange 2019:
 * The stream sends `ConnectionStatus` OK right away and then every 45 s,
 * a notification about a second after the change,
 * and `ConnectionStatus` Closed after `ConnectionTimeout` minutes, then it ends.
 * A new stream for the same subscription ends the previous one with `ErrorNewEventStreamConnectionOpened`.
 * While no stream is connected, the server keeps the events of a subscription
 * and sends them once a stream connects again.
 *
 * The answers use default namespaces instead of Exchange's `m:` and `t:` prefixes,
 * because happy-dom's `querySelector()` does not find prefixed elements, unlike Chromium.
 */
export class StreamingTestServer {
  readonly username = "user@example.com";
  readonly password = "secret";
  url: string;
  protected server: http.Server;
  protected nextSubscription = 1;
  /** Subscription ID -> events that no stream has picked up yet */
  protected queues = new Map<string, string[]>();
  /** Subscription ID -> the stream currently connected for it */
  protected streams = new Map<string, Stream>();
  /** Subscription ID -> `ResponseCode`, for subscriptions that the server deleted */
  protected lost = new Map<string, string>();

  // Statistics
  subscribeRequests = 0;
  /** `ConnectionTimeout` of each `GetStreamingEvents` request, in order */
  streamRequests: number[] = [];

  // Behavior
  /** `Subscribe` fails with this `ResponseCode`, e.g. while the mailbox database fails over */
  subscribeError: string | null = null;
  /** Every stream fails right away with this `ResponseCode`, also for new subscriptions */
  streamFailure: string | null = null;

  async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      let body = "";
      req.on("data", chunk => body += chunk);
      req.on("end", () => this.handle(req, res, body));
    });
    await new Promise<void>(resolve => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/EWS/Exchange.asmx`;
  }

  async stop(): Promise<void> {
    for (let stream of this.streams.values()) {
      stream.end();
    }
    this.server.closeAllConnections();
    await new Promise(resolve => this.server.close(resolve));
  }

  /** A mail arrives in the inbox. The server notifies about a second later. */
  newMail() {
    for (let [id, queue] of this.queues) {
      if (!this.lost.has(id)) {
        queue.push(newMailNotification(id));
        setTimeout(() => this.deliver(id), 1000);
      }
    }
  }

  /** Sends the queued events of a subscription, if a stream is connected for it */
  protected deliver(id: string) {
    let stream = this.streams.get(id);
    for (let event of stream ? this.queues.get(id).splice(0) : []) {
      stream.write(event);
    }
  }

  /** The server deletes all subscriptions, e.g. because the mailbox moved to another database.
   * The connected streams get `responseCode`, and every later stream for them
   * gets `ErrorInvalidSubscription`, as an Exchange 2019 did for #1621. */
  loseSubscriptions(responseCode: string) {
    for (let id of this.queues.keys()) {
      this.lost.set(id, "ErrorInvalidSubscription");
      this.streams.get(id)?.fail(responseCode);
    }
  }

  protected handle(req: http.IncomingMessage, res: http.ServerResponse, body: string) {
    if (req.headers.authorization != "Basic " + btoa(`${this.username}:${this.password}`)) {
      res.writeHead(401, { "WWW-Authenticate": "Basic" });
      res.end();
      return;
    }
    res.setHeader("Content-Type", "text/xml; charset=utf-8");
    if (body.includes("<m:Subscribe>")) {
      this.subscribeRequests++;
      if (this.subscribeError) {
        res.end(envelope("SubscribeResponse", "SubscribeResponseMessage", "Error",
          `<MessageText>The mailbox database is temporarily unavailable.</MessageText><ResponseCode>${this.subscribeError}</ResponseCode>`));
        return;
      }
      let id = "subscription-" + this.nextSubscription++;
      this.queues.set(id, []);
      res.end(envelope("SubscribeResponse", "SubscribeResponseMessage", "Success",
        `<ResponseCode>NoError</ResponseCode><SubscriptionId>${id}</SubscriptionId>`));
      return;
    }
    if (body.includes("<m:GetStreamingEvents>")) {
      let id = /<t:SubscriptionId>([^<]*)</.exec(body)[1];
      let minutes = parseInt(/<m:ConnectionTimeout>(\d+)</.exec(body)[1]);
      this.streamRequests.push(minutes);
      res.writeHead(200);
      let lostCode = this.streamFailure ?? (this.queues.has(id) ? this.lost.get(id) : "ErrorSubscriptionNotFound");
      if (lostCode) {
        res.end(streamError(lostCode));
        return;
      }
      this.streams.get(id)?.fail("ErrorNewEventStreamConnectionOpened"); // A subscription streams on one connection at a time
      let stream = new Stream(res, minutes, () => {
        if (this.streams.get(id) == stream) {
          this.streams.delete(id);
        }
      });
      this.streams.set(id, stream);
      this.deliver(id);
      return;
    }
    if (body.includes("<m:Unsubscribe>")) {
      res.end(envelope("UnsubscribeResponse", "UnsubscribeResponseMessage", "Success", `<ResponseCode>NoError</ResponseCode>`));
      return;
    }
    res.writeHead(500);
    res.end("Unexpected request");
  }
}

class Stream {
  protected heartbeat: ReturnType<typeof setInterval>;
  protected timeout: ReturnType<typeof setTimeout>;
  protected ended = false;

  constructor(protected res: http.ServerResponse, minutes: number, protected onEnd: () => void) {
    res.write(streamStatus("OK"));
    this.heartbeat = setInterval(() => res.write(streamStatus("OK")), 45 * 1000);
    this.timeout = setTimeout(() => {
      res.write(streamStatus("Closed"));
      this.end();
    }, minutes * 60 * 1000);
    res.on("close", () => this.end());
  }

  write(xml: string) {
    this.res.write(xml);
  }

  fail(responseCode: string) {
    this.res.write(streamError(responseCode));
    this.end();
  }

  end() {
    if (this.ended) {
      return;
    }
    this.ended = true;
    clearInterval(this.heartbeat);
    clearTimeout(this.timeout);
    this.res.end();
    this.onEnd();
  }
}

/**
 * Forwards each request to `upstream`, but sends the response only once it is complete,
 * like the load balancer in front of the Exchange server of #1621:
 * There, a stream never got an HTTP answer within 90 s, while short answers came at once.
 */
export class HoldingProxy {
  url: string;
  protected server: http.Server;

  constructor(protected upstream: string) {
  }

  async start(): Promise<void> {
    let upstream = new URL(this.upstream);
    this.server = http.createServer((req, res) => {
      let upstreamRequest = http.request({
        host: upstream.hostname,
        port: upstream.port,
        path: req.url,
        method: req.method,
        headers: req.headers,
      }, upstreamResponse => {
        let chunks: Buffer[] = [];
        upstreamResponse.on("data", chunk => chunks.push(chunk));
        upstreamResponse.on("end", () => {
          let headers = { ...upstreamResponse.headers };
          delete headers["transfer-encoding"];
          res.writeHead(upstreamResponse.statusCode, headers);
          res.end(Buffer.concat(chunks));
        });
      });
      upstreamRequest.on("error", () => res.destroy());
      req.pipe(upstreamRequest);
      res.on("close", () => upstreamRequest.destroy()); // the client gave up
    });
    await new Promise<void>(resolve => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}${upstream.pathname}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise(resolve => this.server.close(resolve));
  }
}

function envelope(response: string, message: string, responseClass: string, content: string): string {
  return `<?xml version="1.0" encoding="utf-8"?><Envelope xmlns="http://schemas.xmlsoap.org/soap/envelope/"><Body><${response} xmlns="http://schemas.microsoft.com/exchange/services/2006/messages"><ResponseMessages><${message} ResponseClass="${responseClass}">${content}</${message}></ResponseMessages></${response}></Body></Envelope>`;
}

function streamStatus(status: "OK" | "Closed"): string {
  return envelope("GetStreamingEventsResponse", "GetStreamingEventsResponseMessage", "Success",
    `<ResponseCode>NoError</ResponseCode><ConnectionStatus>${status}</ConnectionStatus>`);
}

function streamError(responseCode: string): string {
  return envelope("GetStreamingEventsResponse", "GetStreamingEventsResponseMessage", "Error",
    `<MessageText>${responseCode}</MessageText><ResponseCode>${responseCode}</ResponseCode><ConnectionStatus>Closed</ConnectionStatus>`);
}

function newMailNotification(subscriptionID: string): string {
  return envelope("GetStreamingEventsResponse", "GetStreamingEventsResponseMessage", "Success",
    `<ResponseCode>NoError</ResponseCode><Notifications><Notification><SubscriptionId xmlns="http://schemas.microsoft.com/exchange/services/2006/types">${subscriptionID}</SubscriptionId><NewMailEvent xmlns="http://schemas.microsoft.com/exchange/services/2006/types"><TimeStamp>${new Date().toISOString()}</TimeStamp><ItemId Id="mail-${Date.now()}"/><ParentFolderId Id="inbox"/></NewMailEvent></Notification></Notifications>`);
}
