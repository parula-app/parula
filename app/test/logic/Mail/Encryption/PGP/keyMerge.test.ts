import "../../../../../logic/app";
import { setupTestFolder } from "../../SQL/setup";
import { appGlobal } from "../../../../../logic/app";
import { MailIdentity } from "../../../../../logic/Mail/MailIdentity";
import { findOrCreatePersonUID, type PersonUID } from "../../../../../logic/Abstract/PersonUID";
import { ContactEntry, type Person } from "../../../../../logic/Abstract/Person";
import { Addressbook } from "../../../../../logic/Contacts/Addressbook";
import { DummyAddressbookStorage } from "../../../../../logic/Contacts/SQL/DummyAddressbookStorage";
import { importAutoCryptKeys } from "../../../../../logic/Mail/Encryption/PGP/AutoCrypt";
import { extractBase64FromArmorned, getPublicKeyForPerson, importPublicKey } from "../../../../../logic/Mail/Encryption/KeyUtils";
import { PGPSend } from "../../../../../logic/Mail/Encryption/PGP/PGPSend";
import { PGPPrivateKey } from "../../../../../logic/Mail/Encryption/PGP/PGPPrivateKey";
import { PGPPublicKey } from "../../../../../logic/Mail/Encryption/PGP/PGPPublicKey";
import { TrustLevel } from "../../../../../logic/Mail/Encryption/enums";
import type { EMail } from "../../../../../logic/Mail/EMail";
import type { Folder } from "../../../../../logic/Mail/Folder";
import * as openPGP from "openpgp";
import { expect, test, beforeAll, vi } from "vitest";

let folder: Folder;
let addressbook: Addressbook;
let identity: MailIdentity;
let myKey: PGPPrivateKey;

beforeAll(async () => {
  ({ folder } = await setupTestFolder({
    getMIMENodemailer: async () => new TextEncoder().encode("From: User <user@example.com>\r\nSubject: Hello\r\n\r\nHello\r\n"),
  }));
  addressbook = new Addressbook();
  addressbook.storage = new DummyAddressbookStorage();
  appGlobal.addressbooks.add(addressbook);
  appGlobal.collectedAddressbook = addressbook;
  identity = new MailIdentity(folder.account);
  identity.emailAddress = "user@example.com";
  identity.realname = "User";
  folder.account.identities.add(identity);
  appGlobal.emailAccounts.add(folder.account);
  myKey = await PGPPrivateKey.createNewPrivateKey({ realname: "User", emailAddress: "user@example.com" });
  identity.encryptionPrivateKeys.add(myKey);
});

/** A classic v4 key, as its owner has it, so that he can change it */
async function newKey(emailAddress: string, date = new Date()): Promise<openPGP.PrivateKey> {
  let { privateKey } = await openPGP.generateKey({
    userIDs: [{ email: emailAddress }],
    type: "ecc",
    curve: "curve25519Legacy",
    date,
    format: "object",
  });
  return privateKey;
}

/** A contact with this key, which the user confirmed and named */
async function contactWithKey(emailAddress: string, key: openPGP.PublicKey): Promise<{ person: Person, stored: PGPPublicKey }> {
  let stored = await PGPPublicKey.importPublicKey(key.armor());
  stored.trustLevel = TrustLevel.Personal;
  stored.name = "Laptop";
  let person = addressbook.newPerson();
  person.name = emailAddress;
  person.emailAddresses.add(new ContactEntry(emailAddress));
  await person.addEncryptionPublicKey(stored);
  addressbook.persons.add(person);
  return { person, stored };
}

/** A mail that anybody could send, with `From:` and an AutoCrypt header with this key */
function mailWithAutoCryptHeader(emailAddress: string, key: openPGP.Key): EMail {
  let mail = folder.newEMail();
  mail.from = findOrCreatePersonUID(emailAddress, "Sender");
  mail.mime = new TextEncoder().encode([
    `AutoCrypt: addr=${emailAddress}; keydata=${extractBase64FromArmorned(key.armor())}`,
    `From: Sender <${emailAddress}>`,
    "To: User <user@example.com>",
    "Subject: Hello",
    "",
    "Hello",
    "",
  ].join("\r\n"));
  return mail;
}

/** Sends an encrypted message to this recipient
 * @returns whether the message is encrypted to this subkey */
async function encryptsTo(recipient: PersonUID, subkey: openPGP.Subkey): Promise<boolean> {
  let mail = folder.newEMail();
  mail.identity = identity;
  mail.from = findOrCreatePersonUID("user@example.com", "User");
  mail.to.add(recipient);
  mail.subject = "Hello";
  mail.signPrivateKey = myKey;
  mail.shouldEncrypt = true;
  let mime = (await PGPSend.encryptAndSign(mail)).sendRawMIME;
  let message = await openPGP.readMessage({ armoredMessage: mime.match(/-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----/)[0] });
  return message.getEncryptionKeyIDs().some(keyID => keyID.equals(subkey.getKeyID()));
}

function pqSubkeyOf(key: openPGP.Key): openPGP.Subkey {
  return key.subkeys.find(subkey => subkey.getAlgorithmInfo().algorithm == "mlkem768X25519");
}

