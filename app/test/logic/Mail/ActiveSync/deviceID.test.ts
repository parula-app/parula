// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import "../../../../logic/app";
import { ActiveSyncAccount } from "../../../../logic/Mail/ActiveSync/ActiveSyncAccount";
import type { ActiveSyncFolder } from "../../../../logic/Mail/ActiveSync/ActiveSyncFolder";
import { ActiveSyncCalendar } from "../../../../logic/Calendar/ActiveSync/ActiveSyncCalendar";
import { ActiveSyncAddressbook } from "../../../../logic/Contacts/ActiveSync/ActiveSyncAddressbook";
import { request2WBXML, WBXML2JSON } from "../../../../logic/Mail/ActiveSync/WBXML";
import { DummyMailStorage } from "../../../../logic/Mail/Store/DummyMailStorage";
import { DummyCalendarStorage } from "../../../../logic/Calendar/SQL/DummyCalendarStorage";
import { DummyAddressbookStorage } from "../../../../logic/Contacts/SQL/DummyAddressbookStorage";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import { gLicense } from "../../../../logic/util/License";
import { SQLEvent } from "../../../../logic/Calendar/SQL/SQLEvent";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

/** The device ID that all accounts of the installation used before */
const kInstallationID = "0123456789abcdef0123456789abcdef";

/** The sync state that the server keeps for each device */
class Device {
  readonly number: number;
  folderSyncKey: string | null = null;
  /** Collection ID -> sync key */
  readonly syncKeys = new Map<string, string>();
  /** Collection IDs whose items this device got */
  readonly listed = new Set<string>();
  constructor(number: number) {
    this.number = number;
  }
}

/**
 * Each device ID is a new device, with its own sync keys, and here also with its own server IDs for the items (the worst case).
 * A sync key that the device didn't get gives the status that MS-ASCMD specifies: FolderSync 9, Sync 3.
 */
class TestServer {
  readonly folders = [
    { ServerId: "1", ParentId: "0", DisplayName: "Inbox", Type: "2" },
    { ServerId: "2", ParentId: "0", DisplayName: "Sent Items", Type: "5" },
  ];
  /** Collection ID -> its items, the same for all devices */
  readonly items: Record<string, any[]> = {
    "1": [
      { Subject: "First", DateReceived: "2026-12-01T10:00:00.000Z", From: "fred@example.com", Read: "1" },
      { Subject: "Second", DateReceived: "2026-12-02T10:00:00.000Z", From: "fred@example.com", Read: "0" },
    ],
    "2": [],
    "3": [{ Subject: "Meeting", UID: "meeting-uid" }],
    "4": [{ FirstName: "Fred", LastName: "Example", Email1Address: "fred@example.com" }],
  };
  /** Device ID -> its state */
  readonly devices = new Map<string, Device>();
  /** The device IDs of all requests, in order */
  readonly deviceIDs: string[] = [];

  async fetch(url: string, options: any): Promise<Response> {
    let params = new URL(url).searchParams;
    let command = params.get("Cmd");
    let deviceID = params.get("DeviceID");
    this.deviceIDs.push(deviceID);
    let device = this.devices.get(deviceID);
    if (!device) {
      device = new Device(this.devices.size + 1);
      this.devices.set(deviceID, device);
    }
    let request = WBXML2JSON(new Uint8Array(options.body));
    let response = this.respond(command, request, device);
    return new Response(await request2WBXML({ [command]: response }));
  }

  respond(command: string, request: any, device: Device): any {
    if (command == "FolderSync") {
      if (request.SyncKey == "0") {
        device.folderSyncKey = "folders-" + device.number;
        return { Status: "1", SyncKey: device.folderSyncKey, Changes: { Count: String(this.folders.length), Add: this.folders } };
      }
      if (request.SyncKey != device.folderSyncKey) {
        return { Status: "9" }; // Invalid sync key
      }
      return { Status: "1", SyncKey: device.folderSyncKey, Changes: { Count: "0" } };
    }
    if (command == "Sync") {
      let collection = request.Collections.Collection;
      let id = collection.CollectionId;
      if (collection.SyncKey == "0") {
        device.syncKeys.set(id, `items-${device.number}-${id}-1`);
        device.listed.delete(id);
        return { Collections: { Collection: { SyncKey: device.syncKeys.get(id), CollectionId: id, Status: "1" } } };
      }
      if (collection.SyncKey != device.syncKeys.get(id)) {
        return { Collections: { Collection: { SyncKey: "0", CollectionId: id, Status: "3" } } }; // Invalid sync key
      }
      let add = device.listed.has(id) ? [] : this.items[id].map((item, i) => ({
        ServerId: `${id}:${device.number}-${i}`,
        ApplicationData: item,
      }));
      device.listed.add(id);
      device.syncKeys.set(id, `items-${device.number}-${id}-2`);
      return { Collections: { Collection: { SyncKey: device.syncKeys.get(id), CollectionId: id, Status: "1", ...(add.length ? { Commands: { Add: add } } : {}) } } };
    }
    throw new Error("Unexpected command " + command);
  }
}

