import type { MailIdentity } from "../../../logic/Mail/MailIdentity";
import { SMIMEPrivateKey } from "../../../logic/Mail/Encryption/SMIME/SMIMEPrivateKey";
import { saveBlobAsFile } from "../../../frontend/Util/util";
import { UserError } from "../../../logic/util/util";
import { gt } from "../../../l10n/l10n";

export class CertificateRequest {
  identity: MailIdentity;
  name = "";
  emailAddress = "";
  organization = "";
  department = "";
  city = "";
  state = "";
  country = "";

  static forIdentity(identity: MailIdentity): CertificateRequest {
    let request = new CertificateRequest();
    request.identity = identity;
    request.name = identity?.realname ?? "";
    request.emailAddress = identity?.emailAddress ?? "";
    return request;
  }

  get subject(): Record<string, string> {
    let subject: Record<string, string> = {
      E: this.emailAddress.trim(),
      CN: this.name.trim(),
      O: this.organization.trim(),
      OU: this.department.trim(),
      L: this.city.trim(),
      ST: this.state.trim(),
      C: this.country,
    };
    for (let field in subject) {
      if (!subject[field]) {
        delete subject[field];
      }
    }
    return subject;
  }

  /** @param isKEM The request of a KEM key has the name and e-mail address of our signing certificate, so that has to exist. RFC 9883 */
  validate(isKEM = false) {
    if (isKEM) {
      SMIMEPrivateKey.requestSigningKey(this.identity);
      return;
    }
    if (!this.name.trim()) {
      throw new UserError(gt`Please enter your name for the certificate`);
    }
    if (!this.emailAddress.trim()) {
      throw new UserError(gt`The certificate needs an e-mail address`);
    }
  }

  async save(key: SMIMEPrivateKey) {
    this.validate(key.isKEM);
    // <copied from="../../../frontend/Settings/Mail/Account/EncryptionSMIMESteps.svelte" onExportCSR()>
    await saveBlobAsFile(await key.generateCSRFile(this.subject, this.identity));
    // </copied>
  }
}
