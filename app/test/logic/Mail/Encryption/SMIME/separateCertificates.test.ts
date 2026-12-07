import "../../../../../logic/app";
import { setupTestFolder, newTestEMail } from "../../SQL/setup";
import { appGlobal } from "../../../../../logic/app";
import { MailIdentity } from "../../../../../logic/Mail/MailIdentity";
import { findOrCreatePersonUID, type PersonUID } from "../../../../../logic/Abstract/PersonUID";
import { SMIMESend } from "../../../../../logic/Mail/Encryption/SMIME/SMIMESend";
import { SMIMEPrivateKey } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEPrivateKey";
import { SMIMEPublicKey } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEPublicKey";
import { kemPublicKey } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEKEM";
import { dsaPublicKey } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEDSA";
import { getPublicKeyForPersonUID, digitalIDs } from "../../../../../logic/Mail/Encryption/KeyUtils";
import { Any, Attribute, BasicConstraints, Certificate, EnvelopedData, KEMRecipientInfo, KeyUsage, MLPrivateKey, Null, PrivateKeyInfo, SignedData, SMIMEEncryptionKeyPreference, SubjectAlternativeName, SubjectPublicKeyInfo, TBSCertificate } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEASN1";
import type { Folder } from "../../../../../logic/Mail/Folder";
import { base64ToUint8Array } from "../../../../../logic/util/blob";
import { kCarol } from "./certificateChains";
import { kHackathonMessages } from "./postQuantumKEMMessages";
import { describe, expect, test, vi, beforeAll, beforeEach } from "vitest";

// The browser has these, but Node does not.
globalThis.window ??= globalThis as any;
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

const kDigitalSignature = 0x80;
const kKeyEncipherment = 0x20;

let folder: Folder;
let ca: TestCA;
/** Also trusted */
let secondCA: TestCA;
let bob: MailIdentity;
let bobRSA: SMIMEPrivateKey;
let bobMLKEM: SMIMEPrivateKey;

beforeAll(async () => {
  ca = await newCA("Test CA");
  secondCA = await newCA("Second CA");
  // `SMIMEPublicKey` caches the CA certificates per process,
  // so this is the same for all tests in this file.
  ({ folder } = await setupTestFolder({
    getMIMENodemailer: async (mail: any) => new TextEncoder().encode(mail.raw ?? kPlainTextMIME.replace(/\n/g, "\r\n")),
    getCACertificates: async (type: string) => type == "system" ? [ca.certificate, secondCA.certificate] : [],
  }));
  bob = new MailIdentity(folder.account);
  bob.emailAddress = "bob@example.com";
  bob.realname = "Bob";
  folder.account.identities.add(bob);
  appGlobal.emailAccounts.add(folder.account);
  bobRSA = await rsaKey(ca, "bob@example.com", kDigitalSignature);
  bobMLKEM = await mlkemKey(ca, "bob@example.com", "ML-KEM-768");
});

