import "../../../../../logic/app";
import { setupTestFolder } from "../../SQL/setup";
import { appGlobal } from "../../../../../logic/app";
import { MailIdentity } from "../../../../../logic/Mail/MailIdentity";
import { PGPPrivateKey } from "../../../../../logic/Mail/Encryption/PGP/PGPPrivateKey";
import type { Folder } from "../../../../../logic/Mail/Folder";
import { EMail } from "../../../../../logic/Mail/EMail";
import { allAccountsAccount } from "../../../../../logic/Mail/AccountsList/ShowAccounts";
import { expect, test, describe, beforeAll } from "vitest";

describe("Nested PGP layers", () => {
  const kHeaders = "From: Alice <alice@example.com>\r\n" +
    "To: User <user@example.com>\r\n" +
    "Subject: Nested\r\n" +
    "Date: Tue, 14 Jul 2026 10:00:00 +0000\r\n" +
    "Message-ID: <nested-pgp@example.com>\r\n" +
    "MIME-Version: 1.0\r\n";

  let folder: Folder;
  let key: PGPPrivateKey;

  beforeAll(async () => {
    ({ folder } = await setupTestFolder());
    let identity = new MailIdentity(folder.account);
    identity.emailAddress = "user@example.com";
    identity.realname = "User";
    folder.account.identities.add(identity);
    appGlobal.emailAccounts.add(folder.account);
    key = await PGPPrivateKey.createNewPrivateKey({ realname: "User", emailAddress: "user@example.com" });
    identity.encryptionPrivateKeys.add(key);
  });

  /** Encrypts the whole message to the user's public key, as PGP/MIME.
   * Anybody can do that, without any key of their own. */
  async function encrypted(mime: string): Promise<string> {
    let openPGP = await import("openpgp");
    let armored = await openPGP.encrypt({
      message: await openPGP.createMessage({ binary: new TextEncoder().encode(mime) }),
      encryptionKeys: await openPGP.readKey({ armoredKey: key.publicKeyArmored }),
      // Keeps the layers small, as an attacker would
      config: { preferredCompressionAlgorithm: openPGP.enums.compression.zlib },
    });
    return kHeaders +
      `Content-Type: multipart/encrypted; protocol="application/pgp-encrypted"; boundary="pgp"\r\n\r\n` +
      "--pgp\r\n" +
      "Content-Type: application/pgp-encrypted\r\n\r\n" +
      "Version: 1\r\n\r\n" +
      "--pgp\r\n" +
      `Content-Type: application/octet-stream; name="encrypted.asc"\r\n\r\n` +
      armored.replace(/\r?\n/g, "\r\n") + "\r\n" +
      "--pgp--\r\n";
  }

  async function read(layers: number): Promise<{ text: string, errors: Error[] }> {
    let errors: Error[] = [];
    folder.account.errorCallback = (ex) => errors.push(ex);
    let email = folder.newEMail();
    email.mime = await encryptedLayers(layers);
    await email.parseMIME();
    return { text: email.text?.trim(), errors };
  }

  async function encryptedLayers(layers: number): Promise<Uint8Array> {
    let mime = kHeaders + "Content-Type: text/plain\r\n\r\nHello\r\n";
    for (let i = 0; i < layers; i++) {
      mime = await encrypted(mime);
    }
    return new TextEncoder().encode(mime);
  }

  test("A message encrypted twice is read", async () => {
    expect(await read(2)).toEqual({ text: "Hello", errors: [] });
  });

  test("A message that is not in my accounts, e.g. an opened file, is decrypted, without saving and without error", async () => {
    let errors: Error[] = [];
    let errorCallback = allAccountsAccount.errorCallback;
    allAccountsAccount.errorCallback = (ex) => errors.push(ex);
    try {
      let email = new EMail(allAccountsAccount.inbox);
      email.mime = await encryptedLayers(1);
      await email.parseMIME();
      expect(email.text?.trim()).toBe("Hello");
      expect(errors).toEqual([]);
    } finally {
      allAccountsAccount.errorCallback = errorCallback;
    }
  });

  test("Endless layers are not unwrapped, and that is reported", async () => {
    let { errors } = await read(25);
    expect(errors.length).toBeGreaterThan(0);
  });

  test("Opening a message with endless layers shows the error instead of an empty body", async () => {
    let mime = await encryptedLayers(25);
    let email = folder.newEMail();
    email.download = async () => { // as the protocols do
      email.mime = mime;
      await email.parseMIME();
    };
    await email.loadBody();
    expect(email.html).toMatch(/layers/);
  });
});
