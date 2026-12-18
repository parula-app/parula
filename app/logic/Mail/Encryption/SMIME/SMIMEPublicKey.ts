import { PublicKey } from "../PublicKey";
import { EncryptionSystem, TrustLevel, trustOrder } from "../enums";
import { DigestAlgorithm, SignatureAlgorithm, ECDSASignatureAlgorithm, NamedCurve, KeyWrapAlgorithm, HKDFAlgorithm, ECDSASigValue, Oid, AlgorithmIdentifier, Certificate, RSAPublicKey, RSASSAPSSParams, SubjectPublicKeyInfo, SubjectAlternativeName, RDNSequence, TBSCertificate, DigestInfo, SignedData, Any, Null, BasicConstraints, KeyUsage, KeyUsageBit, ExtKeyUsage, NameConstraints, KEMRecipientInfo, SMIMEEncryptionKeyPreference, CMSORIforKEMOtherInfo, algorithmName, type WebCryptoAlgorithm } from "./SMIMEASN1";
import { BlockType, unpadPKCS, decrypt, encrypt, padFF, Uint8ArrayFromHex } from "./SMIMERSAES";
import { KEMAlgorithm, kemEncapsulate } from "./SMIMEKEM";
import { SignatureKeyAlgorithm, dsaVerify } from "./SMIMEDSA";
import { sameName, identifiesCertificate, keyWithChain } from "./SMIMEVerify";
import { appGlobal } from "../../../app";
import { uint8ArrayToHex, base64ToUint8Array } from "../../../util/blob";
import { assert, NotImplemented, UserError } from "../../../util/util";
import { sanitize } from "../../../../../lib/util/sanitizeDatatypes";
import { ArrayColl } from "svelte-collections";
import { sha256 } from "@noble/hashes/sha2.js";
import { aeskw } from "@noble/ciphers/aes.js";
import { gt } from "../../../../l10n/l10n";

export class SMIMEPublicKey extends PublicKey {
  system = EncryptionSystem.SMIME;
  /**
   * Armored (base64-encoded) public S/MIME certificate
   */
  declare publicKeyArmored: string;

  chain = new ArrayColl<SMIMEPublicKey>();
  /** The ciphers for the content that the owner of this key announced in his newest signed mail,
   * best first, of those in `kContentCiphers`. RFC 8551 section 2.7.1 */
  contentCiphers: string[] = [];
  /** When the owner signed that mail */
  contentCiphersSigned: Date | null = null;
  protected _decodedCertificate: Certificate | null = null; // cache only

  constructor() {
    super();
    this.obsolete = true;
  }

  get certificate(): string {
    return this.publicKeyArmored;
  }

  get decodedCertificate(): Certificate {
    assert(this.certificate, "Certificate PEM is missing");
    return this._decodedCertificate ??= Certificate.decodePEM(this.certificate, { label: "CERTIFICATE" });
  }

  get commonName(): string {
    let cert = Certificate.decodePEM(this.publicKeyArmored, { label: "Certificate" });
    return certificateCommonName(cert) ?? "";
  }

  async matches(publicKey: SubjectPublicKeyInfo): Promise<boolean> {
    if (!this.publicKeyArmored) {
      return false;
    }
    let cert = Certificate.decodePEM(this.publicKeyArmored, { label: "Certificate" });
    return !indexedDB.cmp(SubjectPublicKeyInfo.encode(publicKey), SubjectPublicKeyInfo.encode(cert.tbsCertificate.publicKey));
  }

  /**
   * Parses the given certificate and sets it as the public key.
   */
  async setCertificate(cert: Certificate) {
    let publicKey = cert.tbsCertificate.publicKey;
    if (!this.id) {
      let algorithm = publicKey.algorithmIdentifier.algorithm;
      switch (algorithm) {
      case "ecPublicKey":
        this.cipher = "EC";
        this.keyLengthInBits = this.curveBits(publicKey);
        break;
      case "rsaEncryption":
      case "rsassaPss":
        this.cipher = "RSA";
        this.keyLengthInBits = sanitize.bigint(RSAPublicKey.decode(publicKey.subjectPublicKey.data).n).toString(16).length * 4;
        break;
      default:
        this.cipher = (sanitize.translate(algorithm, KEMAlgorithm, null) ?? sanitize.translate(algorithm, SignatureKeyAlgorithm, null))?.name;
        if (!this.cipher) {
          throw new NotImplemented(gt`Certificates with ${algorithmName(algorithm)} keys are not supported`);
        }
      }
      this.id = this.publicKeyID(publicKey);
    }
    this.publicKeyArmored = Certificate.encodePEM(cert, { label: "CERTIFICATE" });
    this._decodedCertificate = cert;
    this.userIDs.replaceAll(certificateEMailAddresses(cert));
    // Do not overwrite the name that the user gave the key
    this.name ||= this.defaultName;
    let hash = new Uint8Array(await crypto.subtle.digest("SHA-256", Certificate.encode(cert)));
    this.fingerprint = uint8ArrayToHex(hash);
    let { notBefore, notAfter } = cert.tbsCertificate.validity;
    this.created = sanitize.date(notBefore.value);
    this.expires = sanitize.date(notAfter.value);
    let now = Date.now();
    this.obsolete = now < this.created.getTime();
  }

