import "../../../../../logic/app";
import { setupTestFolder, newTestEMail } from "../../SQL/setup";
import { appGlobal } from "../../../../../logic/app";
import { MailIdentity } from "../../../../../logic/Mail/MailIdentity";
import { findOrCreatePersonUID } from "../../../../../logic/Abstract/PersonUID";
import { Person } from "../../../../../logic/Abstract/Person";
import { SMIMESend } from "../../../../../logic/Mail/Encryption/SMIME/SMIMESend";
import { SMIMEPrivateKey } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEPrivateKey";
import { SMIMEPublicKey } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEPublicKey";
import { PKCS12 } from "../../../../../logic/Mail/Encryption/SMIME/PKCS12";
import { decryptAuthEnveloped } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEDecrypt";
import { kemPublicKey } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEKEM";
import { dsaVerify } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEDSA";
import { getPublicKeyForPersonUID } from "../../../../../logic/Mail/Encryption/KeyUtils";
import { CannotReadMail } from "../../../../../logic/Mail/EMailProcessor";
import { Any, AuthEnvelopedData, Certificate, CertificationRequest, CertificationRequestInfo, ContentInfo, EnvelopedData, ExtKeyUsage, Extensions, KEMRecipientInfo, KeyUsage, MLPrivateKey, Null, OctetString, PrivateKeyInfo, PrivateKeyPossessionStatement, SubjectAlternativeName, SubjectPublicKeyInfo } from "../../../../../logic/Mail/Encryption/SMIME/SMIMEASN1";
import type { Folder } from "../../../../../logic/Mail/Folder";
import { base64ToUint8Array } from "../../../../../logic/util/blob";
import { kAlice } from "./certificateChains";
import { kClearSigned } from "./signedMessages";
import { kRFC9936Key, kRFC9936Message, kCompositeDraftKey, kCompositeDraftMessage, kHackathonMessages, kRFC9883SignatureCertificate, kRFC9883Request } from "./postQuantumKEMMessages";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { p256 } from "@noble/curves/nist.js";
import { describe, expect, test, beforeAll } from "vitest";

// The browser has these, but Node does not.
globalThis.window ??= globalThis as any;
globalThis.indexedDB ??= {
  cmp(a: Uint8Array, b: Uint8Array): number {
    let length = Math.min(a.length, b.length);
    for (let i = 0; i < length; i++) {
      if (a[i] != b[i]) {
        return a[i] < b[i] ? -1 : 1;
      }
    }
    return Math.sign(a.length - b.length);
  },
} as any;

describe("We decrypt the content key of messages from other implementations", () => {
  test("RFC 9936: ML-KEM-512", async () => {
    expect(await decryptWith(kRFC9936Key, kRFC9936Message)).toBe("Hello, world!");
  });

  test("draft-ietf-lamps-cms-composite-kem-04: MLKEM768-ECDH-P256-SHA3-256", async () => {
    expect(await decryptWith(kCompositeDraftKey, kCompositeDraftMessage)).toBe("Hello, world!");
  });

  test.each(kHackathonMessages)("IETF Hackathon: $algorithm", async ({ key, message, plaintext }) => {
    expect(await decryptWith(key, message)).toBe(plaintext);
  });
});

describe("Our ML-KEM private key", () => {
  let seed = crypto.getRandomValues(new Uint8Array(64));
  let { publicKey, secretKey } = ml_kem768.keygen(seed);

  test("works in all 3 forms of RFC 9935 section 6", async () => {
    let keys = [
      await mlkemKey({ type: "seed", value: seed }),
      await mlkemKey({ type: "expandedKey", value: secretKey }),
      await mlkemKey({ type: "both", value: { seed, expandedKey: secretKey } }),
    ];
    let certificate = certificateFor(mlkemPublicKeyInfo(publicKey), "bob@example.com");
    for (let key of keys) {
      expect(key.id).toBe(keys[0].id);
      expect(await key.matches(certificate.tbsCertificate.publicKey)).toBe(true);
    }
  });

  test("is refused if its seed and expanded key differ", async () => {
    let expandedKey = Uint8Array.from(secretKey);
    expandedKey[expandedKey.length - 1] ^= 1; // the implicit rejection value z, RFC 9935 appendix C.4.1, example 4
    await expect(mlkemKey({ type: "both", value: { seed, expandedKey } })).rejects.toThrow();
  });

  test("is refused if its expanded key was changed", async () => {
    let wrongHash = Uint8Array.from(secretKey);
    wrongHash[secretKey.length - 40] ^= 1; // H(ek), example 3
    await expect(mlkemKey({ type: "expandedKey", value: wrongHash })).rejects.toThrow();
    let wrongSecret = Uint8Array.from(secretKey);
    wrongSecret[0] ^= 1; // s, example 2
    await expect(mlkemKey({ type: "expandedKey", value: wrongSecret })).rejects.toThrow();
  });

  test("is refused if the seed has the wrong length", async () => {
    await expect(mlkemKey({ type: "seed", value: seed.subarray(0, 32) })).rejects.toThrow();
  });

  test("finds its certificate in a .p12 file, also when the CA comes first", async () => {
    let p12 = new PKCS12("");
    p12.keys = [mlkemPKCS8({ type: "seed", value: seed })];
    p12.certificates = [
      Any.decodePEM(kAlice, { label: "CERTIFICATE" }),
      Certificate.encode(certificateFor(mlkemPublicKeyInfo(publicKey), "bob@example.com")),
    ];
    let [pem] = await p12.toPEMs();
    let key = await SMIMEPrivateKey.importPrivateKey(pem);
    expect(key.userIDs.contents).toEqual(["bob@example.com"]);
  });
});