describe("A message that we sign, with separate certificates for signing and encryption", () => {
  test("is signed with the RSA key, and names and carries our ML-KEM certificate for encryption", async () => {
    bob.encryptionPrivateKeys.replaceAll([bobRSA, bobMLKEM]);
    let signedData = signedDataOf(await send(bob, bobRSA));
    let signerInfo = signedData.content.signerInfos[0];
    expect(signerInfo.sid.value.serialNumber).toBe(bobRSA.decodedCertificate.tbsCertificate.serialNumber);
    let preferences = signerInfo.signedAttrs.filter(attr => attr.attrType == "encrypKeyPref");
    expect(preferences).toHaveLength(1);
    expect(bobMLKEM.isRecipient(SMIMEEncryptionKeyPreference.decode(preferences[0].attrValue[0]))).toBe(true);
    expect(signedData.content.certificates.map(cert => cert.tbsCertificate.serialNumber)).toContain(bobMLKEM.decodedCertificate.tbsCertificate.serialNumber);
    // DER, X.690 section 11.6
    let encodings = signerInfo.signedAttrs.map(attr => Attribute.encode(attr));
    expect(encodings).toEqual([...encodings].sort(indexedDB.cmp));
  });

  test("is signed with the RSA key, also when the composer chose the ML-KEM key", async () => {
    bob.encryptionPrivateKeys.replaceAll([bobMLKEM, bobRSA]);
    let signedData = signedDataOf(await send(bob, bobMLKEM));
    expect(signedData.content.signerInfos[0].sid.value.serialNumber).toBe(bobRSA.decodedCertificate.tbsCertificate.serialNumber);
  });

  test("and encrypt is encrypted for us only to our ML-KEM key, and we read it and its signature", async () => {
    bob.encryptionPrivateKeys.replaceAll([bobRSA, bobMLKEM]);
    let carol = findOrCreatePersonUID("carol@example.com", "Carol");
    carol.encryptionPublicKey = await SMIMEPublicKey.importPublicKey(kCarol);
    let mime = await send(bob, bobRSA, carol);
    expect(EnvelopedData.decode(cmsOf(mime)).content.recipientInfos.map(recipientInfo => recipientInfo.type)).toEqual(["ktri", "ori"]);
    bob.encryptionPrivateKeys.replaceAll([bobMLKEM]);
    let email = await receive(mime, "bob@example.com", "Bob");
    expect(email.text).toContain("Köln");
    expect(email.signedPublicKeyFingerprint).toBe(bobRSA.fingerprint);
  });

  test("with an ML-DSA signing certificate is signed with it, names our ML-KEM certificate, and our copy goes to that", async () => {
    let dsaKey = await mldsaKey(ca, "bob@example.com");
    bob.encryptionPrivateKeys.replaceAll([dsaKey, bobMLKEM]);
    let signerInfo = signedDataOf(await send(bob, dsaKey)).content.signerInfos[0];
    expect(signerInfo.signatureAlgorithm.algorithm).toBe("mlDsa65");
    let preference = signerInfo.signedAttrs.find(attr => attr.attrType == "encrypKeyPref");
    expect(bobMLKEM.isRecipient(SMIMEEncryptionKeyPreference.decode(preference.attrValue[0]))).toBe(true);
    let carol = findOrCreatePersonUID("carol@example.com", "Carol");
    carol.encryptionPublicKey = await SMIMEPublicKey.importPublicKey(kCarol);
    let mime = await send(bob, dsaKey, carol);
    expect(EnvelopedData.decode(cmsOf(mime)).content.recipientInfos.map(recipientInfo => recipientInfo.type)).toEqual(["ktri", "ori"]);
    bob.encryptionPrivateKeys.replaceAll([bobMLKEM]);
    let email = await receive(mime, "bob@example.com", "Bob");
    expect(email.text).toContain("Köln");
    expect(email.signedPublicKeyFingerprint).toBe(dsaKey.fingerprint);
    expect(email.from.encryptionPublicKey.fingerprint).toBe(bobMLKEM.fingerprint);
  });

  test("with one certificate for both does not name another", async () => {
    let key = await rsaKey(ca, "bob@example.com", kDigitalSignature | kKeyEncipherment);
    bob.encryptionPrivateKeys.replaceAll([key]);
    let signedData = signedDataOf(await send(bob, key));
    expect(signedData.content.signerInfos[0].signedAttrs.map(attr => attr.attrType)).not.toContain("encrypKeyPref");
  });

  test("does not name our ML-KEM certificate, if it's from another CA", async () => {
    bob.encryptionPrivateKeys.replaceAll([bobRSA, await mlkemKey(secondCA, "bob@example.com", "ML-KEM-768")]);
    let signedData = signedDataOf(await send(bob, bobRSA));
    expect(signedData.content.signerInfos[0].signedAttrs.map(attr => attr.attrType)).not.toContain("encrypKeyPref");
    expect(signedData.content.certificates).toHaveLength(2);
  });

  test("does not name our ML-KEM certificate, if it's also for another email address", async () => {
    bob.encryptionPrivateKeys.replaceAll([bobRSA, await mlkemKey(ca, "bob@example.com bob@other.example", "ML-KEM-768")]);
    let signedData = signedDataOf(await send(bob, bobRSA));
    expect(signedData.content.signerInfos[0].signedAttrs.map(attr => attr.attrType)).not.toContain("encrypKeyPref");
  });

  test("is refused, if we have no key that can sign", async () => {
    bob.encryptionPrivateKeys.replaceAll([bobMLKEM]);
    await expect(send(bob, bobMLKEM)).rejects.toThrow();
  });
});