  /** A hash of the key, because anybody can make a key whose modulus ends in the same digits */
  protected publicKeyID(publicKey: SubjectPublicKeyInfo): string {
    return uint8ArrayToHex(sha256(publicKey.subjectPublicKey.data));
  }

  /** Sets this key's certificate if it has none yet or the certificate is for the same key, otherwise adds it to the chain */
  async addCertificate(cert: Certificate): Promise<boolean> {
    let publicKey = cert.tbsCertificate.publicKey;
    if (!this.publicKeyArmored) {
      // Our own key has its ID from the secret key. With another key's certificate, we would encrypt our drafts to that key.
      if (this.id && !await this.matches(publicKey)) {
        throw new UserError(gt`This certificate is not for this secret key`);
      }
      await this.setCertificate(cert);
      return true;
    }
    if (await this.matches(publicKey)) {
      await this.setCertificate(cert);
      return false;
    }
    for (let key of this.chain) {
      if (await key.matches(publicKey)) {
        await key.setCertificate(cert);
        return false;
      }
    }
    // Thunderbird checks at most 8 certificates, from the leaf up to the root
    const kMaxChainLength = 7;
    if (this.chain.length >= kMaxChainLength) {
      throw new Error("Too many certificates in the chain");
    }
    let key = new SMIMEPublicKey();
    await key.setCertificate(cert);
    this.chain.add(key);
    return true;
  }

  async addCertificates(publicKey: string) {
    let parts = splitPEM(publicKey);
    for (let part of parts) {
      if (part.startsWith("-----BEGIN CERTIFICATE-----")) {
        // Some CAs label PKCS#7 as CERTIFICATE
        await this.addCertificatesFromDER(Any.decodePEM(part, { label: "CERTIFICATE" }));
      } else if (part.startsWith("-----BEGIN TRUSTED CERTIFICATE-----")) {
        await this.addCertificate(Certificate.decodePEM(part, { label: "TRUSTED CERTIFICATE" }));
      } else if (part.startsWith("-----BEGIN PKCS7-----")) {
        await this.addCertificatesFromDER(Any.decodePEM(part, { label: "PKCS7" }));
      }
    }
  }

  /** For the file that the user picked to add a certificate */
  async addCertificateFile(fileContent: string) {
    assert(fileContent.includes("-----BEGIN CERTIFICATE-----") ||
      fileContent.includes("-----BEGIN TRUSTED CERTIFICATE-----") ||
      fileContent.includes("-----BEGIN PKCS7-----"),
      gt`Could not find a certificate in this file`);
    await this.addCertificates(fileContent);
  }

  /** @param der An X.509 certificate, or a PKCS#7 with certificates */
  static certificatesFromDER(der: Uint8Array): Certificate[] {
    try {
      return [Certificate.decode(der)];
    } catch (ex) {
      return SignedData.decode(der, { berToDER: true }).content.certificates ?? [];
    }
  }

  protected async addCertificatesFromDER(der: Uint8Array) {
    let certificates = new ArrayColl<Certificate>(SMIMEPublicKey.certificatesFromDER(der));
    assert(certificates.hasItems, gt`Could not find a certificate in this file`);
    function isIssuer(issuer: Certificate, cert: Certificate): boolean {
      return issuer != cert && sameName(issuer.tbsCertificate.subject, cert.tbsCertificate.issuer);
    }
    // PKCS#7 has the certificates in no order, so start with the one that issued none of the others
    let cert = certificates.find(issuer => !certificates.some(issued => isIssuer(issuer, issued)));
    while (cert) {
      certificates.remove(cert);
      await this.addCertificate(cert);
      cert = certificates.find(issuer => isIssuer(issuer, cert));
    }
  }

  /** @returns e.g. 256 for P-256, or null for a curve that we do not support */
  protected curveBits(publicKey: SubjectPublicKeyInfo): number | null {
    try {
      return sanitize.translate(Oid.decode(publicKey.algorithmIdentifier.parameters), NamedCurve, null);
    } catch (ex) {
      return null; // Explicit or missing curve parameters, which RFC 5480 forbids
    }
  }

