import "../../../../../logic/app";
import { appGlobal } from "../../../../../logic/app";
import { SMIMEPublicKey, KeyStatus, verifySignature } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEPublicKey";
import { verifySignedData } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEVerify";
import { Certificate, KeyUsage, Null, OctetString, SignedData, SubjectAlternativeName, SubjectPublicKeyInfo } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEASN1";
import { base64ToUint8Array } from "../../../../../logic/util/blob";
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

describe("An ML-DSA key", () => {
  let seed = crypto.getRandomValues(new Uint8Array(32));
  let { publicKey } = ml_dsa65.keygen(seed);

  test("can't encrypt, also when its certificate has no keyUsage", async () => {
    let certificate = certificateFor({ algorithmIdentifier: { algorithm: "mlDsa65", parameters: undefined }, subjectPublicKey: { unused: 0, data: publicKey } }, "bob@example.com");
    certificate.tbsCertificate.extensions = certificate.tbsCertificate.extensions.filter(extension => extension.extnID != "keyUsage");
    let key = await SMIMEPublicKey.importPublicKey(Certificate.encodePEM(certificate, { label: "CERTIFICATE" }));
    expect(key.usableForEncryption()).toBe(false);
  });

});

/** A certificate for a signing key, as a CA issues it. Its signature is a dummy. */
function certificateFor(publicKey: SubjectPublicKeyInfo, emailAddress: string): Certificate {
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
        extnValue: KeyUsage.encode({ unused: 7, data: Uint8Array.of(0x80) }), // digitalSignature
      }],
    },
    signatureAlgorithm: signature,
    signatureValue: { unused: 0, data: new Uint8Array(256) },
  };
}