describe("A message that we send", () => {
  let folder: Folder;
  let identity: MailIdentity;
  let alice: SMIMEPublicKey;

  beforeAll(async () => {
    ({ folder } = await setupTestFolder({
      getMIMENodemailer: async (mail: any) => new TextEncoder().encode(mail.raw ?? kPlainTextMIME.replace(/\n/g, "\r\n")),
      getCACertificates: async () => [],
    }));
    identity = new MailIdentity(folder.account);
    identity.emailAddress = "bob@example.com";
    identity.realname = "Bob";
    folder.account.identities.add(identity);
    appGlobal.emailAccounts.add(folder.account);
    alice = await SMIMEPublicKey.importPublicKey(kAlice);
  });

  /** Our key, from the private key of the vector, and a certificate for it */
  async function useOurKey(pkcs8: string, certificate = certificatePEMForKey(pkcs8, "bob@example.com")): Promise<SMIMEPrivateKey> {
    let key = await SMIMEPrivateKey.importPrivateKey(pem(pkcs8) + "\n" + certificate);
    identity.encryptionPrivateKeys.replaceAll([key]);
    return key;
  }

  async function send(...recipients: SMIMEPublicKey[]): Promise<string> {
    return await sendSigned(null, ...recipients);
  }

  async function sendSigned(signPrivateKey: SMIMEPrivateKey | null, ...recipients: SMIMEPublicKey[]): Promise<string> {
    let mail = folder.newEMail();
    mail.identity = identity;
    mail.signPrivateKey = signPrivateKey;
    mail.from = findOrCreatePersonUID("bob@example.com", "Bob");
    for (let key of recipients) {
      let recipient = findOrCreatePersonUID(key.userIDs.first, "Recipient");
      recipient.encryptionPublicKey = key;
      mail.to.add(recipient);
    }
    mail.shouldEncrypt = true;
    return (await SMIMESend.encryptAndSign(mail)).sendRawMIME;
  }

  async function receive(mime: string): Promise<string> {
    let email = newTestEMail(folder, crypto.randomUUID() + "@example.com");
    email.mime = new TextEncoder().encode(mime);
    await email.parseMIME();
    return email.text?.replace(/\r\n/g, "\n").trim();
  }

  /** Somebody who wrote us a mail that they signed as we sign, so that it announces AES-GCM
   * @returns their key, and their certificate as we keep it from that mail */
  async function correspondent(emailAddress: string): Promise<{ privateKey: SMIMEPrivateKey, certificate: SMIMEPublicKey }> {
    let privateKey = await newRSAKey(emailAddress);
    let mail = folder.newEMail();
    mail.identity = identity;
    mail.signPrivateKey = privateKey;
    mail.from = findOrCreatePersonUID(emailAddress, "Correspondent");
    let email = newTestEMail(folder, crypto.randomUUID() + "@example.com");
    email.from = mail.from;
    email.mime = new TextEncoder().encode((await SMIMESend.encryptAndSign(mail)).sendRawMIME);
    await email.parseMIME();
    return { privateKey, certificate: email.signedPublicKey as SMIMEPublicKey };
  }

  test.each(kHackathonMessages)("with our $algorithm key, to an RSA certificate, we read again", async ({ key }) => {
    await useOurKey(key);
    let mime = await send(alice);
    let envelopedData = EnvelopedData.decode(cmsOf(mime));
    expect(envelopedData.content.recipientInfos.map(recipientInfo => recipientInfo.type)).toEqual(["ktri", "ori"]);
    expect(envelopedData.content.version).toBe(3n); // RFC 5652 section 6.1
    expect(await receive(mime)).toBe(kText);
  });

  test("only to ourselves uses AES-GCM, with AuthEnvelopedData version 0", async () => {
    await useOurKey(kHackathonMessages[3].key);
    let mime = await send();
    let authEnvelopedData = AuthEnvelopedData.decode(cmsOf(mime));
    expect(authEnvelopedData.contentType).toBe("authEnvelopedData");
    expect(authEnvelopedData.content.version).toBe(0n);
    expect(await receive(mime)).toBe(kText);
  });

  test("to recipients with RSA, ML-KEM and composite ML-KEM keys can be read by each of them", async () => {
    let ourKey = kHackathonMessages[0].key; // MLKEM768-RSA2048
    let carolKey = kHackathonMessages.find(vector => vector.algorithm == "MLKEM1024-X448-SHA3-256").key;
    let daveKey = kHackathonMessages.find(vector => vector.algorithm == "ML-KEM-768").key;
    let carolCertificate = certificatePEMForKey(carolKey, "carol@example.com");
    let daveCertificate = certificatePEMForKey(daveKey, "dave@example.com");
    await useOurKey(ourKey);
    let mime = await send(alice, await SMIMEPublicKey.importPublicKey(carolCertificate), await SMIMEPublicKey.importPublicKey(daveCertificate));
    expect(ContentInfo.decode(cmsOf(mime)).contentType).toBe("envelopedData"); // Alice did not announce AES-GCM
    expect(EnvelopedData.decode(cmsOf(mime)).content.recipientInfos.map(recipientInfo => recipientInfo.type)).toEqual(["ktri", "ori", "ori", "ori"]);
    expect(await receive(mime)).toBe(kText);
    await useOurKey(carolKey, carolCertificate);
    expect(await receive(mime)).toBe(kText);
    await useOurKey(daveKey, daveCertificate);
    expect(await receive(mime)).toBe(kText);
  });

  test("to recipients who announced AES-GCM in a signed mail uses AES-GCM, and each of them reads it", async () => {
    let carol = await correspondent("carol@example.com");
    let dave = await correspondent("dave@example.com");
    await useOurKey(kHackathonMessages[3].key);
    let mime = await send(carol.certificate, dave.certificate);
    expect(ContentInfo.decode(cmsOf(mime)).contentType).toBe("authEnvelopedData");
    expect(await receive(mime)).toBe(kText);
    for (let { privateKey } of [carol, dave]) {
      identity.encryptionPrivateKeys.replaceAll([privateKey]);
      expect(await receive(mime)).toBe(kText);
    }
  });

  test("to a recipient who did not announce AES-GCM uses AES-CBC", async () => {
    let carol = await correspondent("carol@example.com");
    let signedByAlice = newTestEMail(folder, crypto.randomUUID() + "@example.com");
    signedByAlice.mime = new TextEncoder().encode(kClearSigned.replace(/\n/g, "\r\n"));
    await signedByAlice.parseMIME();
    let aliceAnnounced = signedByAlice.signedPublicKey as SMIMEPublicKey;
    expect(aliceAnnounced.contentCiphers).toContain("aes256cbc"); // OpenSSL announces AES-CBC, but not AES-GCM
    await useOurKey(kHackathonMessages[3].key);
    let mime = await send(carol.certificate, aliceAnnounced);
    expect(ContentInfo.decode(cmsOf(mime)).contentType).toBe("envelopedData");
    identity.encryptionPrivateKeys.replaceAll([carol.privateKey]);
    expect(await receive(mime)).toBe(kText);
  });

  test("to recipients with composite ML-KEM keys uses AES-GCM, and each of them reads it", async () => {
    let carolKey = kHackathonMessages.find(vector => vector.algorithm == "MLKEM1024-X448-SHA3-256").key;
    let daveKey = kHackathonMessages.find(vector => vector.algorithm == "MLKEM768-ECDH-P256-SHA3-256").key;
    let carolCertificate = certificatePEMForKey(carolKey, "carol@example.com");
    let daveCertificate = certificatePEMForKey(daveKey, "dave@example.com");
    await useOurKey(kHackathonMessages[0].key);
    let mime = await send(await SMIMEPublicKey.importPublicKey(carolCertificate), await SMIMEPublicKey.importPublicKey(daveCertificate));
    expect(AuthEnvelopedData.decode(cmsOf(mime)).content.authEncryptedContentInfo.contentEncryptionAlgorithm.algorithm).toBe("aes256gcm");
    expect(await receive(mime)).toBe(kText);
    await useOurKey(carolKey, carolCertificate);
    expect(await receive(mime)).toBe(kText);
    await useOurKey(daveKey, daveCertificate);
    expect(await receive(mime)).toBe(kText);
  });

  test("to a recipient with an ML-KEM key uses AES-GCM, also when they did not announce it", async () => {
    let carol = await correspondent("carol@example.com");
    let daveKey = kHackathonMessages.find(vector => vector.algorithm == "ML-KEM-768").key;
    let daveCertificate = certificatePEMForKey(daveKey, "dave@example.com");
    await useOurKey(kHackathonMessages[0].key);
    let mime = await send(carol.certificate, await SMIMEPublicKey.importPublicKey(daveCertificate));
    expect(AuthEnvelopedData.decode(cmsOf(mime)).content.authEncryptedContentInfo.contentEncryptionAlgorithm.algorithm).toBe("aes256gcm");
    await useOurKey(daveKey, daveCertificate);
    expect(await receive(mime)).toBe(kText);
  });

  test("to a recipient with an ML-KEM-512 key uses AES-128, as for its key wrap, RFC 9936 section 2.1", async () => {
    let carol = await correspondent("carol@example.com");
    let daveKey = kHackathonMessages.find(vector => vector.algorithm == "ML-KEM-512").key;
    let daveCertificate = certificatePEMForKey(daveKey, "dave@example.com");
    await useOurKey(kHackathonMessages[0].key);
    let dave = await SMIMEPublicKey.importPublicKey(daveCertificate);
    let mime = await send(carol.certificate, dave);
    expect(AuthEnvelopedData.decode(cmsOf(mime)).content.authEncryptedContentInfo.contentEncryptionAlgorithm.algorithm).toBe("aes128gcm");
    let mimeCBC = await send(alice, dave); // Alice did not announce AES-GCM
    expect(EnvelopedData.decode(cmsOf(mimeCBC)).content.encryptedContentInfo.contentEncryptionAlgorithm.algorithm).toBe("aes128cbc");
    identity.encryptionPrivateKeys.replaceAll([carol.privateKey]);
    expect(await receive(mime)).toBe(kText);
    await useOurKey(daveKey, daveCertificate);
    expect(await receive(mime)).toBe(kText);
    expect(await receive(mimeCBC)).toBe(kText);
  });

  test("signed with our RSA key is encrypted for us with our post-quantum key", async () => {
    let rsaKey = await newRSAKey("bob@example.com");
    let kemKey = await useOurKey(kHackathonMessages[3].key);
    identity.encryptionPrivateKeys.replaceAll([rsaKey, kemKey]);
    let mime = await sendSigned(rsaKey, alice);
    expect(EnvelopedData.decode(cmsOf(mime)).content.recipientInfos.map(recipientInfo => recipientInfo.type)).toEqual(["ktri", "ori"]);
    identity.encryptionPrivateKeys.replaceAll([kemKey]);
    expect(await receive(mime)).toBe(kText);
  });

  test.each(kNewKEMKeys)("to our new %s key, with a certificate for its request, we read again", async (kem) => {
    let key = await SMIMEPrivateKey.createNewPrivateKey("bob@example.com", kem);
    identity.encryptionPrivateKeys.replaceAll([await newRSAKey("bob@example.com"), key]);
    let request = CertificationRequest.decodePEM(await (await key.generateCSRFile(null, identity)).text(), { label: "CERTIFICATE REQUEST" });
    await key.addCertificate(certificateFor(request.certificationRequestInfo.subjectPublicKeyInfo, "bob@example.com"));
    // As the identity stores it
    let storedKey = new SMIMEPrivateKey();
    storedKey.fromPrivateJSON(key.toPrivateJSON());
    identity.encryptionPrivateKeys.replaceAll([storedKey]);
    let mime = await send(alice);
    expect(KEMRecipientInfo.decode(EnvelopedData.decode(cmsOf(mime)).content.recipientInfos[1].value.oriValue).kem.algorithm).toBe(kem);
    expect(await receive(mime)).toBe(kText);
  });

  test("that was changed is not decrypted", async () => {
    await useOurKey(kHackathonMessages[4].key);
    let mime = await send();
    let [headers, base64] = mime.split("\r\n\r\n");
    let cms = AuthEnvelopedData.decode(base64ToUint8Array(base64.replace(/\s/g, "")));
    let kemri = KEMRecipientInfo.decode(cms.content.recipientInfos[0].value.oriValue);
    kemri.kemct[100] ^= 1;
    cms.content.recipientInfos[0].value.oriValue = KEMRecipientInfo.encode(kemri);
    let errors: Error[] = [];
    folder.account.errorCallback = (ex) => errors.push(ex);
    expect(await receive(headers + "\r\n\r\n" + Buffer.from(AuthEnvelopedData.encode(cms)).toString("base64") + "\r\n") ?? "").not.toContain("Köln");
    expect(errors.map(ex => ex.message)).toEqual(["Could not decrypt this message"]);
  });
});

