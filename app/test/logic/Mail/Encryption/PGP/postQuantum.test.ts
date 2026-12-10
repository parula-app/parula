import "../../../../../logic/app";
import { setupTestFolder } from "../../SQL/setup";
import { appGlobal } from "../../../../../logic/app";
import { MailIdentity } from "../../../../../logic/Mail/MailIdentity";
import { findOrCreatePersonUID, type PersonUID } from "../../../../../logic/Abstract/PersonUID";
import { PGPSend } from "../../../../../logic/Mail/Encryption/PGP/PGPSend";
import { PGPPrivateKey } from "../../../../../logic/Mail/Encryption/PGP/PGPPrivateKey";
import { PGPPublicKey } from "../../../../../logic/Mail/Encryption/PGP/PGPPublicKey";
import { readAutoCryptKeys, sendAutoCryptHeader } from "../../../../../logic/Mail/Encryption/PGP/AutoCrypt";
import { importPrivateKey, importPublicKey } from "../../../../../logic/Mail/Encryption/KeyUtils";
import { TrustLevel } from "../../../../../logic/Mail/Encryption/enums";
import type { EMail } from "../../../../../logic/Mail/EMail";
import type { Folder } from "../../../../../logic/Mail/Folder";
import * as openPGP from "openpgp";
import { expect, test, describe, beforeAll } from "vitest";

let folder: Folder;
let identity: MailIdentity;
let me: PersonUID;
/** v6 key: ML-DSA-65+Ed25519, with an ML-KEM-768+X25519 subkey */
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
  key = await newV6Key("user@example.com");
  identity.encryptionPrivateKeys.add(key);
  me = findOrCreatePersonUID("user@example.com", "User");
  me.encryptionPublicKey = key.publicKey();
});

async function newV6Key(emailAddress: string): Promise<PGPPrivateKey> {
  let { privateKey } = await openPGP.generateKey({
    userIDs: [{ email: emailAddress }],
    type: "pqc",
    config: { v6Keys: true },
    format: "armored",
  });
  return await PGPPrivateKey.importPrivateKey(privateKey);
}

/** Signs the message to these recipients with this key, and encrypts it, if requested.
 * @returns the MIME source that goes to the server */
async function send(encrypt: boolean, recipients = [me], signingKey = key): Promise<string> {
  let mail = folder.newEMail();
  mail.identity = identity;
  mail.from = me;
  mail.to.addAll(recipients);
  mail.subject = "Post-quantum";
  mail.signPrivateKey = signingKey;
  mail.shouldEncrypt = encrypt;
  return (await PGPSend.encryptAndSign(mail)).sendRawMIME;
}

/** Reads the message, as the recipient would */
async function receive(mime: string): Promise<EMail> {
  let email = folder.newEMail();
  email.mime = new TextEncoder().encode(mime);
  await email.parseMIME();
  return email;
}

function armoredMessage(mime: string): string {
  return mime.match(/-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----/)[0];
}

/** The session keys in the encrypted message, one per recipient key */
async function sessionKeyPackets(mime: string) {
  let message = await openPGP.readMessage({ armoredMessage: armoredMessage(mime) });
  return message.packets.filterByTag(openPGP.enums.packet.publicKeyEncryptedSessionKey) as any as openPGP.PublicKeyEncryptedSessionKeyPacket[];
}

/** PGP/MIME, as another app sends it. RFC 3156 */
function pgpMIME(headers: string[], encrypted: string): string {
  return [
    ...headers,
    "MIME-Version: 1.0",
    `Content-Type: multipart/encrypted; protocol="application/pgp-encrypted"; boundary="b"`,
    "",
    "--b",
    "Content-Type: application/pgp-encrypted",
    "",
    "Version: 1",
    "",
    "--b",
    "Content-Type: application/octet-stream",
    "",
    encrypted,
    "--b--",
    "",
  ].join("\r\n");
}

