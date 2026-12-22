import type { PrivateKey } from "../PrivateKey";
import type { PublicKey } from "../PublicKey";
import type { MailIdentity } from "../../MailIdentity";
import { SMIMEPublicKey, splitPEM } from "./SMIMEPublicKey";
import { Any, PrivateKeyInfo, EncryptedPrivateKeyInfo, RSAPrivateKey, RSAPublicKey, SubjectPublicKeyInfo, CertificationRequestInfo, DigestInfo, CertificationRequest, Null, OctetString, Extensions, SubjectAlternativeName, KeyUsage, KeyUsageBit, ExtKeyUsage, PrivateKeyPossessionStatement, HKDFAlgorithm, KeyWrapAlgorithm, AlgorithmIdentifier, DigestAlgorithm, RSAESOAEPParams, algorithmName, type KEMRecipientInfo } from "./SMIMEASN1";
import { decryptPBES2, encryptPrivateKey } from "./PBES2";
import { PKCS12 } from "./PKCS12";
import { decrypt, padFF } from "./SMIMERSAES";
import { KEMAlgorithm, kemDecapsulate, kemEncapsulate, kemGenerateKey, kemPublicKey } from "./SMIMEKEM";
import { SignatureKeyAlgorithm, dsaGenerateKey, dsaPublicKey, dsaSign, dsaVerify } from "./SMIMEDSA";
import { identifiesCertificate, isOfKey } from "./SMIMEVerify";
import { CannotReadMail } from "../../EMailProcessor";
import { sanitize } from "../../../../../lib/util/sanitizeDatatypes";
import { notifyChangedProperty } from "../../../util/Observable";
import { assert } from "../../../util/util";
import { uint8ArrayToHex } from "../../../util/blob";
import { sha256 } from "@noble/hashes/sha2.js";
import { aeskw } from "@noble/ciphers/aes.js";
import { gt } from "../../../../l10n/l10n";
import type { ArrayColl } from "svelte-collections";

export class SMIMEPrivateKey extends SMIMEPublicKey implements PrivateKey {
  /**
   * Armored private S/MIME key
   * This is super secret and should never leak.
   */
  protected privateKeyArmored: string;
  passphrase: string;

  /** User wishes to sign all outgoing emails */
  @notifyChangedProperty
  useToSign = false;
  @notifyChangedProperty
  didBackup = false;
  justCreated = false;
  /** Our separate key for encryption, when this key signs, e.g. ML-KEM next to RSA or ML-DSA. RFC 8551 section 2.5.3
   * It is not in `MailIdentity.encryptionPrivateKeys`, `getMyPrivateKeys()` finds it. */
  @notifyChangedProperty
  encryptionKey: SMIMEPrivateKey | null = null;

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

  async matches(publicKey: SubjectPublicKeyInfo): Promise<boolean> {
    return isOfKey(publicKey, PrivateKeyInfo.decode(await this.decryptKeyPKCS8()));
  }

  /** @param rid as decoded from a `KeyTransRecipientInfo` or `KEMRecipientInfo` of the message */
  isRecipient(rid: any): boolean {
    return !!this.certificate && identifiesCertificate(rid, this.decodedCertificate);
  }

  /** Decrypts our private key with our passphrase */
  async decryptKey(): Promise<RSAPrivateKey> {
    let privateKeyInfo = PrivateKeyInfo.decode(await this.decryptKeyPKCS8());
    if (privateKeyInfo.privateKeyAlgorithm.algorithm != "rsaEncryption") {
      throw new Error("Unsupported private key algorithm " + algorithmName(privateKeyInfo.privateKeyAlgorithm.algorithm));
    }
    return RSAPrivateKey.decode(privateKeyInfo.privateKey);
  }

  /** Decrypts our private key with our passphrase, in the PKCS#8 form that `crypto.subtle.importKey()` reads */
  protected async decryptKeyPKCS8(): Promise<Uint8Array<ArrayBuffer>> {
    if (this.passphrase) {
      let encryptedKey = EncryptedPrivateKeyInfo.decodePEM(this.privateKeyArmored, { label: "ENCRYPTED PRIVATE KEY" });
      if (encryptedKey.encryptionAlgorithm.algorithm != "pkcs5PBES2") {
        throw new Error("Unsupported private key encryption algorithm " + algorithmName(encryptedKey.encryptionAlgorithm.algorithm));
      }
      return await decryptPBES2(encryptedKey.encryptedData, encryptedKey.encryptionAlgorithm.parameters, this.passphrase);
    } else {
      return Any.decodePEM(this.privateKeyArmored, { label: "PRIVATE KEY" });
    }
  }

