import { DigestAlgorithm, Attributes, SubjectPublicKeyInfo, OctetString, Oid, KeyUsageBit, RSAPrivateKey, RSAPublicKey, SMIMEEncryptionKeyPreference, SMIMECapabilities, Time, type Certificate, type PrivateKeyInfo, type TBSCertificate } from "./SMIMEASN1";
import { SMIMEPublicKey, KeyStatus, kContentCiphers } from "./SMIMEPublicKey";
import { KEMAlgorithm, kemPublicKey } from "./SMIMEKEM";
import { SignatureKeyAlgorithm, dsaPublicKey } from "./SMIMEDSA";
import { sanitize } from "../../../../../lib/util/sanitizeDatatypes";
import { shake256 } from "@noble/hashes/sha3.js";
import { k1DayMS } from "../../../util/date";

/**
 * Verifies the signature of a CMS SignedData over the given content.
 * Checks only the signature itself, not the certificate chain.
 * @param signedData decoded `SignedData`
 * @param content the signed bytes: the cleartext MIME part for
 *   `multipart/signed`, or the unwrapped eContent for opaque-signed messages
 * @param date when the message arrived, at which the certificates must be valid
 * @returns the last hex digits of the signer's RSA modulus,
 *   or null, if the signature does not verify
 */
export async function verifySignedData(signedData: any, content: Uint8Array, date = new Date()): Promise<SMIMEPublicKey | null> {
  let certificates = sanitize.array(signedData.content.certificates, []);
  let signerInfos = sanitize.array(signedData.content.signerInfos, []);
  if (!certificates.length || !signerInfos.length) {
    console.log("signed data has no certificate and/or signature");
    return null;
  }
  let signerInfo = signerInfos[0];
  let cert = certificates[0];
  if (signerInfo.sid?.type == "issuerAndSerialNumber") {
    let sid = signerInfo.sid.value;
    // Fall back to the first certificate, for messages that we signed
    // before, when the sid held the subject instead of the issuer.
    cert = certificates.find(cert =>
      cert.tbsCertificate.serialNumber == sid.serialNumber &&
      sameName(sid.issuer, cert.tbsCertificate.issuer)) ?? cert;
  }
  let publicKey = cert.tbsCertificate.publicKey;
  // `verify()` refuses other keys, too, but `addCertificate()` below throws for them first,
  // and the mail would show that error instead of being unsigned
  if (publicKey.algorithmIdentifier.algorithm != "rsaEncryption" && publicKey.algorithmIdentifier.algorithm != "ecPublicKey" &&
      !sanitize.translate(publicKey.algorithmIdentifier.algorithm, SignatureKeyAlgorithm, null)) {
    console.log("certificate does not contain an RSA, EC or ML-DSA public key");
    return null;
  }
  let messageDigest = await contentDigest(signerInfo.digestAlgorithm.algorithm, content);
  if (!messageDigest) {
    console.log("message was digested with an algorithm that we do not know");
    return null;
  }
  // Without signed attributes, the signature covers the content digest directly.
  let signedContent = content;
  if (signerInfo.signedAttrs) {
    // RFC 8551 section 2.4.1: MIME content is id-data. The eContentType is not signed.
    let contentTypeAttribute = signerInfo.signedAttrs.find(attr => attr.attrType == "contentType");
    if (!contentTypeAttribute || Oid.decode(contentTypeAttribute.attrValue[0]) != "data") {
      return null;
    }
    let digestAttribute = signerInfo.signedAttrs.find(attr => attr.attrType == "messageDigest");
    if (!digestAttribute) {
      console.log("signature did not contain a message digest");
      return null;
    }
    if (indexedDB.cmp(OctetString.decode(digestAttribute.attrValue[0]), messageDigest)) {
      console.log("signed digest did not match message");
      return null;
    }
    signedContent = Attributes.encode(signerInfo.signedAttrs);
  }
  /* `await crypto.subtle.verify()` returns `false` on
   * correctly signed messages...
  let key = await crypto.subtle.importKey("spki", SubjectPublicKeyInfo.encode(publicKey), { name: "RSASSA-PKCS1-v1_5", hash: digestAlgorithm }, false, ["verify"]);
  if (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signerInfo.encryptedDigest, signedDigest)) {
    let rsa = RSAPublicKey.decode(publicKey.subjectPublicKey.data);
    return rsa.n.toString(16);
  }
  */
  let signer = await keyWithChain(cert, certificates);
  if (!await signer.verify(signerInfo.signature, signedContent, signerInfo.signatureAlgorithm, signerInfo.digestAlgorithm)) {
    return null;
  }
  if (!signer.allowsAnyKeyUsage(KeyUsageBit.digitalSignature, KeyUsageBit.nonRepudiation)) {
    return null;
  }
  // Update the signer's trustLevel if possible. The signature is already
  // proven here, so a failure to reach the CA certificates - they are not
  // available on all platforms - must not discard it. The trustLevel then
  // stays `Sender`, which is what an unknown CA gives us anyway.
  try {
    await signer.keyStatus(date);
  } catch (ex) {
    console.error(ex);
  }
  try {
    readContentCiphers(signer, signerInfo.signedAttrs ?? []);
  } catch (ex) {
    console.error(ex); // An attribute that we can't decode. The signature is valid nonetheless.
  }
  return signer;
}

/**
 * The certificate that the signer wants us to encrypt to, when it is not the
 * signing certificate: the one in the message that the `SMIMEEncryptionKeyPreference`
 * signed attribute names. RFC 8551 sections 2.5.3 and 2.5.3.1
 * Only for a `signedData` that `verifySignedData()` verified.
 * @param signer as `verifySignedData()` returned it
 * @param date when the message arrived, at which the certificate must be valid
 * @returns null, if the message names none, or it can't encrypt, or it is not for
 *   the same email addresses or not from the same CA as the signing certificate,
 *   or it does not chain to a CA that we trust
 */
