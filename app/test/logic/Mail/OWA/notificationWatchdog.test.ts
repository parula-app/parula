// @vitest-environment happy-dom
import { appGlobal } from "../../../../logic/app.ts"; // defeats circular import
import { OWAAccount } from "../../../../logic/Mail/OWA/OWAAccount";
import { OWAFolder } from "../../../../logic/Mail/OWA/OWAFolder";
import type { OWAEMail } from "../../../../logic/Mail/OWA/OWAEMail";
import { OWACalendar } from "../../../../logic/Calendar/OWA/OWACalendar";
import { OWAAddressbook } from "../../../../logic/Contacts/OWA/OWAAddressbook";
import { waitTime } from "../../../../logic/util/util";
import { ArrayColl } from "svelte-collections";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

class TestOWAAccount extends OWAAccount {
  readonly errors: Error[] = [];
  /** How many notification messages arrived */
  messages = 0;
  /** How often we checked the inbox for new mail */
  inboxChecks = 0;

  async callOWA(request: any): Promise<any> {
    if (request.action == "SubscribeToNotification") {
      return {};
    }
    throw new Error("Unexpected OWA call " + request.action);
  }

  async onNotificationMessages(messages: any[][]) {
    this.messages += messages.length;
  }
}

/** False while the last listener couldn't reach the server, e.g. while the VPN is down */
let serverReachable = true;

function newTestAccount(): TestOWAAccount {
  appGlobal.remoteApp ??= { OWA: {} } as any; // `OWAAccount` needs the backend
  let account = new TestOWAAccount();
  account.name = "Test";
  account.username = "alice@example.com";
  account.emailAddress = account.username;
  account.url = "https://exchange.example.com/owa/";
  account.errorCallback = ex => account.errors.push(ex);
  newMailFolder(account, "inbox-folder", true, () => account.inboxChecks++);
  return account;
}

/** A mail folder. `OWAFolder.listMessages()` subscribed it to row notifications, if `listening`.
 * @param onFetch Called when we fetch its new mail */
function newMailFolder(account: OWAAccount, folderID: string, listening: boolean, onFetch: () => void): OWAFolder {
  let folder = new OWAFolder(account);
  folder.id = folderID;
  folder.listening = listening;
  folder.getNewMessages = async () => {
    if (!serverReachable) {
      throw new Error("net::ERR_NAME_NOT_RESOLVED");
    }
    onFetch();
    return new ArrayColl<OWAEMail>();
  };
  account.folderMap.set(folderID, folder);
  return folder;
}

function waitForever(): Promise<void> {
  return new Promise(() => undefined);
}

/** An on-prem notification stream that sends a notification every 40 s, `count` times,
 * and then nothing anymore, like a connection that died without the TCP connection
 * being closed, e.g. after a VPN drop */
async function* exchangeStream(count = Infinity): AsyncIterable<string> {
  for (let i = 0; i < count; i++) {
    yield `<script>[{"id":"Test"}]</script>`;
    await new Promise(resolve => setTimeout(resolve, 40 * 1000));
  }
  await waitForever();
}

/** Answers the requests of each new on-prem listener with the next of `servers`.
 * An `Error` fails its first request, e.g. while the VPN tunnel isn't up yet.
 * @returns how many listeners started */
function serveExchange(servers: ((() => AsyncIterable<string>) | Error)[]): () => number {
  let listeners = 0;
  appGlobal.remoteApp = {
    OWA: {
      fetchJSON: async (_partition: string, url: string) => {
        if (url.includes("ev=FinishNotificationRequest")) {
          let server = servers[listeners++];
          serverReachable = !(server instanceof Error);
          if (server instanceof Error) {
            throw server;
          }
          return { ok: true, status: 200, json: { cid: "cid-" + listeners } };
        }
        let server = servers[listeners - 1] as () => AsyncIterable<string>;
        return { ok: true, status: 200, body: server() };
      },
    },
  } as any;
  return () => listeners;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  waitTime.factor = 1; // fake timers don't wait anyway, and the tests check the real intervals
});

