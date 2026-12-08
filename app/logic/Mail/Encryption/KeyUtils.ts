import type { PublicKey } from "./PublicKey";
import type { PrivateKey } from "./PrivateKey";
import type { Person } from "../../Abstract/Person";
import type { PersonUID } from "../../Abstract/PersonUID";
import { PGPPrivateKey } from "./PGP/PGPPrivateKey";
import { PGPPublicKey } from "./PGP/PGPPublicKey";
import { SMIMEPrivateKey } from "./SMIME/SMIMEPrivateKey";
import { SMIMEPublicKey } from "./SMIME/SMIMEPublicKey";
import { PKCS12 } from "./SMIME/PKCS12";
import { Any } from "./SMIME/SMIMEASN1";
import { readAutoCryptKeys } from "./PGP/AutoCrypt";
import { publicKeyFromJSON } from "./KeyFromJSON";
import { EncryptionSystem, trustOrder } from "./enums";
import type { EMail } from "../EMail";
import { findAllIdentities, type MailIdentity } from "../MailIdentity";
import { appGlobal } from "../../app";
import { UserError, assert } from "../../util/util";
import { gt } from "../../../l10n/l10n";

/** The key that signed the email, by fingerprint, because another PGP key can
 * have the same 64-bit key ID, and an S/MIME key pair can have several certificates.
 * The contact's or our own copy of the key, if we have it, else the one from the email. */
export async function getPublicKeyByFingerprint(fingerprint: string | null, email?: EMail): Promise<PublicKey | null> {
  if (!fingerprint) {
    return null;
  }
  let signedPublicKey = email?.signedPublicKey?.fingerprint == fingerprint ? email.signedPublicKey : null;
  if (!signedPublicKey && email?.signedPublicKeyJSON) {
    let key = publicKeyFromJSON(email.signedPublicKeyJSON);
    if (key.fingerprint == fingerprint) {
      email.signedPublicKey = key;
      signedPublicKey = key;
    }
  }
  if (email?.from) {
    let person = email.from.findPerson();
    if (person) {
      for (let key of person.encryptionPublicKeys.each) {
        if (key.fingerprint == fingerprint) {
          return key;
        }
      }
    }
  } else {
    for (let person of appGlobal.persons.each) {
      for (let key of person.encryptionPublicKeys.each) {
        if (key.fingerprint == fingerprint) {
          return key;
        }
      }
    }
  }
  for (let identity of findAllIdentities()) {
    for (let key of identity.encryptionPrivateKeys.each) {
      if (key.fingerprint == fingerprint) {
        return key.publicKey();
      }
    }
  }
  if (signedPublicKey) {
    return signedPublicKey;
  }
  if (email && email.system != EncryptionSystem.SMIME) {
    let key = await readAutoCryptKeys(email);
    if (key?.fingerprint == fingerprint) {
      return key;
    }
  }
  if (email) {
    // Last resort, when the contact had the key as we saved the message, but no longer has it
    await email.loadMIME(); // calls `rememberSigner()` via processors
    if (email.signedPublicKey?.fingerprint == fingerprint) {
      await email.saveWritablePropsLocally();
      return email.signedPublicKey;
    }
  }
  return null;
}

/** For composer, which recipient key to use for encrypting the outgoing email */
export function getPublicKeyForPerson<T extends PublicKey>(person: Person, keyType?: new () => T): T | null {
  if (!person || person.encryptionPublicKeys.isEmpty) {
    return null;
  }
  let keys = person.encryptionPublicKeys.filterOnce(key => isUsableKey(key, keyType) && mayUseKeyOf(person, key)).contents
    .sort((a, b) => b.encryptionPreference - a.encryptionPreference);
  return (keys.find(key => key.encryptByDefault) ?? keys[0]) as T;
}

/** For composer, which recipient key to use for encrypting the outgoing email.
 * Also considers the key that we know only for this email address, e.g. the
 * certificate with which the recipient signed the email that we are replying to. */
export function getPublicKeyForPersonUID<T extends PublicKey>(uid: PersonUID, keyType?: new () => T): T | null {
  let person = uid?.findPerson();
  let saved = getPublicKeyForPerson(person, keyType);
  if (saved) {
    return saved;
  }
  let known = uid?.encryptionPublicKey;
  return isUsableKey(known, keyType) && (!person || mayUseKeyOf(person, known)) ? known : null;
}

/** Whether we may use this key of the contact, to encrypt to them, or to verify
 * their signature: only if no valid key of the contact is trusted more, also not
 * one of the other encryption system. Anybody can send a key in the AutoCrypt
 * header of a mail with the contact's address, and a key that the user confirmed
 * is better than one that a CA confirmed. */
export function mayUseKeyOf(person: Person, key: PublicKey): boolean {
  return !person.encryptionPublicKeys.some(other => !other.obsolete && trustOrder(other.trustLevel) > trustOrder(key.trustLevel));
}

