import { Null, RSAPublicKey, SubjectPublicKeyInfo, type WebCryptoAlgorithm } from "./SMIMEASN1";
import { assert } from "../../../util/util";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { ed448 } from "@noble/curves/ed448.js";
import { p256, p384, p521 } from "@noble/curves/nist.js";
import { brainpoolP256r1, brainpoolP384r1 } from "@noble/curves/misc.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { shake256 } from "@noble/hashes/sha3.js";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/**
 * The post-quantum signature algorithms that we verify and sign with, by the name of their OID:
 * ML-DSA (FIPS 204, RFC 9881, RFC 9882), and composite ML-DSA, which combines ML-DSA with RSA,
 * ECDSA or EdDSA, so that nobody can forge a signature as long as one of them is unbroken
 * (RFC 10073, RFC 10082).
 * `digests` are the digest algorithms that CMS may use with it, the first one is ours: for ML-DSA those
 * that are strong enough (RFC 9882 section 3.3), for composite ML-DSA its pre-hash (RFC 10082 section 3.4).
 * `trad` is the traditional algorithm, and `label` goes into the message representative and is the context of ML-DSA.
 */
export const SignatureKeyAlgorithm: Record<string, { name: string, mldsa: typeof ml_dsa44, digests: string[], trad?: TradAlgorithm, label?: string }> = {
  mlDsa44: { name: "ML-DSA-44", mldsa: ml_dsa44, digests: ["sha512", "sha384", "sha256", "shake256"] },
  mlDsa65: { name: "ML-DSA-65", mldsa: ml_dsa65, digests: ["sha512", "sha384", "shake256"] },
  mlDsa87: { name: "ML-DSA-87", mldsa: ml_dsa87, digests: ["sha512", "shake256"] },
  "MLDSA44-RSA2048-PSS-SHA256": { name: "ML-DSA-44+RSA-2048-PSS", mldsa: ml_dsa44, digests: ["sha256"], trad: { name: "RSA-PSS", bits: 2048, hash: "SHA-256", saltLength: 32 }, label: "COMPSIG-MLDSA44-RSA2048-PSS-SHA256" },
  "MLDSA44-RSA2048-PKCS15-SHA256": { name: "ML-DSA-44+RSA-2048", mldsa: ml_dsa44, digests: ["sha256"], trad: { name: "RSASSA-PKCS1-v1_5", bits: 2048, hash: "SHA-256" }, label: "COMPSIG-MLDSA44-RSA2048-PKCS15-SHA256" },
  "MLDSA44-Ed25519-SHA512": { name: "ML-DSA-44+Ed25519", mldsa: ml_dsa44, digests: ["sha512"], trad: { name: "EdDSA", curve: ed25519 }, label: "COMPSIG-MLDSA44-Ed25519-SHA512" },
  "MLDSA44-ECDSA-P256-SHA256": { name: "ML-DSA-44+P-256", mldsa: ml_dsa44, digests: ["sha256"], trad: { name: "ECDSA", curve: p256, oid: "secp256r1" }, label: "COMPSIG-MLDSA44-ECDSA-P256-SHA256" },
  "MLDSA65-RSA3072-PSS-SHA512": { name: "ML-DSA-65+RSA-3072-PSS", mldsa: ml_dsa65, digests: ["sha512"], trad: { name: "RSA-PSS", bits: 3072, hash: "SHA-256", saltLength: 32 }, label: "COMPSIG-MLDSA65-RSA3072-PSS-SHA512" },
  "MLDSA65-RSA3072-PKCS15-SHA512": { name: "ML-DSA-65+RSA-3072", mldsa: ml_dsa65, digests: ["sha512"], trad: { name: "RSASSA-PKCS1-v1_5", bits: 3072, hash: "SHA-256" }, label: "COMPSIG-MLDSA65-RSA3072-PKCS15-SHA512" },
  "MLDSA65-RSA4096-PSS-SHA512": { name: "ML-DSA-65+RSA-4096-PSS", mldsa: ml_dsa65, digests: ["sha512"], trad: { name: "RSA-PSS", bits: 4096, hash: "SHA-384", saltLength: 48 }, label: "COMPSIG-MLDSA65-RSA4096-PSS-SHA512" },
  "MLDSA65-RSA4096-PKCS15-SHA512": { name: "ML-DSA-65+RSA-4096", mldsa: ml_dsa65, digests: ["sha512"], trad: { name: "RSASSA-PKCS1-v1_5", bits: 4096, hash: "SHA-384" }, label: "COMPSIG-MLDSA65-RSA4096-PKCS15-SHA512" },
  "MLDSA65-ECDSA-P256-SHA512": { name: "ML-DSA-65+P-256", mldsa: ml_dsa65, digests: ["sha512"], trad: { name: "ECDSA", curve: p256, oid: "secp256r1" }, label: "COMPSIG-MLDSA65-ECDSA-P256-SHA512" },
  "MLDSA65-ECDSA-P384-SHA512": { name: "ML-DSA-65+P-384", mldsa: ml_dsa65, digests: ["sha512"], trad: { name: "ECDSA", curve: p384, oid: "secp384r1" }, label: "COMPSIG-MLDSA65-ECDSA-P384-SHA512" },
  "MLDSA65-ECDSA-brainpoolP256r1-SHA512": { name: "ML-DSA-65+brainpoolP256r1", mldsa: ml_dsa65, digests: ["sha512"], trad: { name: "ECDSA", curve: brainpoolP256r1, oid: "brainpoolP256r1" }, label: "COMPSIG-MLDSA65-ECDSA-BP256-SHA512" },
  "MLDSA65-Ed25519-SHA512": { name: "ML-DSA-65+Ed25519", mldsa: ml_dsa65, digests: ["sha512"], trad: { name: "EdDSA", curve: ed25519 }, label: "COMPSIG-MLDSA65-Ed25519-SHA512" },
  "MLDSA87-ECDSA-P384-SHA512": { name: "ML-DSA-87+P-384", mldsa: ml_dsa87, digests: ["sha512"], trad: { name: "ECDSA", curve: p384, oid: "secp384r1" }, label: "COMPSIG-MLDSA87-ECDSA-P384-SHA512" },
  "MLDSA87-ECDSA-brainpoolP384r1-SHA512": { name: "ML-DSA-87+brainpoolP384r1", mldsa: ml_dsa87, digests: ["sha512"], trad: { name: "ECDSA", curve: brainpoolP384r1, oid: "brainpoolP384r1" }, label: "COMPSIG-MLDSA87-ECDSA-BP384-SHA512" },
  "MLDSA87-Ed448-SHAKE256": { name: "ML-DSA-87+Ed448", mldsa: ml_dsa87, digests: ["shake256"], trad: { name: "EdDSA", curve: ed448 }, label: "COMPSIG-MLDSA87-Ed448-SHAKE256" },
  "MLDSA87-RSA3072-PSS-SHA512": { name: "ML-DSA-87+RSA-3072-PSS", mldsa: ml_dsa87, digests: ["sha512"], trad: { name: "RSA-PSS", bits: 3072, hash: "SHA-256", saltLength: 32 }, label: "COMPSIG-MLDSA87-RSA3072-PSS-SHA512" },
  "MLDSA87-RSA4096-PSS-SHA512": { name: "ML-DSA-87+RSA-4096-PSS", mldsa: ml_dsa87, digests: ["sha512"], trad: { name: "RSA-PSS", bits: 4096, hash: "SHA-384", saltLength: 48 }, label: "COMPSIG-MLDSA87-RSA4096-PSS-SHA512" },
  "MLDSA87-ECDSA-P521-SHA512": { name: "ML-DSA-87+P-521", mldsa: ml_dsa87, digests: ["sha512"], trad: { name: "ECDSA", curve: p521, oid: "secp521r1" }, label: "COMPSIG-MLDSA87-ECDSA-P521-SHA512" },
};