describe("The certificate request for our new post-quantum key", () => {
  let rsaKey: SMIMEPrivateKey;
  let mldsaKey: SMIMEPrivateKey;

  beforeAll(async () => {
    rsaKey = await newRSAKey("bob@example.com");
    mldsaKey = await mldsaKeyWithCertificate("bob@example.com");
  });

  test.each(kNewKEMKeys)("for %s has its key and the subject of our signing certificate, not of the form, and asks only for keyEncipherment", async (kem) => {
    let key = await SMIMEPrivateKey.createNewPrivateKey("bob@example.com", kem);
    expect(key.isKEM).toBe(true);
    let { certificationRequestInfo: info } = await requestFor(key, rsaKey);
    expect(info.subjectPublicKeyInfo.algorithmIdentifier.algorithm).toBe(kem);
    expect(await key.matches(info.subjectPublicKeyInfo)).toBe(true);
    expect(info.subject).toEqual(rsaKey.decodedCertificate.tbsCertificate.subject); // RFC 9883 section 4
    let extensions = Extensions.decode(info.attributes.find(attr => attr.attrType == "extensionRequest").attrValue[0]);
    function extension(id: string): Uint8Array {
      return extensions.find(ext => ext.extnID == id).extnValue;
    }
    expect(SubjectAlternativeName.decode(extension("subjectAlternativeName"))).toContainEqual({ type: "rfc822Name", value: "bob@example.com" });
    expect(KeyUsage.decode(extension("keyUsage")).data).toEqual(Uint8Array.of(0b00100000)); // only keyEncipherment, RFC 9935 section 4
    expect(ExtKeyUsage.decode(extension("extKeyUsage"))).toContain("emailProtection");
  });

  test("for our RSA key has its key and the name of the form, without the statement, and it signed it", async () => {
    let request = await requestFor(rsaKey, mldsaKey);
    let info = request.certificationRequestInfo;
    expect(await rsaKey.matches(info.subjectPublicKeyInfo)).toBe(true);
    expect(info.subject).toContainEqual({ type: "CN", value: { type: "utf8str", value: "Robert" } });
    expect(info.attributes.map(attr => attr.attrType)).toEqual(["extensionRequest"]);
    expect(await rsaKey.verify(request.signature.data, CertificationRequestInfo.encode(info), request.signatureAlgorithm)).toBe(true);
  });

  test.each(["RSA", "ML-DSA-65"])("signed by our %s key has the statement of possession with its certificate, and the signature verifies", async (signer) => {
    let signingKey = signer == "RSA" ? rsaKey : mldsaKey;
    let key = await SMIMEPrivateKey.createNewPrivateKey("bob@example.com", kNewKEMKeys[0]);
    let request = await requestFor(key, signingKey);
    let info = request.certificationRequestInfo;
    // DER order of the SET OF, as in RFC 9883 appendix B
    expect(info.attributes.map(attr => attr.attrType)).toEqual(["extensionRequest", "statementOfPossession"]);
    let statement = PrivateKeyPossessionStatement.decode(info.attributes[1].attrValue[0]);
    let { tbsCertificate } = signingKey.decodedCertificate;
    expect(statement.signer).toEqual({ issuer: tbsCertificate.issuer, serialNumber: tbsCertificate.serialNumber });
    expect(Certificate.encode(statement.cert)).toEqual(Certificate.encode(signingKey.decodedCertificate));
    // As X.509 checks signatures
    expect(await signingKey.verify(request.signature.data, CertificationRequestInfo.encode(info), request.signatureAlgorithm)).toBe(true);
  });

  test.each(kNewDSAKeys)("for our new %s key has its key and the name of the form, asks only for digitalSignature, and the key signed it", async (dsa) => {
    let key = await SMIMEPrivateKey.createNewPrivateKey("bob@example.com", dsa);
    expect(key.isKEM).toBe(false);
    let request = await requestFor(key, rsaKey);
    let info = request.certificationRequestInfo;
    expect(info.subjectPublicKeyInfo.algorithmIdentifier).toEqual({ algorithm: dsa, parameters: undefined });
    expect(await key.matches(info.subjectPublicKeyInfo)).toBe(true);
    expect(info.subject).toContainEqual({ type: "CN", value: { type: "utf8str", value: "Robert" } });
    let extensions = Extensions.decode(info.attributes[0].attrValue[0]);
    expect(SubjectAlternativeName.decode(extensions.find(ext => ext.extnID == "subjectAlternativeName").extnValue)).toEqual([{ type: "rfc822Name", value: "robert@example.com" }]);
    expect(KeyUsage.decode(extensions.find(ext => ext.extnID == "keyUsage").extnValue)).toEqual({ unused: 7, data: Uint8Array.of(0b10000000) }); // RFC 9881 section 5, RFC 10073 section 5.2
    // As the CA checks it, with the key in the request. RFC 9881 section 2, RFC 10073 section 3.3
    expect(request.signatureAlgorithm).toEqual({ algorithm: dsa, parameters: undefined });
    let der = CertificationRequestInfo.encode(info);
    expect(await dsaVerify(info.subjectPublicKeyInfo, request.signature.data, der)).toBe(true);
    der[der.length - 1] ^= 1;
    expect(await dsaVerify(info.subjectPublicKeyInfo, request.signature.data, der)).toBe(false);
  });

  test.each(kNewDSAKeys.map((dsa, i) => [dsa, kNewKEMKeys[i]]))("for our new %s and %s keys: the ML-KEM request needs the certificate of the ML-DSA key that it hangs off, and is then signed by that, also when we have a newer ML-DSA key", async (dsa, kem) => {
    let identity = new MailIdentity(null);
    let signingKey = await SMIMEPrivateKey.createNewPrivateKey("bob@example.com", dsa);
    let key = await SMIMEPrivateKey.createNewPrivateKey("bob@example.com", kem);
    signingKey.encryptionKey = key;
    identity.encryptionPrivateKeys.addAll([signingKey, mldsaKey]);
    await expect(key.generateCSRFile(null, identity)).rejects.toThrow();
    let signingRequest = await requestFor(signingKey, rsaKey);
    expect(await signingKey.addCertificate(certificateFor(signingRequest.certificationRequestInfo.subjectPublicKeyInfo, "bob@example.com", 0x80))).toBe(true);
    signingKey.created = new Date(mldsaKey.created.getTime() - 365 * 24 * 3600 * 1000);
    let request = CertificationRequest.decodePEM(await (await key.generateCSRFile(null, identity)).text(), { label: "CERTIFICATE REQUEST" });
    let info = request.certificationRequestInfo;
    expect(await key.matches(info.subjectPublicKeyInfo)).toBe(true);
    let statement = PrivateKeyPossessionStatement.decode(info.attributes[1].attrValue[0]);
    expect(Certificate.encode(statement.cert)).toEqual(Certificate.encode(signingKey.decodedCertificate));
    expect(request.signatureAlgorithm).toEqual({ algorithm: dsa, parameters: undefined });
    expect(await signingKey.verify(request.signature.data, CertificationRequestInfo.encode(info), request.signatureAlgorithm)).toBe(true);
  });

  test("for a key on its own, is signed by our newest ML-DSA key rather than RSA, and needs a signing key with a certificate", async () => {
    let identity = new MailIdentity(null);
    let key = await SMIMEPrivateKey.createNewPrivateKey("bob@example.com", kNewKEMKeys[0]);
    identity.encryptionPrivateKeys.add(key);
    identity.encryptionPrivateKeys.add(await SMIMEPrivateKey.importPrivateKey(Any.encodePEM(new Uint8Array(await crypto.subtle.exportKey("pkcs8", (await newRSAKeyPair()).privateKey)), { label: "PRIVATE KEY" })));
    expect(() => key.requestSigningKey(identity)).toThrow();
    identity.encryptionPrivateKeys.add(rsaKey);
    expect(key.requestSigningKey(identity)).toBe(rsaKey);
    let olderMLDSAKey = await mldsaKeyWithCertificate("bob@example.com");
    olderMLDSAKey.created = new Date(mldsaKey.created.getTime() - 365 * 24 * 3600 * 1000);
    identity.encryptionPrivateKeys.add(olderMLDSAKey);
    expect(key.requestSigningKey(identity)).toBe(olderMLDSAKey); // RFC 9883 section 6
    identity.encryptionPrivateKeys.add(mldsaKey);
    expect(key.requestSigningKey(identity)).toBe(mldsaKey);
  });

  test("has the structure of the example of RFC 9883 appendix B", () => {
    let der = Any.decodePEM(kRFC9883Request, { label: "CERTIFICATE REQUEST" });
    let request = CertificationRequest.decode(der);
    expect(CertificationRequest.encode(request)).toEqual(der);
    let info = request.certificationRequestInfo;
    expect(info.attributes.map(attr => attr.attrType)).toEqual(["extensionRequest", "statementOfPossession"]);
    let statement = PrivateKeyPossessionStatement.decode(info.attributes[1].attrValue[0]);
    let certificate = Certificate.decodePEM(kRFC9883SignatureCertificate, { label: "CERTIFICATE" });
    expect(statement.signer).toEqual({ issuer: certificate.tbsCertificate.issuer, serialNumber: certificate.tbsCertificate.serialNumber });
    expect(Certificate.encode(statement.cert)).toEqual(Any.decodePEM(kRFC9883SignatureCertificate, { label: "CERTIFICATE" }));
  });

  /** As the user saves it, with the name and email address of the form */
  async function requestFor(key: SMIMEPrivateKey, signingKey: SMIMEPrivateKey) {
    let identity = new MailIdentity(null);
    identity.encryptionPrivateKeys.addAll([signingKey, key]);
    let file = await key.generateCSRFile({ CN: "Robert", E: "robert@example.com" }, identity);
    return CertificationRequest.decodePEM(await file.text(), { label: "CERTIFICATE REQUEST" });
  }
});

