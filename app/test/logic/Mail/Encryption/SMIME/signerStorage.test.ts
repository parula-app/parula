import "../../../../../logic/app";
import { setupTestFolder } from "../../SQL/setup";
import { appGlobal } from "../../../../../logic/app";
import { getPublicKeyByFingerprint } from "../../../../../logic/Mail/Encryption/KeyUtils";
import { publicKeyFromJSON } from "../../../../../logic/Mail/Encryption/KeyFromJSON";
import { SQLEMail } from "../../../../../logic/Mail/SQL/SQLEMail";
import { Addressbook } from "../../../../../logic/Contacts/Addressbook";
import { Person } from "../../../../../logic/Abstract/Person";
import { findOrCreatePersonUID } from "../../../../../logic/Abstract/PersonUID";
import { SMIMEPublicKey } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEPublicKey";
import { SignedData, SMIMECapabilities } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEASN1";
import { EMail } from "../../../../../logic/Mail/EMail";
import { allAccountsAccount } from "../../../../../logic/Mail/AccountsList/ShowAccounts";
import type { Folder } from "../../../../../logic/Mail/Folder";
import { kClearSigned } from "./signedMessages";
import { afterEach, expect, test, describe, vi } from "vitest";

// The browser has this, but Node does not.
globalThis.indexedDB ??= {
  cmp(a: Uint8Array, b: Uint8Array): number {
    let length = Math.min(a.length, b.length);
    for (let i = 0; i < length; i++) {
      if (a[i] != b[i]) {
        return a[i] < b[i] ? -1 : 1;
      }
    }
    return Math.sign(a.length - b.length);
  },
} as any;

/** Keeps the MIME source, as `MailDir` does on disk */
class TestMailStore {
  supportsAttachments = true;
  protected readonly mime = new Map<number, Uint8Array>();
  async save(email: EMail) {
    this.mime.set(email.dbID, email.mime);
  }
  async read(email: EMail) {
    email.mime = this.mime.get(email.dbID);
  }
  async deleteIt() {
  }
}

async function readAndSaveSignedMessage(folder: Folder, received = new Date(), mime = kClearSigned): Promise<EMail> {
  let email = folder.newEMail();
  email.received = received;
  email.mime = new TextEncoder().encode(mime.replace(/\n/g, "\r\n"));
  await email.parseMIME();
  await SQLEMail.save(email);
  return email;
}

/** The message as the reader gets it after a restart */
async function reread(email: EMail): Promise<EMail> {
  let fromDB = email.folder.newEMail();
  await SQLEMail.read(email.dbID, fromDB);
  expect(fromDB.mime).toBeFalsy();
  return fromDB;
}