/** The traditional part of a composite ML-DSA algorithm, RFC 10073 section 6. `name` as WebCrypto calls it, if it does the RSA. */
interface TradAlgorithm {
  name: "RSA-PSS" | "RSASSA-PKCS1-v1_5" | "ECDSA" | "EdDSA";
  bits?: number;
  hash?: WebCryptoAlgorithm;
  saltLength?: number;
  /** The curve of @noble/curves */
  curve?: {
    getPublicKey(secretKey: Uint8Array, isCompressed?: boolean): Uint8Array;
    sign(message: Uint8Array, secretKey: Uint8Array, opts?: object): Uint8Array;
    verify(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array, opts?: object): boolean;
    lengths: { publicKey?: number, publicKeyUncompressed?: number };
  };
  oid?: string;
}

/**
 * Checks an ML-DSA or composite ML-DSA signature, with the empty context that CMS and X.509 use.
 * RFC 9881 section 3, RFC 10073 section 3.3
 * @param publicKey from the certificate of the signer
 * @returns false also for malformed keys and signatures
 */
export async function dsaVerify(publicKey: SubjectPublicKeyInfo, signature: Uint8Array, message: Uint8Array): Promise<boolean> {
  let { mldsa, trad, label, digests } = SignatureKeyAlgorithm[publicKey.algorithmIdentifier.algorithm as string];
  let key = publicKey.subjectPublicKey.data;
  try {
    // RFC 9881 section 2, RFC 10073 section 5.3
    if (publicKey.algorithmIdentifier.parameters || publicKey.subjectPublicKey.unused) {
      return false;
    }
    if (!trad) {
      return mldsa.verify(signature, message, key);
    }
    let representative = messageRepresentative(label, digests[0], message);
    let { publicKey: mldsaLength, signature: mldsaSignatureLength } = mldsa.lengths;
    let tradPK = key.subarray(mldsaLength);
    let tradSignature = signature.subarray(mldsaSignatureLength);
    if (!mldsa.verify(signature.subarray(0, mldsaSignatureLength), representative, key.subarray(0, mldsaLength), { context: utf8ToBytes(label) })) {
      return false;
    }
    switch (trad.name) {
    case "ECDSA":
      // Only uncompressed points, RFC 10073 section 4
      return tradPK.length == trad.curve.lengths.publicKeyUncompressed &&
        trad.curve.verify(tradSignature, representative, tradPK, { format: "der", lowS: false });
    case "EdDSA":
      return trad.curve.verify(tradSignature, representative, tradPK, { zip215: false });
    default: { // RSA
      assert(RSAPublicKey.decode(tradPK).n.toString(2).length == trad.bits, "The RSA key of the certificate has the wrong size");
      let spki = SubjectPublicKeyInfo.encode({ algorithmIdentifier: kRSAEncryption, subjectPublicKey: { unused: 0, data: tradPK } });
      let rsaKey = await crypto.subtle.importKey("spki", spki as BufferSource, { name: trad.name, hash: trad.hash }, false, ["verify"]);
      return await crypto.subtle.verify({ name: trad.name, saltLength: trad.saltLength }, rsaKey, tradSignature as BufferSource, representative as BufferSource);
    }
    }
  } catch (ex) {
    return false;
  }
}

/** M' of RFC 10073 section 2.2, with the empty context */
function messageRepresentative(label: string, preHash: string, message: Uint8Array): Uint8Array {
  let hash = preHash == "sha256" ? sha256(message) : preHash == "sha512" ? sha512(message) : shake256(message, { dkLen: 64 });
  return concatBytes(utf8ToBytes("CompositeAlgorithmSignatures2025"), utf8ToBytes(label), Uint8Array.of(0), hash);
}

const kRSAEncryption = { algorithm: "rsaEncryption", parameters: Null.encode() };
