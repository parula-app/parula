import type OpenPGP from "openpgp";

/** `T_ac2`, when the primary key and the fallback subkey of every Autocrypt v2 certificate were created */
const kAutoCryptV2Created = 0x6a44587f * 1000; // 2026-06-30T23:59:59Z

/**
 * Autocrypt v2 certificates have a v6 Ed25519 primary key, a post-quantum
 * "fallback" encryption subkey that never expires, and post-quantum "rotating"
 * encryption subkeys, each of which expires a few days after it was created.
 * Nothing marks the certificate as such, so this recognizes it by its structure.
 * <https://www.ietf.org/archive/id/draft-autocrypt-openpgp-v2-cert-03.html#section-3.1>
 *
 * @returns the rotating subkeys whose binding signature verifies, including those that expired.
 *   Empty, if this is not an Autocrypt v2 certificate.
 */
async function rotatingSubkeys(key: OpenPGP.PublicKey): Promise<{ subkey: OpenPGP.Subkey, expires: number }[]> {
  const { enums } = await import("openpgp");
  if (!(key.keyPacket.version == 6 &&
      key.keyPacket.algorithm == enums.publicKey.ed25519 &&
      key.keyPacket.created.getTime() == kAutoCryptV2Created)) {
    return [];
  }
  // `null`: Whether the signatures verify, also those of subkeys that expired
  let directSignature: OpenPGP.SignaturePacket;
  try {
    directSignature = await key.getPrimarySelfSignature(null);
  } catch (ex) { // openpgp.js: no direct-key signature verifies, so this is no valid v6 certificate
    return [];
  }
  // 0x08: SEIPDv2, RFC 9580 section 5.2.3.32. `enums.features` is missing in the types of openpgp.js.
  if (directSignature.keyExpirationTime || !(directSignature.features?.[0] & 0x08)) {
    return [];
  }
  let hasFallback = false;
  let rotating = [];
  for (let subkey of key.subkeys) {
    let signature: OpenPGP.SignaturePacket;
    try {
      signature = await subkey.verify(null);
    } catch (ex) { // openpgp.js: no binding signature verifies, or the subkey is revoked. Never encrypt to it.
      continue;
    }
    let created = subkey.keyPacket.created.getTime();
    if (subkey.keyPacket.algorithm != enums.publicKey.mlkem768X25519) {
      continue;
    }
    if (created == kAutoCryptV2Created && !signature.keyExpirationTime &&
        signature.keyFlags?.[0] == (enums.keyFlags.encryptCommunication | enums.keyFlags.encryptStorage)) {
      hasFallback = true;
    } else if (signature.keyExpirationTime && signature.created.getTime() == created &&
        signature.keyFlags?.[0] == enums.keyFlags.encryptCommunication) {
      rotating.push({ subkey, expires: created + signature.keyExpirationTime * 1000 });
    }
  }
  return hasFallback ? rotating : [];
}

/**
 * Which subkey of an Autocrypt v2 certificate to encrypt to:
 * Of the rotating subkeys that are valid now, the one that expires first,
 * so that the recipient can delete the message for good as soon as possible.
 * Never the fallback subkey, while a rotating subkey is valid.
 * <https://www.ietf.org/archive/id/draft-autocrypt-openpgp-v2-cert-03.html#section-4.3>
 *
 * @returns undefined, if no rotating subkey is valid, or this is not an Autocrypt v2 certificate.
 *   openpgp.js then encrypts to the newest valid subkey, which is the fallback subkey
 *   of an Autocrypt v2 certificate whose rotating subkeys all expired.
 *   Not null: openpgp.js `encrypt()` also passes `encryptionKeyIDs` to `sign()`
 *   as the user IDs of the recipients, and fails on null.
 */
export async function autoCryptV2EncryptionKeyID(key: OpenPGP.PublicKey): Promise<OpenPGP.KeyID | undefined> {
  for (let { subkey } of (await rotatingSubkeys(key)).sort((a, b) => a.expires - b.expires)) {
    // Not expired, not revoked, and not created in the future
    try {
      await subkey.verify();
    } catch (ex) { // openpgp.js: expired, revoked, or no binding signature verifies now
      continue;
    }
    return subkey.getKeyID();
  }
  return undefined;
}

/**
 * Removes the rotating subkeys that expired from an Autocrypt v2 certificate:
 * Nobody may encrypt to them anymore, and the certificate gets a new rotating
 * subkey every few days, so it would only grow. Leaves all other keys as they are.
 * <https://www.ietf.org/archive/id/draft-autocrypt-openpgp-v2-cert-03.html#section-4.2.1>
 *
 * @returns whether it removed a subkey
 */
export async function removeExpiredRotatingSubkeys(key: OpenPGP.PublicKey): Promise<boolean> {
  let expired = (await rotatingSubkeys(key))
    .filter(rotating => rotating.expires <= Date.now())
    .map(rotating => rotating.subkey);
  key.subkeys = key.subkeys.filter(subkey => !expired.includes(subkey));
  return expired.length > 0;
}