afterEach(() => {
  vi.useRealTimers();
  appGlobal.calendars.clear();
  appGlobal.addressbooks.clear();
  serverReachable = true;
});

test("OWA: A notification stream that keeps sending stays open", async () => {
  let account = newTestAccount();
  let listeners = serveExchange([exchangeStream]);

  account.listenForNotifications();
  await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

  expect(listeners()).toBe(1);
  expect(account.messages).toBeGreaterThan(10);
  await account.disconnect();
});

test("OWA: A notification stream that stopped sending is opened again", async () => {
  let account = newTestAccount();
  let listeners = serveExchange([() => exchangeStream(2), exchangeStream]);

  account.listenForNotifications();
  await vi.advanceTimersByTimeAsync(3 * 60 * 1000);

  expect(listeners()).toBe(2);
  expect(account.errors).toEqual([]);
  await account.disconnect();
});

test("OWA: When the server isn't reachable yet, e.g. a late VPN, the notifications are opened again later", async () => {
  let account = newTestAccount();
  let unreachable = new Error("net::ERR_NAME_NOT_RESOLVED");
  let listeners = serveExchange([unreachable, unreachable, exchangeStream]);

  account.listenForNotifications();
  await vi.advanceTimersByTimeAsync(4 * 60 * 1000);

  expect(listeners()).toBe(3);
  expect(account.errors).toEqual([]);
  let messages = account.messages;
  await vi.advanceTimersByTimeAsync(60 * 1000);
  expect(account.messages).toBeGreaterThan(messages);
  await account.disconnect();
});

test("OWA: After an error that won't go away by itself, the notifications are not opened again", async () => {
  let account = newTestAccount();
  let listeners = serveExchange([new Error("Something unexpected")]);

  account.listenForNotifications();
  await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

  expect(listeners()).toBe(1);
  expect(account.errors.map(ex => ex.message)).toEqual(["Something unexpected"]);
});

test("OWA: After logout, the notifications are not opened again", async () => {
  let account = newTestAccount();
  let listeners = serveExchange([() => exchangeStream(1)]);

  account.listenForNotifications();
  await vi.advanceTimersByTimeAsync(1000);
  await account.disconnect();
  await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

  expect(listeners()).toBe(1);
});

/** The mail folders, calendars and address books that were synced, by folder ID */
let synced: string[] = [];

function newCalendar(account: OWAAccount, folderID: string): OWACalendar {
  let calendar = new OWACalendar();
  calendar.initFromMainAccount(account);
  calendar.folderID = folderID;
  calendar.listEvents = async () => {
    synced.push(folderID);
  };
  appGlobal.calendars.add(calendar);
  return calendar;
}

function newAddressbook(account: OWAAccount, folderID: string): OWAAddressbook {
  let addressbook = new OWAAddressbook();
  addressbook.initFromMainAccount(account);
  addressbook.folderID = folderID;
  addressbook.listContacts = async () => {
    synced.push(folderID);
  };
  appGlobal.addressbooks.add(addressbook);
  return addressbook;
}

test("OWA: After the notifications were opened again, we fetch what changed meanwhile in the inbox, the listed mail folders, calendars and address books", async () => {
  synced = [];
  let account = newTestAccount();
  newMailFolder(account, "listed-folder", true, () => synced.push("listed-folder"));
  newMailFolder(account, "unlisted-folder", false, () => synced.push("unlisted-folder"));
  newCalendar(account, "calendar-folder");
  newAddressbook(account, "contacts-folder");
  let listeners = serveExchange([() => exchangeStream(2), exchangeStream]);

  account.listenForNotifications();
  await vi.advanceTimersByTimeAsync(30 * 1000);
  // The first listener follows the startup sync, which already fetched everything
  expect(account.inboxChecks).toBe(0);
  expect(synced).toEqual([]);

  await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
  expect(listeners()).toBe(2);
  expect(account.inboxChecks).toBeGreaterThan(0);
  expect(synced).toContain("listed-folder");
  // Gets no row notifications, and is checked when it's opened
  expect(synced).not.toContain("unlisted-folder");
  expect(synced).toContain("calendar-folder");
  expect(synced).toContain("contacts-folder");
  expect(account.errors).toEqual([]);
  await account.disconnect();
});

