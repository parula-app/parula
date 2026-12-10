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
import { getPublicKeyForPersonUID, getMyKeyByFingerprint, getMyPrivateKeys, importPrivateKey, readPrivateKeyFile } from "../../../../../logic/Mail/Encryption/KeyUtils";
import { encryptPrivateKey } from "../../../../../logic/Mail/Encryption/SMIME/PBES2";
import { Any, Attribute, BasicConstraints, Certificate, EnvelopedData, KEMRecipientInfo, KeyUsage, MLPrivateKey, Null, PrivateKeyInfo, SignedData, SMIMEEncryptionKeyPreference, SubjectAlternativeName, SubjectPublicKeyInfo, TBSCertificate } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEASN1";
import type { Folder } from "../../../../../logic/Mail/Folder";
import { base64ToUint8Array } from "../../../../../logic/util/blob";
import { kCarol } from "./certificateChains";
import { kHackathonMessages } from "./postQuantumKEMMessages";
import { describe, expect, test, beforeAll, beforeEach } from "vitest";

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
    setKeys(bob, bobRSA, bobMLKEM);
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

  test("is signed with the RSA key, also when the composer chose an ML-KEM key", async () => {
    let otherMLKEM = await mlkemKey(secondCA, "bob@example.com", "ML-KEM-768");
    setKeys(bob, otherMLKEM, bobRSA);
    let signedData = signedDataOf(await send(bob, otherMLKEM));
    expect(signedData.content.signerInfos[0].sid.value.serialNumber).toBe(bobRSA.decodedCertificate.tbsCertificate.serialNumber);
  });

  test("and encrypt is encrypted for us only to our ML-KEM key, and we read it and its signature", async () => {
    setKeys(bob, bobRSA, bobMLKEM);
    let mime = await send(bob, bobRSA, await carol());
    expect(EnvelopedData.decode(cmsOf(mime)).content.recipientInfos.map(recipientInfo => recipientInfo.type)).toEqual(["ktri", "ori"]);
    let email = await receive(mime, "bob@example.com", "Bob");
    expect(email.text).toContain("Köln");
    expect(email.signedPublicKeyFingerprint).toBe(bobRSA.fingerprint);
  });

  test("with an ML-DSA signing certificate is signed with it, names our ML-KEM certificate, and our copy goes to that", async () => {
    let dsaKey = await mldsaKey(ca, "bob@example.com");
    setKeys(bob, dsaKey, bobMLKEM);
    let signerInfo = signedDataOf(await send(bob, dsaKey)).content.signerInfos[0];
    expect(signerInfo.signatureAlgorithm.algorithm).toBe("mlDsa65");
    let preference = signerInfo.signedAttrs.find(attr => attr.attrType == "encrypKeyPref");
    expect(bobMLKEM.isRecipient(SMIMEEncryptionKeyPreference.decode(preference.attrValue[0]))).toBe(true);
    let mime = await send(bob, dsaKey, await carol());
    expect(EnvelopedData.decode(cmsOf(mime)).content.recipientInfos.map(recipientInfo => recipientInfo.type)).toEqual(["ktri", "ori"]);
    let email = await receive(mime, "bob@example.com", "Bob");
    expect(email.text).toContain("Köln");
    expect(email.signedPublicKeyFingerprint).toBe(dsaKey.fingerprint);
    expect(email.from.encryptionPublicKey.fingerprint).toBe(bobMLKEM.fingerprint);
  });

  test("with one certificate for both does not name another", async () => {
    let key = await rsaKey(ca, "bob@example.com", kDigitalSignature | kKeyEncipherment);
    setKeys(bob, key);
    let signedData = signedDataOf(await send(bob, key));
    expect(signedData.content.signerInfos[0].signedAttrs.map(attr => attr.attrType)).not.toContain("encrypKeyPref");
  });

  test("does not name our ML-KEM certificate, if it's from another CA", async () => {
    setKeys(bob, bobRSA, await mlkemKey(secondCA, "bob@example.com", "ML-KEM-768"));
    let signedData = signedDataOf(await send(bob, bobRSA));
    expect(signedData.content.signerInfos[0].signedAttrs.map(attr => attr.attrType)).not.toContain("encrypKeyPref");
    expect(signedData.content.certificates).toHaveLength(2);
  });

  test("does not name our ML-KEM certificate, if it's also for another email address", async () => {
    setKeys(bob, bobRSA, await mlkemKey(ca, "bob@example.com bob@other.example", "ML-KEM-768"));
    let signedData = signedDataOf(await send(bob, bobRSA));
    expect(signedData.content.signerInfos[0].signedAttrs.map(attr => attr.attrType)).not.toContain("encrypKeyPref");
  });

  test("is refused, if we have no key that can sign", async () => {
    setKeys(bob, bobMLKEM);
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
    setKeys(bob, bobRSA, bobMLKEM);
    findOrCreatePersonUID("alice@example.com", "Alice").encryptionPublicKey = undefined;
  });

  test("gives us her ML-KEM certificate, to which we then encrypt", async () => {
    setKeys(alice, aliceRSA, aliceMLKEM);
    let email = await receive(await send(alice, aliceRSA), "alice@example.com", "Alice");
    expect(email.signedPublicKeyFingerprint).toBe(aliceRSA.fingerprint);
    expect(getPublicKeyForPersonUID(email.from, SMIMEPublicKey)?.fingerprint).toBe(aliceMLKEM.fingerprint);
    let recipientInfos = EnvelopedData.decode(cmsOf(await send(bob, bobRSA, email.from))).content.recipientInfos;
    expect(recipientInfos.some(recipientInfo => recipientInfo.type == "ori" && aliceMLKEM.isRecipient(KEMRecipientInfo.decode(recipientInfo.value.oriValue).rid))).toBe(true);
  });

  test("that was changed does not give us her certificate", async () => {
    setKeys(alice, aliceRSA, aliceMLKEM);
    let mime = (await send(alice, aliceRSA)).replace("K=C3=B6ln", "Bonn");
    let email = await receive(mime, "alice@example.com", "Alice");
    expect(email.signedPublicKeyFingerprint).toBeFalsy();
    expect(email.from.encryptionPublicKey).toBeFalsy();
  });

  test("does not give us her encryption certificate, if it's from a CA that we don't trust, with the name of one that we trust", async () => {
    let email = await receive(await sendAnnouncing(alice, aliceRSA, await mlkemKey(await newCA("Test CA"), "alice@example.com", "ML-KEM-1024")), "alice@example.com", "Alice");
    expect(email.signedPublicKeyFingerprint).toBe(aliceRSA.fingerprint);
    expect(email.from.encryptionPublicKey.fingerprint).toBe(aliceRSA.fingerprint);
  });

  test("does not give us her encryption certificate, if it's for another email address", async () => {
    let email = await receive(await sendAnnouncing(alice, aliceRSA, await mlkemKey(ca, "mallory@example.com", "ML-KEM-1024")), "alice@example.com", "Alice");
    expect(email.signedPublicKeyFingerprint).toBe(aliceRSA.fingerprint);
    expect(email.from.encryptionPublicKey.fingerprint).toBe(aliceRSA.fingerprint);
  });

  test("does not give us her encryption certificate, if it's also for another email address", async () => {
    let email = await receive(await sendAnnouncing(alice, aliceRSA, await mlkemKey(ca, "alice@example.com mallory@example.com", "ML-KEM-1024")), "alice@example.com", "Alice");
    expect(email.signedPublicKeyFingerprint).toBe(aliceRSA.fingerprint);
    expect(email.from.encryptionPublicKey.fingerprint).toBe(aliceRSA.fingerprint);
  });

  test("does not give us her encryption certificate, if it's from another CA, also one that we trust", async () => {
    let email = await receive(await sendAnnouncing(alice, aliceRSA, await mlkemKey(secondCA, "alice@example.com", "ML-KEM-1024")), "alice@example.com", "Alice");
    expect(email.signedPublicKeyFingerprint).toBe(aliceRSA.fingerprint);
    expect(email.from.encryptionPublicKey.fingerprint).toBe(aliceRSA.fingerprint);
  });
});

