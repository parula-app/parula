import { EMailProcessor, ProcessingStartOn, CannotReadMail } from "../../EMailProcessor";
import { EMail } from "../../EMail";
import { findAllIdentities } from "../../MailIdentity";
import { getMyPrivateKeys } from "../KeyUtils";
import { EncryptionSystem } from "../enums";
import { SMIMEPrivateKey } from "./SMIMEPrivateKey";
import { SMIMEPublicKey } from "./SMIMEPublicKey";
import { ContentInfo, EnvelopedData, AuthEnvelopedData, KEMRecipientInfo, OctetString, RC2CBCParameters, SignedData, algorithmName, type AlgorithmIdentifier } from "./SMIMEASN1";
import { decryptAuthEnveloped } from "./SMIMEDecrypt";
import { rc2Decrypt, tripleDESDecrypt } from "./legacyCiphers";
import { BlockType, unpadPKCS, decrypt } from "./SMIMERSAES";
import { verifySignedData } from "./SMIMEVerify";
import { parseMIMEDirectSubpartsBytes, parseHeaderParameters } from "../MIME";
import { assert } from "../../../util/util";
import { sanitize } from "../../../../../lib/util/sanitizeDatatypes";
import { gt } from "../../../../l10n/l10n";
import type { Email as PostalEmail } from "postal-mime";

export class SMIMEReadProcessor extends EMailProcessor {
  runOn = ProcessingStartOn.Parse;
  async process(email: EMail, postal: PostalEmail) {
    // There is a direct accessor to the content type in the PostalMIME object
    // itself, but we don't have that here. And to get the headers in the
    // EMail object requires an extra parse, which seems wasteful. So
    // let's fish the header out of the PostalEmail object...
    let contentTypeHeader = sanitize.string(postal.headers.find(header => header.key == "content-type")?.value, "");
    let contentType = parseHeaderParameters(contentTypeHeader).$main;
    if (contentType == "application/pkcs7-mime" ||
        contentType == "application/x-pkcs7-mime" || // legacy type name, used by Outlook
        contentType == "application/octet-stream" && email.attachments.first?.filename.toLowerCase().endsWith(".p7m")) { // MS-OXOSMIME 2.1.3.2.1.1
      // The whole message is a CMS blob. It's the only body part, but fsr
      // this is an attachment.
      let cms = email.attachments.first?.content;
      if (!cms) {
        console.warn("pkcs7-mime message has no content");
        return;
      }
      let blob = new Uint8Array(await cms.arrayBuffer());
      let type;
      try {
        type = ContentInfo.decode(blob, { berToDER: true }).contentType;
      } catch (ex) {
        // Spam and broken senders label plain text as `application/pkcs7-mime`
        console.warn("pkcs7-mime message is not a CMS blob", ex);
        return;
      }
      if (type == "signedData") {
        await this.readOpaqueSigned(email, blob);
      } else if (type == "envelopedData") {
        await this.readEncrypted(email, blob);
      } else if (type == "authEnvelopedData") {
        await this.readAuthEncrypted(email, blob);
      }
    } else if (contentType == "multipart/signed") {
      await this.readClearSigned(email, contentTypeHeader);
    }
  }

  /** Decrypts an encrypted (enveloped-data) message and replaces the
   * message content with the decrypted content. */
  protected async readEncrypted(email: EMail, blob: Uint8Array) {
    email.system = EncryptionSystem.SMIME;
    let envelopedData = EnvelopedData.decode(blob, { berToDER: true });
    let { contentEncryptionAlgorithm, encryptedContent } = envelopedData.content.encryptedContentInfo;
    this.checkCipher(contentEncryptionAlgorithm.algorithm, ["aes128cbc", "aes192cbc", "aes256cbc", "desEDE3CBC", "rc2CBC"]);
    let symmetricKey = await this.decryptSymmetricKey(envelopedData.content.recipientInfos);
    let decryptedContent = await this.decryptContent(contentEncryptionAlgorithm, symmetricKey, encryptedContent);
    email.wasEncrypted = true;
    await this.unwrapMIME(email, decryptedContent);
  }