test("OWA: When the server was reachable again only later, e.g. a late VPN, we fetch what changed meanwhile once it is", async () => {
  let account = newTestAccount();
  let unreachable = new Error("net::ERR_NAME_NOT_RESOLVED");
  let listeners = serveExchange([() => exchangeStream(1), unreachable, exchangeStream]);

  account.listenForNotifications();
  await vi.advanceTimersByTimeAsync(5 * 60 * 1000);

  expect(listeners()).toBe(3);
  expect(account.inboxChecks).toBeGreaterThan(0);
  expect(account.errors).toEqual([]);
  await account.disconnect();
});

/** An Office 365 SignalR v2 event stream: the handshake answer and `ChannelReady`, then a keep-alive
 * every 10 s, `count` times, and then nothing anymore. It ends only when the client aborts it. */
function office365Stream(count: number, signal: AbortSignal): ReadableStream {
  return new ReadableStream({
    start(controller) {
      let send = (message: any) => controller.enqueue("data: " + JSON.stringify(message) + "\x1e\n\n");
      send({});
      send({ type: 1, target: "syncMessage", arguments: [[{ id: "ChannelReady", EventType: "0" }]] });
      let sent = 0;
      function keepAlive() {
        if (sent++ < count && !signal.aborted) {
          send({ type: 6 });
          setTimeout(keepAlive, 10 * 1000);
        }
      }
      keepAlive();
      signal.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")));
    },
  });
}

/** Answers the Office 365 notification channel requests.
 * The stream of each listener sends `keepAlives[n]` keep-alives, and then nothing anymore.
 * @returns the streams that were opened */
function serveOffice365(keepAlives: number[]): AbortSignal[] {
  let streams: AbortSignal[] = [];
  appGlobal.remoteApp = {
    OWA: {
      fetchInSession: async (_partition: string, url: string, options: any) => {
        if (url.includes("notificationchannel/negotiate")) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ connectionToken: "token", availableTransports: [{ transport: "ServerSentEvents" }] }) };
        }
        if (options.headers.Accept == "text/event-stream") {
          let abort = new AbortController();
          streams.push(abort.signal);
          let body = office365Stream(keepAlives[streams.length - 1], abort.signal);
          return { ok: true, status: 200, textStream: async () => body, abort: async () => abort.abort() };
        }
        return { ok: true, status: 200, text: async () => "" }; // handshake, ping
      },
    },
  } as any;
  return streams;
}

test("OWA: Office 365: A notification stream that stopped sending keep-alives is opened again", async () => {
  let account = newTestAccount();
  account.authorizationHeader = "Bearer main-token";
  let streams = serveOffice365([3, Infinity]);

  account.listenForNotifications();
  await vi.advanceTimersByTimeAsync(2 * 60 * 1000);

  expect(streams.length).toBe(2);
  expect(streams[0].aborted).toBe(true);
  expect(streams[1].aborted).toBe(false);
  expect(account.errors).toEqual([]);
  await account.disconnect();
});

test("OWA: Office 365: After the notifications were opened again, we fetch what changed meanwhile in the inbox", async () => {
  let account = newTestAccount();
  account.authorizationHeader = "Bearer main-token";
  let streams = serveOffice365([3, Infinity]);

  account.listenForNotifications();
  await vi.advanceTimersByTimeAsync(20 * 1000);
  expect(account.inboxChecks).toBe(0);

  await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
  expect(streams.length).toBe(2);
  expect(account.inboxChecks).toBeGreaterThan(0);
  expect(account.errors).toEqual([]);
  await account.disconnect();
});