describe("A recipient", () => {
  test("with several certificates gets the composite ML-KEM one, then ML-KEM, then RSA", async () => {
    let composite = await SMIMEPublicKey.importPublicKey(certificatePEMForKey(kHackathonMessages[1].key, "carol@example.com"));
    let mlkem = await SMIMEPublicKey.importPublicKey(certificatePEMForKey(kHackathonMessages[13].key, "carol@example.com"));
    let rsa = await SMIMEPublicKey.importPublicKey(pemOf(certificateFor(Certificate.decodePEM(kAlice, { label: "CERTIFICATE" }).tbsCertificate.publicKey, "carol@example.com")));
    let carol = findOrCreatePersonUID("carol@example.com", "Carol");
    carol.person = new Person();
    carol.person.encryptionPublicKeys.addAll([rsa, mlkem, composite]);
    expect(getPublicKeyForPersonUID(carol, SMIMEPublicKey)).toBe(composite);
    carol.person.encryptionPublicKeys.remove(composite);
    expect(getPublicKeyForPersonUID(carol, SMIMEPublicKey)).toBe(mlkem);
  });
});

describe("A received KEMRecipientInfo is refused", () => {
  let key: SMIMEPrivateKey;
  let kemri: KEMRecipientInfo;
  let vector = kHackathonMessages.find(vector => vector.algorithm == "MLKEM768-ECDH-P256-SHA3-256");

  beforeAll(async () => {
    key = await SMIMEPrivateKey.importPrivateKey(pem(vector.key));
    kemri = ourRecipientInfo(vector.message);
  });

  test("with a key derivation that we don't support, and it says which", async () => {
    await expect(key.decryptKEM({ ...kemri, kdf: { algorithm: "sha256", parameters: undefined } })).rejects.toThrow("sha256");
  });

  test("whose kekLength does not fit the key wrap, RFC 9629 section 3", async () => {
    await expect(key.decryptKEM({ ...kemri, kekLength: 16n })).rejects.toThrow(CannotReadMail);
  });

  test("with parameters for the key derivation, RFC 8619", async () => {
    await expect(key.decryptKEM({ ...kemri, kdf: { ...kemri.kdf, parameters: Null.encode() } })).rejects.toThrow(CannotReadMail);
  });

  test("for another KEM than our key", async () => {
    await expect(key.decryptKEM({ ...kemri, kem: { algorithm: "mlKem768", parameters: undefined } })).rejects.toThrow(CannotReadMail);
  });

  test("with a version other than 0", async () => {
    await expect(key.decryptKEM({ ...kemri, version: 1n })).rejects.toThrow(CannotReadMail);
  });

  test("with a truncated ciphertext", async () => {
    await expect(key.decryptKEM({ ...kemri, kemct: kemri.kemct.subarray(0, -1) })).rejects.toThrow(CannotReadMail);
  });

  test("with the ECDH key of the composite ciphertext compressed, composite draft section 4", async () => {
    let ecKey = kemri.kemct.subarray(1088);
    let compressed = p256.Point.fromBytes(ecKey).toBytes(true);
    let kemct = new Uint8Array(1088 + compressed.length);
    kemct.set(kemri.kemct.subarray(0, 1088));
    kemct.set(compressed, 1088);
    await expect(key.decryptKEM({ ...kemri, kemct })).rejects.toThrow(CannotReadMail);
    expect(await key.decryptKEM(kemri)).toHaveLength(32); // The original works
  });

  test("with a changed ML-KEM ciphertext, which ML-KEM rejects implicitly", async () => {
    let kemct = Uint8Array.from(kemri.kemct);
    kemct[0] ^= 1;
    await expect(key.decryptKEM({ ...kemri, kemct })).rejects.toThrow(CannotReadMail);
  });
});