  protected async decryptContent(algorithm: AlgorithmIdentifier, key: Uint8Array, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
    switch (algorithm.algorithm) {
    case "desEDE3CBC":
      return tripleDESDecrypt(data, key, OctetString.decode(algorithm.parameters));
    case "rc2CBC": {
      let { rc2ParameterVersion, iv } = RC2CBCParameters.decode(algorithm.parameters);
      return rc2Decrypt(data, key, iv, sanitize.translate(rc2ParameterVersion, { 58: 128, 120: 64, 160: 40 }));
    }
    default: {
      let vector = OctetString.decode(algorithm.parameters);
      let aesKey = await crypto.subtle.importKey("raw", key, "AES-CBC", false, ["decrypt"]);
      return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv: vector }, aesKey, data));
    }
    }
  }

  /** Decrypts a message that was encrypted with an authenticating cipher,
   * i.e. AES-GCM, and replaces the message content with the decrypted content.
   * RFC 8551 requires AES-GCM, and CMS uses it with its own content type,
   * not with the `EnvelopedData` that the AES-CBC ciphers use. */
  protected async readAuthEncrypted(email: EMail, blob: Uint8Array) {
    email.system = EncryptionSystem.SMIME;
    let authEnvelopedData = AuthEnvelopedData.decode(blob, { berToDER: true }).content;
    this.checkCipher(authEnvelopedData.authEncryptedContentInfo.contentEncryptionAlgorithm.algorithm, ["aes128gcm", "aes192gcm", "aes256gcm"]);
    let symmetricKey = await this.decryptSymmetricKey(authEnvelopedData.recipientInfos);
    email.wasEncrypted = true;
    await this.unwrapMIME(email, await decryptAuthEnveloped(authEnvelopedData, symmetricKey));
  }

  protected checkCipher(algorithm: string | number[], supported: string[]) {
    if (!sanitize.enum(algorithm, supported, null)) {
      throw new CannotReadMail(null, gt`This message is encrypted with ${algorithmName(algorithm)}, which is not supported`);
    }
  }

  /** Finds the private key of one of our identities that this message was
   * encrypted to, and decrypts the symmetric content key with it.
   * @throws if the message was not encrypted to any of our keys */
  protected async decryptSymmetricKey(recipientInfos: any[]): Promise<Uint8Array> {
    for (let identity of findAllIdentities()) {
      for (let privateKey of getMyPrivateKeys(identity)) {
        if (privateKey instanceof SMIMEPrivateKey) {
          for (let recipientInfo of recipientInfos) {
            switch (recipientInfo.type) {
            case "ktri":
              if (recipientInfo.value.keyEncryptionAlgorithm.algorithm == "rsaEncryption" &&
                  privateKey.isRecipient(recipientInfo.value.rid)) {
                let rawKey = await privateKey.decryptKey();
                return unpadPKCS(decrypt(recipientInfo.value.encryptedKey, rawKey), BlockType.Encrypted);
              }
              break;
            case "ori":
              if (recipientInfo.value.oriType == "oriKEM") {
                let kemri = KEMRecipientInfo.decode(recipientInfo.value.oriValue);
                if (privateKey.isRecipient(kemri.rid)) {
                  return await privateKey.decryptKEM(kemri);
                }
              }
              break;
            }
          }
        }
      }
    }
    throw new CannotReadMail(null, gt`This message is encrypted, and the key is not available`);
  }

  /** Reads an opaque-signed message (used by Outlook), where the whole
   * message is wrapped inside the SignedData blob, instead of being sent
   * in cleartext with a detached signature (`multipart/signed`).
   * Extracts the wrapped message, so that it displays, and verifies the
   * signature over it. */
  protected async readOpaqueSigned(email: EMail, blob: Uint8Array) {
    email.system = EncryptionSystem.SMIME;
    let signedData = SignedData.decode(blob, { berToDER: true });
    let contentInfo = signedData.content.contentInfo;
    if (contentInfo.contentType != "data" || !contentInfo.content) {
      // e.g. a certs-only message, contains no message to show
      return;
    }
    let content = OctetString.decode(contentInfo.content);
    // show the msg, even if the signature is invalid
    let parsed = await this.unwrapMIME(email, content); // changes all of `email`, not just return value
    let signedFrom = parsed.from?.address;
    let signer = await verifySignedData(signedData, content, email.received);
    email.rememberSigner(signedFrom?.toLowerCase() == email.from.emailAddress.toLowerCase() ? signer : null,
      signer && await signer.preferredEncryptionKey(signedData, email.received));
    await this.rememberContentCiphers(email);
  }

  /** Verifies a cleartext message with a detached signature
   * (`multipart/signed`). */
  protected async readClearSigned(email: EMail, contentTypeHeader: string) {
    let signatureMimeType = email.attachments.last?.mimeType.toLowerCase();
    if (signatureMimeType != "application/pkcs7-signature" &&
        signatureMimeType != "application/x-pkcs7-signature") { // legacy type name
      return;
    }
    email.system = EncryptionSystem.SMIME;
    let parts = parseMIMEDirectSubpartsBytes(email.mime, contentTypeHeader);
    assert(parts.length == 2, "multipart/signed must have exactly 2 subparts: cleartext and signature, but got " + parts.length);
    let [clearText, signature] = parts;
    let signatureBase64 = new TextDecoder().decode(signature).split("\r\n\r\n")[1];
    if (!signatureBase64) {
      console.warn("signature part has no content");
      return;
    }
    let signedData = SignedData.decodeFromBase64(signatureBase64, { berToDER: true });
    let signer = await verifySignedData(signedData, clearText, email.received);
    let innerFrom = (await EMail.getHeadersFromMIME(clearText)).from;
    email.rememberSigner(!innerFrom || innerFrom.address?.toLowerCase() == email.from.emailAddress.toLowerCase() ? signer : null,
      signer && await signer.preferredEncryptionKey(signedData, email.received));
    await this.rememberContentCiphers(email);
  }

  /** Gives the ciphers that the sender announced in this mail also to the copies of his key
   * that we already have, if this mail is newer. RFC 8551 section 2.7.1 */
  protected async rememberContentCiphers(email: EMail) {
    let signer = email.signedPublicKey;
    if (!(signer instanceof SMIMEPublicKey) || !email.isInMyAccounts) {
      return;
    }
    let known = email.from.encryptionPublicKey;
    if (known instanceof SMIMEPublicKey) {
      known.updateContentCiphers(signer);
    }
    let person = email.from.findPerson();
    let changed = false;
    for (let key of person?.encryptionPublicKeys ?? []) {
      if (key instanceof SMIMEPublicKey && key.updateContentCiphers(signer)) {
        changed = true;
      }
    }
    if (changed) {
      await person.saveLocally();
    }
  }

  /** Replaces the message with the MIME entity extracted from the CMS
   * wrapper, keeping the other message headers, and parses it.
   * @returns the parsed entity. Its `From:` is the one in `content`, if it has one. */
  protected async unwrapMIME(email: EMail, content: Uint8Array): Promise<PostalEmail> {
    let mimeAsText = new TextDecoder().decode(email.mime);
    // Split on CRLF, but keep folded continuation lines (those starting with
    // whitespace) attached to their header.
    let otherHeaders = mimeAsText.slice(0, mimeAsText.indexOf("\r\n\r\n")).split(/\r\n(?![ \t])/).filter(header => !/^Content-/i.test(header)).join("\r\n");
    email.downloadComplete = false;
    let headerBytes = new TextEncoder().encode(otherHeaders + "\r\n");
    let mime = new Uint8Array(headerBytes.length + content.length);
    mime.set(headerBytes);
    mime.set(content, headerBytes.length);
    email.mime = mime;
    let parsed = await email.parseMIME(); // checks signature recursively
    if (email.isInMyAccounts) {
      await email.saveCompleteMessage();
    }
    return parsed;
  }
}
