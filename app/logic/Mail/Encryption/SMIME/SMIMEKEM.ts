import { ECPrivateKey, MLPrivateKey, Null, Oid, PrivateKeyInfo, RSAPrivateKey, RSAPublicKey, SubjectPublicKeyInfo } from "./SMIMEASN1";
import { assert } from "../../../util/util";
import { ml_kem512, ml_kem768, ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { x448 } from "@noble/curves/ed448.js";
import { p256, p384, p521 } from "@noble/curves/nist.js";
import { brainpoolP256r1, brainpoolP384r1 } from "@noble/curves/misc.js";
import { sha3_256 } from "@noble/hashes/sha3.js";
import { concatBytes } from "@noble/hashes/utils.js";

/**
 * The key encapsulation mechanisms (KEM) that we read and write in a `KEMRecipientInfo` (RFC 9629),
 * by the name of their OID: ML-KEM (FIPS 203, RFC 9935, RFC 9936), and composite ML-KEM, which
 * combines ML-KEM with RSA-OAEP or ECDH, so that the message stays secret as long as one of them
 * is unbroken (draft-ietf-lamps-pq-composite-kem-24 section 6).
 * `trad` is the size of the RSA key in bits, or the curve, `curve` its OID, and `label` goes into the KEM combiner.
 */
export const KEMAlgorithm: Record<string, { name: string, mlkem: typeof ml_kem768, trad?: number | ECDHCurve, curve?: string, label?: string }> = {
  mlKem512: { name: "ML-KEM-512", mlkem: ml_kem512 },
  mlKem768: { name: "ML-KEM-768", mlkem: ml_kem768 },
  mlKem1024: { name: "ML-KEM-1024", mlkem: ml_kem1024 },
  "MLKEM768-RSA2048-SHA3-256": { name: "ML-KEM-768+RSA-2048", mlkem: ml_kem768, trad: 2048, label: "MLKEM768-RSAOAEP2048" },
  "MLKEM768-RSA3072-SHA3-256": { name: "ML-KEM-768+RSA-3072", mlkem: ml_kem768, trad: 3072, label: "MLKEM768-RSAOAEP3072" },
  "MLKEM768-RSA4096-SHA3-256": { name: "ML-KEM-768+RSA-4096", mlkem: ml_kem768, trad: 4096, label: "MLKEM768-RSAOAEP4096" },
  "MLKEM768-X25519-SHA3-256": { name: "ML-KEM-768+X25519", mlkem: ml_kem768, trad: x25519, label: "\\.//^\\" },
  "MLKEM768-ECDH-P256-SHA3-256": { name: "ML-KEM-768+P-256", mlkem: ml_kem768, trad: p256, curve: "secp256r1", label: "MLKEM768-P256" },
  "MLKEM768-ECDH-P384-SHA3-256": { name: "ML-KEM-768+P-384", mlkem: ml_kem768, trad: p384, curve: "secp384r1", label: "MLKEM768-P384" },
  "MLKEM768-ECDH-brainpoolP256r1-SHA3-256": { name: "ML-KEM-768+brainpoolP256r1", mlkem: ml_kem768, trad: brainpoolP256r1, curve: "brainpoolP256r1", label: "MLKEM768-BP256" },
  "MLKEM1024-RSA3072-SHA3-256": { name: "ML-KEM-1024+RSA-3072", mlkem: ml_kem1024, trad: 3072, label: "MLKEM1024-RSAOAEP3072" },
  "MLKEM1024-ECDH-P384-SHA3-256": { name: "ML-KEM-1024+P-384", mlkem: ml_kem1024, trad: p384, curve: "secp384r1", label: "MLKEM1024-P384" },
  "MLKEM1024-ECDH-brainpoolP384r1-SHA3-256": { name: "ML-KEM-1024+brainpoolP384r1", mlkem: ml_kem1024, trad: brainpoolP384r1, curve: "brainpoolP384r1", label: "MLKEM1024-BP384" },
  "MLKEM1024-X448-SHA3-256": { name: "ML-KEM-1024+X448", mlkem: ml_kem1024, trad: x448, label: "MLKEM1024-X448" },
  "MLKEM1024-ECDH-P521-SHA3-256": { name: "ML-KEM-1024+P-521", mlkem: ml_kem1024, trad: p521, curve: "secp521r1", label: "MLKEM1024-P521" },
};

/** What we use of the curves of @noble/curves */
interface ECDHCurve {
  getPublicKey(secretKey: Uint8Array, isCompressed?: boolean): Uint8Array;
  getSharedSecret(secretKey: Uint8Array, publicKey: Uint8Array): Uint8Array;
  utils: { randomSecretKey(): Uint8Array };
  lengths: { publicKey?: number, publicKeyUncompressed?: number, publicKeyHasPrefix?: boolean };
}

/**
 * Makes a new shared secret for the owner of the public key. Composite ML-KEM: draft section 3.2
 * @param publicKey from the certificate of the recipient
 * @returns the ciphertext for the recipient, and the shared secret
 */
export async function kemEncapsulate(publicKey: SubjectPublicKeyInfo): Promise<{ cipherText: Uint8Array, sharedSecret: Uint8Array }> {
  let { mlkem, trad, label } = KEMAlgorithm[publicKey.algorithmIdentifier.algorithm as string];
  let key = publicKey.subjectPublicKey.data;
  // RFC 9935 section 3, composite draft section 5.3
  assert(!publicKey.algorithmIdentifier.parameters && !publicKey.subjectPublicKey.unused, "The KEM key of the certificate is malformed");
  if (!trad) {
    return mlkem.encapsulate(key);
  }
  let { cipherText, sharedSecret } = mlkem.encapsulate(key.subarray(0, mlkem.lengths.publicKey));
  let tradPK = key.subarray(mlkem.lengths.publicKey);
  let tradSS: Uint8Array;
  let tradCT: Uint8Array;
  if (typeof trad == "number") {
    tradSS = crypto.getRandomValues(new Uint8Array(32));
    tradCT = new Uint8Array(await crypto.subtle.encrypt("RSA-OAEP", await rsaOAEPKey(trad, tradPK), tradSS as BufferSource));
  } else {
    let ephemeralKey = trad.utils.randomSecretKey();
    tradCT = trad.getPublicKey(ephemeralKey, false);
    tradSS = ecdh(trad, ephemeralKey, tradPK);
  }
  return {
    cipherText: concatBytes(cipherText, tradCT),
    sharedSecret: sha3_256(concatBytes(sharedSecret, tradSS, tradCT, tradPK, new TextEncoder().encode(label))),
  };
}

/**
 * Recovers the shared secret from the ciphertext with our private key. Composite ML-KEM: draft section 3.3
 * ML-KEM rejects implicitly: a changed ciphertext gives another secret, which the key unwrap then refuses.
 * @param privateKeyInfo our private key
 * @throws if the ciphertext is malformed
 */
export async function kemDecapsulate(privateKeyInfo: PrivateKeyInfo, cipherText: Uint8Array): Promise<Uint8Array> {
  let { mlkem, trad, label } = KEMAlgorithm[privateKeyInfo.privateKeyAlgorithm.algorithm as string];
  if (!trad) {
    return mlkem.decapsulate(cipherText, mlkemSecretKey(mlkem, privateKeyInfo.privateKey));
  }
  let sharedSecret = mlkem.decapsulate(cipherText.subarray(0, mlkem.lengths.cipherText), mlkem.keygen(privateKeyInfo.privateKey.subarray(0, 64)).secretKey);
  let tradSK = privateKeyInfo.privateKey.subarray(64);
  let tradCT = cipherText.subarray(mlkem.lengths.cipherText);
  let tradSS: Uint8Array;
  if (typeof trad == "number") {
    assert(tradCT.length == trad / 8, "The RSA-OAEP ciphertext has the wrong length");
    let key = await crypto.subtle.importKey("pkcs8", PrivateKeyInfo.encode({ version: 0n, privateKeyAlgorithm: kRSAEncryption, privateKey: tradSK }) as BufferSource, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
    tradSS = new Uint8Array(await crypto.subtle.decrypt("RSA-OAEP", key, tradCT as BufferSource));
  } else {
    tradSS = ecdh(trad, ecSecretKey(privateKeyInfo, tradSK), tradCT);
  }
  let tradPK = kemPublicKey(privateKeyInfo).subarray(mlkem.lengths.publicKey);
  return sha3_256(concatBytes(sharedSecret, tradSS, tradCT, tradPK, new TextEncoder().encode(label)));
}

/** The public key, as the certificate has it, of our private ML-KEM or composite ML-KEM key */
export function kemPublicKey(privateKeyInfo: PrivateKeyInfo): Uint8Array {
  let { mlkem, trad } = KEMAlgorithm[privateKeyInfo.privateKeyAlgorithm.algorithm as string];
  assert(!privateKeyInfo.privateKeyAlgorithm.parameters, "The KEM private key is malformed");
  if (!trad) {
    return mlkem.getPublicKey(mlkemSecretKey(mlkem, privateKeyInfo.privateKey));
  }
  // Composite draft section 4.2: the 64 bytes of the ML-KEM seed, then the private key of the traditional algorithm
  let tradSK = privateKeyInfo.privateKey.subarray(64);
  let tradPK = typeof trad == "number"
    ? RSAPublicKey.encode(RSAPrivateKey.decode(tradSK))
    : trad.getPublicKey(ecSecretKey(privateKeyInfo, tradSK), false);
  return concatBytes(mlkem.keygen(privateKeyInfo.privateKey.subarray(0, 64)).publicKey, tradPK);
}

/**
 * Makes a new private key. Both parts of a composite key are new, composite draft section 3.1.
 * @returns the key as PKCS#8: ML-KEM as its seed (RFC 9935 section 6), composite as the ML-KEM seed followed by the ECDH key (composite draft section 4.2)
 */
export function kemGenerateKey(algorithm: string): Uint8Array<ArrayBuffer> {
  let { trad, curve } = KEMAlgorithm[algorithm];
  let seed = crypto.getRandomValues(new Uint8Array(64));
  let privateKey: Uint8Array;
  if (!trad) {
    privateKey = MLPrivateKey.encode({ type: "seed", value: seed });
  } else {
    assert(typeof trad != "number", "Composite keys with RSA are not supported");
    let tradSK = trad.utils.randomSecretKey();
    // Without the public key, composite draft section 4
    privateKey = concatBytes(seed, curve ? ECPrivateKey.encode({ version: 1n, privateKey: tradSK, parameters: Oid.encode(curve) }) : tradSK);
  }
  return PrivateKeyInfo.encode({ version: 0n, privateKeyAlgorithm: { algorithm, parameters: undefined }, privateKey }) as Uint8Array<ArrayBuffer>;
}

/** The expanded ML-KEM private key from any of the forms of RFC 9935 section 6, checked as its section 8 requires */
function mlkemSecretKey(mlkem: typeof ml_kem768, privateKey: Uint8Array): Uint8Array {
  let { type, value } = MLPrivateKey.decode(privateKey);
  switch (type) {
  case "seed":
    return mlkem.keygen(value).secretKey;
  case "expandedKey":
    // `decapsulate()` checks its hash, FIPS 203 section 7.3
    assert(value.length == mlkem.lengths.secretKey, "The ML-KEM private key has the wrong length");
    return value;
  default: { // both
    let secretKey = mlkem.keygen(value.seed).secretKey;
    assert(!indexedDB.cmp(secretKey, value.expandedKey), "The seed and the expanded key of the ML-KEM private key differ");
    return secretKey;
  }
  }
}

/** The private key of the curve of a composite key: raw for X25519 and X448, else an `ECPrivateKey` with the curve. Composite draft section 4 */
function ecSecretKey(privateKeyInfo: PrivateKeyInfo, tradSK: Uint8Array): Uint8Array {
  let { curve } = KEMAlgorithm[privateKeyInfo.privateKeyAlgorithm.algorithm as string];
  if (!curve) {
    return tradSK;
  }
  let { version, privateKey, parameters } = ECPrivateKey.decode(tradSK);
  assert(version == 1n && parameters && Oid.decode(parameters) == curve, "The EC part of the composite private key is malformed");
  return privateKey;
}

/** The secret of the ECDH key agreement: the x coordinate, SP 800-56A section 5.7.1.2, RFC 7748 section 6 */
function ecdh(curve: ECDHCurve, secretKey: Uint8Array, publicKey: Uint8Array): Uint8Array {
  // Only uncompressed points, composite draft section 4
  assert(publicKey.length == (curve.lengths.publicKeyUncompressed ?? curve.lengths.publicKey), "The ECDH key has the wrong length");
  let secret = curve.getSharedSecret(secretKey, publicKey);
  return curve.lengths.publicKeyHasPrefix ? secret.subarray(1) : secret;
}

/** The RSA key of a composite public key, with exactly as many bits as the composite algorithm says. Composite draft section 6.1 */
async function rsaOAEPKey(bits: number, rsaPublicKey: Uint8Array): Promise<CryptoKey> {
  assert(RSAPublicKey.decode(rsaPublicKey).n.toString(2).length == bits, "The RSA key of the certificate has the wrong size");
  let spki = SubjectPublicKeyInfo.encode({ algorithmIdentifier: kRSAEncryption, subjectPublicKey: { unused: 0, data: rsaPublicKey } });
  return await crypto.subtle.importKey("spki", spki as BufferSource, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
}

const kRSAEncryption = { algorithm: "rsaEncryption", parameters: Null.encode() };
