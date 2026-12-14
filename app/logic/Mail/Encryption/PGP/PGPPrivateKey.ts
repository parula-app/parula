import { PGPPublicKey, type OpenPGPModule } from "./PGPPublicKey";
import type { PrivateKey } from "../PrivateKey";
import type { PublicKey } from "../PublicKey";
import type { MailIdentity } from "../../MailIdentity";
import { sanitize } from "../../../../../lib/util/sanitizeDatatypes";
import { notifyChangedProperty } from "../../../util/Observable";
import { assert } from "../../../util/util";
import type OpenPGP from "openpgp";

export class PGPPrivateKey extends PGPPublicKey implements PrivateKey {
  /**
   * Armored private PGP key, i.e.
   * `-----BEGIN PGP PRIVATE KEY BLOCK-----` …
   * `-----END PGP PRIVATE KEY BLOCK-----`
   * This is super secret and should never leak.
   */
  protected privateKeyArmored: string;
  passphrase: string;
  //revocationCertificate: string;
  protected _openPGPPrivateKey: OpenPGP.PrivateKey | null = null; // cache only

  /** User wishes to sign all outgoing emails */
  @notifyChangedProperty
  useToSign = false;
  @notifyChangedProperty
  didBackup = false;
  justCreated = false;

  /** User wishes to send encrypted emails whenever possible */
  get encryptByDefault(): boolean {
    return this._encryptByDefault;
  }
  set encryptByDefault(val: boolean) {
    this._encryptByDefault = val;
    if (this._encryptByDefault) {
      this.useToSign = true;
    }
  }

  async openPGPPrivateKey(openPGP?: OpenPGPModule): Promise<OpenPGP.PrivateKey> {
    if (this._openPGPPrivateKey) {
      return this._openPGPPrivateKey;
    }
    openPGP ??= await import("openpgp");
    assert(this.privateKeyArmored, `Have no private key stored for ${this.userIDs.first} ${this.name}`);
    let key = await openPGP.readPrivateKey({ armoredKey: this.privateKeyArmored });
    if (this.passphrase) {
      key = await openPGP.decryptKey({ privateKey: key, passphrase: this.passphrase });
    }
    this._openPGPPrivateKey = key;
    return key;
  }

  get keyParts(): (PublicKey & PrivateKey)[] {
    return [this];
  }

  addToIdentity(identity: MailIdentity) {
    identity.encryptionPrivateKeys.add(this);
  }

  publicKey(): PGPPublicKey {
    let publicKey = new PGPPublicKey();
    publicKey.fromJSON(this.toJSON());
    return publicKey;
  }

  async privateKeyAsFile(): Promise<File> {
    return this.keyAsFile(this.privateKeyArmored, "application/pgp-secret-keys", "SecretKey", "asc");
  }

  /** Adds an ML-KEM-768+X25519 encryption subkey, like new keys have, if the key has none.
   * Apps that know ML-KEM-768+X25519 then encrypt to it, so apps that don't know it can't
   * read these mails, even with this secret key.
   * The caller saves the identity. */
  async addPostQuantumSubkey() {
    if (await this.hasPostQuantumSubkey()) {
      return;
    }
    const openPGP = await import("openpgp");
    // A v4 key gets a v4 subkey. RFC 9980 section 3.5
    let openpgpKey = await this.openPGPPrivateKey(openPGP);
    let key = await openpgpKey.addSubkey({ type: "pqc" });
    let privateKey = this.passphrase
      ? await openPGP.encryptKey({ privateKey: key, passphrase: this.passphrase })
      : key;
    this.privateKeyArmored = privateKey.armor();
    this._openPGPPrivateKey = key;
    this._openPGPPublicKey = key.toPublic();
    this.publicKeyArmored = this._openPGPPublicKey.armor();
    this.cipher += ", ML-KEM-768+X25519";
    this.didBackup = false; // The earlier backup lacks the new subkey, so it can't read the mails to it
    this.notifyObservers();
  }

