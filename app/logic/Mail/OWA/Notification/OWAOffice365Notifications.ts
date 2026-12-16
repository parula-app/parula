import { OWANotifications } from "./OWANotifications";
import { OWASubscribeToHierarchyNotificationRequest, OWASubscribeToRowNotificationRequest } from "../Request/OWASubscribeToNotificationRequest";
import { EventDecoder } from "../../../util/eventSource";
import { appGlobal } from "../../../app";
import { ensureArray, sleep } from "../../../util/util";
import { URLPart } from "../../../util/blob";
import { sanitize } from "../../../../../lib/util/sanitizeDatatypes";

/** SignalR v2, see <https://github.com/dotnet/aspnetcore/tree/main/src/SignalR/docs/specs> */
export class OWAOffice365Notifications extends OWANotifications {
  static readonly kRecordSeparator = "\x1e";

  protected async listen(): Promise<never> {
    const kMinConnectionSeconds = 60;
    let cid = "00000000-0000-0000-0000-000000000000".replace(/0/g, () => Math.floor(Math.random() * 16).toString(16));
    this.account.channelID = cid;
    // This loop only ends by exception (e.g. logout) or app shutdown.
    while (true) {
      let started = Date.now();
      await this.connect(cid);
      if (Date.now() - started < kMinConnectionSeconds * 1000) {
        throw new Error("Office 365 ended the notification channel right after it opened");
      }
      this.isReconnect = true; // The new connection doesn't get what changed meanwhile
    }
  }

  /** Returns when the server ended the connection */
  protected async connect(cid: string): Promise<void> {
    let hubURL = this.account.url + "notificationchannel";
    let negotiate = await appGlobal.remoteApp.OWA.fetchInSession(this.account.partition, hubURL + URLPart`/negotiate?negotiateVersion=1&cid=${cid}`, {
      method: "POST",
      headers: {
        Authorization: this.account.authorizationHeader,
        "Content-Type": "text/plain;charset=UTF-8",
        "x-anchormailbox": this.account.anchorMailbox,
        "x-owa-sessionid": this.account.owaSessionID,
      },
    });
    if (!negotiate.ok) {
      let allowed = negotiate.headers["allow"];
      throw new Error(`negotiate failed with HTTP ${negotiate.status} ${negotiate.statusText}` +
        (allowed ? `, server allows ${allowed}` : ""));
    }
    let json = JSON.parse(await negotiate.text());
    if (json.error) {
      throw new Error("Office 365 refused the notification channel: " + sanitize.label(json.error, ""));
    }
    if (!ensureArray(json.availableTransports).some(available => available?.transport == "ServerSentEvents")) {
      throw new Error("Office 365 doesn't offer server-sent events for notifications");
    }
    let connectionURL = hubURL + URLPart`?id=${sanitize.nonemptystring(json.connectionToken ?? json.connectionId)}&cid=${cid}`;

    let connection = new AbortController();
    let stream: any;
    let pingTimer: ReturnType<typeof setInterval>;
    let abortStream = () => {
      stream.abort()
        .catch(console.error);
    };
    try {
      stream = await appGlobal.remoteApp.OWA.fetchInSession(this.account.partition, connectionURL, {
        headers: {
          Authorization: this.account.authorizationHeader,
          Accept: "text/event-stream",
          "Cache-Control": "no-cache",
          "x-anchormailbox": this.account.anchorMailbox,
          "x-owa-sessionid": this.account.owaSessionID,
        },
      });
      this.abort.signal.throwIfAborted();
      connection.signal.addEventListener("abort", abortStream);
      this.abort.signal.addEventListener("abort", abortStream); // e.g. a newer listener took over
      if (!stream.ok) {
        throw new Error(`stream fetch failed with HTTP ${stream.status} ${stream.statusText}`);
      }
      await this.send(connectionURL, { protocol: "json", version: 1 });
      // Office 365 closes the connection when we didn't send anything for 5 minutes.
      pingTimer = setInterval(() => {
        this.send(connectionURL, { type: 6 })
          .catch(ex => connection.abort(ex));
      }, 60 * 1000);
      let handshakeDone = false;
      let chunks = (await stream.textStream())[Symbol.asyncIterator](); // The backend's stream arrives here as an iterator
      let eventStream = new ReadableStream<string>({
        async pull(controller) {
          let chunk = await chunks.next();
          if (!chunk.done) {
            controller.enqueue(chunk.value);
          } else {
            controller.close();
          }
        },
      }).pipeThrough(new TransformStream(new EventDecoder()));
      for await (let event of eventStream) {
        this.watchdog.fulfilled(); // processing the notifications may take longer
        for (let record of event.data.split(OWAOffice365Notifications.kRecordSeparator)) {
          if (!record) {
            continue;
          }
          let message = JSON.parse(record);
          if (!handshakeDone) {
            if (message.error) {
              throw new Error("Office 365 refused the notification handshake: " + sanitize.label(message.error, ""));
            }
            handshakeDone = true;
          } else if (message.type == 1) { // Invocation
            let notifications = ensureArray(message.arguments).map(argument => ensureArray(argument));
            // Subscriptions apply only to the connections that are ready at that time
            if (notifications.flat().some(notification => notification?.id == "ChannelReady")) {
              await this.account.callOWA(new OWASubscribeToHierarchyNotificationRequest());
              for (let folder of this.account.folderMap.values()) {
                if (folder.listening) {
                  await this.account.callOWA(new OWASubscribeToRowNotificationRequest(folder.id, cid));
                }
              }
              this.connected();
            }
            await sleep(0.1); // Avoid racing with ourselves, if we caused the notification
            await this.account.onNotificationMessages(notifications);
          } else if (message.type == 7) { // Close
            if (message.error && !message.allowReconnect) {
              throw new Error("Office 365 closed the notification channel: " + sanitize.label(message.error, ""));
            }
            this.watchdog.restart(); // while we connect again
            return;
          }
        }
        this.watchdog.restart();
      }
    } catch (ex) {
      throw connection.signal.reason ?? ex;
    } finally {
      this.abort.signal.removeEventListener("abort", abortStream);
      clearInterval(pingTimer);
      await stream?.abort();
    }
  }

  protected async send(connectionURL: string, message: Record<string, any>): Promise<void> {
    let response = await appGlobal.remoteApp.OWA.fetchInSession(this.account.partition, connectionURL, {
      method: "POST",
      headers: {
        Authorization: this.account.authorizationHeader,
        "Content-Type": "text/plain;charset=UTF-8",
        "x-anchormailbox": this.account.anchorMailbox,
        "x-owa-sessionid": this.account.owaSessionID,
      },
      body: JSON.stringify(message) + OWAOffice365Notifications.kRecordSeparator,
    });
    await response.text(); // Otherwise, the request stays open until garbage collection, which aborts it
    // 409: Our previous message is still being sent. The connection stays open.
    if (!response.ok && response.status != 409) {
      throw new Error(`notification send failed with HTTP ${response.status} ${response.statusText}`);
    }
  }
}
