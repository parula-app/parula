import { TopicLink, TopicLinkType } from "./TopicLink";
import { Person } from "../../Abstract/Person";
import { findPerson } from "../../Abstract/PersonUID";
import { convertVCardToPerson, personToVCard } from "../../Contacts/VCard/VCard";
import { appGlobal } from "../../app";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";

/** `mailto:` URL with the email address, `tel:` with the phone number,
 * or the chat protocol and the chat ID, e.g. `xmpp:fred@jabber.org` or `matrix:@fred:matrix.org`.
 * Each user has their own contact for the same person. */
export class PersonLink extends TopicLink {
  readonly type = TopicLinkType.Person;
  static readonly targetClass = Person;
  protected readonly idProperty = "@id";
  protected readonly dateProperty = "dateCreated";
  declare target: Person | null;

  setTarget(person: Person) {
    super.setTarget(person);
    let emailAddress = person.emailAddresses.first?.value;
    let phoneNumber = person.phoneNumbers.first?.value;
    let chatAccount = person.chatAccounts.find(entry => !!entry.protocol);
    this.targetID = emailAddress ? "mailto:" + emailAddress.toLowerCase()
      : phoneNumber ? "tel:" + phoneNumber
      : chatAccount ? chatAccount.protocol + ":" + chatAccount.value.toLowerCase()
      : null;
    this.name = person.name;
  }

  protected isValidTargetID(targetID: string): boolean {
    let protocol = targetID.substring(0, targetID.indexOf(":"));
    let value = targetID.substring(protocol.length + 1);
    return !!value && (protocol == "mailto" ? !!sanitize.emailAddress(value, null)
      : protocol == "tel" ? value.length <= 100
      : !!sanitize.alphanumdash(protocol, null));
  }

  /** vCard */
  protected async content() {
    let person = this.target ?? await this.findTarget();
    return person ? { contents: new Blob([personToVCard(person)]), extension: "vcf" } : null;
  }

  /** A contact that is in none of our addressbooks. Without URLs to other places than websites, e.g. `file:` for the picture. */
  protected async fromContent(contents: Blob): Promise<Person> {
    let person = new Person();
    convertVCardToPerson(await contents.text(), person);
    if (!person.picture?.startsWith("data:image/")) {
      person.picture = null;
    }
    person.urls.replaceAll(person.urls.contents.filter(entry => sanitize.url(entry.value, null)));
    return person;
  }

  async findTarget(): Promise<Person | null> {
    await Promise.all(appGlobal.addressbooks.contents.map(addressbook => addressbook.readFromDB()));
    if (this.targetID.startsWith("mailto:")) {
      this.target = findPerson(this.targetID.substring("mailto:".length)) ?? null;
    } else if (this.targetID.startsWith("tel:")) {
      let phoneNumber = this.targetID.substring("tel:".length);
      this.target = appGlobal.persons.find(person => person.phoneNumbers.some(entry => entry.value == phoneNumber)) ?? null;
    } else {
      this.target = appGlobal.persons.find(person => person.chatAccounts.some(entry => entry.protocol + ":" + entry.value?.toLowerCase() == this.targetID)) ?? null;
    }
    return this.target;
  }
}
