import "../../../../../logic/app";
import { setupTestFolder, newTestEMail } from "../../SQL/setup";
import { appGlobal } from "../../../../../logic/app";
import { MailIdentity } from "../../../../../logic/Mail/MailIdentity";
import { findOrCreatePersonUID } from "../../../../../logic/Abstract/PersonUID";
import { SMIMESend } from "../../../../../logic/Mail/Encryption/SMIME/SMIMESend";
import { SMIMEPrivateKey } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEPrivateKey";
import { PKCS12 } from "../../../../../logic/Mail/Encryption/SMIME/PKCS12";
import { SMIMEPublicKey, KeyStatus, verifySignature } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEPublicKey";
import { verifySignedData } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEVerify";
import { SignatureKeyAlgorithm, dsaGenerateKey, dsaPublicKey } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEDSA";
import { kemPublicKey } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEKEM";
import { Any, AuthEnvelopedData, Certificate, CertificationRequest, ECPrivateKey, KeyUsage, MLPrivateKey, Null, Oid, OctetString, PrivateKeyInfo, SignedData, SubjectAlternativeName, SubjectPublicKeyInfo, type BitString } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEASN1";
import type { Folder } from "../../../../../logic/Mail/Folder";
import type { EMail } from "../../../../../logic/Mail/EMail";
import { ArrayColl } from "svelte-collections";
import { base64ToUint8Array } from "../../../../../logic/util/blob";
import { kAlice } from "./certificateChains";
import { kHackathonMessages } from "./postQuantumKEMMessages";
import { kRFC10073Certificates, kCryptoNextMLDSA44, kCryptoNextCA, kBouncyCastleMLDSA87Ed448 } from "./postQuantumSignatures";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, test, beforeAll } from "vitest";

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

beforeAll(async () => {
  appGlobal.remoteApp = {
    getCACertificates: async (type: string) => type == "extra" ? [kCryptoNextCA] : [],
  } as any;
});

describe("Certificates signed with ML-DSA and composite ML-DSA", () => {
  test.each(kRFC10073Certificates)("RFC 10073: $algorithm", async ({ certificate }) => {
    let cert = Certificate.decode(base64ToUint8Array(certificate.replace(/\s/g, "")));
    expect(await verifySignature(cert, cert)).toBe(true);
    cert.signatureValue.data[100] ^= 1;
    expect(await verifySignature(cert, cert)).toBe(false);
  });

  test("A composite signature is invalid when only its traditional part is right", async () => {
    let cert = Certificate.decode(base64ToUint8Array(kRFC10073Certificates.find(vector => vector.algorithm == "MLDSA44-Ed25519-SHA512").certificate.replace(/\s/g, "")));
    cert.signatureValue.data[0] ^= 1; // in the ML-DSA signature
    expect(await verifySignature(cert, cert)).toBe(false);
  });
});

describe("A message signed with", () => {
  test("ML-DSA-44 by CryptoNext is valid, and its certificate chains up to an ML-DSA CA", async () => {
    let signedData = SignedData.decode(base64ToUint8Array(kCryptoNextMLDSA44.replace(/\s/g, "")), { berToDER: true });
    let signer = await verifySignedData(signedData, OctetString.decode(signedData.content.contentInfo.content), new Date("2026-12-01"));
    expect(signer).toBeTruthy();
    expect(await signer.keyStatus(new Date("2026-12-01"))).toBe(KeyStatus.Valid);
  });

  test("MLDSA87-Ed448-SHAKE256 by BouncyCastle is valid, with SHAKE256 as digest", async () => {
    let signedData = SignedData.decode(base64ToUint8Array(kBouncyCastleMLDSA87Ed448.replace(/\s/g, "")), { berToDER: true });
    let content = OctetString.decode(signedData.content.contentInfo.content);
    expect(signedData.content.signerInfos[0].digestAlgorithm.algorithm).toBe("shake256");
    expect(await verifySignedData(signedData, content, new Date("2026-12-01"))).toBeTruthy();
    content[0] ^= 1;
    expect(await verifySignedData(signedData, content, new Date("2026-12-01"))).toBeNull();
  });
});