describe("v6 post-quantum key", () => {
  test("imports from a file, with its v6 fingerprint", async () => {
    let imported = await importPublicKey(key.publicKeyArmored);
    expect(imported.fingerprint).toBe(key.fingerprint);
    expect(imported.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(imported.userIDs.contents).toEqual(["user@example.com"]);
  });

  test("signs with ML-DSA-65+Ed25519, and the recipient verifies it", async () => {
    let mime = await send(false);
    let signature = await openPGP.readSignature({ armoredSignature: mime.match(/-----BEGIN PGP SIGNATURE-----[\s\S]*?-----END PGP SIGNATURE-----/)[0] });
    expect(signature.packets[0].publicKeyAlgorithm).toBe(openPGP.enums.publicKey.mldsa65Ed25519);
    let email = await receive(mime);
    expect(email.signedPublicKeyFingerprint).toBe(key.fingerprint);
  });

  test("encrypts with ML-KEM-768+X25519, and the recipient decrypts it", async () => {
    let mime = await send(true);
    expect((await sessionKeyPackets(mime)).map(packet => packet.publicKeyAlgorithm)).toEqual([
      openPGP.enums.publicKey.mlkem768X25519, // recipient
      openPGP.enums.publicKey.mlkem768X25519, // ourselves
    ]);
    let email = await receive(mime);
    expect(email.wasEncrypted).toBe(true);
    expect(email.subject).toBe("Post-quantum");
    expect(email.text.trim()).toBe("Hello from the future");
    expect(email.signedPublicKeyFingerprint).toBe(key.fingerprint);
  });

  test("goes to the recipient in the AutoCrypt header", async () => {
    let email = await receive(await send(false));
    let headerKey = await readAutoCryptKeys(email);
    expect(headerKey.fingerprint).toBe(key.fingerprint);
  });

  test("of a sender who is not in the addressbook: the message decrypts, and verifies with the key in the AutoCrypt header", async () => {
    let alice = await newV6Key("alice@example.com");
    let aliceIdentity = new MailIdentity(folder.account);
    aliceIdentity.emailAddress = "alice@example.com";
    let date = new Date().toUTCString();
    let encrypted = await openPGP.encrypt({
      message: await openPGP.createMessage({ text: [
        "From: Alice <alice@example.com>",
        "To: User <user@example.com>",
        "Subject: From Alice",
        `Date: ${date}`,
        "Content-Type: text/plain; charset=utf-8",
        "",
        "Hello from Alice",
        "",
      ].join("\r\n") }),
      encryptionKeys: await key.openPGPPublicKey(),
      signingKeys: await alice.openPGPPrivateKey(),
    });
    let email = await receive(pgpMIME([
      "From: Alice <alice@example.com>",
      "To: User <user@example.com>",
      `Date: ${date}`,
      sendAutoCryptHeader(aliceIdentity, alice),
    ], encrypted));
    expect(email.wasEncrypted).toBe(true);
    expect(email.subject).toBe("From Alice");
    expect(email.signedPublicKeyFingerprint).toBe(alice.fingerprint);
  });
});

describe("Encrypting to several recipients", () => {
  test("uses the post-quantum key of each recipient who has one, and the classic key of the others, and each can decrypt", async () => {
    let v6 = await newV6Key("v6@example.com");
    let v4WithPQ = await openPGP.generateKey({ // classic v4 key, plus an ML-KEM-768+X25519 subkey
      userIDs: [{ email: "v4pq@example.com" }],
      type: "ecc",
      curve: "curve25519Legacy",
      subkeys: [{}, { type: "pqc" }],
    });
    let classic = await openPGP.generateKey({
      userIDs: [{ email: "classic@example.com" }],
      type: "ecc",
      curve: "curve25519Legacy",
    });
    let v6Recipient = findOrCreatePersonUID("v6@example.com", "V6");
    v6Recipient.encryptionPublicKey = v6.publicKey();
    let v4WithPQRecipient = findOrCreatePersonUID("v4pq@example.com", "V4PQ");
    v4WithPQRecipient.encryptionPublicKey = await PGPPublicKey.importPublicKey(v4WithPQ.publicKey);
    let classicRecipient = findOrCreatePersonUID("classic@example.com", "Classic");
    classicRecipient.encryptionPublicKey = await PGPPublicKey.importPublicKey(classic.publicKey);

    let mime = await send(true, [v6Recipient, v4WithPQRecipient, classicRecipient]);

    let v4PQSubkey = (await openPGP.readKey({ armoredKey: v4WithPQ.publicKey })).subkeys
      .find(subkey => subkey.getAlgorithmInfo().algorithm == "mlkem768X25519");
    let packets = await sessionKeyPackets(mime);
    expect(packets.find(packet => packet.publicKeyID.equals(v4PQSubkey.getKeyID()))?.publicKeyAlgorithm).toBe(openPGP.enums.publicKey.mlkem768X25519);
    expect(packets.filter(packet => packet.publicKeyAlgorithm == openPGP.enums.publicKey.mlkem768X25519)).toHaveLength(3); // v6, v4 with PQ, ourselves
    expect(packets.filter(packet => packet.publicKeyAlgorithm == openPGP.enums.publicKey.ecdh)).toHaveLength(1); // classic

    for (let decryptionKey of [
      await v6.openPGPPrivateKey(),
      await openPGP.readPrivateKey({ armoredKey: v4WithPQ.privateKey }),
      await openPGP.readPrivateKey({ armoredKey: classic.privateKey }),
    ]) {
      let { data } = await openPGP.decrypt({ message: await openPGP.readMessage({ armoredMessage: armoredMessage(mime) }), decryptionKeys: decryptionKey });
      expect(data).toContain("Hello from the future");
    }
  });
});

describe("Our new key", () => {
  let newKey: PGPPrivateKey;
  beforeAll(async () => {
    newKey = await PGPPrivateKey.createNewPrivateKey({ realname: "User", emailAddress: "user@example.com" });
    identity.encryptionPrivateKeys.add(newKey);
  });

  test("is a v4 key, with a classic and an ML-KEM-768+X25519 encryption subkey", async () => {
    let publicKey = await newKey.openPGPPublicKey();
    expect(publicKey.keyPacket.version).toBe(4);
    expect(publicKey.subkeys.map(subkey => subkey.getAlgorithmInfo().algorithm)).toEqual(["ecdh", "mlkem768X25519"]);
  });

  test("gets messages encrypted to its ML-KEM-768+X25519 subkey", async () => {
    let recipient = findOrCreatePersonUID("user@example.com", "New key");
    recipient.encryptionPublicKey = newKey.publicKey();
    let mime = await send(true, [recipient]);
    let pqSubkey = (await newKey.openPGPPublicKey()).subkeys.find(subkey => subkey.getAlgorithmInfo().algorithm == "mlkem768X25519");
    expect((await sessionKeyPackets(mime)).some(packet => packet.publicKeyID.equals(pqSubkey.getKeyID()))).toBe(true);
    let { data } = await openPGP.decrypt({ message: await openPGP.readMessage({ armoredMessage: armoredMessage(mime) }), decryptionKeys: await newKey.openPGPPrivateKey() });
    expect(data).toContain("Hello from the future");
  });

  test("gets messages from apps that don't know ML-KEM-768+X25519, encrypted to its classic subkey", async () => {
    let publicKey = await newKey.openPGPPublicKey();
    let classicSubkey = publicKey.subkeys.find(subkey => subkey.getAlgorithmInfo().algorithm == "ecdh");
    let encrypted = await openPGP.encrypt({
      message: await openPGP.createMessage({ text: "From: Bob <bob@example.com>\r\nSubject: Classic\r\n\r\nHello from the past\r\n" }),
      encryptionKeys: publicKey,
      encryptionKeyIDs: [classicSubkey.getKeyID()],
    });
    let email = await receive(pgpMIME([
      "From: Bob <bob@example.com>",
      "To: User <user@example.com>",
      `Date: ${new Date().toUTCString()}`,
    ], encrypted));
    expect(email.wasEncrypted).toBe(true);
    expect(email.text.trim()).toBe("Hello from the past");
  });

  test("goes to the recipient in the AutoCrypt header with both encryption subkeys", async () => {
    let mail = folder.newEMail();
    mail.from = me;
    mail.mime = new TextEncoder().encode([
      sendAutoCryptHeader(identity, newKey),
      "From: User <user@example.com>",
      "",
      "Hello",
      "",
    ].join("\r\n"));
    let headerKey = await readAutoCryptKeys(mail);
    expect(headerKey.fingerprint).toBe(newKey.fingerprint);
    expect((await headerKey.openPGPPublicKey()).subkeys.map(subkey => subkey.getAlgorithmInfo().algorithm)).toEqual(["ecdh", "mlkem768X25519"]);
  });
});

describe("Our new key with post-quantum signatures", () => {
  let newKey: PGPPrivateKey;
  beforeAll(async () => {
    newKey = await PGPPrivateKey.createNewPrivateKey({ realname: "User", emailAddress: "user@example.com", postQuantumSignatures: true });
    identity.encryptionPrivateKeys.add(newKey);
  });

  test("is a v6 key with ML-DSA-65+Ed25519 and an ML-KEM-768+X25519 encryption subkey, for 20 years", async () => {
    let publicKey = await newKey.openPGPPublicKey();
    expect(publicKey.keyPacket.version).toBe(6);
    expect(publicKey.keyPacket.algorithm).toBe(openPGP.enums.publicKey.mldsa65Ed25519);
    expect(publicKey.subkeys.map(subkey => subkey.keyPacket.algorithm)).toEqual([openPGP.enums.publicKey.mlkem768X25519]);
    expect(newKey.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(newKey.userIDs.contents).toEqual(["user@example.com"]);
    expect(newKey.expires.getTime() - newKey.created.getTime()).toBe(20 * 365 * 24 * 3600 * 1000);
  });

  test("asks senders for v2 SEIPD and for AES-256 with OCB, as RFC 9580 and RFC 9980 say", async () => {
    let selfSignature = await (await newKey.openPGPPublicKey() as any).getPrimarySelfSignature();
    expect(selfSignature.features[0] & 0x08).toBe(0x08); // v2 SEIPD, RFC 9580 section 5.2.3.32
    expect(selfSignature.preferredSymmetricAlgorithms).toContain(openPGP.enums.symmetric.aes256);
    expect(selfSignature.preferredCipherSuites).toContainEqual([openPGP.enums.symmetric.aes256, openPGP.enums.aead.ocb]);
  });

  test("protects its secret key with its passphrase and AEAD, also in the backup file, which imports again", async () => {
    let armored = await (await newKey.privateKeyAsFile()).text();
    let secretKey = await openPGP.readPrivateKey({ armoredKey: armored });
    expect(secretKey.isDecrypted()).toBe(false);
    for (let { keyPacket } of secretKey.getKeys() as any[]) {
      expect(keyPacket.s2kUsage).toBe(253); // AEAD, RFC 9580 section 3.7.2.1
      expect(keyPacket.aead).toBe(openPGP.enums.aead.ocb);
    }
    let imported = await importPrivateKey(armored, newKey.passphrase) as PGPPrivateKey;
    expect(imported.fingerprint).toBe(newKey.fingerprint);
    let encrypted = await openPGP.encrypt({ message: await openPGP.createMessage({ text: "From the backup" }), encryptionKeys: await newKey.openPGPPublicKey() });
    let { data } = await openPGP.decrypt({ message: await openPGP.readMessage({ armoredMessage: encrypted }), decryptionKeys: await imported.openPGPPrivateKey() });
    expect(data).toBe("From the backup");
    let signed = await openPGP.sign({ message: await openPGP.createMessage({ text: "From the backup" }), signingKeys: await imported.openPGPPrivateKey() });
    let { signatures } = await openPGP.verify({ message: await openPGP.readMessage({ armoredMessage: signed }), verificationKeys: await newKey.openPGPPublicKey() });
    expect(await signatures[0].verified).toBe(true);
  });

  test("signs with ML-DSA-65+Ed25519, with the hash in micalg, and the recipient verifies it", async () => {
    let mime = await send(false, [me], newKey);
    let signature = await openPGP.readSignature({ armoredSignature: mime.match(/-----BEGIN PGP SIGNATURE-----[\s\S]*?-----END PGP SIGNATURE-----/)[0] });
    let packet = signature.packets[0];
    expect(packet.publicKeyAlgorithm).toBe(openPGP.enums.publicKey.mldsa65Ed25519);
    expect(mime).toContain(`micalg=pgp-${openPGP.enums.read(openPGP.enums.hash, packet.hashAlgorithm)};`);
    let email = await receive(mime);
    expect(email.signedPublicKeyFingerprint).toBe(newKey.fingerprint);
  });

  test("encrypts to ourselves with ML-KEM-768+X25519, and we decrypt it", async () => {
    let mime = await send(true, [me], newKey);
    let pqSubkey = (await newKey.openPGPPublicKey()).subkeys[0];
    expect((await sessionKeyPackets(mime)).some(packet => packet.publicKeyID.equals(pqSubkey.getKeyID()))).toBe(true);
    let { data } = await openPGP.decrypt({ message: await openPGP.readMessage({ armoredMessage: armoredMessage(mime) }), decryptionKeys: await newKey.openPGPPrivateKey() });
    expect(data).toContain("Hello from the future");
    let email = await receive(mime);
    expect(email.wasEncrypted).toBe(true);
    expect(email.signedPublicKeyFingerprint).toBe(newKey.fingerprint);
  });

  test("gets messages with v2 SEIPD, when the keys of all recipients ask for it, and decrypts them", async () => {
    let recipient = findOrCreatePersonUID("user@example.com", "Post-quantum key");
    recipient.encryptionPublicKey = newKey.publicKey();
    let mime = await send(true, [recipient], newKey);
    let message = await openPGP.readMessage({ armoredMessage: armoredMessage(mime) });
    expect(message.packets.filterByTag(openPGP.enums.packet.symEncryptedIntegrityProtectedData).map((packet: any) => packet.version)).toEqual([2]);
    let email = await receive(mime);
    expect(email.wasEncrypted).toBe(true);
    expect(email.text.trim()).toBe("Hello from the future");
  });

  test("goes to the recipient in the AutoCrypt header", async () => {
    let email = await receive(await send(false, [me], newKey));
    let headerKey = await readAutoCryptKeys(email);
    expect(headerKey.fingerprint).toBe(newKey.fingerprint);
    expect((await headerKey.openPGPPublicKey()).subkeys.map(subkey => subkey.keyPacket.algorithm)).toEqual([openPGP.enums.publicKey.mlkem768X25519]);
  });
});

describe("Our existing classic key, after adding post-quantum encryption", () => {
  let oldKey: PGPPrivateKey;
  let fingerprint: string;
  let earlierMessage: string;
  beforeAll(async () => {
    let passphrase = crypto.randomUUID();
    let { privateKey } = await openPGP.generateKey({ // as we created keys before
      userIDs: [{ name: "User", email: "user@example.com" }],
      passphrase: passphrase,
      type: "ecc",
      curve: "curve25519Legacy",
      format: "armored",
    });
    oldKey = await PGPPrivateKey.importPrivateKey(privateKey, passphrase);
    oldKey.name = "My key";
    oldKey.trustLevel = TrustLevel.Personal;
    oldKey.encryptByDefault = true;
    oldKey.didBackup = true;
    identity.encryptionPrivateKeys.add(oldKey);
    fingerprint = oldKey.fingerprint;
    earlierMessage = await openPGP.encrypt({
      message: await openPGP.createMessage({ text: "From: Bob <bob@example.com>\r\nSubject: Earlier\r\n\r\nHello from before\r\n" }),
      encryptionKeys: await oldKey.openPGPPublicKey(),
    });
    await oldKey.addPostQuantumSubkey();
  });

  test("is the same v4 key, with an ML-KEM-768+X25519 subkey after the classic one, which the backup doesn't have", async () => {
    let publicKey = await PGPPublicKey.importPublicKey(oldKey.publicKeyArmored);
    expect(publicKey.fingerprint).toBe(fingerprint);
    expect((await publicKey.openPGPPublicKey()).keyPacket.version).toBe(4);
    expect((await publicKey.openPGPPublicKey()).subkeys.map(subkey => subkey.getAlgorithmInfo().algorithm)).toEqual(["ecdh", "mlkem768X25519"]);
    expect(oldKey.fingerprint).toBe(fingerprint);
    expect(oldKey.cipher).toBe(publicKey.cipher);
    expect(oldKey.name).toBe("My key");
    expect(oldKey.trustLevel).toBe(TrustLevel.Personal);
    expect(oldKey.encryptByDefault).toBe(true);
    expect(oldKey.useToSign).toBe(true);
    expect(oldKey.didBackup).toBe(false);
    expect(await oldKey.hasPostQuantumSubkey()).toBe(true);
  });

  test("still decrypts the mails that were encrypted to its classic subkey before", async () => {
    let email = await receive(pgpMIME([
      "From: Bob <bob@example.com>",
      "To: User <user@example.com>",
      `Date: ${new Date().toUTCString()}`,
    ], earlierMessage));
    expect(email.wasEncrypted).toBe(true);
    expect(email.text.trim()).toBe("Hello from before");
  });

  test("gets new messages from apps that know ML-KEM-768+X25519, encrypted to its ML-KEM-768+X25519 subkey", async () => {
    let recipient = findOrCreatePersonUID("user@example.com", "Existing key");
    recipient.encryptionPublicKey = oldKey.publicKey();
    let mime = await send(true, [recipient]);
    let [classicSubkey, pqSubkey] = (await oldKey.openPGPPublicKey()).subkeys;
    let packets = await sessionKeyPackets(mime);
    expect(packets.some(packet => packet.publicKeyID.equals(pqSubkey.getKeyID()))).toBe(true);
    expect(packets.some(packet => packet.publicKeyID.equals(classicSubkey.getKeyID()))).toBe(false);
    let { data } = await openPGP.decrypt({ message: await openPGP.readMessage({ armoredMessage: armoredMessage(mime) }), decryptionKeys: await oldKey.openPGPPrivateKey() });
    expect(data).toContain("Hello from the future");
  });

  test("goes to the recipient in the AutoCrypt header with both encryption subkeys", async () => {
    let mail = folder.newEMail();
    mail.from = me;
    mail.mime = new TextEncoder().encode([
      sendAutoCryptHeader(identity, oldKey),
      "From: User <user@example.com>",
      "",
      "Hello",
      "",
    ].join("\r\n"));
    let headerKey = await readAutoCryptKeys(mail);
    expect(headerKey.fingerprint).toBe(fingerprint);
    expect((await headerKey.openPGPPublicKey()).subkeys.map(subkey => subkey.getAlgorithmInfo().algorithm)).toEqual(["ecdh", "mlkem768X25519"]);
  });

  test("is saved with the secret key encrypted with its passphrase, and decrypts the earlier and new mails after loading", async () => {
    let loaded = new MailIdentity(folder.account);
    loaded.fromConfigJSON(JSON.parse(JSON.stringify(identity.toConfigJSON())));
    let loadedKey = loaded.encryptionPrivateKeys.find(key => key.fingerprint == fingerprint) as PGPPrivateKey;
    let saved = await openPGP.readPrivateKey({ armoredKey: await (await loadedKey.privateKeyAsFile()).text() });
    expect(saved.getKeys().map(key => key.keyPacket.isDecrypted())).toEqual([false, false, false]);
    await expect(openPGP.decryptKey({ privateKey: saved, passphrase: "wrong" })).rejects.toThrow();

    let recipient = findOrCreatePersonUID("user@example.com", "Existing key");
    recipient.encryptionPublicKey = oldKey.publicKey();
    let newMessage = armoredMessage(await send(true, [recipient]));
    for (let [message, text] of [[earlierMessage, "Hello from before"], [newMessage, "Hello from the future"]]) {
      let { data } = await openPGP.decrypt({ message: await openPGP.readMessage({ armoredMessage: message }), decryptionKeys: await loadedKey.openPGPPrivateKey() });
      expect(data).toContain(text);
    }
  });

  test("stays as it is, when it already has an ML-KEM-768+X25519 subkey", async () => {
    for (let pqKey of [oldKey, key]) {
      let privateKeyArmored = await (await pqKey.privateKeyAsFile()).text();
      let publicKeyArmored = pqKey.publicKeyArmored;
      let cipher = pqKey.cipher;
      await pqKey.addPostQuantumSubkey();
      expect(await (await pqKey.privateKeyAsFile()).text()).toBe(privateKeyArmored);
      expect(pqKey.publicKeyArmored).toBe(publicKeyArmored);
      expect(pqKey.cipher).toBe(cipher);
    }
  });
});

const kMIME = `From: User <user@example.com>
To: User <user@example.com>
Subject: Post-quantum
Message-ID: <pq@example.com>
Date: Tue, 14 Jul 2026 10:00:00 +0000
MIME-Version: 1.0
Content-Type: text/plain; charset=utf-8

Hello from the future
`;
