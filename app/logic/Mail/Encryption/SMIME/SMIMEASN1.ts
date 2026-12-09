// ASN.1 object definitions and identifiers, taken from various RFCs.
// RFCs are Copyright (c) IETF Trust and their authors.
// Code components are licenced under the BSD licence.

/* BSD License

Copyright (c) IETF

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
   this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors
   may be used to endorse or promote products derived from this software
   without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE. */

import { define } from "../../../../../lib/asn1/api";

/** Object identifiers */
const oids = {
  "1.2.840.10045.2.1": "ecPublicKey",
  "1.2.840.10045.3.1.7": "secp256r1",
  "1.2.840.10045.4.1": "ecdsaWithSHA1",
  "1.2.840.10045.4.3.2": "ecdsaWithSHA256",
  "1.2.840.10045.4.3.3": "ecdsaWithSHA384",
  "1.2.840.10045.4.3.4": "ecdsaWithSHA512",
  "1.2.840.113549.1.1.1": "rsaEncryption",
  "1.2.840.113549.1.1.5": "sha1WithRSAEncryption",
  "1.2.840.113549.1.1.7": "rsaESOAEP",
  "1.2.840.113549.1.1.8": "mgf1",
  "1.2.840.113549.1.1.9": "pSpecified",
  "1.2.840.113549.1.1.11": "sha256WithRSAEncryption",
  "1.2.840.113549.1.1.12": "sha384WithRSAEncryption",
  "1.2.840.113549.1.1.13": "sha512WithRSAEncryption",
  "1.2.840.113549.1.5.12": "pkcs5PBKDF2",
  "1.2.840.113549.1.5.13": "pkcs5PBES2",
  "1.2.840.113549.1.7.1": "data",
  "1.2.840.113549.1.7.2": "signedData",
  "1.2.840.113549.1.7.3": "envelopedData",
  "1.2.840.113549.1.7.6": "encryptedData",
  "1.2.840.113549.1.9.1": "E", // emailAddress
  "1.2.840.113549.1.9.3": "contentType",
  "1.2.840.113549.1.9.4": "messageDigest",
  "1.2.840.113549.1.9.5": "signingTime",
  "1.2.840.113549.1.9.14": "extensionRequest",
  "1.2.840.113549.1.9.15": "smimeCapabilities",
  "1.2.840.113549.1.9.16.1.23": "authEnvelopedData",
  "1.2.840.113549.1.9.16.3.6": "cms3DESwrap",
  "1.2.840.113549.1.9.16.3.28": "hkdfWithSHA256",
  "1.2.840.113549.1.9.16.3.29": "hkdfWithSHA384",
  "1.2.840.113549.1.9.16.3.30": "hkdfWithSHA512",
  "1.2.840.113549.1.9.16.13.3": "oriKEM",
  "1.2.840.113549.1.9.22.1": "x509Certificate",
  "1.2.840.113549.1.12.1.1": "pbeWithSHAAnd128BitRC4",
  "1.2.840.113549.1.12.1.2": "pbeWithSHAAnd40BitRC4",
  "1.2.840.113549.1.12.1.3": "pbeWithSHAAnd3KeyTripleDESCBC",
  "1.2.840.113549.1.12.1.4": "pbeWithSHAAnd2KeyTripleDESCBC",
  "1.2.840.113549.1.12.1.5": "pbeWithSHAAnd128BitRC2CBC",
  "1.2.840.113549.1.12.1.6": "pbeWithSHAAnd40BitRC2CBC",
  "1.2.840.113549.1.12.10.1.1": "keyBag",
  "1.2.840.113549.1.12.10.1.2": "pkcs8ShroudedKeyBag",
  "1.2.840.113549.1.12.10.1.3": "certBag",
  "1.2.840.113549.1.12.10.1.4": "crlBag",
  "1.2.840.113549.1.12.10.1.5": "secretBag",
  "1.2.840.113549.1.12.10.1.6": "safeContentsBag",
  "1.2.840.113549.2.7": "hmacWithSHA1",
  "1.2.840.113549.2.9": "hmacWithSHA256",
  "1.2.840.113549.2.10": "hmacWithSHA384",
  "1.2.840.113549.2.11": "hmacWithSHA512",
  "1.2.840.113549.3.7": "desEDE3CBC",
  "1.3.6.1.5.5.7.1.1": "authorityInfoAccess",
  "1.3.6.1.5.5.7.3.4": "emailProtection",
  "1.3.6.1.5.5.7.6.37": "MLDSA44-RSA2048-PSS-SHA256",
  "1.3.6.1.5.5.7.6.38": "MLDSA44-RSA2048-PKCS15-SHA256",
  "1.3.6.1.5.5.7.6.39": "MLDSA44-Ed25519-SHA512",
  "1.3.6.1.5.5.7.6.40": "MLDSA44-ECDSA-P256-SHA256",
  "1.3.6.1.5.5.7.6.41": "MLDSA65-RSA3072-PSS-SHA512",
  "1.3.6.1.5.5.7.6.42": "MLDSA65-RSA3072-PKCS15-SHA512",
  "1.3.6.1.5.5.7.6.43": "MLDSA65-RSA4096-PSS-SHA512",
  "1.3.6.1.5.5.7.6.44": "MLDSA65-RSA4096-PKCS15-SHA512",
  "1.3.6.1.5.5.7.6.45": "MLDSA65-ECDSA-P256-SHA512",
  "1.3.6.1.5.5.7.6.46": "MLDSA65-ECDSA-P384-SHA512",
  "1.3.6.1.5.5.7.6.47": "MLDSA65-ECDSA-brainpoolP256r1-SHA512",
  "1.3.6.1.5.5.7.6.48": "MLDSA65-Ed25519-SHA512",
  "1.3.6.1.5.5.7.6.49": "MLDSA87-ECDSA-P384-SHA512",
  "1.3.6.1.5.5.7.6.50": "MLDSA87-ECDSA-brainpoolP384r1-SHA512",
  "1.3.6.1.5.5.7.6.51": "MLDSA87-Ed448-SHAKE256",
  "1.3.6.1.5.5.7.6.52": "MLDSA87-RSA3072-PSS-SHA512",
  "1.3.6.1.5.5.7.6.53": "MLDSA87-RSA4096-PSS-SHA512",
  "1.3.6.1.5.5.7.6.54": "MLDSA87-ECDSA-P521-SHA512",
  "1.3.6.1.5.5.7.6.55": "MLKEM768-RSA2048-SHA3-256",
  "1.3.6.1.5.5.7.6.56": "MLKEM768-RSA3072-SHA3-256",
  "1.3.6.1.5.5.7.6.57": "MLKEM768-RSA4096-SHA3-256",
  "1.3.6.1.5.5.7.6.58": "MLKEM768-X25519-SHA3-256",
  "1.3.6.1.5.5.7.6.59": "MLKEM768-ECDH-P256-SHA3-256",
  "1.3.6.1.5.5.7.6.60": "MLKEM768-ECDH-P384-SHA3-256",
  "1.3.6.1.5.5.7.6.61": "MLKEM768-ECDH-brainpoolP256r1-SHA3-256",
  "1.3.6.1.5.5.7.6.62": "MLKEM1024-RSA3072-SHA3-256",
  "1.3.6.1.5.5.7.6.63": "MLKEM1024-ECDH-P384-SHA3-256",
  "1.3.6.1.5.5.7.6.64": "MLKEM1024-ECDH-brainpoolP384r1-SHA3-256",
  "1.3.6.1.5.5.7.6.65": "MLKEM1024-X448-SHA3-256",
  "1.3.6.1.5.5.7.6.66": "MLKEM1024-ECDH-P521-SHA3-256",
  "1.3.6.1.5.5.7.48.2": "caIssuers",
  //"1.3.6.1.5.5.8.1.2": "hmacWithSHA1",
  "1.3.14.3.2.26": "sha1",
  "1.3.36.3.3.2.8.1.1.7": "brainpoolP256r1",
  "1.3.36.3.3.2.8.1.1.11": "brainpoolP384r1",
  "1.3.132.0.34": "secp384r1",
  "1.3.132.0.35": "secp521r1",
  "1.3.132.1.11.0": "dhSinglePassStdDHSHA224KDF",
  "1.3.132.1.11.1": "dhSinglePassStdDHSHA256KDF",
  "1.3.132.1.11.2": "dhSinglePassStdDHSHA384KDF",
  "1.3.132.1.11.3": "dhSinglePassStdDHSHA512KDF",
  "1.3.132.1.14.0": "dhSinglePassCofactorDHSHA224KDF",
  "1.3.132.1.14.1": "dhSinglePassCofactorDHSHA256KDF",
  "1.3.132.1.14.2": "dhSinglePassCofactorDHSHA384KDF",
  "1.3.132.1.14.3": "dhSinglePassCofactorDHSHA512KDF",
  "1.3.133.16.840.63.0.2": "dhSinglePassStdDHSHA1KDF",
  "1.3.133.16.840.63.0.3": "dhSinglePassCofactorDHSHA1KDF",
  "2.1.0.1.1": "printstr",
  "2.5.4.3": "CN", // commonName
  "2.5.4.6": "C", // country
  "2.5.4.7": "L", // locality (city)
  "2.5.4.8": "ST", // state
  "2.5.4.10": "O", // organisation
  "2.5.4.11": "OU", // organsational unit
  "2.5.29.14": "subjectKeyIdentifier",
  "2.5.29.15": "keyUsage",
  "2.5.29.17": "subjectAlternativeName",
  "2.5.29.19": "basicConstraints",
  "2.5.29.30": "nameConstraints",
  "2.5.29.35": "authorityKeyIdentifier",
  "2.5.29.37": "extKeyUsage",
  "2.5.29.37.0": "anyExtendedKeyUsage",
  "2.16.840.1.101.3.4.1.2": "aes128cbc",
  "2.16.840.1.101.3.4.1.5": "aes128wrap",
  "2.16.840.1.101.3.4.1.6": "aes128gcm",
  "2.16.840.1.101.3.4.1.22": "aes192cbc",
  "2.16.840.1.101.3.4.1.25": "aes192wrap",
  "2.16.840.1.101.3.4.1.26": "aes192gcm",
  "2.16.840.1.101.3.4.1.42": "aes256cbc",
  "2.16.840.1.101.3.4.1.45": "aes256wrap",
  "2.16.840.1.101.3.4.1.46": "aes256gcm",
  "2.16.840.1.101.3.4.2.1": "sha256",
  "2.16.840.1.101.3.4.2.2": "sha384",
  "2.16.840.1.101.3.4.2.3": "sha512",
  "2.16.840.1.101.3.4.2.12": "shake256",
  "2.16.840.1.101.3.4.3.17": "mlDsa44",
  "2.16.840.1.101.3.4.3.18": "mlDsa65",
  "2.16.840.1.101.3.4.3.19": "mlDsa87",
  "2.16.840.1.101.3.4.4.1": "mlKem512",
  "2.16.840.1.101.3.4.4.2": "mlKem768",
  "2.16.840.1.101.3.4.4.3": "mlKem1024",
};