/** Decrypts the content of the message with our key, as `SMIMEReadProcessor` does after it found our `KEMRecipientInfo` */
async function decryptWith(pkcs8: string, message: string): Promise<string> {
  let key = await SMIMEPrivateKey.importPrivateKey(pem(pkcs8));
  let symmetricKey = await key.decryptKEM(ourRecipientInfo(message));
  let der = base64ToUint8Array(message.replace(/\s/g, ""));
  if (ContentInfo.decode(der, { berToDER: true }).contentType == "authEnvelopedData") {
    return new TextDecoder().decode(await decryptAuthEnveloped(AuthEnvelopedData.decode(der, { berToDER: true }).content, symmetricKey));
  }
  let { encryptedContentInfo } = EnvelopedData.decode(der, { berToDER: true }).content;
  let cbcKey = await crypto.subtle.importKey("raw", symmetricKey as BufferSource, "AES-CBC", false, ["decrypt"]);
  let iv = OctetString.decode(encryptedContentInfo.contentEncryptionAlgorithm.parameters);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-CBC", iv }, cbcKey, encryptedContentInfo.encryptedContent));
}

function ourRecipientInfo(message: string): KEMRecipientInfo {
  let der = base64ToUint8Array(message.replace(/\s/g, ""));
  let type = ContentInfo.decode(der, { berToDER: true }).contentType;
  let { recipientInfos } = (type == "authEnvelopedData" ? AuthEnvelopedData : EnvelopedData).decode(der, { berToDER: true }).content;
  return KEMRecipientInfo.decode(recipientInfos.find(recipientInfo => recipientInfo.type == "ori").value.oriValue);
}