export async function preferredEncryptionKey(signedData: any, signer: SMIMEPublicKey, date = new Date()): Promise<SMIMEPublicKey | null> {
  try {
    let certificates = sanitize.array(signedData.content.certificates, []);
    let preferences = sanitize.array(signedData.content.signerInfos, [])[0]?.signedAttrs?.filter(attr => attr.attrType == "encrypKeyPref") ?? [];
    // RFC 8551 section 2.5.3: at most one attribute, with exactly one value
    if (preferences.length != 1 || preferences[0].attrValue.length != 1) {
      return null;
    }
    let preference = SMIMEEncryptionKeyPreference.decode(preferences[0].attrValue[0]);
    let cert = certificates.find(cert => namesCertificate(preference, cert));
    if (!cert) {
      return null;
    }
    let key = await keyWithChain(cert, certificates);
    return key.usableForEncryption() && key.pairsWith(signer) && await key.keyStatus(date) == KeyStatus.Valid ? key : null;
  } catch (ex) {
    console.error(ex);
    return null;
  }
}

/** The certificate, with the certificates of its CAs that are in `certificates` */
async function keyWithChain(cert: Certificate, certificates: Certificate[]): Promise<SMIMEPublicKey> {
  let key = new SMIMEPublicKey();
  while (cert && await key.addCertificate(cert)) {
    cert = certificates.find(chain =>
      sameName(chain.tbsCertificate.subject, cert.tbsCertificate.issuer));
  }
  return key;
}

/** Whether this is the certificate that the `rid` of a `RecipientInfo`
 * or an `SMIMEEncryptionKeyPreference` names */
export function namesCertificate(rid: any, cert: Certificate): boolean {
  switch (rid.type) {
  case "issuerAndSerialNumber":
    return rid.value.serialNumber == cert.tbsCertificate.serialNumber &&
      sameName(rid.value.issuer, cert.tbsCertificate.issuer);
  case "subjectKeyIdentifier": {
    let ski = cert.tbsCertificate.extensions?.find(ext => ext.extnID == "subjectKeyIdentifier");
    return !!ski && !indexedDB.cmp(OctetString.decode(ski.extnValue), rid.value);
  }
  default:
    return false;
  }
}

/** Keeps the ciphers that the signer announced, as RFC 8551 section 2.7.1 says: only from a
 * signature that verified, and with a signing time that is not in the future. Section 2.5.2 and
 * RFC 5652 section 11.3: a single attribute each, with a single value. */
function readContentCiphers(signer: SMIMEPublicKey, signedAttrs: any[]) {
  let capabilities = signedAttrs.filter(attr => attr.attrType == "smimeCapabilities");
  let signingTime = signedAttrs.filter(attr => attr.attrType == "signingTime");
  if (capabilities.length != 1 || capabilities[0].attrValue.length != 1 || signingTime.length != 1 || signingTime[0].attrValue.length != 1) {
    return;
  }
  let signed = sanitize.date(Time.decode(signingTime[0].attrValue[0]).value);
  if (signed.getTime() > Date.now() + k1DayMS) { // allows for clock skew
    return;
  }
  signer.contentCiphers = SMIMECapabilities.decode(capabilities[0].attrValue[0])
    .filter(capability => !capability.parameters && kContentCiphers.includes(capability.capabilityID))
    .map(capability => capability.capabilityID);
  signer.contentCiphersSigned = signed;
}

/** Compares two X.501 names, e.g. certificate issuer and subject */
export function sameName(a: TBSCertificate["issuer"], b: TBSCertificate["issuer"]): boolean {
  // Attribute types that our OID map lacks, e.g. domainComponent, decode to number arrays
  return a.length == b.length &&
    a.every((attr, i) => String(attr.type) == String(b[i].type) && attr.value.value == b[i].value.value);
}

/** The digest of the content, as CMS has it in the messageDigest attribute: also SHAKE256 with 512 bits, RFC 8702 section 3.1
 * @returns null for a digest algorithm that we do not know */
export async function contentDigest(digestAlgorithm: string | number[], content: Uint8Array): Promise<Uint8Array<ArrayBuffer> | null> {
  if (digestAlgorithm == "shake256") {
    return new Uint8Array(shake256(content, { dkLen: 64 }));
  }
  let hash = sanitize.translate(digestAlgorithm, DigestAlgorithm, null);
  return hash ? new Uint8Array(await crypto.subtle.digest(hash, content as BufferSource)) : null;
}

/** Whether the public key of a certificate belongs to the private key: the same RSA modulus and exponent, or the same KEM or ML-DSA key */
export function isOfKey(publicKey: SubjectPublicKeyInfo, privateKeyInfo: PrivateKeyInfo): boolean {
  let algorithm = privateKeyInfo.privateKeyAlgorithm.algorithm;
  if (publicKey.algorithmIdentifier.algorithm != algorithm) {
    return false;
  }
  if (algorithm == "rsaEncryption") {
    let key = RSAPublicKey.decode(publicKey.subjectPublicKey.data);
    let rawKey = RSAPrivateKey.decode(privateKeyInfo.privateKey);
    return key.n == rawKey.n && key.e == rawKey.e;
  }
  if (sanitize.translate(algorithm, KEMAlgorithm, null)) {
    return !indexedDB.cmp(kemPublicKey(privateKeyInfo), publicKey.subjectPublicKey.data);
  }
  return !!sanitize.translate(algorithm, SignatureKeyAlgorithm, null) && !indexedDB.cmp(dsaPublicKey(privateKeyInfo), publicKey.subjectPublicKey.data);
}
