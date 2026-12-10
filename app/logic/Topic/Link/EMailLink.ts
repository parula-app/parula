import { TopicLink, TopicLinkType } from "./TopicLink";
import { EMail } from "../../Mail/EMail";
import { findMessageByID } from "../../Mail/Store/setStorage";
import { allAccountsAccount } from "../../Mail/AccountsList/ShowAccounts";
import { toCRLFBytes } from "../../Mail/Encryption/MIME";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";

/** `mid:` URL of RFC 2392, with the Message-ID. The same for all recipients. */
export class EMailLink extends TopicLink {
  readonly type = TopicLinkType.EMail;
  static readonly targetClass = EMail;
  protected readonly idProperty = "@id";
  protected readonly dateProperty = "dateSent";
  declare target: EMail | null;

  setTarget(email: EMail) {
    super.setTarget(email);
    this.targetID = email.messageID ? "mid:" + email.messageID : null;
    this.name = email.subject;
    this.date = email.sent;
  }

  /** Without <> and spaces, like `EMail.messageID` */
  protected isValidTargetID(targetID: string): boolean {
    return targetID.startsWith("mid:") && targetID.length > "mid:".length &&
      !Array.from(targetID).some(char => char == " " || char == "<" || char == ">");
  }

  /** The MIME source */
  protected async content() {
    let email = this.target ?? await this.findTarget();
    await email?.loadMIME();
    return email?.mime ? { contents: new Blob([new Uint8Array(email.mime)]), extension: "eml" } : null;
  }

  /** An email that is in none of our folders, like an opened `.eml` file */
  protected async fromContent(contents: Blob): Promise<EMail> {
    let email = new EMail(allAccountsAccount.inbox); // not `newEMail()`, which gives an email in the Sent folder of my first account
    email.mime = toCRLFBytes(new Uint8Array(await contents.arrayBuffer()));
    await email.parseMIME();
    for (let attachment of email.attachments) {
      attachment.filename = sanitize.filename(attachment.filename, "attachment");
    }
    return email;
  }

  async findTarget(): Promise<EMail | null> {
    this.target = await findMessageByID(this.targetID.substring("mid:".length)) ?? null;
    return this.target;
  }
}
