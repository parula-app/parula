import { appGlobal } from "../../../../logic/app"; // defeats circular import
import { EWSAccount } from "../../../../logic/Mail/EWS/EWSAccount";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import { waitTime } from "../../../../logic/util/util";
import { HoldingProxy, StreamingTestServer } from "./streamingTestServer";
import { Window } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Real `fetch()` over real HTTP, so not the happy-dom environment, which replaces `fetch()`.
const window = new Window();
Object.assign(globalThis, { document: window.document, DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer });

const realSetTimeout = globalThis.setTimeout;

class TestEWSAccount extends EWSAccount {
  /** When each new mail notification arrived */
  newMailAt: number[] = [];
  reported: Error[] = [];

  async processNotification(notification: Record<string, any>) {
    if (notification.NewMailEvent) {
      this.newMailAt.push(Date.now());
    }
  }
}

let server: StreamingTestServer;
let proxy: HoldingProxy | null;
let account: TestEWSAccount;

/** Lets `seconds` of fake time pass, and gives the real HTTP connections time to deliver */
async function wait(seconds: number) {
  for (let i = 0; i < seconds; i++) {
    await vi.advanceTimersByTimeAsync(1000);
    await new Promise(resolve => realSetTimeout(resolve, 5));
  }
}

/** Logs in with a password, like the users of #1621, and subscribes */
async function subscribe(url: string) {
  account = new TestEWSAccount();
  account.name = "Test";
  account.username = server.username;
  account.emailAddress = server.username;
  account.password = server.password;
  account.authMethod = AuthMethod.Password;
  account.url = url;
  account.errorCallback = ex => account.reported.push(ex);
  await account.subscribeToNotifications();
  await wait(5);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  waitTime.factor = 1; // fake timers don't wait anyway, and the tests check the real intervals
  server = new StreamingTestServer();
  await server.start();
  proxy = null;
});

afterEach(async () => {
  await account?.unsubscribeAllSubscriptions();
  await proxy?.stop();
  await server.stop();
  vi.useRealTimers();
});

test("New mail arrives right away", async () => {
  await subscribe(server.url);

  let sent = Date.now();
  server.newMail();
  await wait(5);

  expect(account.newMailAt.length).toBe(1);
  expect(account.newMailAt[0] - sent).toBeLessThanOrEqual(3 * 1000);
  expect(account.reported).toEqual([]);
});

test("A stream stays open for 29 minutes", async () => {
  await subscribe(server.url);

  await wait(30 * 60);

  expect(server.streamRequests).toEqual([29, 29]);
  expect(account.reported).toEqual([]);
}, 60 * 1000);

test("Through a load balancer that holds the stream until it ends, new mail arrives within 90 s, without more requests", async () => {
  proxy = new HoldingProxy(server.url);
  await proxy.start();
  await subscribe(proxy.url);

  let sent = Date.now();
  server.newMail();
  await wait(5 * 60);

  expect(account.newMailAt.length).toBe(1);
  expect(account.newMailAt[0] - sent).toBeLessThanOrEqual(90 * 1000);
  expect(server.streamRequests.length).toBeLessThanOrEqual(1 + 5 * 60 / 90); // every 90 s, as before
  expect(account.reported).toEqual([]);
}, 30 * 1000);

test("Through a load balancer that holds the stream until it ends, all new mails arrive, also later ones", async () => {
  proxy = new HoldingProxy(server.url);
  await proxy.start();
  await subscribe(proxy.url);

  for (let i = 0; i < 3; i++) {
    server.newMail();
    await wait(3 * 60);
  }

  expect(account.newMailAt.length).toBe(3);
  expect(account.reported).toEqual([]);
}, 30 * 1000);

test.each(["ErrorReadEventsFailed", "ErrorInvalidSubscription", "ErrorSubscriptionNotFound"])(
  "When the server deleted our subscription with %s, e.g. because the mailbox moved to another database, we get a new one", async responseCode => {
  await subscribe(server.url);

  server.loseSubscriptions(responseCode);
  await wait(30);
  let sent = Date.now();
  server.newMail();
  await wait(5);

  expect(server.subscribeRequests).toBe(2);
  expect(account.newMailAt.length).toBe(1);
  expect(account.newMailAt[0] - sent).toBeLessThanOrEqual(3 * 1000);
  expect(account.reported).toEqual([]);
});

test("When getting a new subscription fails, e.g. while the mailbox database fails over, we try again", async () => {
  await subscribe(server.url);

  server.subscribeError = "ErrorMailboxStoreUnavailable";
  server.loseSubscriptions("ErrorReadEventsFailed");
  await wait(3 * 60);
  server.subscribeError = null;
  await wait(2 * 60);
  let sent = Date.now();
  server.newMail();
  await wait(5);

  expect(account.newMailAt.length).toBe(1);
  expect(account.newMailAt[0] - sent).toBeLessThanOrEqual(3 * 1000);
}, 30 * 1000);

test("When the server deletes every new subscription right away, we don't hammer it", async () => {
  await subscribe(server.url);

  server.streamFailure = "ErrorInvalidSubscription";
  server.loseSubscriptions("ErrorInvalidSubscription");
  await wait(5 * 60);

  expect(server.subscribeRequests).toBeGreaterThan(2); // keeps trying
  expect(server.subscribeRequests).toBeLessThanOrEqual(5 * 60 / 90 + 2);
}, 30 * 1000);