function mlkemPKCS8(privateKey: any): Uint8Array<ArrayBuffer> {
  return PrivateKeyInfo.encode({ version: 0n, privateKeyAlgorithm: { algorithm: "mlKem768", parameters: undefined }, privateKey: MLPrivateKey.encode(privateKey) }) as Uint8Array<ArrayBuffer>;
}

async function mlkemKey(privateKey: any): Promise<SMIMEPrivateKey> {
  return await SMIMEPrivateKey.importPrivateKey(Any.encodePEM(mlkemPKCS8(privateKey), { label: "PRIVATE KEY" }));
}

function mlkemPublicKeyInfo(publicKey: Uint8Array): SubjectPublicKeyInfo {
  return { algorithmIdentifier: { algorithm: "mlKem768", parameters: undefined }, subjectPublicKey: { unused: 0, data: publicKey } };
}

/** A new RSA key that signs and encrypts, with a certificate for the email address */
async function newRSAKey(emailAddress: string): Promise<SMIMEPrivateKey> {
  let { privateKey, publicKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: "SHA-256" }, true, ["sign", "verify"]);
  let certificate = certificateFor(SubjectPublicKeyInfo.decode(new Uint8Array(await crypto.subtle.exportKey("spki", publicKey))), emailAddress, 0xa0); // digitalSignature and keyEncipherment
  return await SMIMEPrivateKey.importPrivateKey(Any.encodePEM(new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey)), { label: "PRIVATE KEY" }) + "\n" + pemOf(certificate));
}

