import "../../../../../logic/app";
import { setupTestFolder } from "../../SQL/setup";
import { appGlobal } from "../../../../../logic/app";
import { MailIdentity } from "../../../../../logic/Mail/MailIdentity";
import { findOrCreatePersonUID, type PersonUID } from "../../../../../logic/Abstract/PersonUID";
import { PGPSend } from "../../../../../logic/Mail/Encryption/PGP/PGPSend";
import { PGPPrivateKey } from "../../../../../logic/Mail/Encryption/PGP/PGPPrivateKey";
import type { PGPPublicKey } from "../../../../../logic/Mail/Encryption/PGP/PGPPublicKey";
import { readAutoCryptKeys } from "../../../../../logic/Mail/Encryption/PGP/AutoCrypt";
import { autoCryptV2EncryptionKeyID } from "../../../../../logic/Mail/Encryption/PGP/AutoCryptV2";
import { extractBase64FromArmorned } from "../../../../../logic/Mail/Encryption/KeyUtils";
import type { Folder } from "../../../../../logic/Mail/Folder";
import * as openPGP from "openpgp";
import { readFileSync } from "node:fs";
import { expect, test, describe, beforeAll, afterAll, vi } from "vitest";

/** Test vectors of draft-autocrypt-openpgp-v2-cert-03, Appendix C
 * <https://codeberg.org/autocrypt2/autocrypt-v2-cert/src/branch/main/test-vectors> */
function testVector(name: string): string {
  return readFileSync(new URL("./TestData/autocrypt-v2-" + name, import.meta.url), "utf-8");
}
/** Fallback subkey, and the first rotating subkey, valid from 2026-07-01T17:33:45Z to 2026-07-11T17:33:45Z */
const kInitialCert = testVector("initial.cert");
/** Also the second rotating subkey, valid from 2026-07-06T17:33:45Z to 2026-07-16T17:33:45Z */
const kNewSubkeyCert = testVector("new-subkey-added.cert");
const kFingerprint = "56c105d099da25f8522aeb3d9dcf88bce069f5a31117a2bb4f561abfabe61ca1";
const kFallback = "c52a44f77c34ab49";
const kFirstRotating = "239f6575890da2ec";
const kSecondRotating = "37c0a09d49c2c9a1";

let folder: Folder;
let identity: MailIdentity;
let me: PersonUID;
let key: PGPPrivateKey;