describe("The key of a sender who is not in the addressbook", () => {
  test("is stored with the message, and read back on demand", async () => {
    let { folder } = await setupTestFolder({ getCACertificates: async () => [] });
    let email = await readAndSaveSignedMessage(folder);
    expect(email.signedPublicKey).toBeTruthy();

    let fromDB = await reread(email);
    expect(fromDB.signedPublicKeyFingerprint).toBe(email.signedPublicKeyFingerprint);
    expect(fromDB.signedPublicKey).toBe(null); // not parsed while merely reading
    expect(fromDB.signedPublicKeyJSON).toBeTruthy();

    let signingKey = await getPublicKeyByFingerprint(fromDB.signedPublicKeyFingerprint, fromDB);
    expect(signingKey.id).toBe(email.signedPublicKey.id);
    expect(signingKey.userIDs.contents).toEqual(["alice@example.com"]);
    expect(fromDB.signedPublicKey).toBe(signingKey); // parsed only once
  });

  test("is read from the message itself, for messages that predate this", async () => {
    let { folder } = await setupTestFolder({ getCACertificates: async () => [] });
    folder.account.contentStorage.add(new TestMailStore());
    let email = await readAndSaveSignedMessage(folder);
    await folder.account.contentStorage.first.save(email);

    let fromDB = await reread(email);
    fromDB.signedPublicKeyJSON = null; // an older message, stored without the key

    let signingKey = await getPublicKeyByFingerprint(fromDB.signedPublicKeyFingerprint, fromDB);
    expect(signingKey.id).toBe(email.signedPublicKey.id);
    // stored now, so that we do not read the message again
    expect(await reread(email)).toHaveProperty("signedPublicKeyJSON.id", signingKey.id);
  });

  test("is not duplicated, once the contact has it", async () => {
    let { folder } = await setupTestFolder({ getCACertificates: async () => [] });
    let addressbook = new Addressbook();
    appGlobal.addressbooks.add(addressbook);
    let email = await readAndSaveSignedMessage(folder);

    // As "Add to addressbook" does it
    let alice = email.from.createPerson(addressbook);
    alice.addEncryptionPublicKey(email.signedPublicKey);
    await SQLEMail.save(email);

    let fromDB = await reread(email);
    expect(fromDB.signedPublicKeyJSON).toBe(null);
    let signingKey = await getPublicKeyByFingerprint(fromDB.signedPublicKeyFingerprint, fromDB);
    expect(signingKey).toBe(alice.encryptionPublicKeys.first);
  });

  test("who signed on behalf of From: is stored as such", async () => {
    let { folder } = await setupTestFolder({ getCACertificates: async () => [] });
    let onBehalf = kClearSigned.replace("From: Alice <alice@example.com>", "From: CEO <ceo@example.com>\nSender: Alice <alice@example.com>");
    let email = await readAndSaveSignedMessage(folder, new Date(), onBehalf);

    let fromDB = await reread(email);
    expect(fromDB.signedPublicKeyFingerprint).toBe(null);
    expect(fromDB.signedOnBehalfPublicKeyFingerprint).toBe(email.signedPublicKey.fingerprint);
    let signingKey = await getPublicKeyByFingerprint(fromDB.signedOnBehalfPublicKeyFingerprint, fromDB);
    expect(signingKey.userIDs.contents).toContain("alice@example.com");
  });
});

describe("The key that the mail viewer shows", () => {
  test("is the certificate that signed the message, not the contact's other certificate for the same key", async () => {
    let { folder } = await setupTestFolder({ getCACertificates: async () => [] });
    let addressbook = new Addressbook();
    appGlobal.addressbooks.add(addressbook);
    let email = await readAndSaveSignedMessage(folder, new Date("2026-09-15T12:00:00Z"));

    // Alice's certificate in the message is valid from 2026-08-31, the contact's only from 2026-11-06
    let alice = email.from.createPerson(addressbook);
    alice.encryptionPublicKeys.replaceAll([await SMIMEPublicKey.importPublicKey(kAliceRenewedCertificate)]);
    expect(alice.encryptionPublicKeys.first.id).toBe(email.signedPublicKey.id);
    await SQLEMail.save(email);

    for (let message of [email, await reread(email)]) {
      let signingKey = await getPublicKeyByFingerprint(message.signedPublicKeyFingerprint, message) as SMIMEPublicKey;
      expect(signingKey.fingerprint).toBe(email.signedPublicKey.fingerprint);
      expect(signingKey.isValidAt(message.received)).toBe(true);
    }
  });

  test("is the certificate that signed the message, also when the contact has both certificates for the key", async () => {
    let { folder } = await setupTestFolder({ getCACertificates: async () => [] });
    let addressbook = new Addressbook();
    appGlobal.addressbooks.add(addressbook);
    let email = await readAndSaveSignedMessage(folder, new Date("2026-09-15T12:00:00Z"));

    let alice = email.from.createPerson(addressbook);
    alice.encryptionPublicKeys.replaceAll([await SMIMEPublicKey.importPublicKey(kAliceRenewedCertificate)]);
    alice.addEncryptionPublicKey(email.signedPublicKey);
    expect(alice.encryptionPublicKeys.length).toBe(2);
    await SQLEMail.save(email);

    let fromDB = await reread(email);
    expect(fromDB.signedPublicKeyJSON).toBe(null); // the contact has it
    expect(await getPublicKeyByFingerprint(fromDB.signedPublicKeyFingerprint, fromDB)).toBe(alice.encryptionPublicKeys.last);
  });
});