describe("Our key for encryption", () => {
  test("goes to our signing key of the same email addresses and CA, in either order of import", () => {
    let identity = new MailIdentity(folder.account);
    setKeys(identity, bobMLKEM, bobRSA);
    expect(identity.encryptionPrivateKeys.contents).toEqual([bobRSA]);
    expect(bobRSA.encryptionKey).toBe(bobMLKEM);
    setKeys(identity, bobRSA, bobMLKEM);
    expect(identity.encryptionPrivateKeys.contents).toEqual([bobRSA]);
    expect(bobRSA.encryptionKey).toBe(bobMLKEM);
  });

  test("stays a key of its own, if it's from another CA", async () => {
    let identity = new MailIdentity(folder.account);
    let otherMLKEM = await mlkemKey(secondCA, "bob@example.com", "ML-KEM-768");
    setKeys(identity, bobRSA, otherMLKEM);
    expect(identity.encryptionPrivateKeys.contents).toEqual([bobRSA, otherMLKEM]);
    expect(bobRSA.encryptionKey).toBeNull();
  });

  test("as saved before, in the list on its own, goes to its signing key on load", () => {
    setKeys(bob, bobMLKEM, bobRSA);
    let config = bob.toConfigJSON();
    let identity = new MailIdentity(folder.account);
    for (let keys of [[bobMLKEM, bobRSA], [bobRSA, bobMLKEM]]) {
      bobRSA.encryptionKey = null;
      identity.fromConfigJSON({ ...config, encryptionPrivateKeys: keys.map(key => key.toPrivateJSON()) });
      expect(identity.encryptionPrivateKeys.contents.map(key => key.fingerprint)).toEqual([bobRSA.fingerprint]);
      expect((identity.encryptionPrivateKeys.first as SMIMEPrivateKey).encryptionKey?.fingerprint).toBe(bobMLKEM.fingerprint);
    }
  });

  test("is saved with its signing key, and decrypts after load", async () => {
    setKeys(bob, bobRSA, bobMLKEM);
    let mime = await send(bob, bobRSA, await carol());
    bob.fromConfigJSON(JSON.parse(JSON.stringify(bob.toConfigJSON())));
    expect(bob.encryptionPrivateKeys.contents.map(key => key.fingerprint)).toEqual([bobRSA.fingerprint]);
    expect((bob.encryptionPrivateKeys.first as SMIMEPrivateKey).encryptionKey?.fingerprint).toBe(bobMLKEM.fingerprint);
    expect((await receive(mime, "bob@example.com", "Bob")).text).toContain("Köln");
  });

  test("is found by its fingerprint", () => {
    setKeys(bob, bobRSA, bobMLKEM);
    expect(getMyKeyByFingerprint(bobMLKEM.fingerprint)).toBe(bobMLKEM);
  });

  test("that waits for its certificate stays with its signing key, also when we import another key", async () => {
    let identity = new MailIdentity(folder.account);
    setKeys(identity, bobRSA);
    // As the post-quantum guide creates them, after the certificate for signing
    let dsaKey = await mldsaKey(ca, "bob@example.com");
    let waitingKey = await SMIMEPrivateKey.createNewPrivateKey("bob@example.com", "mlKem768");
    dsaKey.encryptionKey = waitingKey;
    identity.encryptionPrivateKeys.add(dsaKey);
    bobMLKEM.addToIdentity(identity);
    expect(dsaKey.encryptionKey).toBe(waitingKey);
    expect(bobRSA.encryptionKey).toBe(bobMLKEM);
  });

  test("is deleted with its signing key", () => {
    let identity = new MailIdentity(folder.account);
    setKeys(identity, bobRSA, bobMLKEM);
    identity.encryptionPrivateKeys.remove(bobRSA);
    expect(getMyPrivateKeys(identity)).toEqual([]);
  });

  test("is exported with its signing key in one .p12 file, under the passphrase of the signing key, and pairs with it again on import", async () => {
    let signingKey = await rsaKey(ca, "bob@example.com", kDigitalSignature, "Bob's passphrase");
    setKeys(bob, signingKey, bobMLKEM);
    let mime = await send(bob, signingKey, await carol());
    let file = await signingKey.privateKeyAsFile();
    // As the import in Settings does it
    bob.encryptionPrivateKeys.clear();
    for (let fileContent of await readPrivateKeyFile(file, "Bob's passphrase")) {
      (await importPrivateKey(fileContent, "Bob's passphrase")).addToIdentity(bob);
    }
    expect(bob.encryptionPrivateKeys.contents.map(key => key.fingerprint)).toEqual([signingKey.fingerprint]);
    let encryptionKey = (bob.encryptionPrivateKeys.first as SMIMEPrivateKey).encryptionKey;
    expect(encryptionKey?.fingerprint).toBe(bobMLKEM.fingerprint);
    expect(encryptionKey.chain.contents.map(cert => cert.fingerprint)).toEqual(bobMLKEM.chain.contents.map(cert => cert.fingerprint));
    // Our copy went only to the ML-KEM key
    expect((await receive(mime, "bob@example.com", "Bob")).text).toContain("Köln");
  });

  test("after a renewal of both certificates, the new ones are together, and the old ones, too, in either order of import, and our copy goes to the new one", async () => {
    let { oldRSA, oldMLKEM } = await oldKeys();
    setKeys(bob, oldRSA, oldMLKEM);
    let oldMail = await send(bob, oldRSA, await carol());
    for (let newKeys of [[bobMLKEM, bobRSA], [bobRSA, bobMLKEM]]) {
      setKeys(bob, oldRSA, oldMLKEM, ...newKeys);
      expect(bob.encryptionPrivateKeys.contents).toEqual([oldRSA, bobRSA]);
      expect(bobRSA.encryptionKey).toBe(bobMLKEM);
      expect(oldRSA.encryptionKey).toBe(oldMLKEM);
      expect((await receive(oldMail, "bob@example.com", "Bob")).text).toContain("Köln");
    }
    let recipientInfos = EnvelopedData.decode(cmsOf(await send(bob, bobRSA, await carol()))).content.recipientInfos;
    expect(recipientInfos.some(recipientInfo => recipientInfo.type == "ori" && bobMLKEM.isRecipient(KEMRecipientInfo.decode(recipientInfo.value.oriValue).rid))).toBe(true);
  });

  test("after a renewal of only the encryption certificate, the new one is used, and the old one stays, to decrypt old mails", async () => {
    let { oldMLKEM } = await oldKeys();
    setKeys(bob, bobRSA, oldMLKEM);
    let oldMail = await send(bob, bobRSA, await carol());
    bobMLKEM.addToIdentity(bob);
    expect(bobRSA.encryptionKey).toBe(bobMLKEM);
    expect(bob.encryptionPrivateKeys.contents).toEqual([bobRSA, oldMLKEM]);
    expect((await receive(oldMail, "bob@example.com", "Bob")).text).toContain("Köln");
    let preference = signedDataOf(await send(bob, bobRSA)).content.signerInfos[0].signedAttrs.find(attr => attr.attrType == "encrypKeyPref");
    expect(bobMLKEM.isRecipient(SMIMEEncryptionKeyPreference.decode(preference.attrValue[0]))).toBe(true);
  });
});