  /** Encrypts the content key to the ML-KEM or composite ML-KEM key of this certificate. RFC 9629 section 2, RFC 9936 section 2.1 */
  async kemRecipientInfo(symmetricKey: Uint8Array): Promise<any> {
    let cert = this.decodedCertificate;
    let { cipherText, sharedSecret } = await kemEncapsulate(cert.tbsCertificate.publicKey);
    // RFC 9936 section 2.1: every ML-KEM-512 recipient has AES-128 key wrap, the others AES-256
    let wrap = cert.tbsCertificate.publicKey.algorithmIdentifier.algorithm == "mlKem512" ? "aes128wrap" : "aes256wrap";
    let kemri: KEMRecipientInfo = {
      version: 0n,
      rid: {
        type: "issuerAndSerialNumber",
        value: {
          issuer: cert.tbsCertificate.issuer,
          serialNumber: cert.tbsCertificate.serialNumber,
        },
      },
      kem: { algorithm: cert.tbsCertificate.publicKey.algorithmIdentifier.algorithm, parameters: undefined },
      kemct: cipherText,
      kdf: { algorithm: "hkdfWithSHA256", parameters: undefined },
      kekLength: BigInt(KeyWrapAlgorithm[wrap] / 8),
      wrap: { algorithm: wrap, parameters: undefined },
      encryptedKey: null,
    };
    kemri.encryptedKey = aeskw(await this.kemKeyEncryptionKey(sharedSecret, kemri)).encrypt(symmetricKey);
    return {
      type: "ori",
      value: {
        oriType: "oriKEM",
        oriValue: KEMRecipientInfo.encode(kemri),
      },
    };
  }