function certificatePEMForKey(pkcs8: string, emailAddress: string): string {
  let privateKeyInfo = PrivateKeyInfo.decode(base64ToUint8Array(pkcs8.replace(/\s/g, "")));
  return pemOf(certificateFor({ algorithmIdentifier: privateKeyInfo.privateKeyAlgorithm, subjectPublicKey: { unused: 0, data: kemPublicKey(privateKeyInfo) } }, emailAddress));
}

/** A certificate for an encryption key, as a CA issues it. Its signature is a dummy, because encrypting does not check it. */
function certificateFor(publicKey: SubjectPublicKeyInfo, emailAddress: string, keyUsage = 0x20): Certificate {
  let signature = { algorithm: "sha256WithRSAEncryption", parameters: Null.encode() };
  return {
    tbsCertificate: {
      version: 2n,
      serialNumber: BigInt("0x" + crypto.randomUUID().replace(/-/g, "")),
      signature,
      issuer: [{ type: "CN", value: { type: "utf8str", value: "Test CA" } }],
      validity: {
        notBefore: { type: "utctime", value: Date.now() - 24 * 3600 * 1000 },
        notAfter: { type: "utctime", value: Date.now() + 365 * 24 * 3600 * 1000 },
      },
      subject: [{ type: "CN", value: { type: "utf8str", value: emailAddress } }],
      publicKey,
      extensions: [{
        extnID: "subjectAlternativeName",
        extnValue: SubjectAlternativeName.encode([{ type: "rfc822Name", value: emailAddress }]),
      }, {
        extnID: "keyUsage",
        critical: true,
        extnValue: KeyUsage.encode({ unused: 5, data: Uint8Array.of(keyUsage) }), // keyEncipherment, RFC 9935 section 5
      }],
    },
    signatureAlgorithm: signature,
    signatureValue: { unused: 0, data: new Uint8Array(256) },
  };
}