describe("A signed message from a correspondent with separate certificates for signing and encryption", () => {
  let alice: MailIdentity;
  let aliceRSA: SMIMEPrivateKey;
  let aliceMLKEM: SMIMEPrivateKey;

  beforeAll(async () => {
    // Not ours, only to write her messages
    alice = new MailIdentity(folder.account);
    alice.emailAddress = "alice@example.com";
    alice.realname = "Alice";
    aliceRSA = await rsaKey(ca, "alice@example.com", kDigitalSignature);
    aliceMLKEM = await mlkemKey(ca, "alice@example.com", "ML-KEM-1024");
  });

  beforeEach(() => {
    bob.encryptionPrivateKeys.replaceAll([bobRSA, bobMLKEM]);
    findOrCreatePersonUID("alice@example.com", "Alice").encryptionPublicKey = undefined;
  });

  test("gives us her ML-KEM certificate, to which we then encrypt", async () => {
    alice.encryptionPrivateKeys.replaceAll([aliceRSA, aliceMLKEM]);
    let email = await receive(await send(alice, aliceRSA), "alice@example.com", "Alice");
    expect(email.signedPublicKeyFingerprint).toBe(aliceRSA.fingerprint);
    expect(getPublicKeyForPersonUID(email.from, SMIMEPublicKey)?.fingerprint).toBe(aliceMLKEM.fingerprint);
    let recipientInfos = EnvelopedData.decode(cmsOf(await send(bob, bobRSA, email.from))).content.recipientInfos;
    expect(recipientInfos.some(recipientInfo => recipientInfo.type == "ori" && aliceMLKEM.isRecipient(KEMRecipientInfo.decode(recipientInfo.value.oriValue).rid))).toBe(true);
  });

  test("that was changed does not give us her certificate", async () => {
    alice.encryptionPrivateKeys.replaceAll([aliceRSA, aliceMLKEM]);
    let mime = (await send(alice, aliceRSA)).replace("K=C3=B6ln", "Bonn");
    let email = await receive(mime, "alice@example.com", "Alice");
    expect(email.signedPublicKeyFingerprint).toBeFalsy();
    expect(email.from.encryptionPublicKey).toBeFalsy();
  });

  test("does not give us her encryption certificate, if it's from a CA that we don't trust, with the name of one that we trust", async () => {
    alice.encryptionPrivateKeys.replaceAll([aliceRSA, await mlkemKey(await newCA("Test CA"), "alice@example.com", "ML-KEM-1024")]);
    let email = await receive(await sendAnnouncing(alice, aliceRSA), "alice@example.com", "Alice");
    expect(email.signedPublicKeyFingerprint).toBe(aliceRSA.fingerprint);
    expect(email.from.encryptionPublicKey.fingerprint).toBe(aliceRSA.fingerprint);
  });

  test("does not give us her encryption certificate, if it's for another email address", async () => {
    alice.encryptionPrivateKeys.replaceAll([aliceRSA, await mlkemKey(ca, "mallory@example.com", "ML-KEM-1024")]);
    let email = await receive(await sendAnnouncing(alice, aliceRSA), "alice@example.com", "Alice");
    expect(email.signedPublicKeyFingerprint).toBe(aliceRSA.fingerprint);
    expect(email.from.encryptionPublicKey.fingerprint).toBe(aliceRSA.fingerprint);
  });

  test("does not give us her encryption certificate, if it's also for another email address", async () => {
    alice.encryptionPrivateKeys.replaceAll([aliceRSA, await mlkemKey(ca, "alice@example.com mallory@example.com", "ML-KEM-1024")]);
    let email = await receive(await sendAnnouncing(alice, aliceRSA), "alice@example.com", "Alice");
    expect(email.signedPublicKeyFingerprint).toBe(aliceRSA.fingerprint);
    expect(email.from.encryptionPublicKey.fingerprint).toBe(aliceRSA.fingerprint);
  });

  test("does not give us her encryption certificate, if it's from another CA, also one that we trust", async () => {
    alice.encryptionPrivateKeys.replaceAll([aliceRSA, await mlkemKey(secondCA, "alice@example.com", "ML-KEM-1024")]);
    let email = await receive(await sendAnnouncing(alice, aliceRSA), "alice@example.com", "Alice");
    expect(email.signedPublicKeyFingerprint).toBe(aliceRSA.fingerprint);
    expect(email.from.encryptionPublicKey.fingerprint).toBe(aliceRSA.fingerprint);
  });
});