describe("The ciphers that the sender announced", () => {
  afterEach(() => {
    appGlobal.emailAccounts.clear();
  });

  test("are kept with his certificate, also in the message", async () => {
    let { folder } = await setupTestFolder({ getCACertificates: async () => [] });
    let signer = (await readAndSaveSignedMessage(folder)).signedPublicKey as SMIMEPublicKey;
    // OpenSSL announces no AES-GCM, and we use none of the others than AES
    expect(signer.contentCiphers).toEqual(["aes256cbc", "aes192cbc", "aes128cbc"]);
    expect(signer.contentCiphersSigned).toEqual(new Date("2026-08-31T20:20:12Z"));

    let fromJSON = publicKeyFromJSON(JSON.parse(JSON.stringify(signer.toJSON()))) as SMIMEPublicKey;
    expect(fromJSON.contentCiphers).toEqual(signer.contentCiphers);
    expect(fromJSON.contentCiphersSigned).toEqual(signer.contentCiphersSigned);
  });

  /** Alice is a contact, with her certificate of `kClearSigned`, and the ciphers that she announced in another mail */
  async function aliceAsContact(contentCiphers: string[], signed: Date | null) {
    let { folder } = await setupTestFolder({ getCACertificates: async () => [] });
    appGlobal.emailAccounts.add(folder.account);
    let key = await SMIMEPublicKey.importPublicKey(((await readAndSaveSignedMessage(folder)).signedPublicKey as SMIMEPublicKey).certificate);
    key.contentCiphers = contentCiphers;
    key.contentCiphersSigned = signed;
    let saved: Person[] = [];
    let addressbook = new Addressbook();
    addressbook.storage = { savePerson: async (person: Person) => { saved.push(person); } } as any;
    let person = new Person(addressbook);
    person.encryptionPublicKeys.add(key);
    let alice = findOrCreatePersonUID("alice@example.com", "Alice");
    alice.person = person;
    return { folder, key, person, saved, alice };
  }

  test("replace those that the contact has from an older mail, and are saved with the contact", async () => {
    let { folder, key, person, saved, alice } = await aliceAsContact(["aes256gcm"], new Date("2026-08-01T00:00:00Z"));
    expect((await readAndSaveSignedMessage(folder)).from).toBe(alice);
    expect(key.contentCiphers).toEqual(["aes256cbc", "aes192cbc", "aes128cbc"]);
    expect(saved).toContain(person);
  });

  test("are not saved from a mail that is not in my accounts, e.g. a shared or opened file", async () => {
    let { key, saved, alice } = await aliceAsContact(["aes256gcm"], new Date("2026-08-01T00:00:00Z"));
    let email = new EMail(allAccountsAccount.inbox);
    email.mime = new TextEncoder().encode(kClearSigned.replace(/\n/g, "\r\n"));
    await email.parseMIME();
    expect(email.from).toBe(alice);
    expect(email.signedPublicKey).toBeTruthy();
    expect(key.contentCiphers).toEqual(["aes256gcm"]);
    expect(saved).not.toContain(alice.person);
  });

  test("do not replace those that the contact has from a newer mail", async () => {
    let { folder, key, alice } = await aliceAsContact(["aes256gcm"], new Date("2026-10-01T00:00:00Z"));
    expect((await readAndSaveSignedMessage(folder)).from).toBe(alice);
    expect(key.contentCiphers).toEqual(["aes256gcm"]);
  });

  test("are ignored, if somebody changed them", async () => {
    let { folder, key, alice } = await aliceAsContact([], null);
    let parts = kClearSigned.split("\n\n");
    let signedData = SignedData.decodeFromBase64(parts[5].replace(/\n/g, ""));
    signedData.content.signerInfos[0].signedAttrs.find(attr => attr.attrType == "smimeCapabilities").attrValue =
      [SMIMECapabilities.encode([{ capabilityID: "aes256gcm" }])];
    parts[5] = SignedData.encodeToBase64(signedData).match(/.{1,64}/g).join("\n");
    let email = await readAndSaveSignedMessage(folder, new Date(), parts.join("\n\n"));
    expect(email.from).toBe(alice);
    expect(email.signedPublicKey).toBe(null);
    expect(key.contentCiphers).toEqual([]);
  });

  test("are ignored, if the mail was signed in the future, RFC 8551 section 2.7.1", async () => {
    let { folder } = await setupTestFolder({ getCACertificates: async () => [] });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-08-01T00:00:00Z") });
    try {
      let signer = (await readAndSaveSignedMessage(folder)).signedPublicKey as SMIMEPublicKey;
      expect(signer).toBeTruthy();
      expect(signer.contentCiphers).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

/** Alice's key from `kClearSigned`, in a second certificate from another CA:
 * `openssl x509 -in alice.pem -CA ca.pem -CAkey ca.key -set_serial 0x2a -days 3650` */
const kAliceRenewedCertificate = `
-----BEGIN CERTIFICATE-----
MIIDOzCCAiOgAwIBAgIBKjANBgkqhkiG9w0BAQsFADAdMRswGQYDVQQDDBJFeGFt
cGxlIFJlbmV3YWwgQ0EwHhcNMjYxMTA2MTQzMDEzWhcNMzYxMTAzMTQzMDEzWjAy
MQ4wDAYDVQQDDAVBbGljZTEgMB4GCSqGSIb3DQEJARYRYWxpY2VAZXhhbXBsZS5j
b20wggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDhiTP6zkvYuJdTKIFl
N/Jt55zRLvAGOjOe3dZ84lgI9O3ActyDsJekVas7GR4bjPPBK99d8Uauhw1+r2F5
0q10OePZAs2LjDIbcF1IzVICF6pULLwQOTeESbidlbYwX3DgQOvEwPpkILPCzPRY
kmtFbSGgQPdib+x9tUgGXNOHEqz7Rz64wiQfzoKw27FupuBqTCxnKkX9zYHPLMB7
2UQZXhh8nS2kFpWzz/HPXpsh+J2UAh0rdMavWzMEwYul/gJ6cBvY8akzpzuLeyPU
Nw0AAwY9gpk+CkGRiQglhyCzk5smMGtAFD7IQ7QhSYLA/rR4ZN+c3Zu8uPnXWEiN
nnEBAgMBAAGjcTBvMB0GA1UdDgQWBBT6EXd76dOKV5H1MuICbIZn9UpibjAfBgNV
HSMEGDAWgBT6EXd76dOKV5H1MuICbIZn9UpibjAPBgNVHRMBAf8EBTADAQH/MBwG
A1UdEQQVMBOBEWFsaWNlQGV4YW1wbGUuY29tMA0GCSqGSIb3DQEBCwUAA4IBAQCu
JZisqDs4r8kPPZ2mEHisRTtYWTcE98K8jN7mzTx4AMxWYRmMSf2wF4ttp9VtVu1j
j8sP3cyzsYy35WORoy3P4E5xN+g4PCUPdG1Ut1epyY90qhWl0ZdF5BchrBRqmfkw
h6trAvXTUdonoxGcOfqQCuIe8W0PFiBPtu1bQX6SLHL5aFOytqz1qRd3kPkQUvbf
oGuDEiTUmJ2bpkBJPMMVL34j6UTEmx2WTaUYt8jxqs/3Usax1j/ttdctFhgHYFPo
8Wd7rkAm12yFdIorhXD/Rf8KEgQHVl9xLkGPMycQwv6Yk0UHog6TN0sOVyYrw/UI
OzyNl5MifjijE6lj9b8w
-----END CERTIFICATE-----
`;