class TestActiveSyncAccount extends ActiveSyncAccount {
  readonly backgroundErrors: Error[] = [];
  addPingable() {
  }
}

let server: TestServer;

beforeEach(() => {
  localStorage.clear();
  gLicense.license = { valid: true } as any;
  server = new TestServer();
  vi.stubGlobal("fetch", (url: string, options: any) => server.fetch(url, options));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function newAccount(): TestActiveSyncAccount {
  let account = new TestActiveSyncAccount();
  account.name = "Test";
  account.url = "https://exchange.example.com/Microsoft-Server-ActiveSync";
  account.emailAddress = "test@example.com";
  account.username = "test@example.com";
  account.password = "test";
  account.authMethod = AuthMethod.Password;
  account.storage = new DummyMailStorage();
  account.setStorageItem("protocolVersion", "16.1");
  account.errorCallback = ex => account.backgroundErrors.push(ex);
  return account;
}

/** Syncs like before this change, with the device ID of the installation */
async function syncWithInstallationID(account: TestActiveSyncAccount, sync: () => Promise<void>) {
  localStorage.setItem("active_sync.device_id", kInstallationID);
  let getDeviceID = vi.spyOn(account, "getDeviceID").mockReturnValue(kInstallationID);
  await sync();
  getDeviceID.mockRestore();
}

test("Each account has its own device ID, so that the servers can't tell that both accounts belong to the same user", () => {
  let first = newAccount();
  let second = newAccount();

  let firstID = first.getDeviceID();

  expect(firstID).toBeTruthy();
  expect(second.getDeviceID()).not.toBe(firstID);
  expect(first.getDeviceID()).toBe(firstID);
});

test("An account that synced with the device ID of the installation syncs its folders again, without errors or duplicates", async () => {
  let account = newAccount();
  let inbox: ActiveSyncFolder;
  let sync = async () => {
    await account.login(false);
    await account.listFolders();
    inbox = account.findFolderById("1");
    await inbox.listMessages();
  };
  await syncWithInstallationID(account, sync);
  let oldServerIDs = inbox.messages.contents.map(email => email.serverID);
  expect(oldServerIDs.length).toBe(2);

  await sync();

  expect(server.deviceIDs.at(-1)).not.toBe(kInstallationID);
  expect(account.backgroundErrors).toEqual([]);
  expect(account.getAllFolders().contents.map(folder => folder.name).sort()).toEqual(["Inbox", "Sent Items"]);
  expect(account.findFolderById("1")).toBe(inbox);
  expect(inbox.messages.contents.map(email => email.subject).sort()).toEqual(["First", "Second"]);
  expect(inbox.messages.contents.some(email => oldServerIDs.includes(email.serverID))).toBe(false);
  expect(inbox.countUnread).toBe(1);
});

test("A calendar that synced with the device ID of the installation syncs again, without errors or duplicates", async () => {
  let account = newAccount();
  let calendar = new ActiveSyncCalendar();
  calendar.storage = new DummyCalendarStorage();
  calendar.mainAccount = account;
  calendar.serverID = "3";
  vi.spyOn(SQLEvent, "readAll").mockResolvedValue(undefined); // the events are in memory
  let sync = async () => {
    await account.login(false);
    await calendar.listEvents();
  };
  await syncWithInstallationID(account, sync);
  let oldServerIDs = calendar.events.contents.map(event => event.serverID);
  expect(oldServerIDs.length).toBe(1);

  await sync();

  expect(account.backgroundErrors).toEqual([]);
  expect(calendar.events.contents.map(event => event.title)).toEqual(["Meeting"]);
  expect(calendar.events.contents.some(event => oldServerIDs.includes(event.serverID))).toBe(false);
});

test("An address book that synced with the device ID of the installation syncs again, without errors or duplicates", async () => {
  let account = newAccount();
  let addressbook = new ActiveSyncAddressbook();
  addressbook.storage = new DummyAddressbookStorage();
  addressbook.mainAccount = account;
  addressbook.serverID = "4";
  vi.spyOn(addressbook, "readContactsFromDB").mockResolvedValue(undefined); // the contacts are in memory
  let sync = async () => {
    await account.login(false);
    await addressbook.listContacts();
  };
  await syncWithInstallationID(account, sync);
  let oldServerIDs = addressbook.persons.contents.map(person => person.serverID);
  expect(oldServerIDs.length).toBe(1);

  await sync();

  expect(account.backgroundErrors).toEqual([]);
  expect(addressbook.persons.contents.map(person => person.firstName)).toEqual(["Fred"]);
  expect(addressbook.persons.contents.some(person => oldServerIDs.includes(person.serverID))).toBe(false);
});
