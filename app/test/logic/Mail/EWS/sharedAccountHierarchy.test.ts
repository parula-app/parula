// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { EWSAccount } from "../../../../logic/Mail/EWS/EWSAccount";
import type { EWSCalendar } from "../../../../logic/Calendar/EWS/EWSCalendar";
import type { EWSAddressbook } from "../../../../logic/Contacts/EWS/EWSAddressbook";
import { newAccountForProtocol } from "../../../../logic/Mail/AccountsList/MailAccounts";
import { newCalendarForProtocol } from "../../../../logic/Calendar/AccountsList/Calendars";
import { getAllAccounts } from "../../../../logic/Abstract/Account";
import { PersonUID } from "../../../../logic/Abstract/PersonUID";
import { gLicense } from "../../../../logic/util/License";
import { InProcessSQLiteDatabase } from "../../util/inProcessSQLite";
import { waitFor } from "../../util/waitFor";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

/* Alice logs in. Bob shares his mailbox, calendar and contacts with her.
 * Only Alice's account talks to the server, for Bob's accounts, too. */

const bob = new PersonUID("bob@example.com", "Bob");

let alice: EWSAccount;
let aliceCalendar: EWSCalendar;
/** The subscription IDs in the current stream, by user name */
let streams: Record<string, string[]>;
let unsubscribed: string[];

/** What Exchange answers. The subscription ID is the ID of the folder. */
function respond(request: any): any {
  if (request.m$GetFolder) {
    let folderID = request.m$GetFolder.m$FolderIds.t$DistinguishedFolderId;
    let element = folderID.Id == "calendar" ? "CalendarFolder" : "ContactsFolder";
    return { Folders: { [element]: { FolderId: { Id: "bob-" + folderID.Id }, DisplayName: folderID.Id } } };
  }
  if (request.m$FindFolder) {
    expect(request.m$FindFolder.m$ParentFolderIds.t$DistinguishedFolderId.t$Mailbox.t$EmailAddress).toBe(bob.emailAddress);
    return { RootFolder: { Folders: { Folder: {
      FolderId: { Id: "bob-inbox" }, ParentFolderId: { Id: "bob-root" }, DisplayName: "Inbox", DistinguishedFolderId: "inbox", FolderClass: "IPF.Note", TotalCount: "0", UnreadCount: "0",
    } } } };
  }
  if (request.m$Subscribe) {
    return { SubscriptionId: request.m$Subscribe.m$StreamingSubscriptionRequest.t$FolderIds?.t$FolderId.Id ?? "alice-all" };
  }
  if (request.m$Unsubscribe) {
    unsubscribed.push(request.m$Unsubscribe.m$SubscriptionId);
    return {};
  }
  if (request.m$SyncFolderItems) {
    return { Changes: {}, SyncState: "1", IncludesLastItemInRange: "true" };
  }
  if (request.m$FindItem) {
    return { RootFolder: { Items: {}, IncludesLastItemInRange: "true" } };
  }
  return {};
}

beforeAll(() => {
  gLicense.license = { valid: true };
  let tempDir = mkdtempSync(path.join(tmpdir(), "ews-hierarchy-test-"));
  appGlobal.remoteApp = {
    getSQLiteDatabase: (filename: string) => new InProcessSQLiteDatabase(path.join(tempDir, filename)),
    getFilesDir: () => tempDir,
  } as any;
});

beforeEach(async () => {
  streams = {};
  unsubscribed = [];
  alice = newAccountForProtocol("ews") as EWSAccount;
  alice.name = "Alice";
  alice.username = alice.emailAddress = "alice@example.com";
  alice.url = "https://exchange.example.com/EWS/Exchange.asmx";
  alice.callEWS = async request => respond(request);
  alice.callStream = async (request: any, _abort, _callback, username) => {
    streams[username] = [...request.m$GetStreamingEvents.m$SubscriptionIds.t$SubscriptionId].sort();
  };
  appGlobal.emailAccounts.add(alice);
  aliceCalendar = newCalendarForProtocol("calendar-ews") as EWSCalendar;
  aliceCalendar.initFromMainAccount(alice);
  aliceCalendar.folderID = "alice-calendar";
  aliceCalendar.useForInvitations = true;
  appGlobal.calendars.add(aliceCalendar);
  await alice.login(false);
});

afterEach(() => {
  appGlobal.emailAccounts.clear();
  appGlobal.calendars.clear();
  appGlobal.addressbooks.clear();
});

async function shareAll(): Promise<{ mailbox: EWSAccount, calendar: EWSCalendar, addressbook: EWSAddressbook }> {
  let mailbox = await alice.addSharedFolders(bob, "msgfolderroot");
  let addressbook = await alice.addSharedAddressbook(bob);
  let calendar = await alice.addSharedCalendar(bob);
  return { mailbox, calendar, addressbook };
}