/** Our keys of this identity, as the import adds them, one after the other */
function setKeys(identity: MailIdentity, ...keys: SMIMEPrivateKey[]) {
  identity.encryptionPrivateKeys.clear();
  for (let key of keys) {
    key.encryptionKey = null;
    key.addToIdentity(identity);
  }
}

/** Bob's RSA and ML-KEM-512 keys of a year ago */
async function oldKeys(): Promise<{ oldRSA: SMIMEPrivateKey, oldMLKEM: SMIMEPrivateKey }> {
  let oldRSA = await rsaKey(ca, "bob@example.com", kDigitalSignature);
  let oldMLKEM = await mlkemKey(ca, "bob@example.com", "ML-KEM-512");
  oldRSA.created = oldMLKEM.created = new Date(bobRSA.created.getTime() - 365 * 24 * 3600 * 1000);
  return { oldRSA, oldMLKEM };
}

/** A correspondent to whom we can encrypt */
async function carol(): Promise<PersonUID> {
  let carol = findOrCreatePersonUID("carol@example.com", "Carol");
  carol.encryptionPublicKey = await SMIMEPublicKey.importPublicKey(kCarol);
  return carol;
}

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

/** Sends as a mail client that names this certificate for encryption, also when it does not `pairsWith()` the signing certificate */
async function sendAnnouncing(identity: MailIdentity, signPrivateKey: SMIMEPrivateKey, encryptionKey: SMIMEPrivateKey): Promise<string> {
  setKeys(identity, signPrivateKey);
  signPrivateKey.encryptionKey = encryptionKey;
  let mime = await send(identity, signPrivateKey);
  expect(signedDataOf(mime).content.signerInfos[0].signedAttrs.map(attr => attr.attrType)).toContain("encrypKeyPref");
  return mime;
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

async function newRSAKey(): Promise<{ privateKey: CryptoKey, publicKey: SubjectPublicKeyInfo, pkcs8: Uint8Array<ArrayBuffer> }> {
  let { privateKey, publicKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: "SHA-256" }, true, ["sign", "verify"]);
  return {
    privateKey,
    publicKey: SubjectPublicKeyInfo.decode(new Uint8Array(await crypto.subtle.exportKey("spki", publicKey))),
    pkcs8: new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey)),
  };
}

/** A new RSA key, with a certificate from the CA, protected with the passphrase, if there is one */
async function rsaKey(ca: TestCA, emailAddress: string, keyUsage: number, passphrase?: string): Promise<SMIMEPrivateKey> {
  let { publicKey, pkcs8 } = await newRSAKey();
  let privateKey = passphrase ? await encryptPrivateKey(pkcs8, passphrase) : Any.encodePEM(pkcs8, { label: "PRIVATE KEY" });
  return await SMIMEPrivateKey.importPrivateKey(privateKey + "\n" + await leafCertificate(ca, emailAddress, publicKey, keyUsage) + "\n" + ca.certificate, passphrase);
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
