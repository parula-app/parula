// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { OWAAccount } from "../../../../logic/Mail/OWA/OWAAccount";
import { newAccountForProtocol } from "../../../../logic/Mail/AccountsList/MailAccounts";
import type { OWAFolder } from "../../../../logic/Mail/OWA/OWAFolder";
import { SpecialFolder } from "../../../../logic/Mail/Folder";
import { PersonUID } from "../../../../logic/Abstract/PersonUID";
import { Provider } from "../../../../logic/Auth/OAuth2URLs";
import { InProcessSQLiteDatabase } from "../../util/inProcessSQLite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

/* Alice logs in. Bob shares his mailbox, calendar and contacts with her. */

const bob = new PersonUID("bob@example.com", "Bob");

let alice: OWAAccount;
/** The requests that reached the server, with the mailbox that they are for */
let requests: { action: string, mailbox: string }[];

function respond(action: string, body: any): any {
  if (action == "GetFolder") {
    let id = body.FolderIds[0].Id;
    return { ResponseClass: "Success", Folders: [{ FolderId: { Id: "bob-" + id }, DisplayName: id, DistinguishedFolderId: id }] };
  }
  if (action == "FindFolder") {
    return { ResponseClass: "Success", RootFolder: { ParentFolder: { FolderId: { Id: "bob-root" } }, Folders: [{
      FolderId: { Id: "bob-inbox" }, ParentFolderId: { Id: "bob-root" }, DisplayName: "Inbox", DistinguishedFolderId: "inbox", FolderClass: "IPF.Note", TotalCount: "0", UnreadCount: "0",
    }] } };
  }
  return { ResponseClass: "Success", RootFolder: { Items: [] }, ResultSet: [] };
}

beforeAll(() => {
  let tempDir = mkdtempSync(path.join(tmpdir(), "owa-hierarchy-test-"));
  appGlobal.remoteApp = {
    OWA: {},
    getSQLiteDatabase: (filename: string) => new InProcessSQLiteDatabase(path.join(tempDir, filename)),
    getFilesDir: () => tempDir,
  } as any;
});

beforeEach(() => {
  requests = [];
  alice = newAccountForProtocol("owa") as OWAAccount;
  alice.name = "Alice";
  alice.username = alice.emailAddress = "alice@example.com";
  alice.url = "https://owa.example.com/owa/";
  alice.authorizationHeader = "Bearer alice-token";
  (alice as any).hasLoggedIn = true;
  alice.callOWAShared = async (_url: string, options: any) => {
    let action = options.headers.Action;
    requests.push({ action, mailbox: options.headers["x-owa-explicitlogonuser"] });
    return respond(action, JSON.parse(options.body).Body);
  };
  appGlobal.emailAccounts.add(alice);
});

afterEach(() => {
  vi.restoreAllMocks();
  appGlobal.emailAccounts.clear();
  appGlobal.calendars.clear();
  appGlobal.addressbooks.clear();
});

async function shareAll() {
  let mailbox = await alice.addSharedFolders(bob, "msgfolderroot");
  let addressbook = await alice.addSharedAddressbook(bob);
  let calendar = await alice.addSharedCalendar(bob);
  return { mailbox, calendar, addressbook };
}

test("OWA: Calendar and contacts of a shared mailbox are below that mailbox, and use our login", async () => {
  let { mailbox, calendar, addressbook } = await shareAll();

  expect(mailbox.mainAccount).toBe(alice);
  expect(calendar.mainAccount).toBe(mailbox);
  expect(addressbook.mainAccount).toBe(mailbox);
  for (let account of [mailbox, calendar, addressbook]) {
    expect(account.loginAccount).toBe(alice);
    expect(account.isLoggedIn).toBe(true);
  }
  expect(calendar.account.provider()).toBe(Provider.Office365); // decides how we save events
});

test("OWA: Office 365: Upload the attachments of a shared mailbox, calendar and contacts, using our login", async () => {
  let { mailbox, calendar, addressbook } = await shareAll();
  let callServer = vi.spyOn(alice, "callOWAShared").mockResolvedValue({ Attachments: [{ AttachmentId: { Id: "attachment" } }] });
  async function expectUpload(save: () => Promise<void>) {
    callServer.mockClear();
    await save();
    let uploads = callServer.mock.calls.filter(([url]) => url.endsWith("/CreateAttachmentFromLocalFile"));
    expect(uploads).toHaveLength(1);
    let headers = uploads[0][1].headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer alice-token");
    expect(headers["x-owa-explicitlogonuser"]).toBe("bob@example.com");
  }
  let file = new File(["Hello"], "hello.txt", { type: "text/plain" });

  let inbox = mailbox.getSpecialFolder(SpecialFolder.Inbox) as OWAFolder;
  let email = inbox.newEMail();
  let emailAttachment = email.newAttachment();
  emailAttachment.fromFile(file);
  email.attachments.add(emailAttachment);
  await expectUpload(() => mailbox.addAttachmentsAndSend(email, inbox, "email"));

  let event = calendar.newEvent();
  let eventAttachment = event.newAttachment();
  eventAttachment.fromFile(file);
  event.attachments.add(eventAttachment);
  await expectUpload(() => (event as any).saveAttachmentsToServer());

  let person = addressbook.newPerson();
  person.itemID = "person";
  person.picture = "data:image/png;base64,iVBORw0KGgo=";
  await expectUpload(() => (person as any).savePictureToServer());
});

test("OWA: The requests of the shared calendar and contacts go to the mailbox of the colleague", async () => {
  let { calendar, addressbook } = await shareAll();
  requests = [];

  await calendar.callOWA({ action: "FindItem", Body: {} });
  await addressbook.callOWA({ action: "FindPeople", Body: {} });

  expect(requests).toEqual([
    { action: "FindItem", mailbox: "bob@example.com" },
    { action: "FindPeople", mailbox: "bob@example.com" },
  ]);
});

test("OWA: A colleague shared only the calendar, and later the mailbox", async () => {
  let calendar = await alice.addSharedCalendar(bob);
  expect(calendar.mainAccount).toBe(alice);
  expect(calendar.isLoggedIn).toBe(true);
  requests = [];
  await calendar.callOWA({ action: "FindItem", Body: {} });
  expect(requests).toEqual([{ action: "FindItem", mailbox: "bob@example.com" }]);

  let mailbox = await alice.addSharedFolders(bob, "msgfolderroot");
  expect(calendar.mainAccount).toBe(mailbox);
  expect(await alice.addSharedCalendar(bob)).toBe(calendar);
});

test("OWA: Notifications, and what we missed while they were down, sync the shared calendar and contacts", async () => {
  let { calendar, addressbook } = await shareAll();
  let listEvents = vi.spyOn(calendar, "listEvents").mockResolvedValue();
  let listContacts = vi.spyOn(addressbook, "listContacts").mockResolvedValue();

  await alice.onNotificationMessages([[{ id: "HierarchyNotification", folderId: "bob-calendar" }]]);
  expect(listEvents).toHaveBeenCalledTimes(1);
  await alice.onNotificationMessages([[{ id: "HierarchyNotification", folderId: "bob-contacts" }]]);
  expect(listContacts).toHaveBeenCalledTimes(1);

  alice.fetchChangesMissedByNotifications();
  expect(listEvents).toHaveBeenCalledTimes(2);
  expect(listContacts).toHaveBeenCalledTimes(2);
});
