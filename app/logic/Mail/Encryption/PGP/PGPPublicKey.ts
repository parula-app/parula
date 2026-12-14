import { PublicKey } from "../PublicKey";
import { removeExpiredRotatingSubkeys } from "./AutoCryptV2";
import { EncryptionSystem, TrustLevel } from "../enums";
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

  protected async readFromOpenPGPKey(pgp: OpenPGP.Key) {
    this.id = pgp.getKeyID().toHex().toUpperCase();
    this.fingerprint = pgp.getFingerprint();
    this.trustLevel = TrustLevel.Sender;
    this.created = pgp.getCreationTime();
    let expiry = await pgp.getExpirationTime();
    if (expiry instanceof Date) {
      this.expires = expiry;
    }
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
    this.name = this.defaultName;
    this.userIDs.replaceAll(pgp.users.map(u => u.userID.email));
  }
}

export type OpenPGPModule = typeof import("openpgp");