export type WebCryptoAlgorithm = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";

/** Converts a digest (hashing) algorithm name to WebCrypto. */
export const DigestAlgorithm: Record<string, WebCryptoAlgorithm> = {
  sha1: "SHA-1",
  sha256: "SHA-256",
  sha384: "SHA-384",
  sha512: "SHA-512",
};

/** Extracts the WebCrypto hash algorithm used by a signature algorithm. */
export const SignatureAlgorithm: Record<string, WebCryptoAlgorithm> = {
  sha1WithRSAEncryption: "SHA-1",
  sha256WithRSAEncryption: "SHA-256",
  sha384WithRSAEncryption: "SHA-384",
  sha512WithRSAEncryption: "SHA-512",
}

/** As `SignatureAlgorithm`, for EC keys */
export const ECDSASignatureAlgorithm: Record<string, WebCryptoAlgorithm> = {
  ecdsaWithSHA1: "SHA-1",
  ecdsaWithSHA256: "SHA-256",
  ecdsaWithSHA384: "SHA-384",
  ecdsaWithSHA512: "SHA-512",
}

/** The elliptic curves that WebCrypto has, by their size in bits. WebCrypto calls them "P-" and the size. */
export const NamedCurve: Record<string, number> = {
  secp256r1: 256,
  secp384r1: 384,
  secp521r1: 521,
}