  /** @param parameters `RSAES-OAEP-params` of the `keyEncryptionAlgorithm`, RFC 4055 section 4.1 */
  async decryptOAEP(encryptedKey: Uint8Array<ArrayBuffer>, parameters: Uint8Array | undefined): Promise<Uint8Array> {
    let { hashFunc, maskGenFunc, pSourceFunc } = RSAESOAEPParams.decode(parameters ?? RSAESOAEPParams.encode({}));
    let maskHashFunc = maskGenFunc.parameters ? AlgorithmIdentifier.decode(maskGenFunc.parameters) : { algorithm: "sha1" };
    let hash = sanitize.translate(hashFunc.algorithm, DigestAlgorithm, null);
    if (!hash || maskGenFunc.algorithm != "mgf1" || maskHashFunc.algorithm != hashFunc.algorithm) {
      throw new CannotReadMail(null, gt`The key of this message is encrypted with RSA-OAEP using ${algorithmName(hashFunc.algorithm)} and ${algorithmName(maskGenFunc.algorithm)} using ${algorithmName(maskHashFunc.algorithm)}, which is not supported`);
    }
    let label = pSourceFunc.parameters ? OctetString.decode(pSourceFunc.parameters) : undefined;
    let key = await crypto.subtle.importKey("pkcs8", await this.decryptKeyPKCS8(), { name: "RSA-OAEP", hash }, false, ["decrypt"]);
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: "RSA-OAEP", label }, key, encryptedKey));
    } catch (ex) {
      throw new CannotReadMail(null, gt`Could not decrypt this message`);
    }
  }

  /** Decrypts the content key that the sender encrypted to our ML-KEM or composite ML-KEM key. RFC 9629 section 2 */
  async decryptKEM(kemri: KEMRecipientInfo): Promise<Uint8Array> {
    let { version, kem, kemct, kdf, kekLength, wrap, encryptedKey } = kemri;
    let kekBits = sanitize.translate(wrap.algorithm, KeyWrapAlgorithm, null);
    if (!sanitize.translate(kdf.algorithm, HKDFAlgorithm, null) || !kekBits) {
      throw new CannotReadMail(null, gt`The key of this message is encrypted with ${algorithmName(kdf.algorithm)} and ${algorithmName(wrap.algorithm)}, which is not supported`);
    }
    let privateKeyInfo = PrivateKeyInfo.decode(await this.decryptKeyPKCS8());
    // RFC 9629 sections 3 and 5, and the parameters must be absent: RFC 9936 section 2.1, RFC 3565 section 2.3.2, composite draft section 5.3
    if (version != 0n || kem.algorithm != privateKeyInfo.privateKeyAlgorithm.algorithm || kekLength * 8n != BigInt(kekBits) ||
        kem.parameters || kdf.parameters || wrap.parameters) {
      throw new CannotReadMail(null, gt`Could not decrypt this message`);
    }
    try {
      let sharedSecret = await kemDecapsulate(privateKeyInfo, kemct);
      return aeskw(await this.kemKeyEncryptionKey(sharedSecret, kemri)).decrypt(encryptedKey);
    } catch (ex) {
      throw new CannotReadMail(null, gt`Could not decrypt this message`);
    }
  }

  /** The digest algorithm of our signatures: SHA-256 with RSA, else as the post-quantum algorithm says, without parameters (RFC 9882 section 3.3, RFC 10082 section 3.4) */
  get digestAlgorithm(): AlgorithmIdentifier {
    let algorithm = sanitize.translate(this.decodedCertificate.tbsCertificate.publicKey.algorithmIdentifier.algorithm, SignatureKeyAlgorithm, null);
    return algorithm ? { algorithm: algorithm.digests[0], parameters: undefined } : { algorithm: "sha256", parameters: Null.encode() };
  }

  /** Signs the signed attributes of a `SignerInfo` or a certificate request, with RSA PKCS#1 v1.5 and SHA-256, or with ML-DSA or composite ML-DSA */
  async sign(content: Uint8Array): Promise<{ signatureAlgorithm: AlgorithmIdentifier, signature: Uint8Array }> {
    let privateKeyInfo = PrivateKeyInfo.decode(await this.decryptKeyPKCS8());
    let algorithm = privateKeyInfo.privateKeyAlgorithm.algorithm;
    if (sanitize.translate(algorithm, SignatureKeyAlgorithm, null)) {
      return {
        signatureAlgorithm: { algorithm, parameters: undefined }, // RFC 9882 section 3.3, RFC 10082 section 3.4
        signature: await dsaSign(privateKeyInfo, content),
      };
    }
    let rawKey = await this.decryptKey();
    let digestInfo = {
      digestAlgorithm: { algorithm: "sha256", parameters: Null.encode() },
      digest: sha256(content),
    };
    return {
      signatureAlgorithm: { algorithm: "rsaEncryption", parameters: Null.encode() },
      signature: decrypt(padFF(DigestInfo.encode(digestInfo), rawKey), rawKey),
    };
  }

  /**
   * A .p12 file with this key and our separate key for encryption, if we have one, both under the passphrase of this key,
   * with their certificates and CAs, which the keys need to decrypt and sign after an import. Other mail apps import it, too.
   */
  async privateKeyAsFile(): Promise<File> {
    let p12 = new PKCS12(this.passphrase ?? "");
    let certificates = new Set<string>();
    for (let key of this.keyParts as SMIMEPrivateKey[]) {
      p12.keys.push(await key.decryptKeyPKCS8());
      for (let certificate of [key.certificate, ...key.chain.contents.map(ca => ca.certificate)].filter(Boolean)) {
        certificates.add(certificate);
      }
    }
    p12.certificates = [...certificates].map(certificate => Any.decodePEM(certificate, { label: "CERTIFICATE" }));
    return new File([await p12.write()], this.keyFilename("SecretKey", "p12"), { type: "application/x-pkcs12" });
  }

  publicKey(): SMIMEPublicKey {
    let publicKey = new SMIMEPublicKey();
    publicKey.fromJSON(this.toJSON());
    return publicKey;
  }

  /**
   * The certificate request for our key. RSA and ML-DSA keys sign it themselves.
   * @param subject Our name and email address. Not for a KEM key: its request has those of the signing certificate.
   * @param identity Only for a KEM key, which can't sign its request: our signing key of this identity signs it, see `requestSigningKey()`. RFC 9883
   */
  async generateCSRFile(subject: Record<string, string>, identity?: MailIdentity): Promise<File> {
    if (this.isKEM) {
      return await this.generateKEMCSRFile(this.requestSigningKey(identity));
    }
    let privateKeyInfo = PrivateKeyInfo.decode(await this.decryptKeyPKCS8());
    let isRSA = privateKeyInfo.privateKeyAlgorithm.algorithm == "rsaEncryption";
    let subjectSequence = [];
    for (let attr in attributeTypes) {
      if (subject[attr]) {
        subjectSequence.push({
          type: attr,
          value: {
            type: attributeTypes[attr],
            value: subject[attr],
          }
        });
      }
    }
    let info = {
      version: 0n,
      subject: subjectSequence,
      subjectPublicKeyInfo: {
        algorithmIdentifier: privateKeyInfo.privateKeyAlgorithm,
        subjectPublicKey: {
          unused: 0,
          data: isRSA ? RSAPublicKey.encode(RSAPrivateKey.decode(privateKeyInfo.privateKey)) : dsaPublicKey(privateKeyInfo),
        },
      },
      attributes: [{
        attrType: "extensionRequest",
        attrValue: [Extensions.encode([{
          extnID: "subjectAlternativeName",
          extnValue: SubjectAlternativeName.encode([{ type: "rfc822Name", value: subject.E }]),
        }, {
          extnID: "keyUsage",
          critical: true,
          // RSA: digitalSignature and keyEncipherment. ML-DSA: only digitalSignature, RFC 9881 section 5, RFC 10073 section 5.2
          extnValue: KeyUsage.encode(isRSA ? { unused: 5, data: Uint8Array.of(0b10100000) } : { unused: 7, data: Uint8Array.of(0b10000000) }),
        }, {
          extnID: "extKeyUsage",
          extnValue: ExtKeyUsage.encode(["emailProtection"]),
        }])],
      }],
    };
    return await this.requestAsFile(info, this);
  }

  /**
   * The certificate request for our ML-KEM or composite ML-KEM key, which can't sign it.
   * Our signing key signs it instead and states that we have the KEM key, and the request has the subject and email addresses of its certificate (RFC 9883 section 4).
   * @param signingKey from `requestSigningKey()`
   */
  protected async generateKEMCSRFile(signingKey: SMIMEPrivateKey): Promise<File> {
    let privateKeyInfo = PrivateKeyInfo.decode(await this.decryptKeyPKCS8());
    let signingCertificate = signingKey.decodedCertificate;
    let { subject, issuer, serialNumber, extensions } = signingCertificate.tbsCertificate;
    let info = {
      version: 0n,
      subject,
      subjectPublicKeyInfo: {
        algorithmIdentifier: privateKeyInfo.privateKeyAlgorithm,
        subjectPublicKey: {
          unused: 0,
          data: kemPublicKey(privateKeyInfo),
        },
      },
      // DER sorts the SET OF by the encodings (X.690 section 11.6), which differ first in their length.
      // The statement has the certificate, so it is longer and comes last.
      attributes: [{
        attrType: "extensionRequest",
        attrValue: [Extensions.encode([
          ...extensions?.filter(ext => ext.extnID == "subjectAlternativeName") ?? [], {
            extnID: "keyUsage",
            critical: true,
            // only keyEncipherment, RFC 9935 section 4, composite draft section 5.2
            extnValue: KeyUsage.encode({ unused: 5, data: Uint8Array.of(0b00100000) }),
          }, {
            extnID: "extKeyUsage",
            extnValue: ExtKeyUsage.encode(["emailProtection"]),
          }])],
      }, {
        attrType: "statementOfPossession",
        attrValue: [PrivateKeyPossessionStatement.encode({
          signer: { issuer, serialNumber },
          cert: signingCertificate,
        })],
      }],
    };
    return await this.requestAsFile(info, signingKey);
  }

  /** @param info `CertificationRequestInfo`, which `signingKey` signs, as X.509 names the algorithms. RFC 2986 section 4.2 */
  protected async requestAsFile(info: any, signingKey: SMIMEPrivateKey): Promise<File> {
    let { signatureAlgorithm, signature } = await signingKey.sign(CertificationRequestInfo.encode(info));
    let request = {
      certificationRequestInfo: info,
      // X.509 names the digest of RSA PKCS#1 v1.5 in the algorithm, CMS separately. The others are the same in both.
      signatureAlgorithm: signatureAlgorithm.algorithm == "rsaEncryption" ? { algorithm: "sha256WithRSAEncryption", parameters: Null.encode() } : signatureAlgorithm,
      signature: { unused: 0, data: signature },
    };
    return this.keyAsFile(CertificationRequest.encodePEM(request, { label: "CERTIFICATE REQUEST" }), "application/pkcs10", "CertificateRequest", "csr");
  }

  /**
   * Our key that signs the certificate request of this KEM key: the signing key that it hangs off (`encryptionKey`), e.g. the ML-DSA key
   * that the guide created together with it, else our RSA, ML-DSA or composite ML-DSA key with a certificate for signing. RFC 9883 section 2
   * @throws if that has no certificate yet
   */
  requestSigningKey(identity: MailIdentity): SMIMEPrivateKey {
    // Signing keys are always in the list, only keys for encryption hang off them
    let pairedKey = identity.encryptionPrivateKeys.find(key => key instanceof SMIMEPrivateKey && key.encryptionKey == this);
    let signingKeys = identity.encryptionPrivateKeys.filterOnce(key => key instanceof SMIMEPrivateKey && !!key.certificate && !key.obsolete &&
      key.allowsAnyKeyUsage(KeyUsageBit.digitalSignature, KeyUsageBit.nonRepudiation) &&
      (key.cipher == "RSA" || !!sanitize.translate(key.decodedCertificate.tbsCertificate.publicKey.algorithmIdentifier.algorithm, SignatureKeyAlgorithm, null)) &&
      (!pairedKey || key == pairedKey));
    assert(signingKeys.hasItems, gt`To request a certificate for a post-quantum encryption key, you first need an S/MIME key with a certificate for signing. It signs the request.`);
    // ML-DSA, which is at least as strong as the KEM key, RFC 9883 section 6. Of those, the newest.
    return signingKeys.contents.sort((a, b) => Number(a.cipher == "RSA") - Number(b.cipher == "RSA") || b.created.getTime() - a.created.getTime())[0] as SMIMEPrivateKey;
  }

  /** ML-KEM or composite ML-KEM, which can only decrypt, not sign */
  get isKEM(): boolean {
    return Object.values(KEMAlgorithm).some(kem => kem.name == this.cipher);
  }

  /** As `publicKeyID()` of its certificate, which has the key in DER (RFC 5280 section 4.1), for a key that has no certificate yet */
  protected keyID(rsa: RSAPublicKey): string {
    return uint8ArrayToHex(sha256(RSAPublicKey.encode(rsa)));
  }

  /** Generates a new private key from scratch.
   * @param emailAddress of the identity that the key is for
   * @param algorithm e.g. "mlKem768" for an ML-KEM or composite ML-KEM key, which only decrypts,
   *   or "mlDsa65" for an ML-DSA or composite ML-DSA key, which only signs. Without, an RSA key, which signs and decrypts.
   * Factory function. */
  static async createNewPrivateKey(emailAddress: string, algorithm?: string): Promise<SMIMEPrivateKey> {
    let passphrase = crypto.randomUUID();
    let privateKey = KEMAlgorithm[algorithm] ? kemGenerateKey(algorithm) : SignatureKeyAlgorithm[algorithm] ? dsaGenerateKey(algorithm) : await rsaGenerateKey();
    let key = await SMIMEPrivateKey.importPrivateKey(await encryptPrivateKey(privateKey, passphrase), passphrase);
    key.userIDs.add(emailAddress);
    return key;
  }

  /**
   * Reads an S/MIME private key from a file.
   * Factory function.
   */
  static async importPrivateKey(privateKey: string, passphrase?: string): Promise<SMIMEPrivateKey> {
    let key = new SMIMEPrivateKey();
    key.privateKeyArmored = splitPEM(privateKey).shift();
    key.passphrase = passphrase;
    let privateKeyInfo = PrivateKeyInfo.decode(await key.decryptKeyPKCS8());
    let algorithm = privateKeyInfo.privateKeyAlgorithm.algorithm;
    let kem = sanitize.translate(algorithm, KEMAlgorithm, null);
    let dsa = sanitize.translate(algorithm, SignatureKeyAlgorithm, null);
    if (algorithm == "rsaEncryption") {
      let rawKey = RSAPrivateKey.decode(privateKeyInfo.privateKey);
      assert(rawKey.n == rawKey.p * rawKey.q, "modulus should be product of primes");
      assert(rawKey.d * rawKey.e % (rawKey.p - 1n) == 1n, "prime exponents product should equal 1 modulo 1 less than prime 1");
      assert(rawKey.d * rawKey.e % (rawKey.q - 1n) == 1n, "prime exponents product should equal 1 modulo 1 less than prime 2");
      assert(rawKey.dP == rawKey.d % (rawKey.p - 1n), "prime 1 exponent does not match private exponent");
      assert(rawKey.dQ == rawKey.d % (rawKey.q - 1n), "prime 2 exponent does not match private exponent");
      assert(rawKey.qInv * rawKey.q % rawKey.p == 1n, "inverse does not match primes");
      let id = sanitize.bigint(rawKey.n).toString(16);
      key.id = key.keyID(rawKey);
      key.cipher = "RSA";
      key.keyLengthInBits = id.length * 4;
    } else if (kem) {
      let publicKey = { algorithmIdentifier: privateKeyInfo.privateKeyAlgorithm, subjectPublicKey: { unused: 0 as const, data: kemPublicKey(privateKeyInfo) } };
      // Pairwise consistency check. Also finds an ML-KEM key whose expanded form was changed, RFC 9935 section 8.
      let { cipherText, sharedSecret } = await kemEncapsulate(publicKey);
      assert(!indexedDB.cmp(await kemDecapsulate(privateKeyInfo, cipherText), sharedSecret), "The private key is inconsistent");
      key.id = key.publicKeyID(publicKey);
      key.cipher = kem.name;
    } else if (dsa) {
      let publicKey = { algorithmIdentifier: privateKeyInfo.privateKeyAlgorithm, subjectPublicKey: { unused: 0 as const, data: dsaPublicKey(privateKeyInfo) } };
      // Pairwise consistency check. Also finds an ML-DSA key whose expanded form was changed.
      let message = new Uint8Array(32);
      assert(await dsaVerify(publicKey, await dsaSign(privateKeyInfo, message), message), "The private key is inconsistent");
      key.id = key.publicKeyID(publicKey);
      key.cipher = dsa.name;
    } else {
      throw new Error("Unsupported private key algorithm " + algorithmName(algorithm));
    }
    key.name = key.defaultName;
    key.justCreated = true;
    key.created = new Date();
    key.fingerprint = "--";
    await key.addCertificates(privateKey);
    return key;
  }

  get keyParts(): (PublicKey & PrivateKey)[] {
    return this.encryptionKey ? [this, this.encryptionKey] : [this];
  }

  /** Our S/MIME keys for signing and for encryption pair up, see `pairUp()` */
  addToIdentity(identity: MailIdentity) {
    identity.encryptionPrivateKeys.add(this);
    if (this.certificate) {
      this.pairUp(identity.encryptionPrivateKeys);
    }
  }

  /**
   * Pairs our S/MIME keys in `keys` of the same email addresses and CA as this key (`pairsWith()`): The newest signing key gets
   * the newest key that can only encrypt as `encryptionKey`, and so on. So after a renewal, the new keys are together, and the old ones, too,
   * whatever the order of import. Keys for encryption that are left over stay in `keys` on their own, to decrypt old mails.
   * A signing key keeps its key for encryption that is not among them, e.g. one that waits for its certificate.
   */
  pairUp(keys: ArrayColl<PublicKey & PrivateKey>) {
    let group = keys.contents.flatMap(key => key instanceof SMIMEPrivateKey ? [key, key.encryptionKey] : [])
      .filter(key => key?.certificate && key.pairsWith(this))
      .sort((a, b) => b.created.getTime() - a.created.getTime());
    let signingKeys = group.filter(key => key.usableForSigning() && (!key.encryptionKey || group.includes(key.encryptionKey)));
    let encryptionKeys = group.filter(key => key.usableForEncryption() && !key.usableForSigning());
    for (let [i, signingKey] of signingKeys.entries()) {
      signingKey.encryptionKey = encryptionKeys[i] ?? null;
    }
    keys.removeAll(encryptionKeys.slice(0, signingKeys.length));
    keys.addAll(encryptionKeys.slice(signingKeys.length).filter(key => !keys.contains(key)));
  }

  toPrivateJSON() {
    let json = this.toJSON();
    json.privateKeyArmored = this.privateKeyArmored;
    json.useToSign = this.useToSign;
    json.didBackup = this.didBackup;
    json.passphrase = this.passphrase;
    json.encryptionKey = this.encryptionKey?.toPrivateJSON();
    return json;
  }
  fromPrivateJSON(json: any) {
    this.fromJSON(json);
    this.privateKeyArmored = sanitize.nonemptystring(json.privateKeyArmored, null);
    this.useToSign = sanitize.boolean(json.useToSign, null);
    this.didBackup = sanitize.boolean(json.didBackup, null);
    this.passphrase = sanitize.string(json.passphrase, null);
    if (json.encryptionKey) {
      this.encryptionKey = new SMIMEPrivateKey();
      this.encryptionKey.fromPrivateJSON(json.encryptionKey);
    }
  }
}

async function rsaGenerateKey(): Promise<Uint8Array<ArrayBuffer>> {
  let { privateKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 4096, publicExponent: Uint8Array.of(1, 0, 1), hash: "SHA-256" }, true, ["sign"]);
  return new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey));
}

const attributeTypes: Record<string, "printstr" | "utf8str" | "ia5str"> = {
  C: "printstr", // country
  ST: "utf8str", // state
  L: "utf8str", // locality (city)
  O: "utf8str", // organisation
  OU: "utf8str", // organisational unit
  CN: "utf8str", // commonName
  E: "ia5str", // emailAddress
};
