import { PublicKey } from "../PublicKey";
import { removeExpiredRotatingSubkeys } from "./AutoCryptV2";
import { EncryptionSystem } from "../enums";
import { assert } from "../../../util/util";
import type OpenPGP from "openpgp";

export class PGPPublicKey extends PublicKey {
  system = EncryptionSystem.PGP;
  /**
   * Armored (base64-encoded) public PGP key, i.e.
   * `-----BEGIN PGP PUBLIC KEY BLOCK-----` …
   * `-----END PGP PUBLIC KEY BLOCK-----`
   */
  declare publicKeyArmored: string;
  protected _openPGPPublicKey: OpenPGP.PublicKey | null = null; // cache only

  async openPGPPublicKey(openPGP?: OpenPGPModule): Promise<OpenPGP.PublicKey> {
    if (this._openPGPPublicKey) {
      return this._openPGPPublicKey;
    }
    openPGP ??= await import("openpgp");
    assert(this.publicKeyArmored, `Have no public key stored for ${this.userIDs.first} ${this.name}`);
    this._openPGPPublicKey = await openPGP.readKey({ armoredKey: this.publicKeyArmored });
    return this._openPGPPublicKey;
  }

  /** Whether it has an ML-KEM-768+X25519 encryption subkey (RFC 9980) */
  async hasPostQuantumSubkey(): Promise<boolean> {
    return (await this.openPGPPublicKey()).subkeys.some(subkey => subkey.getAlgorithmInfo().algorithm == "mlkem768X25519");
  }

  publicKeyAsFile(): File {
    return this.keyAsFile(this.publicKeyArmored, "application/pgp-keys", "PublicKey", "asc");
  }

  /** Reads a PGP public key from an armored file.
   * Factory function. */
  static async importPublicKey(armoredPublicKey: string): Promise<PGPPublicKey> {
    const openPGP = await import("openpgp");
    let key = new PGPPublicKey();
    let pgp = await openPGP.readKey({ armoredKey: armoredPublicKey });
    key.publicKeyArmored = await removeExpiredRotatingSubkeys(pgp) ? pgp.armor() : armoredPublicKey;
    await key.readFromOpenPGPKey(pgp);
    return key;
  }

  /** Adds what the same key that we received again has in addition,
   * e.g. a new subkey, a later expiry date or a revocation.
   * Keeps our trust level, name and settings of this key.
   * @returns whether this key changed */
  async merge(received: PGPPublicKey): Promise<boolean> {
    const openPGP = await import("openpgp");
    let ours = await this.openPGPPublicKey(openPGP);
    let theirs = await openPGP.readKey({ armoredKey: received.publicKeyArmored });
    let merged = await ours.update(await signedByPrimaryKey(theirs.toPublic(), openPGP));
    await removeExpiredRotatingSubkeys(merged);
    if (merged.armor() == ours.armor()) {
      return false;
    }
    await this.readFromOpenPGPKey(merged);
    if (await merged.isRevoked()) {
      this.obsolete = true;
    }
    this.publicKeyArmored = merged.armor();
    this._openPGPPublicKey = merged;
    return true;
  }

  protected async readFromOpenPGPKey(pgp: OpenPGP.Key) {
    this.id = pgp.getKeyID().toHex().toUpperCase();
    this.fingerprint = pgp.getFingerprint();
    this.created = pgp.getCreationTime();
    let expiry = await pgp.getExpirationTime();
    this.expires = expiry instanceof Date ? expiry : null;
    let pgpCipher = pgp.getAlgorithmInfo();
    let cipher = pgpCipher.algorithm;
    if (pgpCipher.curve) {
      cipher += "/" + pgpCipher.curve;
    }
    if (pgp.subkeys.some(subkey => subkey.getAlgorithmInfo().algorithm == "mlkem768X25519")) {
      cipher += ", mlkem768X25519";
    }
    this.cipher = cipher
      .replaceAll("Encrypt", "")
      .replaceAll("Sign", "")
      .replaceAll("Legacy", "")
      .replace(/ml(dsa|kem)(\d+)/g, "ML-$1-$2+") // mldsa65Ed25519 -> ML-DSA-65+ED25519
      .toUpperCase();
    this.keyLengthInBits = pgpCipher.bits;
    this.name ??= this.defaultName;
    this.userIDs.replaceAll(pgp.users.map(u => u.userID.email));
  }
}

/** Keeps of a received key only what its primary key signed: the signatures that it
 * made, and the user IDs and subkeys that it bound with a valid signature.
 * `update()` adds new user IDs and subkeys without checking their signatures, and
 * replaces the binding signature of a subkey with a newer one without checking it.
 * Also removes photos, and the certifications by other keys, which we don't use,
 * so that nobody can bloat the key with them. */
async function signedByPrimaryKey(key: OpenPGP.PublicKey, openPGP: OpenPGPModule): Promise<OpenPGP.PublicKey> {
  let primaryKey = key.keyPacket;
  let types = openPGP.enums.signature;
  async function valid(signatures: OpenPGP.SignaturePacket[], type: OpenPGP.enums.signature, data: object) {
    let isValid = await Promise.all(signatures.map(signature => signature.verify(primaryKey, type, data).then(() => true, () => false)));
    return signatures.filter((signature, i) => isValid[i]);
  }
  key.revocationSignatures = await valid(key.revocationSignatures, types.keyRevocation, { key: primaryKey });
  (key as any).directSignatures = await valid((key as any).directSignatures, types.key, { key: primaryKey });
  for (let user of key.users) {
    let data = { key: primaryKey, userID: user.userID };
    user.selfCertifications = await valid(user.selfCertifications, types.certGeneric, data);
    user.revocationSignatures = await valid(user.revocationSignatures, types.certRevocation, data);
    user.otherCertifications = [];
  }
  for (let subkey of key.subkeys) {
    let data = { key: primaryKey, bind: subkey.keyPacket };
    subkey.bindingSignatures = await valid(subkey.bindingSignatures, types.subkeyBinding, data);
    subkey.revocationSignatures = await valid(subkey.revocationSignatures, types.subkeyRevocation, data);
  }
  key.users = key.users.filter(user => user.selfCertifications.length);
  key.subkeys = key.subkeys.filter(subkey => subkey.bindingSignatures.length);
  return key;
}

export type OpenPGPModule = typeof import("openpgp");