/** Extracts the WebCrypto hash algorithm of the KDF of an ECDH key agreement. Cofactor ECDH is standard ECDH on these curves. */
export const KeyAgreementAlgorithm: Record<string, WebCryptoAlgorithm> = {
  dhSinglePassStdDHSHA1KDF: "SHA-1",
  dhSinglePassStdDHSHA256KDF: "SHA-256",
  dhSinglePassStdDHSHA384KDF: "SHA-384",
  dhSinglePassStdDHSHA512KDF: "SHA-512",
  dhSinglePassCofactorDHSHA1KDF: "SHA-1",
  dhSinglePassCofactorDHSHA256KDF: "SHA-256",
  dhSinglePassCofactorDHSHA384KDF: "SHA-384",
  dhSinglePassCofactorDHSHA512KDF: "SHA-512",
}

/** The size in bits of the key of an AES key wrap algorithm. RFC 3565 */
export const KeyWrapAlgorithm: Record<string, number> = {
  aes128wrap: 128,
  aes192wrap: 192,
  aes256wrap: 256,
}

/** Extracts the WebCrypto hash algorithm of the key derivation of a `KEMRecipientInfo`. RFC 8619 */
export const HKDFAlgorithm: Record<string, WebCryptoAlgorithm> = {
  hkdfWithSHA256: "SHA-256",
  hkdfWithSHA384: "SHA-384",
  hkdfWithSHA512: "SHA-512",
}

/** Extracts the WebCrypto hash algorithm used by a key derivation algorithm. */
export const KeyDerivationAlgorithm: Record<string, WebCryptoAlgorithm> = {
  hmacWithSHA1: "SHA-1",
  hmacWithSHA256: "SHA-256",
  hmacWithSHA384: "SHA-384",
  hmacWithSHA512: "SHA-512",
}

export interface BitString {
  unused: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
  data: Uint8Array;
}

export const Null = define<void>("Null", function() {
  this.null();
});

export const OctetString = define<Uint8Array<ArrayBuffer>>("OctetString", function() {
  this.octstr();
});

export const Oid = define<string>("Oid", function() {
  this.objid(oids);
});

/** Our name for the algorithm, or its OID for those that we don't know */
export function algorithmName(algorithm: string | number[]): string {
  return typeof algorithm == "string" ? algorithm : algorithm.join(".");
}

export const GeneralTime = define<number>("GeneralTime", function() {
  this.gentime();
});