describe("Our ML-DSA key", () => {
  let seed = crypto.getRandomValues(new Uint8Array(32));
  let { publicKey, secretKey } = ml_dsa65.keygen(seed);

  test("works in all 3 forms of RFC 9881 section 6", async () => {
    let keys = [
      await mldsaKey({ type: "seed", value: seed }),
      await mldsaKey({ type: "expandedKey", value: secretKey }),
      await mldsaKey({ type: "both", value: { seed, expandedKey: secretKey } }),
    ];
    let certificate = certificateFor({ algorithmIdentifier: { algorithm: "mlDsa65", parameters: undefined }, subjectPublicKey: { unused: 0, data: publicKey } }, "bob@example.com");
    for (let key of keys) {
      expect(key.id).toBe(keys[0].id);
      expect(await key.matches(certificate.tbsCertificate.publicKey)).toBe(true);
    }
  });

  test("can't encrypt, also when its certificate has no keyUsage", async () => {
    let certificate = certificateFor({ algorithmIdentifier: { algorithm: "mlDsa65", parameters: undefined }, subjectPublicKey: { unused: 0, data: publicKey } }, "bob@example.com");
    certificate.tbsCertificate.extensions = certificate.tbsCertificate.extensions.filter(extension => extension.extnID != "keyUsage");
    let key = await SMIMEPublicKey.importPublicKey(Certificate.encodePEM(certificate, { label: "CERTIFICATE" }));
    expect(key.usableForEncryption()).toBe(false);
  });

  test("is refused if its seed and expanded key differ", async () => {
    let expandedKey = Uint8Array.from(secretKey);
    expandedKey[100] ^= 1;
    await expect(mldsaKey({ type: "both", value: { seed, expandedKey } })).rejects.toThrow();
  });

  test("is refused if its expanded key was changed", async () => {
    let expandedKey = Uint8Array.from(secretKey);
    expandedKey[100] ^= 1;
    await expect(mldsaKey({ type: "expandedKey", value: expandedKey })).rejects.toThrow();
  });

  test("that we create is the seed of RFC 9881 section 6, and as composite with the ECDSA key without its public key, RFC 10073 section 4", () => {
    let mldsa = PrivateKeyInfo.decode(dsaGenerateKey("mlDsa65"));
    expect(mldsa.privateKeyAlgorithm).toEqual({ algorithm: "mlDsa65", parameters: undefined });
    expect(MLPrivateKey.decode(mldsa.privateKey).type).toBe("seed");
    let composite = PrivateKeyInfo.decode(dsaGenerateKey("MLDSA65-ECDSA-P256-SHA512"));
    expect(composite.privateKeyAlgorithm).toEqual({ algorithm: "MLDSA65-ECDSA-P256-SHA512", parameters: undefined });
    let ecKey = ECPrivateKey.decode(composite.privateKey.subarray(32));
    expect(ecKey.version).toBe(1n);
    expect(Oid.decode(ecKey.parameters)).toBe("secp256r1");
    expect(ecKey.publicKey).toBeUndefined();
  });

  test("finds its certificate in a .p12 file, also when the CA comes first", async () => {
    let p12 = new PKCS12("");
    p12.keys = [PrivateKeyInfo.encode({ version: 0n, privateKeyAlgorithm: { algorithm: "mlDsa65", parameters: undefined }, privateKey: MLPrivateKey.encode({ type: "seed", value: seed }) }) as Uint8Array<ArrayBuffer>];
    p12.certificates = [
      Any.decodePEM(kAlice, { label: "CERTIFICATE" }),
      Certificate.encode(certificateFor({ algorithmIdentifier: { algorithm: "mlDsa65", parameters: undefined }, subjectPublicKey: { unused: 0, data: publicKey } }, "bob@example.com")),
    ];
    let key = await SMIMEPrivateKey.importPrivateKey(await p12.toPEM());
    expect(key.userIDs.contents).toEqual(["bob@example.com"]);
  });
});

