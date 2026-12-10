import type { PublicKey } from "./PublicKey";
import type { MailIdentity } from "../MailIdentity";

/** Added to `PublicKey` */
export interface PrivateKey {
  /** User wishes to sign all outgoing emails */
  useToSign: boolean;
  didBackup: boolean;
  /** Set when the key is created.
   * Do not save this property. It should be false on load. */
  justCreated: boolean;
  // Decrypt the private key
  passphrase: string;

  /** User wishes to send encrypted emails whenever possible */
  encryptByDefault: boolean;

  /** With the secret key, for a backup or for another app. Opening it needs our `passphrase`, if we have one. */
  privateKeyAsFile(): Promise<File>;

  /** A copy without the secret key, with our name and trust, e.g. for where a public key is shown or saved. See #1916 */
  publicKey(): PublicKey;

  /** This key, and its separate key for encryption, if it has one, e.g. `SMIMEPrivateKey.encryptionKey` */
  readonly keyParts: (PublicKey & PrivateKey)[];

  /** Adds this new key of ours to the identity */
  addToIdentity(identity: MailIdentity): void;

  /** With the secret key and passphrase, only for our identity config. `toJSON()` has only the public key, so it can't leak into mails or contacts. */
  toPrivateJSON(): any;
  fromPrivateJSON(json: any): void;
}