export const UTCTime = define<number>("UTCTime", function() {
  this.utctime();
});

/** UTCTime through 2049, GeneralizedTime after, e.g. the signing time, RFC 5652 section 11.3 */
export const Time = define<{ type: "utctime" | "gentime", value: number }>("Time", function() {
  this.choice({ utctime: this.utctime(), gentime: this.gentime() });
});

/** An algorithm */
export interface AlgorithmIdentifier {
  algorithm: string | number[];
  parameters: Uint8Array;
}
export const AlgorithmIdentifier = define<AlgorithmIdentifier>("AlgorithmIdentifier", function() {
  this.seq().obj(
    this.key("algorithm").objid(oids),
    this.key("parameters").optional().any(),
  );
});

/**
 * A pair of an attribute and a value.
 * The attribute is always an OID.
 * The value is one of the string types.
 * The spec only mentions some of the string types,
 * but I've seen other ones in real certificates.
 */
interface AttributeValue {
  type: string | number[],
  value: {
    type: "utf8str" | "numstr" | "printstr" | "t61str" | "ia5str" | "visstr" | "unistr" | "bmpstr";
    value: string;
  }
}
const AttributeValue = define<AttributeValue>("AttributeValue", function() {
  this.set().obj(
    this.seq(
      this.key("type").objid(oids),
      this.key("value").choice({ utf8str: this.utf8str(), numstr: this.numstr(), printstr: this.printstr(), t61str: this.t61str(), ia5str: this.ia5str(), visstr: this.visstr(), unistr: this.unistr(), bmpstr: this.bmpstr() }),
    ),
  );
});

export const RDNSequence = define<AttributeValue[]>("RDNSequence", function() {
  this.seqof(AttributeValue);
});

export interface SubjectPublicKeyInfo {
  algorithmIdentifier: AlgorithmIdentifier;
  subjectPublicKey: BitString;
}
export const SubjectPublicKeyInfo = define<SubjectPublicKeyInfo>("SubjectPublicKeyInfo", function() {
  this.seq().obj(
    this.key("algorithmIdentifier").use(AlgorithmIdentifier),
    /* When decoding, we could use .contains(RSAPublicKey) to
     * automatically extract the public key as an object, but
     * then the resulting object can't be re-encoded
     * (needed to generate the fingerprint) */
    this.key("subjectPublicKey").bitstr(),
  );
});

/** An RSA public key */
export interface RSAPublicKey {
  n: bigint; // modulus
  e: bigint; // public exponent
}
export const RSAPublicKey = define<RSAPublicKey>("RSAPublicKey", function() {
  this.seq().obj(
    this.key("n").int(),
    this.key("e").int(),
  );
});

/** An ECDSA signature, as X.509 and CMS have it. RFC 3279 section 2.2.3 */
export interface ECDSASigValue {
  r: bigint;
  s: bigint;
}
export const ECDSASigValue = define<ECDSASigValue>("ECDSASigValue", function() {
  this.seq().obj(
    this.key("r").int(),
    this.key("s").int(),
  );
});

/** An EC private key, inside the `PrivateKeyInfo`. RFC 5915 section 3 */
export interface ECPrivateKey {
  version: bigint;
  privateKey: Uint8Array;
  parameters?: Uint8Array;
  publicKey?: BitString;
}
export const ECPrivateKey = define<ECPrivateKey>("ECPrivateKey", function() {
  this.seq().obj(
    this.key("version").int(),
    this.key("privateKey").octstr(),
    this.key("parameters").optional().explicit(0).use(Any),
    this.key("publicKey").optional().explicit(1).bitstr(),
  );
});

/** An ML-KEM or ML-DSA private key, inside the `PrivateKeyInfo`, in one of 3 forms. RFC 9935 section 6, RFC 9881 section 6 */
export const MLPrivateKey = define("MLPrivateKey", function() {
  this.choice({
    seed: this.implicit(0).octstr(),
    expandedKey: this.octstr(),
    both: this.seq().obj(
      this.key("seed").octstr(),
      this.key("expandedKey").octstr(),
    ),
  });
});

/** A certificate extension */
interface Extension {
  extnID: string | number[],
  critical?: boolean,
  extnValue: Uint8Array,
}
const Extension = define<Extension>("Extension", function() {
  this.seq().obj(
    this.key("extnID").objid(oids),
    this.key("critical").optional().bool(),
    this.key("extnValue").octstr(),
  );
});

export const Extensions = define<Extension[]>("Extensions", function() {
  this.seqof(Extension);
});

const GeneralName = define("GeneralName", function() {
  this.choice({
    otherName: this.seq().obj(this.key("typeid").objid(oids), this.key("value").any().explicit(0)).implicit(0),
    rfc822Name: this.ia5str().implicit(1),
    DNSName: this.ia5str().implicit(2),
    directoryName: this.seqof(AttributeValue).explicit(4),
    uri: this.ia5str().implicit(6),
    ipAddress: this.octstr().implicit(7),
    id: this.objid(oids).implicit(8),
  });
});