describe("A signature is refused if the algorithms don't fit", () => {
  let content = new TextEncoder().encode("Signed attributes");

  async function signed(algorithm: string): Promise<{ key: SMIMEPrivateKey, signature: Uint8Array }> {
    let key = await ourKey(algorithm);
    return { key, signature: (await key.sign(content)).signature };
  }

  test("ML-DSA-87 with a digest of less than 512 bits, RFC 9882 section 3.3", async () => {
    let { key, signature } = await signed("mlDsa87");
    expect(await key.verify(signature, content, { algorithm: "mlDsa87", parameters: undefined }, { algorithm: "sha512", parameters: undefined })).toBe(true);
    expect(await key.verify(signature, content, { algorithm: "mlDsa87", parameters: undefined }, { algorithm: "sha256", parameters: undefined })).toBe(false);
    expect(await key.verify(signature, content, { algorithm: "mlDsa87", parameters: undefined }, { algorithm: "sha512", parameters: Null.encode() })).toBe(false);
    expect(await key.verify(signature, content, { algorithm: "mlDsa87", parameters: Null.encode() }, { algorithm: "sha512", parameters: undefined })).toBe(false);
    expect(await key.verify(signature, content, { algorithm: "mlDsa65", parameters: undefined }, { algorithm: "sha512", parameters: undefined })).toBe(false);
  });

  test("Composite ML-DSA with another digest than its pre-hash, RFC 10082 section 3.4", async () => {
    let { key, signature } = await signed("MLDSA44-ECDSA-P256-SHA256");
    let algorithm = { algorithm: "MLDSA44-ECDSA-P256-SHA256", parameters: undefined };
    expect(await key.verify(signature, content, algorithm, { algorithm: "sha256", parameters: undefined })).toBe(true);
    expect(await key.verify(signature, content, algorithm, { algorithm: "sha512", parameters: undefined })).toBe(false);
  });
});