  /** Derives the key that encrypts the content key from the shared secret of the KEM, with HKDF. RFC 9629 section 5, RFC 9936 section 2.2.1 */
  protected async kemKeyEncryptionKey(sharedSecret: Uint8Array, kemri: KEMRecipientInfo): Promise<Uint8Array> {
    let key = await crypto.subtle.importKey("raw", sharedSecret as BufferSource, "HKDF", false, ["deriveBits"]);
    let info = CMSORIforKEMOtherInfo.encode({ wrap: kemri.wrap, kekLength: kemri.kekLength, ukm: kemri.ukm });
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: HKDFAlgorithm[kemri.kdf.algorithm as string], salt: new Uint8Array(), info: info as BufferSource }, key, Number(kemri.kekLength) * 8));
  }

  /** Copies `contentCiphers` and `contentCiphersSigned` from `signer` to this stored key,
   * if `signer` has the same public key and the mail that announced them is newer
   * than the one that this key has them from. RFC 8551 section 2.7.1
   * @param signer from a mail with a verified signature
   * @returns whether it copied them */
  updateContentCiphers(signer: SMIMEPublicKey): boolean {
    if (signer.id != this.id || !signer.contentCiphersSigned || signer.contentCiphersSigned.getTime() <= (this.contentCiphersSigned?.getTime() ?? 0)) {
      return false;
    }
    this.contentCiphers = signer.contentCiphers;
    this.contentCiphersSigned = signer.contentCiphersSigned;
    return true;
  }

  isValidAt(date: Date): boolean {
    return date.getTime() >= this.created.getTime() && date.getTime() <= this.expires.getTime();
  }

  /** @param signatureAlgorithm with `RSASSA-PSS-params` as parameters, RFC 4055 section 3.1 */
  async verifyRSAPSS(signature: Uint8Array, content: Uint8Array, signatureAlgorithm: AlgorithmIdentifier): Promise<boolean> {
    try {
      let { hashAlgorithm, maskGenAlgorithm, saltLength, trailerField } = RSASSAPSSParams.decode(signatureAlgorithm.parameters);
      let maskHashAlgorithm = maskGenAlgorithm.parameters ? AlgorithmIdentifier.decode(maskGenAlgorithm.parameters) : { algorithm: "sha1" };
      let hash = sanitize.translate(hashAlgorithm.algorithm, DigestAlgorithm, null);
      // WebCrypto uses the same hash for the mask
      if (!hash || maskGenAlgorithm.algorithm != "mgf1" || maskHashAlgorithm.algorithm != hashAlgorithm.algorithm || trailerField != 1n) {
        return false;
      }
      // WebCrypto does not import a key that is only for PSS (id-RSASSA-PSS)
      let { subjectPublicKey } = this.decodedCertificate.tbsCertificate.publicKey;
      let rsaKey = SubjectPublicKeyInfo.encode({ algorithmIdentifier: { algorithm: "rsaEncryption", parameters: Null.encode() }, subjectPublicKey });
      let key = await crypto.subtle.importKey("spki", rsaKey as BufferSource, { name: "RSA-PSS", hash }, false, ["verify"]);
      return await crypto.subtle.verify({ name: "RSA-PSS", saltLength: Number(saltLength) }, key, signature as BufferSource, content as BufferSource);
    } catch (ex) {
      return false; // Broken parameters, or a salt length too long for the key
    }
  }

  async keyStatus(date = new Date()): Promise<KeyStatus> {
    if (!this.certificate) {
      return KeyStatus.NoCertificate;
    }
    if (!this.isValidAt(date)) {
      return KeyStatus.Expired;
    }
    // `EMail.rememberSigner()` trusts the email addresses in the certificate,
    // so it needs the basicConstraints and keyUsage/extKeyUsage checks here.
    let cert = Certificate.decodePEM(this.certificate, { label: "CERTIFICATE" });
    if (!this.allowsEMailProtection()) {
      return KeyStatus.ChainInvalid;
    }
    // `userIDs` has the emailAddress of the subject only when the subjectAltName has none
    let emailAddresses = new ArrayColl(this.userIDs);
    emailAddresses.addAll(cert.tbsCertificate.subject.filter(attr => attr.type == "E").map(attr => attr.value.value.toLowerCase()));
    for (let key of this.chain) {
      // Not `obsolete`: it also means "expired now", which would reject older mail
      if (key._obsolete || !key.isValidAt(date)) {
        console.log("obsolete certificate in chain");
        return KeyStatus.ChainInvalid;
      }
      let signer = Certificate.decodePEM(key.certificate, { label: "CERTIFICATE" });
      if (!await verifySignature(cert, signer)) {
        return KeyStatus.ChainInvalid;
      }
      if (!key.mayIssueCertificates(this.chain.contents.indexOf(key)) || !key.allowsEMailProtection() || !key.mayIssueForEMailAddresses(emailAddresses)) {
        return KeyStatus.ChainInvalid;
      }
      cert = signer;
    }
    const kAcceptX509v1Roots = true;
    for (let type of ["bundled", "system", "extra"]) {
      for (let ca of await lazyGetCACertificates(type)) {
        if (await verifySignature(cert, ca)) {
          let root = new SMIMEPublicKey();
          await root.setCertificate(ca);
          if (root._obsolete || !root.isValidAt(date) || !root.allowsEMailProtection() || !root.mayIssueForEMailAddresses(emailAddresses) || (!kAcceptX509v1Roots && !ca.tbsCertificate.version)) {
            continue;
          }
          let caTrust = type == "bundled" ? TrustLevel.ThirdParty : type == "system" ? TrustLevel.OS : TrustLevel.Personal;
          if (trustOrder(this.trustLevel) < trustOrder(caTrust) && this.trustLevel != TrustLevel.Distrusted) {
            this.trustLevel = caTrust;
            this.caName = certificateCommonName(ca);
          }
          return KeyStatus.Valid;
        }
      }
    }
    if (await verifySignature(cert, cert)) {
      return KeyStatus.SelfSignedRoot;
    }
    return KeyStatus.ChainIncomplete;
  }

  /** @param digestAlgorithm Only for mail, from its SignerInfo */
  async verify(signature: Uint8Array, content: Uint8Array, signatureAlgorithm: AlgorithmIdentifier, digestAlgorithm?: AlgorithmIdentifier): Promise<boolean> {
    switch (this.decodedCertificate.tbsCertificate.publicKey.algorithmIdentifier.algorithm) {
    case "rsaEncryption":
      return await this.verifyRSA(signature, content, signatureAlgorithm, digestAlgorithm);
    case "ecPublicKey":
      return await this.verifyECDSA(signature, content, signatureAlgorithm, digestAlgorithm);
    default:
      return await this.verifyMLDSA(signature, content, signatureAlgorithm, digestAlgorithm);
    }
  }

  /** ML-DSA and composite ML-DSA. Their signature algorithm is the key algorithm. In CMS, also the digest algorithm must fit,
   * both without parameters: RFC 9881 section 2, RFC 9882 section 3.3, RFC 10082 section 3.4 */
  protected async verifyMLDSA(signature: Uint8Array, content: Uint8Array, signatureAlgorithm: AlgorithmIdentifier, digestAlgorithm?: AlgorithmIdentifier): Promise<boolean> {
    let publicKey = this.decodedCertificate.tbsCertificate.publicKey;
    let algorithm = sanitize.translate(publicKey.algorithmIdentifier.algorithm, SignatureKeyAlgorithm, null);
    if (!algorithm || signatureAlgorithm.algorithm != publicKey.algorithmIdentifier.algorithm || signatureAlgorithm.parameters ||
        digestAlgorithm && (!algorithm.digests.includes(digestAlgorithm.algorithm as string) || digestAlgorithm.parameters)) {
      return false;
    }
    return await dsaVerify(publicKey, signature, content);
  }

  /** RSASSA-PKCS1-v1_5, RFC 8017 section 8.2.2 */
  protected async verifyRSA(signature: Uint8Array, content: Uint8Array, signatureAlgorithm: AlgorithmIdentifier, digestAlgorithm?: AlgorithmIdentifier): Promise<boolean> {
    let publicKey = this.decodedCertificate.tbsCertificate.publicKey;
    let hash = this.signatureHash(signatureAlgorithm, digestAlgorithm, SignatureAlgorithm);
    if (!hash) {
      return false;
    }
    let rsa = RSAPublicKey.decode(publicKey.subjectPublicKey.data);
    let block = encrypt(signature, rsa);
    let digestInfo = DigestInfo.decode(unpadPKCS(block, BlockType.Signed));
    if (sanitize.translate(digestInfo.digestAlgorithm.algorithm, DigestAlgorithm, null) != hash) {
      return false;
    }
    let digest = new Uint8Array(await crypto.subtle.digest(hash, content as BufferSource));
    if (indexedDB.cmp(digestInfo.digest, digest)) {
      return false;
    }
    // Rebuild the whole PKCS#1 v1.5 block and compare byte-for-byte, so that
    // trailing bytes after the DigestInfo or non-canonical padding are rejected
    // rather than silently ignored (RFC8017 EMSA-PKCS1-v1_5 verification).
    digestInfo.digestAlgorithm.parameters = Null.encode();
    return !indexedDB.cmp(block, padFF(DigestInfo.encode(digestInfo), rsa));
  }

  /** @param signature as X.509 and CMS have it, an `ECDSASigValue` */
  protected async verifyECDSA(signature: Uint8Array, content: Uint8Array, signatureAlgorithm: AlgorithmIdentifier, digestAlgorithm?: AlgorithmIdentifier): Promise<boolean> {
    let publicKey = this.decodedCertificate.tbsCertificate.publicKey;
    let curve = this.curveBits(publicKey);
    let hash = this.signatureHash(signatureAlgorithm, digestAlgorithm, ECDSASignatureAlgorithm);
    if (!curve || !hash) {
      return false;
    }
    let key = await crypto.subtle.importKey("spki", SubjectPublicKeyInfo.encode(publicKey) as BufferSource, { name: "ECDSA", namedCurve: "P-" + curve }, false, ["verify"]);
    // WebCrypto wants r and s one after the other, each in the size of the curve
    let size = curve + 7 >> 3;
    let max = 1n << BigInt(size * 8);
    let { r, s } = ECDSASigValue.decode(signature);
    if (r <= 0n || s <= 0n || r >= max || s >= max) {
      return false;
    }
    let rs = Uint8ArrayFromHex(r.toString(16).padStart(size * 2, "0") + s.toString(16).padStart(size * 2, "0"));
    return await crypto.subtle.verify({ name: "ECDSA", hash }, key, rs as BufferSource, content as BufferSource);
  }

  /**
   * @param digestAlgorithm Only for mail, where the signature algorithm may also name only the key, RFC 5652 section 10.1.2
   * @param hashes The signature algorithms for this type of key, with their hash
   * @returns null, if not supported, or if the two algorithms disagree
   */
  protected signatureHash(signatureAlgorithm: AlgorithmIdentifier, digestAlgorithm: AlgorithmIdentifier | undefined, hashes: Record<string, WebCryptoAlgorithm>): WebCryptoAlgorithm | null {
    let hash = sanitize.translate(signatureAlgorithm.algorithm, hashes, null);
    if (!digestAlgorithm) {
      return hash;
    }
    let digestHash = sanitize.translate(digestAlgorithm.algorithm, DigestAlgorithm, null);
    if (signatureAlgorithm.algorithm == this.decodedCertificate.tbsCertificate.publicKey.algorithmIdentifier.algorithm) {
      return digestHash;
    }
    return hash == digestHash ? hash : null;
  }

  /** @param subCAs How many CA certificates are between this one and the leaf */
  protected mayIssueCertificates(subCAs: number): boolean {
    let basicConstraints = this.extension("basicConstraints");
    if (!basicConstraints) {
      return false;
    }
    let { cA, pathLenConstraint } = BasicConstraints.decode(basicConstraints);
    return cA && (pathLenConstraint == null || subCAs <= pathLenConstraint) && this.allowsAnyKeyUsage(KeyUsageBit.keyCertSign);
  }

  /** The rfc822Name name constraints of a CA (RFC 5280 section 4.2.1.10).
   * Other name forms don't limit email addresses. */
  protected mayIssueForEMailAddresses(emailAddresses: ArrayColl<string>): boolean {
    let nameConstraints = this.extension("nameConstraints");
    if (!nameConstraints) {
      return true;
    }
    function rfc822Names(subtrees: any[] | undefined): string[] {
      return (subtrees ?? []).filter(subtree => subtree.base.type == "rfc822Name").map(subtree => subtree.base.value);
    }
    function isWithin(emailAddress: string, subtree: string): boolean {
      if (!subtree) {
        return true;
      }
      let domain = emailAddress.slice(emailAddress.lastIndexOf("@") + 1);
      if (subtree.startsWith(".")) {
        return domain.endsWith(sanitize.hostname(subtree));
      }
      if (subtree.startsWith("@")) { // Windows Server documents "@example.com" for "example.com"
        return domain == sanitize.hostname(subtree.slice(1));
      }
      if (subtree.includes("@")) {
        return emailAddress == sanitize.emailAddress(subtree);
      }
      return domain == sanitize.hostname(subtree);
    }
    try {
      let { permittedSubtrees, excludedSubtrees } = NameConstraints.decode(nameConstraints);
      let permitted = rfc822Names(permittedSubtrees);
      let excluded = rfc822Names(excludedSubtrees);
      return emailAddresses.every(emailAddress =>
        (!permitted.length || permitted.some(subtree => isWithin(emailAddress, subtree))) &&
        !excluded.some(subtree => isWithin(emailAddress, subtree)));
    } catch (ex) {
      return false; // A name form that we can't decode, e.g. x400Address, or an invalid constraint
    }
  }

  /** True if the certificate allows at least one of these, e.g. signing needs digitalSignature or nonRepudiation (RFC 8550 section 4.4.2) */
  allowsAnyKeyUsage(...usages: KeyUsageBit[]): boolean {
    let keyUsage = this.extension("keyUsage");
    if (!keyUsage) {
      return true; // Without keyUsage, all usages are allowed (RFC 5280 section 6.1.4 (n), RFC 8550 section 4.4.2)
    }
    let { data } = KeyUsage.decode(keyUsage);
    return usages.some(bit => (data[bit >> 3] & (0x80 >> (bit % 8))) != 0);
  }

  protected allowsEMailProtection(): boolean {
    let extKeyUsage = this.extension("extKeyUsage");
    if (!extKeyUsage) {
      return true; // As for keyUsage in allowsAnyKeyUsage() (RFC 8550 section 4.4.4)
    }
    const kAcceptAnyPurpose = false;
    return ExtKeyUsage.decode(extKeyUsage).some(purpose => purpose == "emailProtection" || (purpose == "anyExtendedKeyUsage" && kAcceptAnyPurpose));
  }

  usableForEncryption(): boolean {
    if (!this.certificate) {
      return false;
    }
    let algorithm = this.decodedCertificate.tbsCertificate.publicKey.algorithmIdentifier.algorithm;
    // ML-DSA can only sign, also without keyUsage in the certificate
    return !sanitize.translate(algorithm, SignatureKeyAlgorithm, null) &&
      this.allowsAnyKeyUsage(algorithm == "ecPublicKey" ? KeyUsageBit.keyAgreement : KeyUsageBit.keyEncipherment) && this.allowsEMailProtection();
  }

  /** The certificate allows signing (RFC 8550 section 4.4.2) */
  usableForSigning(): boolean {
    if (!this.certificate) {
      return false;
    }
    // ML-KEM can only encrypt, also without keyUsage in the certificate
    return !sanitize.translate(this.decodedCertificate.tbsCertificate.publicKey.algorithmIdentifier.algorithm, KEMAlgorithm, null) &&
      this.allowsAnyKeyUsage(KeyUsageBit.digitalSignature, KeyUsageBit.nonRepudiation) && this.allowsEMailProtection();
  }

  /** Whether the other certificate is for the same email addresses and from the same CA,
   * so that one may be the signing and the other the encryption certificate of the same person. RFC 8551 section 2.5.3 */
  pairsWith(other: SMIMEPublicKey): boolean {
    return this.userIDs.every(address => other.isForEMailAddress(address)) && other.userIDs.every(address => this.isForEMailAddress(address)) &&
      sameName(this.decodedCertificate.tbsCertificate.issuer, other.decodedCertificate.tbsCertificate.issuer);
  }

  /**
   * The certificate that the owner of this signing certificate wants us to encrypt to, when it is not
   * this certificate: the one in the message that the `SMIMEEncryptionKeyPreference` signed attribute names.
   * RFC 8551 sections 2.5.3 and 2.5.3.1
   * @param signedData that `verifySignedData()` verified, and that this certificate signed
   * @param date when the message arrived, at which the certificate must be valid
   * @returns null, if the message names none, or it can't encrypt, or it doesn't `pairsWith()` this certificate,
   *   or it does not chain to a CA that we trust
   */
  async preferredEncryptionKey(signedData: any, date = new Date()): Promise<SMIMEPublicKey | null> {
    try {
      let certificates = sanitize.array(signedData.content.certificates, []);
      let preferences = sanitize.array(signedData.content.signerInfos, [])[0]?.signedAttrs?.filter(attr => attr.attrType == "encrypKeyPref") ?? [];
      // RFC 8551 section 2.5.3: at most one attribute, with exactly one value
      if (preferences.length != 1 || preferences[0].attrValue.length != 1) {
        return null;
      }
      let preference = SMIMEEncryptionKeyPreference.decode(preferences[0].attrValue[0]);
      let cert = certificates.find(cert => identifiesCertificate(preference, cert));
      if (!cert) {
        return null;
      }
      let key = await keyWithChain(cert, certificates);
      return key.usableForEncryption() && key.pairsWith(this) && await key.keyStatus(date) == KeyStatus.Valid ? key : null;
    } catch (ex) {
      console.error(ex);
      return null;
    }
  }

  /** Whether the owner reads mail that is encrypted with AES-GCM: The owner announced it, or has an ML-KEM
   * or composite ML-KEM key, and the implementations that read those read AES-GCM, too. RFC 8551 section 2.7.1.1
   * (Except BouncyCastle 1.79 to 1.85, which reads ML-KEM only in EnvelopedData.) */
  get readsAESGCM(): boolean {
    return this.contentCiphers.some(cipher => cipher.endsWith("gcm")) ||
      !!sanitize.translate(this.decodedCertificate.tbsCertificate.publicKey.algorithmIdentifier.algorithm, KEMAlgorithm, null);
  }

  /** Composite ML-KEM before pure ML-KEM before RSA, so that the message stays secret also against quantum computers.
   * Keys that can't encrypt, e.g. our ML-DSA signing key, last. */
  get encryptionPreference(): number {
    let kem = sanitize.translate(this.decodedCertificate.tbsCertificate.publicKey.algorithmIdentifier.algorithm, KEMAlgorithm, null);
    return kem?.trad ? 2 : kem ? 1 : this.usableForEncryption() ? 0 : -1;
  }

  protected extension(extnID: string): Uint8Array | undefined {
    assert(this.certificate, "The S/MIME key has no certificate");
    let cert = Certificate.decodePEM(this.certificate, { label: "CERTIFICATE" });
    return cert.tbsCertificate.extensions?.find(ext => ext.extnID == extnID)?.extnValue;
  }

  /** Reads an S/MIME certificate from a file.
   * @param publicKey The certificate in PEM format
   * Factory function. */
  static async importPublicKey(publicKey: string): Promise<SMIMEPublicKey> {
    let key = new SMIMEPublicKey();
    await key.addCertificates(publicKey);
    return key;
  }

  publicKeyAsFile(): File {
    return this.keyAsFile(this.publicKeyArmored, "application/x-pem-file", "PublicKey", "pem");
  }

  toJSON() {
    let json = super.toJSON();
    json.chain = this.chain.contents.map(key => key.toJSON());
    json.contentCiphers = this.contentCiphers;
    json.contentCiphersSigned = this.contentCiphersSigned?.toISOString();
    return json;
  }

  fromJSON(json: any) {
    super.fromJSON(json);
    if (this.publicKeyArmored) {
      let cert = Certificate.decodePEM(this.publicKeyArmored, { label: "CERTIFICATE" });
      this.id = this.publicKeyID(cert.tbsCertificate.publicKey);
    }
    this.contentCiphers = sanitize.array(json.contentCiphers, []).filter(cipher => kContentCiphers.includes(cipher));
    this.contentCiphersSigned = sanitize.date(json.contentCiphersSigned, null);
    for (let certificate of sanitize.array(json.chain, [])) {
      let key = new SMIMEPublicKey();
      key.fromJSON(certificate);
      this.chain.add(key);
    }
  }
}