const AccessDescription = define("AccessDescription", function() {
  this.seq().obj(
    this.key("accessMethod").objid(oids),
    this.key("accessLocation").use(GeneralName),
  );
});

/** Where to get the certificate of the CA that issued a certificate, RFC 5280 4.2.2.1 */
export const AuthorityInfoAccess = define("AuthorityInfoAccess", function() {
  this.seqof(AccessDescription);
});

export const SubjectAlternativeName = define("SubjectAlternativeName", function() {
  this.seqof(GeneralName);
});

export interface BasicConstraints {
  cA: boolean;
  pathLenConstraint?: bigint;
}
export const BasicConstraints = define<BasicConstraints>("BasicConstraints", function() {
  this.seq().obj(
    this.key("cA").def(false).bool(),
    this.key("pathLenConstraint").optional().int(),
  );
});

export enum KeyUsageBit {
  digitalSignature,
  nonRepudiation,
  keyEncipherment,
  dataEncipherment,
  keyAgreement,
  keyCertSign,
  cRLSign,
  encipherOnly,
  decipherOnly,
}
export const KeyUsage = define<BitString>("KeyUsage", function() {
  this.bitstr();
});

export const ExtKeyUsage = define<string[]>("ExtKeyUsage", function() {
  this.seqof(Oid);
});

const GeneralSubtree = define("GeneralSubtree", function() {
  this.seq().obj(
    this.key("base").use(GeneralName),
    this.key("minimum").optional().implicit(0).int(),
    this.key("maximum").optional().implicit(1).int(),
  );
});

/** The names that a CA may issue certificates for, RFC 5280 section 4.2.1.10 */
export const NameConstraints = define("NameConstraints", function() {
  this.seq().obj(
    this.key("permittedSubtrees").optional().implicit(0).seqof(GeneralSubtree),
    this.key("excludedSubtrees").optional().implicit(1).seqof(GeneralSubtree),
  );
});

/** The part of a certificate that is (to be) signed */
export interface TBSCertificate {
  version?: bigint,
  serialNumber: bigint,
  signature: AlgorithmIdentifier,
  issuer: AttributeValue[],
  validity: Record<"notBefore" | "notAfter", { type: "utctime" | "gentime", value: number }>,
  subject: AttributeValue[],
  publicKey: SubjectPublicKeyInfo,
  issuerUniqueId?: BitString,
  subjectUniqueId?: BitString,
  extensions: Extension[],
}
export const TBSCertificate = define<TBSCertificate>("TBSCertificate", function() {
  this.seq().obj(
    this.key("version").optional().explicit(0).int(),
    this.key("serialNumber").int(),
    this.key("signature").use(AlgorithmIdentifier),
    this.key("issuer").seqof(AttributeValue),
    this.key("validity").seq().obj(
      this.key("notBefore").choice({ utctime: this.utctime(), gentime: this.gentime() }),
      this.key("notAfter").choice({ utctime: this.utctime(), gentime: this.gentime() }),
    ),
    this.key("subject").seqof(AttributeValue),
    this.key("publicKey").use(SubjectPublicKeyInfo),
    this.key("issuerUniqueID").optional().implicit(1).bitstr(),
    this.key("subjectUniqueID").optional().implicit(2).bitstr(),
    this.key("extensions").optional().explicit(3).seqof(Extension),
  );
});

/** An X.509 certificate */
export interface Certificate {
  tbsCertificate: TBSCertificate;
  signatureAlgorithm: AlgorithmIdentifier;
  signatureValue: BitString;
}
export const Certificate = define<Certificate>("Certificate", function() {
  this.seq().obj(
    this.key("tbsCertificate").use(TBSCertificate),
    this.key("signatureAlgorithm").use(AlgorithmIdentifier),
    this.key("signatureValue").bitstr(),
  );
});

/** An RSA Private key */
export interface RSAPrivateKey extends RSAPublicKey {
  d: bigint; // private exponent
  p: bigint; // prime 1
  q: bigint; // prime 2
  dP: bigint; // dP == d % (p - 1n)
  dQ: bigint; // dQ == d % (q - 1n)
  qInv: bigint; // 1 == qInv * q % p
  version: 0n;
}
export const RSAPrivateKey = define<RSAPrivateKey>("RSAPrivateKey", function() {
  this.seq().obj(
    this.key("version").int(),
    this.key("n").int(),
    this.key("e").int(),
    this.key("d").int(),
    this.key("p").int(),
    this.key("q").int(),
    this.key("dP").int(),
    this.key("dQ").int(),
    this.key("qInv").int(),
  );
});

export interface PrivateKeyInfo {
  version: bigint;
  privateKeyAlgorithm: AlgorithmIdentifier;
  privateKey: Uint8Array;
}
export const PrivateKeyInfo = define<PrivateKeyInfo>("PrivateKeyInfo", function() {
  this.seq().obj(
    this.key("version").int(),
    this.key("privateKeyAlgorithm").use(AlgorithmIdentifier),
    this.key("privateKey").octstr(),
  );
});