describe("Our Digital IDs", () => {
  test("have the signing and the encryption certificate of the same email addresses and CA together", () => {
    expect(digitalIDs([bobMLKEM, bobRSA])).toEqual([[bobRSA, bobMLKEM]]);
  });

  test("have an encryption certificate from another CA, and a key that waits for its certificate, alone", async () => {
    let otherMLKEM = await mlkemKey(secondCA, "bob@example.com", "ML-KEM-768");
    let requested = new SMIMEPrivateKey();
    expect(digitalIDs([bobRSA, otherMLKEM, requested])).toEqual([[bobRSA], [otherMLKEM], [requested]]);
  });

  test("after a renewal, have the new signing certificate with the new encryption certificate, and the old ones together", async () => {
    let oldRSA = await rsaKey(ca, "bob@example.com", kDigitalSignature);
    let oldMLKEM = await mlkemKey(ca, "bob@example.com", "ML-KEM-768");
    oldRSA.created = oldMLKEM.created = new Date(bobRSA.created.getTime() - 365 * 24 * 3600 * 1000);
    expect(digitalIDs([oldRSA, oldMLKEM, bobRSA, bobMLKEM])).toEqual([[oldRSA, oldMLKEM], [bobRSA, bobMLKEM]]);
    expect(bobRSA.encryptionKey([oldMLKEM, bobMLKEM])).toBe(bobMLKEM);
  });
});

/** Sends a message from this identity, signed with this key, and encrypted, if there are recipients */
async function send(identity: MailIdentity, signPrivateKey: SMIMEPrivateKey, ...recipients: PersonUID[]): Promise<string> {
  let mail = folder.newEMail();
  mail.identity = identity;
  mail.signPrivateKey = signPrivateKey;
  mail.from = findOrCreatePersonUID(identity.emailAddress, identity.realname);
  mail.to.addAll(recipients);
  mail.shouldEncrypt = recipients.length > 0;
  return (await SMIMESend.encryptAndSign(mail)).sendRawMIME;
}

/** Sends as a mail client that names our encryption certificate also when it does not `pairsWith()` the signing certificate */
async function sendAnnouncing(identity: MailIdentity, signPrivateKey: SMIMEPrivateKey): Promise<string> {
  let pairsWith = vi.spyOn(SMIMEPublicKey.prototype, "pairsWith").mockReturnValue(true);
  try {
    let mime = await send(identity, signPrivateKey);
    expect(signedDataOf(mime).content.signerInfos[0].signedAttrs.map(attr => attr.attrType)).toContain("encrypKeyPref");
    return mime;
  } finally {
    pairsWith.mockRestore();
  }
}

async function receive(mime: string, fromAddress: string, fromName: string) {
  let email = newTestEMail(folder, crypto.randomUUID() + "@example.com");
  email.from = findOrCreatePersonUID(fromAddress, fromName);
  email.received = new Date();
  email.mime = new TextEncoder().encode(mime);
  await email.parseMIME();
  return email;
}

/** The `SignedData` of a `multipart/signed` message from `SMIMESend` */
function signedDataOf(sendRawMIME: string) {
  return SignedData.decodeFromBase64(sendRawMIME.split('filename="smime.p7s"\r\n\r\n')[1].split("\r\n--")[0].replace(/\s/g, ""));
}

/** The CMS blob of an encrypted message from `SMIMESend` */
function cmsOf(sendRawMIME: string): Uint8Array {
  return base64ToUint8Array(sendRawMIME.split("\r\n\r\n")[1].replace(/\s/g, ""));
}

interface TestCA {
  privateKey: CryptoKey;
  subject: TBSCertificate["subject"];
  certificate: string;
}

async function newCA(name: string): Promise<TestCA> {
  let { privateKey, publicKey } = await newRSAKey();
  let ca = { privateKey, subject: [{ type: "CN", value: { type: "utf8str" as const, value: name } }], certificate: "" };
  ca.certificate = await issue(ca, ca.subject, publicKey, [{
    extnID: "basicConstraints",
    critical: true,
    extnValue: BasicConstraints.encode({ cA: true }),
  }]);
  return ca;
}

/** A certificate, signed by the CA */
async function issue(ca: TestCA, subject: TBSCertificate["subject"], publicKey: SubjectPublicKeyInfo, extensions: TBSCertificate["extensions"]): Promise<string> {
  let signature = { algorithm: "sha256WithRSAEncryption", parameters: Null.encode() };
  let tbsCertificate: TBSCertificate = {
    version: 2n,
    serialNumber: BigInt("0x" + crypto.randomUUID().replace(/-/g, "")),
    signature,
    issuer: ca.subject,
    validity: {
      notBefore: { type: "utctime", value: Date.now() - 24 * 3600 * 1000 },
      notAfter: { type: "utctime", value: Date.now() + 365 * 24 * 3600 * 1000 },
    },
    subject,
    publicKey,
    extensions,
  };
  let data = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", ca.privateKey, TBSCertificate.encode(tbsCertificate) as BufferSource));
  return Certificate.encodePEM({ tbsCertificate, signatureAlgorithm: signature, signatureValue: { unused: 0, data } }, { label: "CERTIFICATE" });
}