/** The email addresses that the certificate was issued for.
 * They are in the subjectAlternativeName extension, but older certificates
 * have them only in the subject. */
function certificateEMailAddresses(cert: Certificate): string[] {
  let san = cert.tbsCertificate.extensions?.find(ext => ext.extnID == "subjectAlternativeName");
  if (san) {
    try {
      let emailAddresses = SubjectAlternativeName.decode(san.extnValue)
        .filter(entry => entry.type == "rfc822Name")
        .map(entry => sanitize.emailAddress(entry.value, null))
        .filter(Boolean);
      if (emailAddresses.length) {
        return emailAddresses;
      }
    } catch (ex) {
      // Entry types that we do not implement, e.g. x400Address, fail to decode
      console.error(ex);
    }
  }
  let email = cert.tbsCertificate.subject.find(attr => attr.type == "E");
  let emailAddress = sanitize.emailAddress(email?.value?.value, null);
  return emailAddress ? [emailAddress] : [];
}

/** The name of the person or organisation that the certificate was issued to */
function certificateCommonName(cert: Certificate): string | null {
  const kMaxLength = 64; // RFC 5280 ub-common-name
  // <copied from="../../../Files/FileType/ExecutableFile.ts">
  const kFilenameTrickCharacters = /[\u0000-\u001F\u007F\u00AD\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/g;
  // </copied>
  let cn = cert.tbsCertificate.subject.find(attr => attr.type == "CN");
  return sanitize.label(cn?.value?.value?.replace(kFilenameTrickCharacters, "").slice(0, kMaxLength), null);
}

export async function verifySignature(cert: Certificate, signer: Certificate): Promise<boolean> {
  try {
    if (indexedDB.cmp(RDNSequence.encode(cert.tbsCertificate.issuer), RDNSequence.encode(signer.tbsCertificate.subject))) {
      console.log("subject did not match issuer");
      return false;
    }
    let signerKey = new SMIMEPublicKey();
    await signerKey.setCertificate(signer);
    // Certificates only: RSA-PSS mail signatures are left out, because Outlook cannot verify them either (#1756)
    if (cert.signatureAlgorithm.algorithm == "rsassaPss") {
      return await signerKey.verifyRSAPSS(cert.signatureValue.data, TBSCertificate.encode(cert.tbsCertificate), cert.signatureAlgorithm);
    }
    return await signerKey.verify(cert.signatureValue.data, TBSCertificate.encode(cert.tbsCertificate), cert.signatureAlgorithm);
  } catch (ex) {
    // Typically a decryption error, but the validation should fail anyway.
    console.error(ex);
    return false;
  }
}

let promiseGetCACertificates: Record<string, Promise<Certificate[]> | undefined> = {};
function lazyGetCACertificates(type: string): Promise<Certificate[]> {
  return promiseGetCACertificates[type] ??= getCACertificatesLazy(type);
}

async function getCACertificatesLazy(type: string): Promise<Certificate[]> {
  let certificates: Certificate[] = [];
  let rootCertificates: string[] = type == "bundled"
    ? splitPEM((await import("./roots/mozilla-email-roots.pem?raw")).default)
    : await appGlobal.remoteApp.getCACertificates(type);
  let notEmailRootsSHA256: string[] = type == "system" && rootCertificates.length
    ? (await import("./roots/mozilla-not-email-roots.txt?raw")).default.split(/[\r\n]+/)
      .filter(line => line && !line.startsWith("#")).map(line => line.split(" ")[0])
    : [];
  for (let cert of rootCertificates) {
    try {
      if (notEmailRootsSHA256.length) {
        let der = base64ToUint8Array(cert.replace("-----BEGIN CERTIFICATE-----", "").replace("-----END CERTIFICATE-----", ""));
        let hash = new Uint8Array(await crypto.subtle.digest("SHA-256", der));
        if (notEmailRootsSHA256.includes(uint8ArrayToHex(hash))) {
          continue;
        }
      }
      certificates.push(Certificate.decodePEM(cert, { label: "CERTIFICATE" }));
    } catch (ex) {
      console.log("Error decoding certificate", cert);
      console.error(ex);
    }
  }
  return certificates;
}

/** The ciphers for the content of a mail that we read and write, RFC 8551 section 2.7 */
export const kContentCiphers = ["aes128gcm", "aes192gcm", "aes256gcm", "aes128cbc", "aes192cbc", "aes256cbc"];

export enum KeyStatus {
  NoCertificate,
  ChainInvalid,
  ChainIncomplete,
  SelfSignedRoot,
  Valid,
  Expired,
}

export function splitPEM(key: string): string[] {
  let result: string[] = [];
  let label: string | null = null;
  let pem: string | null = null;
  for (let line of key.split(/[\r\n]+/)) {
    if (line.endsWith("-----")) {
      if (line.startsWith("-----BEGIN ")) {
        label = line.slice(11, -5);
        pem = line + "\n";
      } else if (line.startsWith("-----END ")) {
        if (label && line.slice(9, -5) == label) {
          result.push(pem + line);
        }
        label = null;
        pem = null;
      }
    } else if (pem) {
      pem += line + "\n";
    }
  }
  return result;
}
