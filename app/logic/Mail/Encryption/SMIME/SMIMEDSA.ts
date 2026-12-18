import { ECPrivateKey, MLPrivateKey, Null, Oid, PrivateKeyInfo, RSAPrivateKey, RSAPublicKey, SubjectPublicKeyInfo, type WebCryptoAlgorithm } from "./SMIMEASN1";
import { assert } from "../../../util/util";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { ed448 } from "@noble/curves/ed448.js";
import { p256, p384, p521 } from "@noble/curves/nist.js";
import { brainpoolP256r1, brainpoolP384r1 } from "@noble/curves/misc.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { shake256 } from "@noble/hashes/sha3.js";
import { concatBytes } from "@noble/hashes/utils.js";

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
    utils: { randomSecretKey(): Uint8Array };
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
    if (!mldsa.verify(signature.subarray(0, mldsaSignatureLength), representative, key.subarray(0, mldsaLength), { context: new TextEncoder().encode(label) })) {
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

/** Signs with our ML-DSA or composite ML-DSA key, with the empty context. RFC 10073 section 3.2 */
export async function dsaSign(privateKeyInfo: PrivateKeyInfo, message: Uint8Array): Promise<Uint8Array> {
  let { mldsa, trad, label, digests } = SignatureKeyAlgorithm[privateKeyInfo.privateKeyAlgorithm.algorithm as string];
  if (!trad) {
    return mldsa.sign(message, mldsaSecretKey(mldsa, privateKeyInfo.privateKey));
  }
  let representative = messageRepresentative(label, digests[0], message);
  let mldsaSignature = mldsa.sign(representative, mldsa.keygen(privateKeyInfo.privateKey.subarray(0, 32)).secretKey, { context: new TextEncoder().encode(label) });
  let tradSK = privateKeyInfo.privateKey.subarray(32);
  switch (trad.name) {
  case "ECDSA":
    return concatBytes(mldsaSignature, trad.curve.sign(representative, ecSecretKey(trad, tradSK), { format: "der" }));
  case "EdDSA":
    return concatBytes(mldsaSignature, trad.curve.sign(representative, tradSK));
  default: { // RSA
    let pkcs8 = PrivateKeyInfo.encode({ version: 0n, privateKeyAlgorithm: kRSAEncryption, privateKey: tradSK });
    let rsaKey = await crypto.subtle.importKey("pkcs8", pkcs8 as BufferSource, { name: trad.name, hash: trad.hash }, false, ["sign"]);
    return concatBytes(mldsaSignature, new Uint8Array(await crypto.subtle.sign({ name: trad.name, saltLength: trad.saltLength }, rsaKey, representative as BufferSource)));
  }
  }
}

/** The public key, as the certificate has it, of our private ML-DSA or composite ML-DSA key */
export function dsaPublicKey(privateKeyInfo: PrivateKeyInfo): Uint8Array {
  let { mldsa, trad } = SignatureKeyAlgorithm[privateKeyInfo.privateKeyAlgorithm.algorithm as string];
  assert(!privateKeyInfo.privateKeyAlgorithm.parameters, "The ML-DSA private key is malformed");
  if (!trad) {
    return mldsa.getPublicKey(mldsaSecretKey(mldsa, privateKeyInfo.privateKey));
  }
  // RFC 10073 section 4.2: the 32 bytes of the ML-DSA seed, then the private key of the traditional algorithm
  let tradSK = privateKeyInfo.privateKey.subarray(32);
  let tradPK = trad.name == "ECDSA" ? trad.curve.getPublicKey(ecSecretKey(trad, tradSK), false)
    : trad.name == "EdDSA" ? trad.curve.getPublicKey(tradSK)
    : RSAPublicKey.encode(RSAPrivateKey.decode(tradSK));
  return concatBytes(mldsa.keygen(privateKeyInfo.privateKey.subarray(0, 32)).publicKey, tradPK);
}

/**
 * Makes a new private key. Both parts of a composite key are new, RFC 10073 section 3.1.
 * @returns the key as PKCS#8: ML-DSA as its seed (RFC 9881 section 6), composite as the ML-DSA seed followed by the ECDSA or EdDSA key (RFC 10073 section 4.2)
 */
export function dsaGenerateKey(algorithm: string): Uint8Array<ArrayBuffer> {
  let { trad } = SignatureKeyAlgorithm[algorithm];
  let seed = crypto.getRandomValues(new Uint8Array(32));
  let privateKey: Uint8Array;
  if (!trad) {
    privateKey = MLPrivateKey.encode({ type: "seed", value: seed });
  } else {
    assert(trad.curve, "Composite keys with RSA are not supported");
    let tradSK = trad.curve.utils.randomSecretKey();
    // Without the public key, RFC 10073 section 4
    privateKey = concatBytes(seed, trad.name == "ECDSA" ? ECPrivateKey.encode({ version: 1n, privateKey: tradSK, parameters: Oid.encode(trad.oid) }) : tradSK);
  }
  return PrivateKeyInfo.encode({ version: 0n, privateKeyAlgorithm: { algorithm, parameters: undefined }, privateKey }) as Uint8Array<ArrayBuffer>;
}

/** M' of RFC 10073 section 2.2, with the empty context */
function messageRepresentative(label: string, preHash: string, message: Uint8Array): Uint8Array {
  let hash = preHash == "sha256" ? sha256(message) : preHash == "sha512" ? sha512(message) : shake256(message, { dkLen: 64 });
  return concatBytes(new TextEncoder().encode("CompositeAlgorithmSignatures2025"), new TextEncoder().encode(label), Uint8Array.of(0), hash);
}

/** The expanded ML-DSA private key from any of the forms of RFC 9881 section 6, whose seed and expanded key must match */
function mldsaSecretKey(mldsa: typeof ml_dsa44, privateKey: Uint8Array): Uint8Array {
  let { type, value } = MLPrivateKey.decode(privateKey);
  switch (type) {
  case "seed":
    return mldsa.keygen(value).secretKey;
  case "expandedKey":
    assert(value.length == mldsa.lengths.secretKey, "The ML-DSA private key has the wrong length");
    return value;
  default: { // both
    let secretKey = mldsa.keygen(value.seed).secretKey;
    assert(!indexedDB.cmp(secretKey, value.expandedKey), "The seed and the expanded key of the ML-DSA private key differ");
    return secretKey;
  }
  }
}

/** The ECDSA private key of a composite key: an `ECPrivateKey` with the curve. RFC 10073 section 4 */
function ecSecretKey(trad: TradAlgorithm, tradSK: Uint8Array): Uint8Array {
  let { version, privateKey, parameters } = ECPrivateKey.decode(tradSK);
  assert(version == 1n && parameters && Oid.decode(parameters) == trad.oid, "The EC part of the composite private key is malformed");
  return privateKey;
}

const kRSAEncryption = { algorithm: "rsaEncryption", parameters: Null.encode() };