/** @param emailAddress several separated by spaces */
async function leafCertificate(ca: TestCA, emailAddress: string, publicKey: SubjectPublicKeyInfo, keyUsage: number): Promise<string> {
  return await issue(ca, [{ type: "CN", value: { type: "utf8str", value: emailAddress } }], publicKey, [{
    extnID: "subjectAlternativeName",
    extnValue: SubjectAlternativeName.encode(emailAddress.split(" ").map(value => ({ type: "rfc822Name", value }))),
  }, {
    extnID: "keyUsage",
    critical: true,
    extnValue: KeyUsage.encode({ unused: 5, data: Uint8Array.of(keyUsage) }),
  }]);
}

async function newRSAKey(): Promise<{ privateKey: CryptoKey, publicKey: SubjectPublicKeyInfo, pkcs8: Uint8Array }> {
  let { privateKey, publicKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: "SHA-256" }, true, ["sign", "verify"]);
  return {
    privateKey,
    publicKey: SubjectPublicKeyInfo.decode(new Uint8Array(await crypto.subtle.exportKey("spki", publicKey))),
    pkcs8: new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey)),
  };
}

/** A new RSA key, with a certificate from the CA */
async function rsaKey(ca: TestCA, emailAddress: string, keyUsage: number): Promise<SMIMEPrivateKey> {
  let { publicKey, pkcs8 } = await newRSAKey();
  return await SMIMEPrivateKey.importPrivateKey(Any.encodePEM(pkcs8, { label: "PRIVATE KEY" }) + "\n" + await leafCertificate(ca, emailAddress, publicKey, keyUsage) + "\n" + ca.certificate);
}

/** A new ML-DSA-65 key, with a certificate from the CA, only for signing */
async function mldsaKey(ca: TestCA, emailAddress: string): Promise<SMIMEPrivateKey> {
  let privateKeyInfo = { version: 0n, privateKeyAlgorithm: { algorithm: "mlDsa65", parameters: undefined }, privateKey: MLPrivateKey.encode({ type: "seed", value: crypto.getRandomValues(new Uint8Array(32)) }) };
  let publicKey = { algorithmIdentifier: privateKeyInfo.privateKeyAlgorithm, subjectPublicKey: { unused: 0 as const, data: dsaPublicKey(privateKeyInfo) } };
  return await SMIMEPrivateKey.importPrivateKey(Any.encodePEM(PrivateKeyInfo.encode(privateKeyInfo) as Uint8Array<ArrayBuffer>, { label: "PRIVATE KEY" }) + "\n" + await leafCertificate(ca, emailAddress, publicKey, kDigitalSignature) + "\n" + ca.certificate);
}

/** The ML-KEM key of the IETF Hackathon vector, with a certificate from the CA, only for encryption, as RFC 9935 section 5 requires */
async function mlkemKey(ca: TestCA, emailAddress: string, algorithm: string): Promise<SMIMEPrivateKey> {
  let pkcs8 = kHackathonMessages.find(vector => vector.algorithm == algorithm).key;
  let privateKeyInfo = PrivateKeyInfo.decode(base64ToUint8Array(pkcs8.replace(/\s/g, "")));
  let publicKey = { algorithmIdentifier: privateKeyInfo.privateKeyAlgorithm, subjectPublicKey: { unused: 0 as const, data: kemPublicKey(privateKeyInfo) } };
  return await SMIMEPrivateKey.importPrivateKey("-----BEGIN PRIVATE KEY-----" + pkcs8 + "-----END PRIVATE KEY-----\n" + await leafCertificate(ca, emailAddress, publicKey, kKeyEncipherment) + "\n" + ca.certificate);
}

/** As nodemailer writes the text */
const kPlainTextMIME = `From: Bob <bob@example.com>
To: Alice <alice@example.com>
Subject: Plain text
Message-ID: <plain-text@example.com>
Content-Transfer-Encoding: quoted-printable
Date: Tue, 14 Jul 2026 10:00:00 +0000
MIME-Version: 1.0
Content-Type: text/plain; charset=utf-8

Gr=C3=BC=C3=9Fe aus K=C3=B6ln!
`;