export interface EncryptedPrivateKeyInfo {
  encryptionAlgorithm: AlgorithmIdentifier;
  encryptedData: Uint8Array<ArrayBuffer>;
}
export const EncryptedPrivateKeyInfo = define<EncryptedPrivateKeyInfo>("EncryptedPrivateKeyInfo", function() {
  this.seq().obj(
    this.key("encryptionAlgorithm").use(AlgorithmIdentifier),
    this.key("encryptedData").octstr(),
  );
});

export interface PBES2Params {
  keyDerivationFunc: AlgorithmIdentifier;
  encryptionScheme: AlgorithmIdentifier;
}
export const PBES2Params = define("PBES2Params", function() {
  this.seq().obj(
    this.key("keyDerivationFunc").use(AlgorithmIdentifier),
    this.key("encryptionScheme").use(AlgorithmIdentifier),
  );
});

export interface PBKDF2Params {
  salt: { type: "specified", value: Uint8Array } | { type: "other", value: AlgorithmIdentifier };
  iterationCount: bigint;
  keyLength?: bigint;
  prf: AlgorithmIdentifier;
}
export const PBKDF2Params = define<PBKDF2Params>("PBKDF2Params", function() {
  this.seq().obj(
    this.key("salt").choice({ "specified": this.octstr(), "other": this.use(AlgorithmIdentifier) }),
    this.key("iterationCount").int(),
    this.key("keyLength").optional().int(),
    this.key("prf").use(AlgorithmIdentifier).def({ algorithm: "hmacWithSHA1" }),
  );
});

/* CMS */
export const RSAESOAEPParams = define("RSAESOAEPParams", function() {
  this.seq().obj(
    this.key("hashFunc").explicit(0).use(AlgorithmIdentifier),
    this.key("maskGenFunc").explicit(1).use(AlgorithmIdentifier),
    this.key("pSourceFunc").explicit(2).use(AlgorithmIdentifier),
  );
});

const IssuerAndSerialNumber = define("IssuerAndSerialNumber", function() {
  this.seq().obj(
    this.key("issuer").seqof(AttributeValue),
    this.key("serialNumber").int(),
  );
});

const RecipientIdentifier = define("RecipientIdentifier", function() {
  this.choice({
    issuerAndSerialNumber: this.use(IssuerAndSerialNumber),
    subjectKeyIdentifier: this.implicit(0).octstr(),
  });
});

const RecipientEncryptedKey = define("RecipientEncryptedKey", function() {
  this.seq().obj(
    this.key("rid").choice({
      issuerAndSerialNumber: this.use(IssuerAndSerialNumber),
      rKeyId: this.implicit(0).seq().obj(
        this.key("subjectKeyIdentifier").octstr(),
        this.key("date").optional().gentime(),
        this.key("other").optional().use(Any),
      ),
    }),
    this.key("encryptedKey").octstr(),
  );
});

const RecipientInfo = define("RecipientInfo", function() {
  this.choice({
    ktri: this.seq().obj(
      this.key("version").int(),
      this.key("rid").use(RecipientIdentifier),
      this.key("keyEncryptionAlgorithm").use(AlgorithmIdentifier),
      this.key("encryptedKey").octstr(),
    ),
    kari: this.implicit(1).seq().obj(
      this.key("version").int(),
      this.key("originator").explicit(0).choice({
        issuerAndSerialNumber: this.use(IssuerAndSerialNumber),
        subjectKeyIdentifier: this.implicit(0).octstr(),
        originatorKey: this.implicit(1).seq().obj(
          this.key("algorithm").use(AlgorithmIdentifier),
          this.key("publicKey").bitstr(),
        ),
      }),
      this.key("ukm").optional().explicit(1).octstr(),
      this.key("keyEncryptionAlgorithm").use(AlgorithmIdentifier),
      this.key("recipientEncryptedKeys").seqof(RecipientEncryptedKey),
    ),
    kekri: this.explicit(2).any(), // Not supported
    pwri: this.explicit(3).any(), // Not supported
    // `oriValue` is a `KEMRecipientInfo`, if `oriType` is `oriKEM`
    ori: this.implicit(4).seq().obj(
      this.key("oriType").objid(oids),
      this.key("oriValue").any(),
    ),
  });
});

/** The content key, encrypted to a recipient with a key encapsulation mechanism (KEM), e.g. ML-KEM. RFC 9629 section 3 */
export interface KEMRecipientInfo {
  version: bigint;
  rid: any;
  kem: AlgorithmIdentifier;
  kemct: Uint8Array;
  kdf: AlgorithmIdentifier;
  kekLength: bigint;
  ukm?: Uint8Array;
  wrap: AlgorithmIdentifier;
  encryptedKey: Uint8Array;
}
export const KEMRecipientInfo = define<KEMRecipientInfo>("KEMRecipientInfo", function() {
  this.seq().obj(
    this.key("version").int(),
    this.key("rid").use(RecipientIdentifier),
    this.key("kem").use(AlgorithmIdentifier),
    this.key("kemct").octstr(),
    this.key("kdf").use(AlgorithmIdentifier),
    this.key("kekLength").int(),
    this.key("ukm").optional().explicit(0).octstr(),
    this.key("wrap").use(AlgorithmIdentifier),
    this.key("encryptedKey").octstr(),
  );
});