describe("A message that we sign", () => {
  let folder: Folder;
  let identity: MailIdentity;

  beforeAll(async () => {
    ({ folder } = await setupTestFolder({
      getMIMENodemailer: async (mail: any) => new TextEncoder().encode(mail.raw ?? kPlainTextMIME.replace(/\n/g, "\r\n")),
      getCACertificates: async () => [],
    }));
    identity = new MailIdentity(folder.account);
    identity.emailAddress = "bob@example.com";
    identity.realname = "Bob";
    folder.account.identities.add(identity);
    appGlobal.emailAccounts.add(folder.account);
  });

  /** Sends signed with our first key and encrypted only to ourselves, and reads it */
  async function sendToOurselves(): Promise<{ sent: string, received: EMail }> {
    let mail = folder.newEMail();
    mail.identity = identity;
    mail.from = findOrCreatePersonUID("bob@example.com", "Bob");
    mail.signPrivateKey = identity.encryptionPrivateKeys.first as SMIMEPrivateKey;
    mail.shouldEncrypt = true;
    let sent = (await SMIMESend.encryptAndSign(mail, new ArrayColl())).sendRawMIME;
    let received = newTestEMail(folder, crypto.randomUUID() + "@example.com");
    received.from = mail.from;
    received.mime = new TextEncoder().encode(sent);
    await received.parseMIME();
    return { sent, received };
  }

  test("with our ML-DSA key is encrypted to us with our ML-KEM key", async () => {
    let dsaKey = await ourKey("mlDsa65");
    let kemKey = await ourKey("mlKem768", kHackathonMessages.find(vector => vector.algorithm == "ML-KEM-768").key);
    identity.encryptionPrivateKeys.replaceAll([dsaKey, kemKey]);
    let { sent, received } = await sendToOurselves();
    expect(AuthEnvelopedData.decode(cmsOf(sent)).content.recipientInfos.map(recipientInfo => recipientInfo.type)).toEqual(["ori"]);
    expect(received.text.trim()).toBe("Grüße aus Köln!");
    expect(received.signedPublicKeyFingerprint).toBe(dsaKey.fingerprint);
  });

  test.each([["MLDSA65-ECDSA-P256-SHA512", "MLKEM768-ECDH-P256-SHA3-256"], ["mlDsa65", "mlKem768"]])("with our new %s and %s keys, after we added the certificates for their requests, is valid and encrypted to us", async (dsa, kem) => {
    let dsaKey = await SMIMEPrivateKey.createNewPrivateKey("bob@example.com", dsa);
    let kemKey = await SMIMEPrivateKey.createNewPrivateKey("bob@example.com", kem);
    identity.encryptionPrivateKeys.replaceAll([dsaKey, kemKey]);
    // The ML-KEM request needs the certificate of the ML-DSA key, which signs it. RFC 9883
    for (let [key, keyUsage] of [[dsaKey, undefined], [kemKey, kKeyEncipherment]] as const) {
      let request = CertificationRequest.decodePEM(await (await key.generateCSRFile({ CN: "Bob", E: "bob@example.com" }, identity)).text(), { label: "CERTIFICATE REQUEST" });
      await key.addCertificate(certificateFor(request.certificationRequestInfo.subjectPublicKeyInfo, "bob@example.com", keyUsage));
    }
    // As the identity stores them
    identity.encryptionPrivateKeys.replaceAll([dsaKey, kemKey].map(key => {
      let storedKey = new SMIMEPrivateKey();
      storedKey.fromPrivateJSON(key.toPrivateJSON());
      return storedKey;
    }));
    let { sent, received } = await sendToOurselves();
    expect(AuthEnvelopedData.decode(cmsOf(sent)).content.recipientInfos.map(recipientInfo => recipientInfo.type)).toEqual(["ori"]);
    expect(received.text.trim()).toBe("Grüße aus Köln!");
    expect(received.signedPublicKeyFingerprint).toBe(dsaKey.fingerprint);
  });

  test("with our ML-DSA key is encrypted to us with our RSA key", async () => {
    let { privateKey, publicKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: "SHA-256" }, true, ["sign", "verify"]);
    let certificate = certificateFor(SubjectPublicKeyInfo.decode(new Uint8Array(await crypto.subtle.exportKey("spki", publicKey))), "bob@example.com", kKeyEncipherment);
    let rsaKey = await SMIMEPrivateKey.importPrivateKey(Any.encodePEM(new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey)), { label: "PRIVATE KEY" }) + "\n" + Certificate.encodePEM(certificate, { label: "CERTIFICATE" }));
    let dsaKey = await ourKey("mlDsa65");
    identity.encryptionPrivateKeys.replaceAll([dsaKey, rsaKey]);
    let { sent, received } = await sendToOurselves();
    expect(AuthEnvelopedData.decode(cmsOf(sent)).content.recipientInfos.map(recipientInfo => recipientInfo.type)).toEqual(["ktri"]);
    expect(received.text.trim()).toBe("Grüße aus Köln!");
    expect(received.signedPublicKeyFingerprint).toBe(dsaKey.fingerprint);
  });

  test.each(Object.keys(SignatureKeyAlgorithm))("with our %s key is valid", async algorithm => {
    let key = await ourKey(algorithm);
    identity.encryptionPrivateKeys.replaceAll([key]);
    let mail = folder.newEMail();
    mail.identity = identity;
    mail.from = findOrCreatePersonUID("bob@example.com", "Bob");
    mail.to.add(findOrCreatePersonUID("alice@example.com", "Alice"));
    mail.signPrivateKey = key;
    let sent = await SMIMESend.encryptAndSign(mail);

    let received = newTestEMail(folder, crypto.randomUUID() + "@example.com");
    received.from = mail.from;
    received.mime = new TextEncoder().encode(sent.sendRawMIME);
    await received.parseMIME();
    expect(received.text.trim()).toBe("Grüße aus Köln!");
    expect(received.signedPublicKeyFingerprint).toBe(key.fingerprint);
  }, 20000);
});

