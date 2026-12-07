import { SendEncrypted } from "../SendEncrypted";
import type { EMail } from "../../EMail";
import { getMySigningKey, getPublicKeyForPersonUID, isUsableKey } from "../KeyUtils";
import { CreateMIME } from "../../SMTP/CreateMIME";
import { SMIMEPublicKey } from "./SMIMEPublicKey";
import { SMIMEPrivateKey } from "./SMIMEPrivateKey";
import { Oid, UTCTime, Attribute, Attributes, DigestAlgorithm, SignedData, Certificate, RSAPublicKey, Null, OctetString, EnvelopedData, AuthEnvelopedData, GCMParameters, SMIMECapabilities, SMIMEEncryptionKeyPreference } from "./SMIMEASN1";
import { padRandom, encrypt } from "./SMIMERSAES";
import { contentDigest } from "./SMIMEVerify";
import { KEMAlgorithm } from "./SMIMEKEM";
import { SignatureKeyAlgorithm } from "./SMIMEDSA";
import { sanitize } from "../../../../../lib/util/sanitizeDatatypes";
import { splitMIMEHeaders, kLineBreak, newBoundary } from "../MIME";
import { UserError, assert } from "../../../util/util";
import { gt } from "../../../../l10n/l10n";

export class SMIMESend {
  /**
   * Called before sending email, if S/MIME is to be used.
   * Encrypts and signs the message, as requested.
   * The user must have a usable private key, otherwise mail throws.
   * If encryption is requested, all recipients must have usable public keys,
   * otherwise mail throws. The caller is responsible to ensure that.
   *
   * @returns a new email that is encrypted and/or signed.
   *   The original email is untouched.
   */
  static async encryptAndSign(mail: EMail, recipients = mail.allRecipients()): Promise<EMail> {
    let privateKey = getMySigningKey(mail, SMIMEPrivateKey);
    assert(privateKey, gt`Please first set up S/MIME encryption for yourself, in Settings | Mail | Identity | Encryption`);
    assert(privateKey.certificate, gt`Your S/MIME key does not have a certificate yet. Please add it, in Settings | Mail | Identity | Encryption`);
    let result = SendEncrypted.cloneEMail(mail);
    let mime = await CreateMIME.getMIME(mail);
    let mimeAsText = new TextDecoder().decode(mime);
    if (mail.shouldSign) {
      assert(privateKey.usableForSigning(), gt`Your S/MIME certificate is not for signing. Please add a certificate for signing, in Settings | Mail | Identity | Encryption`);
      result.signedPublicKeyFingerprint = privateKey.fingerprint;
      // Only the body and the Content-* headers are signed, not the other headers.
      let { content, otherHeaders } = await SMIMESend.splitOffContent(mimeAsText);
      mimeAsText = content;
      let digestAlgorithm = privateKey.digestAlgorithm;
      let messageDigest = await contentDigest(digestAlgorithm.algorithm, new TextEncoder().encode(mimeAsText));
      let signedAttributes = [{
        attrType: "contentType",
        attrValue: [Oid.encode("data")],
      }, {
        attrType: "signingTime",
        // RFC 5652 section 11.3: MUST be UTCTime for dates through 2049
        attrValue: [UTCTime.encode(Date.now())],
      }, {
        attrType: "messageDigest",
        attrValue: [OctetString.encode(messageDigest)],
      }, {
        attrType: "smimeCapabilities",
        attrValue: [SMIMECapabilities.encode(kOurCapabilities)],
      }];
      let encryptionKey = privateKey.encryptionKey(mail.identity.encryptionPrivateKeys.contents.filter(key => isUsableKey(key, SMIMEPrivateKey)));
      if (encryptionKey != privateKey) {
        // Recipients shall encrypt to our encryption certificate, not to the signing one. RFC 8551 section 2.5.3
        signedAttributes.push({
          attrType: "encrypKeyPref",
          attrValue: [SMIMEEncryptionKeyPreference.encode({
            type: "issuerAndSerialNumber",
            value: {
              issuer: encryptionKey.decodedCertificate.tbsCertificate.issuer,
              serialNumber: encryptionKey.decodedCertificate.tbsCertificate.serialNumber,
            },
          })],
        });
      }
      // DER SET OF requires the elements sorted by their encoding (X.690 section 11.6)
      signedAttributes.sort((a, b) => indexedDB.cmp(Attribute.encode(a), Attribute.encode(b)));
      let { signatureAlgorithm, signature } = await privateKey.sign(Attributes.encode(signedAttributes));
      let myCertificate = Certificate.decodePEM(privateKey.certificate, { label: "CERTIFICATE" });
      let signerInfo = {
        version: 1n,
        sid: {
          type: "issuerAndSerialNumber",
          value: {
            issuer: myCertificate.tbsCertificate.issuer,
            serialNumber: myCertificate.tbsCertificate.serialNumber,
          },
        },
        digestAlgorithm,
        signedAttrs: signedAttributes,
        signatureAlgorithm,
        signature,
      };
      let signedData = {
        contentType: "signedData",
        content: {
          version: 1n,
          digestAlgorithms: [digestAlgorithm],
          contentInfo: {
            contentType: "data",
          },
          certificates: [myCertificate],
          signerInfos: [signerInfo],
        },
      };
      let certificates = privateKey.chain.contents;
      if (encryptionKey != privateKey) {
        // Recipients need our encryption certificate, and its CAs, to encrypt to us. RFC 8551 section 2.5.3
        certificates = [...certificates, encryptionKey, ...encryptionKey.chain.contents.filter(ca => !certificates.some(listed => listed.fingerprint == ca.fingerprint))];
      }
      for (let cert of certificates) {
        signedData.content.certificates.push(Certificate.decodePEM(cert.certificate, { label: "CERTIFICATE" }));
      }
      let boundary = newBoundary();
      mimeAsText = [
        `Content-Type: multipart/signed; protocol="application/pkcs7-signature"; micalg=${DigestAlgorithm[digestAlgorithm.algorithm as string]?.toLowerCase() ?? digestAlgorithm.algorithm}; boundary="${boundary}"`,
        ...otherHeaders,
        '',
        `--${boundary}`,
        mimeAsText,
        `--${boundary}`,
        'Content-Type: application/pkcs7-signature; name="smime.p7s"',
        'Content-Transfer-Encoding: base64',
        'Content-Disposition: attachment; filename="smime.p7s"',
        '',
        //...btoa(der.getBytes()).match(/.{1,76}/g),
        ... SignedData.encodeToBase64(signedData).match(/.{1,76}/g),
        `--${boundary}--`,
        '',
      ].join(kLineBreak);
    }
    if (mail.shouldEncrypt) {
      // Only the body and the Content-* headers are encrypted, not the other headers.
      let { content, otherHeaders } = await SMIMESend.splitOffContent(mimeAsText);
      mime = new TextEncoder().encode(content);
      let recipientKeys = recipients.contents.map(puid =>
        getPublicKeyForPersonUID(puid, SMIMEPublicKey));
      assert(recipientKeys.every(key => key), gt`Cannot encrypt to all recipients using S/MIME`);
      // Our own copy needs our best key, or it would be the weak spot of a post-quantum message. The signing key, if none is better.
      let myKey = [privateKey, ...mail.identity.encryptionPrivateKeys.contents.filter(key => isUsableKey(key, SMIMEPrivateKey))]
        .sort((a, b) => b.encryptionPreference - a.encryptionPreference)[0];
      let myPublicKey = myKey.decodedCertificate.tbsCertificate.publicKey;
      let isMyKey = await Promise.all(recipientKeys.map(key => key.matches(myPublicKey)));
      // AES-GCM notices when somebody changed the ciphertext, AES-CBC does not (EFAIL).
      // But not everybody reads AES-GCM yet, e.g. Thunderbird before 154 can't, so only if all recipients do.
      let useGCM = recipientKeys.every((key, i) => isMyKey[i] || key.readsAESGCM);
      if (!isMyKey.some(Boolean)) {
        recipientKeys.push(myKey);
      }
      // AES-128 if a recipient has ML-KEM-512, as for its key wrap, RFC 9936 section 2.1
      let keyBits = recipientKeys.some(key => key.decodedCertificate.tbsCertificate.publicKey.algorithmIdentifier.algorithm == "mlKem512") ? 128 : 256;
      let symmetricKey = new Uint8Array(keyBits / 8);
      let vector = new Uint8Array(useGCM ? 12 : 16);
      crypto.getRandomValues(symmetricKey);
      crypto.getRandomValues(vector);
      let cipher = useGCM ? "AES-GCM" : "AES-CBC";
      let key = await crypto.subtle.importKey("raw", symmetricKey, cipher, false, ["encrypt"]);
      let encryptedContent = new Uint8Array(await crypto.subtle.encrypt({ name: cipher, iv: vector }, key, mime));
      let pkcs7 = useGCM ? {
        contentType: "authEnvelopedData",
        content: {
          version: 0n,
          recipientInfos: [],
          authEncryptedContentInfo: {
            contentType: "data",
            contentEncryptionAlgorithm: {
              algorithm: `aes${keyBits}gcm`,
              parameters: GCMParameters.encode({ nonce: vector, icvLen: 16n }),
            },
            // WebCrypto appends the authentication tag, whereas CMS sends it separately, in `mac`
            encryptedContent: encryptedContent.subarray(0, -16),
          },
          mac: encryptedContent.subarray(-16),
        }
      } : {
        contentType: "envelopedData",
        content: {
          version: 0n,
          recipientInfos: [],
          encryptedContentInfo: {
            contentType: "data",
            contentEncryptionAlgorithm: {
              algorithm: `aes${keyBits}cbc`,
              parameters: OctetString.encode(vector),
            },
            encryptedContent,
          }
        }
      };
      for (let recipientKey of recipientKeys) {
        let cert = Certificate.decodePEM(recipientKey.certificate, { label: "CERTIFICATE" });
        let publicKey = cert.tbsCertificate.publicKey;
        if (sanitize.translate(publicKey.algorithmIdentifier.algorithm, KEMAlgorithm, null)) {
          if (!useGCM) {
            // RFC 5652 section 6.1: EnvelopedData with an `ori` is version 3. AuthEnvelopedData is always version 0.
            pkcs7.content.version = 3n;
          }
          pkcs7.content.recipientInfos.push(await recipientKey.kemRecipientInfo(symmetricKey));
          continue;
        }
        if (publicKey.algorithmIdentifier.algorithm != "rsaEncryption") {
          throw new UserError(gt`Cannot encrypt to ${recipientKey.userIDs.first}, because we can encrypt only to RSA, ML-KEM and composite ML-KEM certificates`);
        }
        let rsa = RSAPublicKey.decode(publicKey.subjectPublicKey.data);
        pkcs7.content.recipientInfos.push({
          type: "ktri",
          value: {
            version: 0n,
            rid: {
              type: "issuerAndSerialNumber",
              value: {
                issuer: cert.tbsCertificate.issuer,
                serialNumber: cert.tbsCertificate.serialNumber,
              }
            },
            keyEncryptionAlgorithm: {
              algorithm: "rsaEncryption",
              parameters: Null.encode(),
            },
            encryptedKey: encrypt(padRandom(symmetricKey, rsa), rsa),
          },
        });
      }
      let der = useGCM ? AuthEnvelopedData.encode(pkcs7) : EnvelopedData.encode(pkcs7);
      let base64 = der.toBase64?.() ?? toBase64(der);
      mimeAsText = [
        `Content-Type: application/pkcs7-mime; smime-type=${useGCM ? "authEnveloped-data" : "enveloped-data"}; name="smime.p7m"`,
        'Content-Transfer-Encoding: base64',
        `Content-Disposition: attachment; filename="smime.p7m"`,
        ...otherHeaders,
        '',
        ...base64.match(/.{1,76}/g),
        '',
      ].join(kLineBreak);
    }
    result.sendRawMIME = mimeAsText;
    return result;
  }