beforeAll(async () => {
  ({ folder } = await setupTestFolder({
    getMIMENodemailer: async () => new TextEncoder().encode(kMIME.replace(/\n/g, "\r\n")),
  }));
  identity = new MailIdentity(folder.account);
  identity.emailAddress = "user@example.com";
  identity.realname = "User";
  folder.account.identities.add(identity);
  appGlobal.emailAccounts.add(folder.account);
  let { privateKey } = await openPGP.generateKey({
    userIDs: [{ email: "user@example.com" }],
    type: "ecc",
    curve: "curve25519Legacy",
    date: new Date("2026-07-01T00:00:00Z"), // valid at the times of the test vectors
    format: "armored",
  });
  key = await PGPPrivateKey.importPrivateKey(privateKey);
  identity.encryptionPrivateKeys.add(key);
  me = findOrCreatePersonUID("user@example.com", "User");
  me.encryptionPublicKey = key.publicKey();
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterAll(() => {
  vi.useRealTimers();
});

/** Reads the certificate from the Autocrypt header of a message that we get at this time */
async function receive(cert: string, now: string, emailAddress = "alice@example.com"): Promise<PGPPublicKey> {
  vi.setSystemTime(new Date(now));
  let mail = folder.newEMail();
  mail.from = findOrCreatePersonUID(emailAddress, "Alice");
  mail.mime = new TextEncoder().encode([
    `Autocrypt: addr=${emailAddress}; prefer-encrypt=mutual; keydata=${extractBase64FromArmorned(cert)}`,
    `From: Alice <${emailAddress}>`,
    "",
    "Hello",
    "",
  ].join("\r\n"));
  return await readAutoCryptKeys(mail);
}

/** Sends an encrypted message at this time to the recipient with this key
 * @returns the IDs of the (sub)keys that the message is encrypted to */
async function encryptedTo(publicKey: PGPPublicKey, now: string): Promise<string[]> {
  vi.setSystemTime(new Date(now));
  let recipient = findOrCreatePersonUID(publicKey.userIDs.first ?? "alice@example.com", "Alice");
  recipient.encryptionPublicKey = publicKey;
  let mail = folder.newEMail();
  mail.identity = identity;
  mail.from = me;
  mail.to.add(recipient);
  mail.subject = "Autocrypt v2";
  mail.signPrivateKey = key;
  mail.shouldEncrypt = true;
  let mime = (await PGPSend.encryptAndSign(mail)).sendRawMIME;
  let message = await openPGP.readMessage({ armoredMessage: mime.match(/-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----/)[0] });
  let packets = message.packets.filterByTag(openPGP.enums.packet.publicKeyEncryptedSessionKey) as any as openPGP.PublicKeyEncryptedSessionKeyPacket[];
  return packets.map(packet => packet.publicKeyID.toHex());
}

async function subkeyIDs(publicKey: PGPPublicKey): Promise<string[]> {
  return (await publicKey.openPGPPublicKey()).subkeys.map(subkey => subkey.getKeyID().toHex());
}

describe("Autocrypt v2 certificate of the recipient", () => {
  test("is read from the Autocrypt header", async () => {
    let publicKey = await receive(kNewSubkeyCert, "2026-07-07T00:00:00Z");
    expect(publicKey.fingerprint).toBe(kFingerprint);
    expect(publicKey.cipher).toContain("ML-KEM-768");
    expect(await subkeyIDs(publicKey)).toEqual([kFallback, kFirstRotating, kSecondRotating]);
  });

  test("encrypts to the rotating subkey, not to the fallback subkey", async () => {
    let publicKey = await receive(kInitialCert, "2026-07-02T00:00:00Z");
    let subkeys = await encryptedTo(publicKey, "2026-07-02T00:00:00Z");
    expect(subkeys).toContain(kFirstRotating);
    expect(subkeys).not.toContain(kFallback);
  });

  test("encrypts to the rotating subkey that expires first, while two are valid", async () => {
    let publicKey = await receive(kNewSubkeyCert, "2026-07-07T00:00:00Z");
    let subkeys = await encryptedTo(publicKey, "2026-07-07T00:00:00Z");
    expect(subkeys).toContain(kFirstRotating);
    expect(subkeys).not.toContain(kSecondRotating); // the newest, which openpgp.js would pick
    expect(subkeys).not.toContain(kFallback);
  });

  test("encrypts to the newer rotating subkey, after the older one expired", async () => {
    let publicKey = await receive(kNewSubkeyCert, "2026-07-07T00:00:00Z");
    let subkeys = await encryptedTo(publicKey, "2026-07-12T00:00:00Z");
    expect(subkeys).toContain(kSecondRotating);
    expect(subkeys).not.toContain(kFirstRotating);
    expect(subkeys).not.toContain(kFallback);
  });

  test("encrypts to the fallback subkey, after all rotating subkeys expired", async () => {
    let publicKey = await receive(kNewSubkeyCert, "2026-07-07T00:00:00Z");
    let subkeys = await encryptedTo(publicKey, "2026-07-17T00:00:00Z");
    expect(subkeys).toContain(kFallback);
    expect(subkeys).not.toContain(kFirstRotating);
    expect(subkeys).not.toContain(kSecondRotating);
  });
});

describe("Receiving an Autocrypt v2 certificate", () => {
  test("removes the rotating subkeys that expired, and keeps the valid ones", async () => {
    let publicKey = await receive(kNewSubkeyCert, "2026-07-12T00:00:00Z");
    expect(publicKey.fingerprint).toBe(kFingerprint);
    expect(await subkeyIDs(publicKey)).toEqual([kFallback, kSecondRotating]);
    expect(await encryptedTo(publicKey, "2026-07-12T00:00:00Z")).toContain(kSecondRotating);
  });

  test("keeps the fallback subkey, after all rotating subkeys expired", async () => {
    let publicKey = await receive(kNewSubkeyCert, "2026-07-17T00:00:00Z");
    expect(await subkeyIDs(publicKey)).toEqual([kFallback]);
    expect(await encryptedTo(publicKey, "2026-07-17T00:00:00Z")).toContain(kFallback);
  });
});

describe("v6 key that is not an Autocrypt v2 certificate", () => {
  let armored: string;
  let ids: string[];
  beforeAll(async () => {
    // Like an Autocrypt v2 certificate, but created at another time, and the rotating subkeys are also for storage
    ({ publicKey: armored } = await openPGP.generateKey({
      userIDs: [{ email: "v6@example.com" }],
      type: "curve25519",
      config: { v6Keys: true },
      date: new Date("2026-07-01T00:00:00Z"),
      subkeys: [
        { type: "pqc" },
        { type: "pqc", date: new Date("2026-07-01T17:33:45Z"), keyExpirationTime: 864000 },
        { type: "pqc", date: new Date("2026-07-06T17:33:45Z"), keyExpirationTime: 864000 },
      ],
      format: "armored",
    }));
    ids = (await openPGP.readKey({ armoredKey: armored })).subkeys.map(subkey => subkey.getKeyID().toHex());
  });

  test("encrypts to the newest valid subkey, as before", async () => {
    let publicKey = await receive(armored, "2026-07-07T00:00:00Z", "v6@example.com");
    let subkeys = await encryptedTo(publicKey, "2026-07-07T00:00:00Z");
    expect(subkeys).toContain(ids[2]);
    expect(subkeys).not.toContain(ids[1]);
  });

  test("keeps its expired subkeys", async () => {
    let publicKey = await receive(armored, "2026-07-12T00:00:00Z", "v6@example.com");
    expect(await subkeyIDs(publicKey)).toEqual(ids);
  });
});

describe("Subkeys of an Autocrypt v2 certificate that fail", () => {
  test("to verify are not encrypted to", async () => {
    vi.setSystemTime(new Date("2026-07-02T00:00:00Z"));
    let certificate = await openPGP.readKey({ armoredKey: kInitialCert });
    let rotating = certificate.subkeys.find(subkey => subkey.getKeyID().toHex() == kFirstRotating);
    let binding = rotating.bindingSignatures[0];
    binding.signedHashValue = binding.signedHashValue.map(byte => byte ^ 0xff);
    expect(await autoCryptV2EncryptionKeyID(certificate)).toBeUndefined();
  });

  test("otherwise, are not ignored", async () => {
    vi.setSystemTime(new Date("2026-07-02T00:00:00Z"));
    let certificate = await openPGP.readKey({ armoredKey: kInitialCert });
    let rotating = certificate.subkeys.find(subkey => subkey.getKeyID().toHex() == kFirstRotating);
    vi.spyOn(rotating, "getKeyID").mockImplementation(() => { throw new TypeError("not a verification error"); });
    await expect(autoCryptV2EncryptionKeyID(certificate)).rejects.toThrow("not a verification error");
  });
});

const kMIME = `From: User <user@example.com>
To: Alice <alice@example.com>
Subject: Autocrypt v2
Message-ID: <ac2@example.com>
Date: Tue, 07 Jul 2026 10:00:00 +0000
MIME-Version: 1.0
Content-Type: text/plain; charset=utf-8

Hello Alice
`;