/** The `info` of the key derivation of a `KEMRecipientInfo`. RFC 9629 section 5 */
export const CMSORIforKEMOtherInfo = define("CMSORIforKEMOtherInfo", function() {
  this.seq().obj(
    this.key("wrap").use(AlgorithmIdentifier),
    this.key("kekLength").int(),
    this.key("ukm").optional().explicit(0).octstr(),
  );
});

/** The input of the KDF of an ECDH key agreement. RFC 5753 section 7.2 */
export const ECCCMSSharedInfo = define("ECCCMSSharedInfo", function() {
  this.seq().obj(
    // The key wrap algorithm as the sender encoded it, because senders differ in whether its parameters are NULL or absent
    this.key("keyInfo").use(Any),
    this.key("entityUInfo").optional().explicit(0).octstr(),
    this.key("suppPubInfo").explicit(2).octstr(),
  );
});

/** Raw DER, e.g. to keep bytes that we do not need to look into */
export const Any = define<Uint8Array<ArrayBuffer>>("Any", function() {
  this.any();
});

const Attribute = define("Attribute", function() {
  this.seq().obj(
    this.key("attrType").objid(oids),
    this.key("attrValue").setof(Any),
  );
});

export const Attributes = define("Attributes", function() {
  this.setof(Attribute);
});

const SMIMECapability = define("SMIMECapability", function() {
  this.seq().obj(
    this.key("capabilityID").objid(oids),
    // Only ciphers with a variable key length, e.g. RC2, use this
    this.key("parameters").optional().any(),
  );
});

/** The algorithms that an S/MIME agent supports, in the order that it prefers
 * them. Sent as a signed attribute, so that the recipients know which cipher
 * to use when they encrypt back. RFC 8551 section 2.5.2. */
export const SMIMECapabilities = define("SMIMECapabilities", function() {
  this.seqof(SMIMECapability);
});

/** Identifies only the kind of CMS blob, e.g. signedData or envelopedData.
 * Decode the full structure with `SignedData` or `EnvelopedData`. */
export const ContentInfo = define("ContentInfo", function() {
  this.seq().obj(
    this.key("contentType").objid(oids),
    this.key("content").explicit(0).optional().any(),
  );
});

export const EnvelopedData = define("EnvelopedData", function() {
  this.seq().obj(
    this.key("contentType").objid(oids),
    this.key("content").explicit(0).seq().obj(
      this.key("version").int(),
      this.key("originatorInfo").implicit(0).optional().seq().obj( // Not supported
        this.key("certs").implicit(0).optional().setof(Any),
        this.key("crls").implicit(1).optional().setof(Any),
      ),
      this.key("recipientInfos").setof(RecipientInfo),
      this.key("encryptedContentInfo").seq().obj(
        this.key("contentType").objid(oids),
        this.key("contentEncryptionAlgorithm").use(AlgorithmIdentifier),
        this.key("encryptedContent").implicit(0).optional().octstr(),
      ),
      this.key("unprotectedAttrs").implicit(1).optional().use(Attributes),
    ),
  );
});

/** The parameters of the AES-GCM ciphers. RFC 5084 section 3.2. */
export const GCMParameters = define("GCMParameters", function() {
  this.seq().obj(
    this.key("nonce").octstr(),
    /** Length of the authentication tag, in bytes */
    this.key("icvLen").int().def(12n),
  );
});

/** Encrypted with a cipher that authenticates the content as well, i.e.
 * AES-GCM. Unlike `EnvelopedData`, the authentication tag is not appended to
 * the content, but sent separately, in `mac`. RFC 5083 section 2. */
export const AuthEnvelopedData = define("AuthEnvelopedData", function() {
  this.seq().obj(
    this.key("contentType").objid(oids),
    this.key("content").explicit(0).seq().obj(
      this.key("version").int(),
      this.key("originatorInfo").implicit(0).optional().seq().obj( // Not supported
        this.key("certs").implicit(0).optional().setof(Any),
        this.key("crls").implicit(1).optional().setof(Any),
      ),
      this.key("recipientInfos").setof(RecipientInfo),
      this.key("authEncryptedContentInfo").seq().obj(
        this.key("contentType").objid(oids),
        this.key("contentEncryptionAlgorithm").use(AlgorithmIdentifier),
        this.key("encryptedContent").implicit(0).optional().octstr(),
      ),
      this.key("authAttrs").implicit(1).optional().use(Attributes),
      this.key("mac").octstr(),
      this.key("unauthAttrs").implicit(2).optional().use(Attributes),
    ),
  );
});

