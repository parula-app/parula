import { appGlobal } from "../../../../logic/app"; // defeats circular import
import { ActiveSyncAccount } from "../../../../logic/Mail/ActiveSync/ActiveSyncAccount";
import { request2WBXML } from "../../../../logic/Mail/ActiveSync/WBXML";
import { Person } from "../../../../logic/Abstract/Person";
import { PersonUID } from "../../../../logic/Abstract/PersonUID";
import { SMIMEPublicKey } from "../../../../logic/Mail/Encryption/SMIME/SMIMEPublicKey";
import { kCertificate, trustTestCAs } from "../testCertificate";
import { addSMIMEIdentities } from "../smimeIdentities";
import { expect, test } from "vitest";

appGlobal.me ??= new Person();
trustTestCAs();

test("ActiveSync: Certificates from the GAL also after the startup failed, e.g. while the VPN was not yet up", async () => {
  let storage = new Map<string, string>();
  globalThis.localStorage ??= {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  } as any;
  let account = new ActiveSyncAccount();
  account.name = "Alice";
  account.username = "alice@example.com";
  account.password = "secret";
  account.emailAddress = account.username;
  account.url = "https://exchange.example.com/Microsoft-Server-ActiveSync";
  account.protocolVersion = "16.1";
  account.storage = { readFolderHierarchy: async () => {} } as any; // no folders saved yet
  addSMIMEIdentities(account, "alice@example.com");
  appGlobal.searchOnlyAddressbooks.clear();
  let online = false;
  globalThis.fetch = (async (url: string) => {
    if (!online) {
      throw new TypeError("Failed to fetch");
    }
    expect(new URL(url).searchParams.get("Cmd")).toBe("ResolveRecipients");
    let answer = await request2WBXML({
      ResolveRecipients: {
        Status: "1",
        Response: {
          To: "cathy@example.com",
          Status: "1",
          RecipientCount: "1",
          Recipient: {
            Type: "1",
            DisplayName: "Cathy Chen",
            EmailAddress: "cathy@example.com",
            Certificates: { Status: "1", CertificateCount: "1", Certificate: kCertificate },
          },
        },
      },
    });
    return { ok: true, status: 200, arrayBuffer: async () => answer };
  }) as any;
  // With a password, the login makes no server call,
  // so the account counts as logged in, and nothing runs the startup again.
  await expect(account.syncOnStartup()).rejects.toThrow("Failed to fetch");
  online = true;

  let recipient = new PersonUID("cathy@example.com", "Cathy Chen");
  await recipient.fetchEncryptionKeys();
  expect(recipient.encryptionPublicKey).toBeInstanceOf(SMIMEPublicKey);
});