export function isUsableKey<T extends PublicKey>(key: PublicKey | null, keyType?: new () => T): key is T {
  return !!key && !key.obsolete && key.usableForEncryption() && (!keyType || key instanceof keyType);
}

/** For composer, which own key to use for signing the outgoing email
 * @param forSigning Only a key that can sign, not e.g. an ML-KEM key */
export function getMyPrivateKey<T extends PublicKey & PrivateKey>(identity: MailIdentity, keyType?: new () => T, forSigning = false): T | null {
  if (!identity || identity.encryptionPrivateKeys.isEmpty) {
    return null;
  }
  let keys = identity.encryptionPrivateKeys.filterOnce(key => !key.obsolete && (!keyType || key instanceof keyType) && (!forSigning || key.usableForSigning()));
  return (keys.find(key => key.encryptByDefault && key.useToSign) ??
    keys.find(key => key.useToSign) ??
    keys.first) as T | null;
}

/** For sending, which own key signs the outgoing email: the one that the
 * composer chose, `mail.signPrivateKey`, if it is of this type.
 * If that key can't sign, e.g. an ML-KEM key, another key of the identity,
 * as with separate certificates for signing and encryption (RFC 8551 section 2.5.3). */
export function getMySigningKey<T extends PublicKey & PrivateKey>(mail: EMail, keyType: new () => T): T | null {
  let key = mail.signPrivateKey instanceof keyType ? mail.signPrivateKey : getMyPrivateKey(mail.identity, keyType);
  return key?.usableForSigning() ? key : getMyPrivateKey(mail.identity, keyType, true) ?? key;
}

/** Our keys as the user sees them: each key, with its separate key for encryption, if it has one */
export function keyPairs<T extends PublicKey & PrivateKey>(keys: T[]): T[][] {
  return keys.map(key => withEncryptionKey(key) as T[]);
}

/** Our key, and its separate key for encryption, if it has one (`SMIMEPrivateKey.encryptionKey`) */
export function withEncryptionKey(key: PublicKey & PrivateKey): (PublicKey & PrivateKey)[] {
  return key instanceof SMIMEPrivateKey && key.encryptionKey ? [key, key.encryptionKey] : [key];
}

/** All our keys of this identity, also the separate keys for encryption, which are not
 * in `identity.encryptionPrivateKeys`, e.g. to find the key that a message was encrypted to */
export function getMyKeys(identity: MailIdentity): (PublicKey & PrivateKey)[] {
  return identity.encryptionPrivateKeys.contents.flatMap(withEncryptionKey);
}

/** Adds our new key to the identity. Our S/MIME keys for signing and for encryption pair up, see `SMIMEPrivateKey.pairUp()`. */
export function addMyKey(identity: MailIdentity, key: PublicKey & PrivateKey) {
  identity.encryptionPrivateKeys.add(key);
  if (key instanceof SMIMEPrivateKey && key.certificate) {
    key.pairUp(identity.encryptionPrivateKeys);
  }
}

/** Our own key with this fingerprint, of any identity,
 * e.g. to restore `EMail.signPrivateKey` of a draft */
export function getMyKeyByFingerprint(fingerprint: string | null): (PublicKey & PrivateKey) | null {
  if (!fingerprint) {
    return null;
  }
  for (let identity of findAllIdentities()) {
    let key = getMyKeys(identity).find(key => key.fingerprint == fingerprint);
    if (key) {
      return key;
    }
  }
  return null;
}

/** Whether we have an own key for this identity, e.g. an S/MIME certificate */
export function usesCrypto<T extends PublicKey & PrivateKey>(identity: MailIdentity, keyType?: new () => T): boolean {
  return !!getMyPrivateKey(identity, keyType);
}

/** For composer, which encryption system the outgoing email uses:
 * the one of the email that we answer, otherwise the one of our own key. */
export function getEncryptionSystem(mail: EMail): EncryptionSystem | null {
  return mail.system ?? getMyPrivateKey(mail.identity)?.system ?? null;
}

/**
 * Reads the key file that the user picked.
 * .p12 files, also called .pfx, are binary and encrypted, so they are
 * converted here into the PEM that `importPrivateKey()` reads.
 * @returns the contents of the file, as PEM
 */
export async function readPrivateKeyFile(file: File, passphrase: string): Promise<string> {
  let fileContents = new Uint8Array(await file.arrayBuffer());
  // PEM and ASCII armor start with the "-----BEGIN " line,
  // whereas a .p12 file starts with the ASN.1 tag for a sequence.
  if (fileContents[0] != 0x30) {
    return new TextDecoder().decode(fileContents);
  }
  let p12 = new PKCS12(passphrase);
  await p12.read(fileContents);
  return await p12.toPEM();
}

/** Whether the user needs to enter the passphrase of the key file that they picked,
 * before `readPrivateKeyFile()` and `importPrivateKey()` can read it.
 * Throws, if the file has no secret key, so that the user sees it right after picking it. */