  /** Generates a new private key from scratch.
   * Factory function. */
  static async createNewPrivateKey(options: {
    realname: string,
    emailAddress: string,
    /** A v6 key with ML-DSA-65+Ed25519 and an ML-KEM-768+X25519 subkey.
     * Many apps can't read v6 keys yet. */
    postQuantumSignatures?: boolean,
  }): Promise<PGPPrivateKey> {
    const openPGP = await import("openpgp");
    let passphrase = crypto.randomUUID();
    const durationInSeconds = 3600 * 24 * 365 * 20; // 20 years
    let expiry = new Date();
    expiry.setDate(expiry.getDate() + 365 * 20);
    let { privateKey, publicKey, revocationCertificate } = await openPGP.generateKey({
      userIDs: [{
        name: options.realname,
        email: options.emailAddress,
      }],
      passphrase: passphrase, // protects the private key
      keyExpirationTime: durationInSeconds,
      format: "armored",
      ...(options.postQuantumSignatures ? {
        type: "pqc",
        config: {
          v6Keys: true, // ML-DSA-65+Ed25519 only in v6 keys. RFC 9980 section 3.5
          // Protects the secret key with AEAD, and asks senders for v2 SEIPD (AEAD). RFC 9580 section 13.7
          aeadProtect: true,
          // AES-256 with OCB first, RFC 9980 section 7.1. OCB is the AEAD mode that every app must have,
          // RFC 9580 section 9.6, so they can also read the secret key in our backup file.
          preferredAEADAlgorithm: openPGP.enums.aead.ocb,
        },
      } : {
        type: "ecc",
        curve: "curve25519Legacy",
        // A v4 key, because many apps can't read v6 keys yet. They encrypt to the classic subkey,
        // and apps that know ML-KEM-768+X25519 to the post-quantum subkey. RFC 9980 section 3.5
        subkeys: [{}, { type: "pqc" }],
      }),
    });
    let key = await PGPPrivateKey.importPrivateKey(privateKey, passphrase);
    key.publicKeyArmored = publicKey;
    //key.revocationCertificate = revocationCertificate;
    key.passphrase = passphrase;
    return key;
  }

  /**
   * Reads a PGP private key from an armored file.
   * Factory function.
   * @param passphrase
   *     If passphrase is given, it decrypts it.
   *     If no passphrase is passed, it assumes that the file is not encrypted. */
  static async importPrivateKey(armoredPrivateKey: string, passphrase?: string): Promise<PGPPrivateKey> {
    const openPGP = await import("openpgp");
    let key = new PGPPrivateKey();
    key.privateKeyArmored = armoredPrivateKey;
    key.passphrase = passphrase;
    let pr = await openPGP.readPrivateKey({ armoredKey: armoredPrivateKey });
    if (passphrase) {
      pr = await openPGP.decryptKey({ privateKey: pr, passphrase: passphrase });
    }
    await key.readFromOpenPGPKey(pr);
    key.publicKeyArmored = pr.toPublic().armor();
    key.justCreated = true;
    return key;
  }

  /** Whether the user needs to enter the passphrase of this key, before `importPrivateKey()` can read it */
  static async needsPassphrase(armoredPrivateKey: string): Promise<boolean> {
    const openPGP = await import("openpgp");
    let key = await openPGP.readPrivateKey({ armoredKey: armoredPrivateKey });
    return !key.isDecrypted();
  }

  toPrivateJSON() {
    let json = this.toJSON();
    json.privateKeyArmored = this.privateKeyArmored;
    json.passphrase = this.passphrase;
    //json.revocationCertificate = this.revocationCertificate;
    json.useToSign = this.useToSign;
    json.didBackup = this.didBackup;
    return json;
  }
  fromPrivateJSON(json: any) {
    this.fromJSON(json);
    this.privateKeyArmored = sanitize.nonemptystring(json.privateKeyArmored, null);
    this.passphrase = sanitize.nonemptystring(json.passphrase, null);
    //this.revocationCertificate = sanitize.nonemptystring(json.revocationCertificate, null);
    this.useToSign = sanitize.boolean(json.useToSign, null);
    this.didBackup = sanitize.boolean(json.didBackup, null);
  }
}
