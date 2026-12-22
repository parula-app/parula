// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import "../../../../logic/app";
import { ActiveSyncAccount } from "../../../../logic/Mail/ActiveSync/ActiveSyncAccount";
import { request2WBXML, WBXML2JSON } from "../../../../logic/Mail/ActiveSync/WBXML";
import { CreateMIME } from "../../../../logic/Mail/SMTP/CreateMIME";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import type { EMail } from "../../../../logic/Mail/EMail";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

/** The `ClientId` of each SendMail request that the server got, in order */
let clientIDs: string[] = [];
/** What the server answers, in order. When empty: an empty body, i.e. success */
let responses: ArrayBuffer[] = [];

beforeEach(() => {
  clientIDs = [];
  responses = [];
  vi.spyOn(CreateMIME, "getMIME").mockResolvedValue(new TextEncoder().encode("Subject: Hello\r\n\r\nHello\r\n"));
  vi.stubGlobal("fetch", async (url: URL, options: any) => {
    clientIDs.push(WBXML2JSON(new Uint8Array(options.body)).ClientId);
    return new Response(responses.shift() ?? null);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("ActiveSync: The ClientIds of 2 accounts share no counter or other state", async () => {
  let accountA = setupAccount();
  let accountB = setupAccount();
  // Their first calls set up the device
  await accountA.send(newMail(accountA));
  await accountB.send(newMail(accountB));

  let notOfA = storageExcept(accountA);
  await accountA.send(newMail(accountA));
  await accountA.send(newMail(accountA));
  expect(storageExcept(accountA)).toEqual(notOfA);

  let notOfB = storageExcept(accountB);
  await accountB.send(newMail(accountB));
  expect(storageExcept(accountB)).toEqual(notOfB);

  expect(clientIDs.length).toBe(5);
  expect(new Set(clientIDs).size).toBe(clientIDs.length);
  for (let clientID of clientIDs) {
    expect(clientID).toMatch(/^[0-9a-zA-Z]{1,40}$/); // MS-ASCMD 2.2.3.28
  }
});

test("ActiveSync: A retry of the same message sends the same ClientId", async () => {
  let account = setupAccount();
  responses = [await request2WBXML({ SendMail: { Status: "111" } })]; // Server error, retry later

  await account.send(newMail(account));

  expect(clientIDs.length).toBe(2);
  expect(clientIDs[1]).toBe(clientIDs[0]);
});

function setupAccount(): ActiveSyncAccount {
  let account = new ActiveSyncAccount();
  account.url = "https://exchange.example.com/Microsoft-Server-ActiveSync";
  account.emailAddress = account.username = account.id + "@example.com";
  account.password = "test";
  account.authMethod = AuthMethod.Password;
  account.protocolVersion = "16.1";
  return account;
}

function newMail(account: ActiveSyncAccount): EMail {
  let mail = account.newFolder().newEMail();
  mail.subject = "Hello";
  return mail;
}

/** All stored settings, except the account's own */
function storageExcept(account: ActiveSyncAccount): Record<string, string> {
  let entries: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    let key = localStorage.key(i);
    if (!key.startsWith(`mail.${account.id}.`)) {
      entries[key] = localStorage.getItem(key);
    }
  }
  return entries;
}