async function newRSAKeyPair(): Promise<CryptoKeyPair> {
  return await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: "SHA-256" }, true, ["sign", "verify"]);
}

/** Our ML-DSA-65 key, with a certificate for signing */
async function mldsaKeyWithCertificate(emailAddress: string): Promise<SMIMEPrivateKey> {
  let seed = crypto.getRandomValues(new Uint8Array(32));
  let privateKeyInfo = { version: 0n, privateKeyAlgorithm: { algorithm: "mlDsa65", parameters: undefined }, privateKey: MLPrivateKey.encode({ type: "seed", value: seed }) };
  let certificate = certificateFor({ algorithmIdentifier: privateKeyInfo.privateKeyAlgorithm, subjectPublicKey: { unused: 0, data: ml_dsa65.keygen(seed).publicKey } }, emailAddress, 0x80); // digitalSignature
  return await SMIMEPrivateKey.importPrivateKey(Any.encodePEM(PrivateKeyInfo.encode(privateKeyInfo) as Uint8Array<ArrayBuffer>, { label: "PRIVATE KEY" }) + "\n" + pemOf(certificate));
}

function pemOf(certificate: Certificate): string {
  return Certificate.encodePEM(certificate, { label: "CERTIFICATE" });
}

function pem(pkcs8: string): string {
  return "-----BEGIN PRIVATE KEY-----" + pkcs8 + "-----END PRIVATE KEY-----";
}

/** The CMS blob of a message from `SMIMESend` */
function cmsOf(sendRawMIME: string): Uint8Array {
  return new Uint8Array(Buffer.from(sendRawMIME.split("\r\n\r\n")[1], "base64"));
}

/** The keys that the user can create, combined with ECDH or ECDSA (recommended), or only ML-KEM or ML-DSA */
const kNewKEMKeys = ["MLKEM768-ECDH-P384-SHA3-256", "mlKem768"];
const kNewDSAKeys = ["MLDSA65-ECDSA-P384-SHA512", "mlDsa65"];

const kText = "Grüße aus Köln!";

/** As nodemailer writes `kText` */
const kPlainTextMIME = `From: Bob <bob@example.com>
To: Alice <alice@example.com>
Subject: Plain text
Message-ID: <plain-text@example.com>
Content-Transfer-Encoding: quoted-printable
Date: Tue, 14 Jul 2026 10:00:00 +0000
MIME-Version: 1.0
Content-Type: text/plain; charset=utf-8

Gr=C3=BC=C3=9Fe aus K=C3=B6ln!
`;