export const DigestInfo = define("DigestInfo", function() {
  this.seq().obj(
    this.key("digestAlgorithm").use(AlgorithmIdentifier),
    this.key("digest").octstr(),
  );
});

export const SignerInfo = define("SignerInfo", function() {
  this.seq().obj(
    this.key("version").int(),
    this.key("sid").choice({
      issuerAndSerialNumber: this.use(IssuerAndSerialNumber),
      subjectKeyIdentifier: this.implicit(0).octstr(), // TODO
    }),
    this.key("digestAlgorithm").use(AlgorithmIdentifier),
    this.key("signedAttrs").implicit(0).optional().use(Attributes),
    this.key("signatureAlgorithm").use(AlgorithmIdentifier),
    this.key("signature").octstr(),
    this.key("unsignedAttrs").implicit(1).optional().use(Attributes),
  );
});

export const SignedData = define("SignedData", function() {
  this.seq().obj(
    this.key("contentType").objid(oids),
    this.key("content").explicit(0).seq().obj(
      this.key("version").int(),
      this.key("digestAlgorithms").setof(AlgorithmIdentifier),
      this.key("contentInfo").seq().obj(
        this.key("contentType").objid(oids),
        this.key("content").explicit(0).optional().any(),
      ),
      this.key("certificates").implicit(0).optional().setof(Certificate),
      this.key("crls").implicit(1).optional().setof(Any),
      this.key("signerInfos").setof(SignerInfo),
    ),
  );
});

export const CertificationRequestInfo = define("CertificationRequestInfo", function() {
  this.seq().obj(
    this.key("version").int(),
    this.key("subject").seqof(AttributeValue),
    this.key("subjectPublicKeyInfo").use(SubjectPublicKeyInfo),
    this.key("attributes").implicit(0).use(Attributes),
  );
});

export const CertificationRequest = define("CertificationRequest", function() {
  this.seq().obj(
    this.key("certificationRequestInfo").use(CertificationRequestInfo),
    this.key("signatureAlgorithm").use(AlgorithmIdentifier),
    this.key("signature").bitstr(),
  );
});

/* PKCS#12, RFC 7292 */

/** The contents of a .p12 or .pfx file: private keys and certificates,
 * protected by a passphrase. `macData` guards against tampering. */
export const PFX = define("PFX", function() {
  this.seq().obj(
    this.key("version").int(),
    this.key("authSafe").use(ContentInfo),
    this.key("macData").optional().seq().obj(
      this.key("mac").use(DigestInfo),
      this.key("macSalt").octstr(),
      this.key("iterations").def(1n).int(),
    ),
  );
});

/** The `authSafe` of a `PFX`, grouping the bags by how they are protected:
 * either `data`, i.e. in the clear, or `encryptedData` */
export const AuthenticatedSafe = define("AuthenticatedSafe", function() {
  this.seqof(ContentInfo);
});

/** Content that is encrypted with a passphrase. RFC 5652 section 8 */
export const EncryptedData = define("EncryptedData", function() {
  this.seq().obj(
    this.key("version").int(),
    this.key("encryptedContentInfo").seq().obj(
      this.key("contentType").objid(oids),
      this.key("contentEncryptionAlgorithm").use(AlgorithmIdentifier),
      this.key("encryptedContent").implicit(0).optional().octstr(),
    ),
  );
});

/** One private key, certificate or CRL, and how it is stored.
 * `bagValue` depends on `bagId`, e.g. an `EncryptedPrivateKeyInfo`
 * for a pkcs8ShroudedKeyBag, or a `CertBag` for a certBag. */
const SafeBag = define("SafeBag", function() {
  this.seq().obj(
    this.key("bagId").objid(oids),
    this.key("bagValue").explicit(0).any(),
    // Only names and IDs, which we do not need
    this.key("bagAttributes").optional().setof(Any),
  );
});

export const SafeContents = define("SafeContents", function() {
  this.seqof(SafeBag);
});

export const CertBag = define("CertBag", function() {
  this.seq().obj(
    this.key("certId").objid(oids),
    this.key("certValue").explicit(0).octstr(),
  );
});

/** Parameters of the password-based encryption algorithms
 * that are specific to PKCS#12, e.g. pbeWithSHAAnd40BitRC2CBC */
export const PBEParams = define("PBEParams", function() {
  this.seq().obj(
    this.key("salt").octstr(),
    this.key("iterations").int(),
  );
});

/* Usage for the above definitions:
 * Decode a certificate in PEM format (string):
 * cert = Certificate.decodePEM(plaintext, { label: "CERTIFICATE" });
 * Decode a certificate in DER format (Uint8Array):
 * cert = Certificate.decode(uint8array);
 * Encode a certificate to DER format (Uint8Array):
 * uint8array = Certificate.encode(cert);
 * Encode a certificate to PEM format (string):
 * plaintext = Certificate.encodePEM(cert, { label: "CERTIFICATE" });
 * Decode the RSA public key from a certificate:
 * RSAPublicKey.decode(cert.tbsCertificate.publicKey.subjectPublicKey.data)
 */