/** A new key of the algorithm, with a certificate. A KEM key comes from the PKCS#8 in base64. */
async function ourKey(algorithm: string, kemKey?: string): Promise<SMIMEPrivateKey> {
  if (kemKey) {
    let privateKeyInfo = PrivateKeyInfo.decode(base64ToUint8Array(kemKey.replace(/\s/g, "")));
    let certificate = certificateFor({ algorithmIdentifier: privateKeyInfo.privateKeyAlgorithm, subjectPublicKey: { unused: 0, data: kemPublicKey(privateKeyInfo) } }, "bob@example.com", kKeyEncipherment);
    return await SMIMEPrivateKey.importPrivateKey(Any.encodePEM(PrivateKeyInfo.encode(privateKeyInfo) as Uint8Array<ArrayBuffer>, { label: "PRIVATE KEY" }) + "\n" + Certificate.encodePEM(certificate, { label: "CERTIFICATE" }));
  }
  let { trad } = SignatureKeyAlgorithm[algorithm];
  let seed = crypto.getRandomValues(new Uint8Array(32));
  let privateKey: Uint8Array = MLPrivateKey.encode({ type: "seed", value: seed });
  if (trad?.name == "ECDSA") {
    let ecKey = ECPrivateKey.encode({ version: 1n, privateKey: (trad.curve as any).utils.randomSecretKey(), parameters: Oid.encode(trad.oid) });
    privateKey = concat(seed, ecKey);
  } else if (trad?.name == "EdDSA") {
    privateKey = concat(seed, (trad.curve as any).utils.randomSecretKey());
  } else if (trad) {
    let rsa = await crypto.subtle.generateKey({ name: trad.name, modulusLength: trad.bits, publicExponent: Uint8Array.of(1, 0, 1), hash: trad.hash }, true, ["sign"]);
    privateKey = concat(seed, PrivateKeyInfo.decode(new Uint8Array(await crypto.subtle.exportKey("pkcs8", rsa.privateKey))).privateKey);
  }
  let privateKeyInfo = { version: 0n, privateKeyAlgorithm: { algorithm, parameters: undefined }, privateKey };
  let certificate = certificateFor({ algorithmIdentifier: privateKeyInfo.privateKeyAlgorithm, subjectPublicKey: { unused: 0, data: dsaPublicKey(privateKeyInfo) } }, "bob@example.com");
  return await SMIMEPrivateKey.importPrivateKey(Any.encodePEM(PrivateKeyInfo.encode(privateKeyInfo) as Uint8Array<ArrayBuffer>, { label: "PRIVATE KEY" }) + "\n" + Certificate.encodePEM(certificate, { label: "CERTIFICATE" }));
}

async function mldsaKey(privateKey: any): Promise<SMIMEPrivateKey> {
  let pkcs8 = PrivateKeyInfo.encode({ version: 0n, privateKeyAlgorithm: { algorithm: "mlDsa65", parameters: undefined }, privateKey: MLPrivateKey.encode(privateKey) });
  return await SMIMEPrivateKey.importPrivateKey(Any.encodePEM(pkcs8 as Uint8Array<ArrayBuffer>, { label: "PRIVATE KEY" }));
}

const kKeyEncipherment = { unused: 5, data: Uint8Array.of(0x20) } as const;

/** A certificate for a key, as a CA issues it. Its signature is a dummy. */
function certificateFor(publicKey: SubjectPublicKeyInfo, emailAddress: string, keyUsage: BitString = { unused: 7, data: Uint8Array.of(0x80) }): Certificate {
  let signature = { algorithm: "sha256WithRSAEncryption", parameters: Null.encode() };
  return {
    tbsCertificate: {
      version: 2n,
      serialNumber: BigInt("0x" + crypto.randomUUID().replace(/-/g, "")),
      signature,
      issuer: [{ type: "CN", value: { type: "utf8str", value: "Test CA" } }],
      validity: {
        notBefore: { type: "utctime", value: Date.now() - 24 * 3600 * 1000 },
        notAfter: { type: "utctime", value: Date.now() + 365 * 24 * 3600 * 1000 },
      },
      subject: [{ type: "CN", value: { type: "utf8str", value: emailAddress } }],
      publicKey,
      extensions: [{
        extnID: "subjectAlternativeName",
        extnValue: SubjectAlternativeName.encode([{ type: "rfc822Name", value: emailAddress }]),
      }, {
        extnID: "keyUsage",
        critical: true,
        extnValue: KeyUsage.encode(keyUsage), // digitalSignature, unless given
      }],
    },
    signatureAlgorithm: signature,
    signatureValue: { unused: 0, data: new Uint8Array(256) },
  };
}

/** The CMS blob of a message from `SMIMESend` */
function cmsOf(sendRawMIME: string): Uint8Array {
  return new Uint8Array(Buffer.from(sendRawMIME.split("\r\n\r\n")[1], "base64"));
}

function concat(first: Uint8Array, second: Uint8Array): Uint8Array {
  let combined = new Uint8Array(first.length + second.length);
  combined.set(first);
  combined.set(second, first.length);
  return combined;
}

/** As nodemailer writes it */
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