  static async splitOffContent(mime: string): Promise<{ content: string, otherHeaders: string[] }> {
    let { headers, body } = await splitMIMEHeaders(mime);
    let contentHeaders = headers.filter(header => header.key.startsWith("content-")).map(header => header.line);
    let otherHeaders = headers.filter(header => !header.key.startsWith("content-")).map(header => header.line);
    if (!headers.some(header => header.key == "content-type")) {
      contentHeaders.unshift("Content-Type: text/plain");
    }
    return {
      content: [
        ...contentHeaders,
        "",
        body,
      ].join(kLineBreak),
      otherHeaders,
    };
  }
}

/** The algorithms that we can decrypt and verify. We tell our correspondents
 * about them, so that they write to us in a way that we actually support.
 * Without this, Outlook before build 16.0.8518 encrypts with 3DES.
 *
 * RFC 8551 section 2.5.2: best first, but grouped by category. The categories
 * themselves are in the order in which they matter to the correspondent: which
 * cipher to encrypt the mail with is the decision that we most need to steer.
 * We deliberately do not offer SHA-1, even though we still verify it, and we
 * do not list the `parameters` of any of them, which the RFC allows only where
 * 2 instances of the same algorithm would otherwise be indistinguishable. */
export const kOurCapabilities = [
  // Authenticating symmetric ciphers
  { capabilityID: "aes256gcm" },
  { capabilityID: "aes192gcm" },
  { capabilityID: "aes128gcm" },
  // Symmetric ciphers
  { capabilityID: "aes256cbc" },
  { capabilityID: "aes192cbc" },
  { capabilityID: "aes128cbc" },
  // Signature algorithms: the post-quantum ones first, composite before pure ML-DSA, stronger before weaker.
  // RFC 9881 section 3 and RFC 10073 section 5.3 define their capabilities.
  ...Object.keys(SignatureKeyAlgorithm).reverse().map(capabilityID => ({ capabilityID })),
  { capabilityID: "sha512WithRSAEncryption" },
  { capabilityID: "sha384WithRSAEncryption" },
  { capabilityID: "sha256WithRSAEncryption" },
  // Digest algorithms
  { capabilityID: "sha512" },
  { capabilityID: "sha384" },
  { capabilityID: "sha256" },
  // Key encipherment: the post-quantum KEMs first, composite before pure ML-KEM, stronger before weaker.
  // RFC 9936 section 2.4, draft-ietf-lamps-cms-composite-kem-04 section 2.4
  ...Object.keys(KEMAlgorithm).reverse().map(capabilityID => ({ capabilityID })),
  // We support only RSAES-PKCS1-v1_5, not RSAES-OAEP.
  { capabilityID: "rsaEncryption" },
];

function toBase64(buf: Uint8Array): string {
  // Chunk, because spreading a large array (enveloped mail with attachments can
  // be several MB) into String.fromCharCode overflows the call stack.
  let str = "";
  for (let i = 0; i < buf.length; i += 0x8000) {
    str += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  }
  return btoa(str);
}

declare global {
  interface Uint8Array {
    toBase64(options?: { alphabet?: "base64" | "base64url", omitPadding?: boolean } ): string;
  }
}