test("Calendar and contacts of a shared mailbox are below that mailbox, and use our login", async () => {
  let { mailbox, calendar, addressbook } = await shareAll();

  expect(mailbox.mainAccount).toBe(alice);
  expect(calendar.mainAccount).toBe(mailbox);
  expect(addressbook.mainAccount).toBe(mailbox);
  expect(aliceCalendar.mainAccount).toBe(alice);
  for (let account of [mailbox, calendar, addressbook, aliceCalendar, alice]) {
    expect(account.loginAccount).toBe(alice);
    expect(account.isLoggedIn).toBe(true);
  }
});

test("The UI of the shared calendar learns when we log out", async () => {
  let { calendar } = await shareAll();
  let shownAsLoggedIn = true;
  calendar.subscribe(() => shownAsLoggedIn = calendar.isLoggedIn);

  await alice.logout();

  expect(shownAsLoggedIn).toBe(false);
});

test("A colleague shared only the calendar", async () => {
  let calendar = await alice.addSharedCalendar(bob);

  expect(calendar.mainAccount).toBe(alice);
  expect(calendar.isLoggedIn).toBe(true);
  expect(streams[bob.emailAddress]).toEqual(["bob-calendar"]);
  // Invitations to us do not go to the calendar of the colleague
  expect(alice.calendarsAvailable.contents).toEqual([aliceCalendar]);
});

test("The mailbox takes over the calendar that was shared before it", async () => {
  let calendar = await alice.addSharedCalendar(bob);
  let mailbox = await alice.addSharedFolders(bob, "msgfolderroot");

  expect(calendar.mainAccount).toBe(mailbox);
  expect(aliceCalendar.mainAccount).toBe(alice);
  expect(await alice.addSharedCalendar(bob)).toBe(calendar);
  expect(mailbox.calendarsAvailable.contents).toEqual([calendar]);
});

test("Deleting the shared mailbox deletes its calendar and contacts, but not ours", async () => {
  let { mailbox } = await shareAll();

  await mailbox.deleteIt();

  expect(getAllAccounts().contents).toEqual([alice, aliceCalendar]);
});

test("One stream on our connection has the notifications for the shared mailbox, calendar and contacts", async () => {
  await shareAll();
  await aliceCalendar.syncOnStartup();
  await alice.subscribeToNotifications();

  await waitFor(() => streams[bob.emailAddress]?.length == 3);
  expect(streams[bob.emailAddress]).toEqual(["bob-calendar", "bob-contacts", "bob-inbox"]);
  // Our subscription covers all our folders, so our calendar needs none
  expect(streams[alice.username]).toEqual(["alice-all"]);
});

test("The server lost the subscriptions of the shared accounts, so we subscribe them all again", async () => {
  await shareAll();
  streams = {};
  let subscribed: string[] = [];
  alice.callEWS = async (request: any) => {
    let response = respond(request);
    if (request.m$Subscribe) {
      subscribed.push(response.SubscriptionId);
    }
    return response;
  };

  await (alice as any).resubscribeNotifications(bob.emailAddress);

  expect(subscribed.sort()).toEqual(["bob-calendar", "bob-contacts", "bob-inbox"]);
  expect(streams[bob.emailAddress]).toEqual(["bob-calendar", "bob-contacts", "bob-inbox"]);
});

test("A notification syncs the shared calendar and contacts", async () => {
  let { calendar, addressbook } = await shareAll();
  let listEvents = vi.spyOn(calendar, "listEvents").mockResolvedValue();
  let listContacts = vi.spyOn(addressbook, "listContacts").mockResolvedValue();

  await alice.processNotification({ CreatedEvent: { ItemId: { Id: "event" }, ParentFolderId: { Id: "bob-calendar" } } });
  expect(listEvents).toHaveBeenCalledOnce();
  expect(listContacts).not.toHaveBeenCalled();

  await alice.processNotification({ CreatedEvent: { ItemId: { Id: "person" }, ParentFolderId: { Id: "bob-contacts" } } });
  expect(listContacts).toHaveBeenCalledOnce();
});

test("Logout ends the subscriptions of the shared accounts", async () => {
  let { mailbox, calendar, addressbook } = await shareAll();

  await alice.logout();

  expect(unsubscribed.sort()).toEqual(["bob-calendar", "bob-contacts", "bob-inbox"]);
  for (let account of [mailbox, calendar, addressbook]) {
    expect(account.subscriptionID).toBeUndefined();
  }
});

test("Deleting the shared calendar ends only its subscription", async () => {
  let { calendar } = await shareAll();

  await calendar.deleteIt();

  expect(unsubscribed).toEqual(["bob-calendar"]);
  expect(streams[bob.emailAddress]).toEqual(["bob-contacts", "bob-inbox"]);
});