test("A new ML-KEM-768+X25519 subkey in the AutoCrypt header is added to the stored key, which keeps its trust, and we encrypt to it", async () => {
  let bob = await newKey("bob@example.com");
  let { person, stored } = await contactWithKey("bob@example.com", bob.toPublic());
  let recipient = findOrCreatePersonUID("bob@example.com", "Bob");
  let withPQ = await bob.addSubkey({ type: "pqc" });
  expect(await encryptsTo(recipient, pqSubkeyOf(withPQ))).toBe(false);
  let save = vi.spyOn(person, "save");

  await importAutoCryptKeys(mailWithAutoCryptHeader("bob@example.com", withPQ.toPublic()));

  expect(person.encryptionPublicKeys.contents).toEqual([stored]);
  expect(stored.trustLevel).toBe(TrustLevel.Personal);
  expect(stored.name).toBe("Laptop");
  expect(save).toHaveBeenCalled();
  expect((await openPGP.readKey({ armoredKey: stored.publicKeyArmored })).getSubkeys(pqSubkeyOf(withPQ).getKeyID())).toHaveLength(1);
  expect(await encryptsTo(recipient, pqSubkeyOf(withPQ))).toBe(true);
});

test("A subkey that was revoked in the imported key file: we no longer encrypt to it", async () => {
  let carol = await (await newKey("carol@example.com")).addSubkey({ type: "pqc" });
  let { person, stored } = await contactWithKey("carol@example.com", carol.toPublic());
  let recipient = findOrCreatePersonUID("carol@example.com", "Carol");
  expect(await encryptsTo(recipient, pqSubkeyOf(carol))).toBe(true);
  let revoked = carol.toPublic();
  revoked.subkeys[1] = await revoked.subkeys[1].revoke(carol.keyPacket);

  expect(await person.addEncryptionPublicKey(await importPublicKey(revoked.armor()))).toBe(true);

  expect(person.encryptionPublicKeys.contents).toEqual([stored]);
  expect(await encryptsTo(recipient, pqSubkeyOf(carol))).toBe(false);
  expect(await encryptsTo(recipient, carol.subkeys[0])).toBe(true);
});

test("A revoked key in the AutoCrypt header: we no longer use the key", async () => {
  let heidi = await newKey("heidi@example.com");
  let { person, stored } = await contactWithKey("heidi@example.com", heidi.toPublic());

  await importAutoCryptKeys(mailWithAutoCryptHeader("heidi@example.com", (await heidi.revoke()).toPublic()));

  expect(stored.obsolete).toBe(true);
  expect(getPublicKeyForPerson(person)).toBeFalsy();
});

test("A subkey and a user ID that the key did not sign are ignored", async () => {
  let dave = await newKey("dave@example.com");
  let { person, stored } = await contactWithKey("dave@example.com", dave.toPublic());
  let recipient = findOrCreatePersonUID("dave@example.com", "Dave");
  let armored = stored.publicKeyArmored;
  let mallory = (await (await newKey("mallory@example.com")).addSubkey({ type: "pqc" })).toPublic();
  let forged = dave.toPublic();
  let forgedSubkey = pqSubkeyOf(mallory);
  forgedSubkey.bindingSignatures = forged.subkeys[0].bindingSignatures; // Dave's, but for another subkey
  forged.subkeys.push(forgedSubkey);
  forged.users.push(mallory.users[0]);
  let save = vi.spyOn(person, "save");

  await importAutoCryptKeys(mailWithAutoCryptHeader("dave@example.com", forged));

  expect(stored.publicKeyArmored).toBe(armored);
  expect(stored.userIDs.contents).toEqual(["dave@example.com"]);
  expect(save).not.toHaveBeenCalled();
  expect(await encryptsTo(recipient, forgedSubkey)).toBe(false);
  expect(await encryptsTo(recipient, dave.subkeys[0])).toBe(true);
});

test("A newer binding signature that does not verify doesn't replace the one of the stored subkey", async () => {
  let erin = await newKey("erin@example.com", new Date(Date.now() - 60000));
  await contactWithKey("erin@example.com", erin.toPublic());
  let recipient = findOrCreatePersonUID("erin@example.com", "Erin");
  let { publicKey: forged } = await openPGP.reformatKey({ privateKey: erin, userIDs: [{ email: "erin@example.com" }], format: "object" });
  forged.subkeys[0].bindingSignatures[0].signedHashValue[0] ^= 0xff;

  await importAutoCryptKeys(mailWithAutoCryptHeader("erin@example.com", forged));

  expect(await encryptsTo(recipient, erin.subkeys[0])).toBe(true);
});

test("A secret key in the AutoCrypt header doesn't put secret key material into the stored key", async () => {
  let frank = await newKey("frank@example.com");
  let { stored } = await contactWithKey("frank@example.com", frank.toPublic());

  await importAutoCryptKeys(mailWithAutoCryptHeader("frank@example.com", frank));

  expect((await openPGP.readKey({ armoredKey: stored.publicKeyArmored })).isPrivate()).toBe(false);
  expect((await stored.openPGPPublicKey()).isPrivate()).toBe(false);
});

test("The same key again doesn't change or save the contact", async () => {
  let grace = (await newKey("grace@example.com")).toPublic();
  await importAutoCryptKeys(mailWithAutoCryptHeader("grace@example.com", grace));
  let person = findOrCreatePersonUID("grace@example.com", "Grace").findPerson();
  let armored = person.encryptionPublicKeys.first.publicKeyArmored;
  let save = vi.spyOn(person, "save");

  await importAutoCryptKeys(mailWithAutoCryptHeader("grace@example.com", grace));

  expect(save).not.toHaveBeenCalled();
  expect(person.encryptionPublicKeys.length).toBe(1);
  expect(person.encryptionPublicKeys.first.publicKeyArmored).toBe(armored);
});