export async function needsPassphrase(file: File): Promise<boolean> {
  let fileContents = new Uint8Array(await file.arrayBuffer());
  if (fileContents[0] == 0x30) {
    return PKCS12.needsPassphrase(fileContents);
  }
  let fileContent = new TextDecoder().decode(fileContents);
  assert(!fileContent.includes("PUBLIC KEY"), gt`This is a public key. If this is your key, you should also have the secret key in another file.`);
  assert(fileContent.includes("PRIVATE KEY"), gt`Could not find a key in this file`);
  if (fileContent.includes("-----BEGIN PGP PRIVATE KEY BLOCK-----")) {
    return await PGPPrivateKey.needsPassphrase(fileContent);
  }
  return fileContent.includes("-----BEGIN ENCRYPTED PRIVATE KEY-----");
}

export async function importPrivateKey(fileContent: string, passphrase: string): Promise<PublicKey & PrivateKey> {
  assert(fileContent.includes("---BEGIN ") && fileContent.includes("---END "), gt`Could not find a key in this file`);
  assert(!fileContent.includes("PUBLIC KEY"), gt`This is a public key. If this is your key, you should also have the secret key in another file.`);
  if (fileContent.includes("-----BEGIN PGP PRIVATE KEY BLOCK-----")) {
    return await PGPPrivateKey.importPrivateKey(fileContent, passphrase);
  } else if (fileContent.includes("-----BEGIN PRIVATE KEY-----") ||
    fileContent.includes("-----BEGIN ENCRYPTED PRIVATE KEY-----")) {
    return await SMIMEPrivateKey.importPrivateKey(fileContent, passphrase);
  }
  throw new UserError(gt`Could not find a key in this file`);
}

/**
 * Reads the public key or certificate file that the user picked.
 * .cer, .crt and .p7b files are often binary, so they are
 * converted here into the PEM that `importPublicKey()` reads.
 * @returns the contents of the file, as PEM
 */
export async function readPublicKeyFile(file: File): Promise<string> {
  let fileContents = new Uint8Array(await file.arrayBuffer());
  // PEM and ASCII armor start with the "-----BEGIN " line,
  // whereas DER starts with the ASN.1 tag for a sequence.
  if (fileContents[0] != 0x30) {
    return new TextDecoder().decode(fileContents);
  }
  // Also for PKCS#7, which `addCertificates()` reads from a CERTIFICATE block
  return Any.encodePEM(fileContents, { label: "CERTIFICATE" });
}

export async function importPublicKey(fileContent: string): Promise<PublicKey> {
  assert(fileContent.includes("---BEGIN ") && fileContent.includes("---END "), gt`Could not find a key in this file`);
  assert(!fileContent.includes("PRIVATE KEY"), gt`This is a secret key. If this is your key, go to Settings | Mail | Identity | Encryption and import it there.`);
  if (fileContent.includes("-----BEGIN PGP PUBLIC KEY BLOCK-----")) {
    return await PGPPublicKey.importPublicKey(fileContent);
  } else if (fileContent.includes("-----BEGIN CERTIFICATE-----") ||
    fileContent.includes("-----BEGIN TRUSTED CERTIFICATE-----") ||
    fileContent.includes("-----BEGIN PKCS7-----")) {
    return await SMIMEPublicKey.importPublicKey(fileContent);
  }
  throw new UserError(gt`Could not find a key in this file`);
}

export function addPublicKeyToPersonUID(uid: PersonUID, key: PublicKey) {
  let person = uid.createPerson(appGlobal.collectedAddressbook);
  assert(person, "Need person");
  person.addEncryptionPublicKey(key);
}


/**
 * Takes an armored public or private key, and returns the base64 content of it
 * Works for PGP private and public keys, and S/MIME certificates, if ASCII-armored.
 * @returns base64-encoded key
 */
export function extractBase64FromArmorned(armored: string): string {
  let lines = armored.trim().split("\n");
  assert(lines[0].startsWith("-----BEGIN"), "Not an armored key: BEGIN line missing");
  let bodyStartIndex = lines.findIndex(line => line.trim() === "") + 1;
  let footerIndex = lines.findIndex(line => line.startsWith("-----END "));
  let bodyLines = lines
    .slice(bodyStartIndex, footerIndex)
    .filter(line => !line.startsWith("=")); // exclude checksum line (starts with "=")
  return bodyLines.join("").replace(/\s/g, "");
}

/** Take base64, and add "-----BEGIN FOO ---" and "-----END FOO ----"
 * This is the opposite of `extractBase64FromArmorned()`
 * @param headerType FOO above, e.g. "PGP PUBLIC KEY BLOCK"
 * @returns the ASCII-armored key file */
export function addArmorHeader(base64: string, headerType: string) {
  return "-----BEGIN " + headerType + "-----\n\n" +
    base64 +
    "\n-----END " + headerType + "-----\n";
}
