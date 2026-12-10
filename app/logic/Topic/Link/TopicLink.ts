import type { Topic, LinkTarget } from "../Topic";
import { Observable } from "../../util/Observable";
import { AbstractFunction } from "../../util/util";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { gt } from "../../../l10n/l10n";

/**
 * A link from a topic to an email, contact, event, chat message, file or folder.
 * In the JSON-LD of the topic, it's in `mentions`.
 *
 * The ID of the target is the same for all users, so that a shared topic works for everybody:
 * Each reader finds the target in their own accounts.
 * The snapshot of the target, e.g. the subject and date of an email, shows the link
 * while the target is not found, e.g. not downloaded yet, or the reader has no access to it.
 *
 * The JSON-LD may come from the files of other apps or users, so `fromJSONLD()` validates it.
 */
export class TopicLink extends Observable {
  readonly topic: Topic;
  readonly type: TopicLinkType;
  /** The class of the targets, e.g. `EMail` */
  static readonly targetClass: Function;
  /** The JSON-LD property with the `targetID`, e.g. "@id" */
  protected readonly idProperty: string;
  /** The JSON-LD property with the `date`, e.g. "dateSent" */
  protected readonly dateProperty: string;
  /** The same for all users, e.g. `mid:` and the Message-ID of an email.
   * null, if the target has no such ID, and can't be linked. */
  targetID: string | null = null;
  /** Snapshot: The title of the target, e.g. the subject of an email */
  name = "";
  /** Snapshot: E.g. when the email was sent, or when the event starts */
  date: Date | null = null;
  /** The target in our accounts, if `findTarget()` found it */
  target: LinkTarget | null = null;

  constructor(topic: Topic) {
    super();
    this.topic = topic;
  }

  /** Takes the ID and the snapshot from the target */
  setTarget(target: LinkTarget) {
    this.target = target;
  }

  /** Finds the target in our accounts.
   * @returns null, if not found */
  async findTarget(): Promise<LinkTarget | null> {
    throw new AbstractFunction();
  }

  /** Whether the topic page shows it in the section of this type, e.g. a folder with the files */
  isInSection(type: TopicLinkType): boolean {
    return this.type == type;
  }

  toJSONLD(): any {
    return {
      "@type": this.type,
      [this.idProperty]: this.targetID,
      name: this.name || undefined,
      [this.dateProperty]: this.date?.toISOString(),
    };
  }

  /** @throws if the ID of the target is not valid */
  fromJSONLD(json: any) {
    let targetID = textFromJSONLD(json[this.idProperty], null);
    if (!targetID || targetID != json[this.idProperty] || !this.isValidTargetID(targetID)) {
      throw new Error(gt`Link to ${this.type} with an invalid ID`);
    }
    this.targetID = targetID;
    this.name = textFromJSONLD(json.name, "");
    this.date = sanitize.date(json[this.dateProperty], null);
  }

  /** Whether `targetID` from JSON-LD has the format of the IDs of this type of target.
   * @param targetID one line, without control characters */
  protected isValidTargetID(targetID: string): boolean {
    throw new AbstractFunction();
  }
}

/** A name, ID or value from JSON-LD, e.g. from the files of topics: in one line and not too long
 * @returns `fallback` for an empty string or another type */
export function textFromJSONLD(value: any, fallback: string | null): string | null {
  if (typeof value != "string") {
    return fallback;
  }
  let text = Array.from(value).slice(0, 1000).map(char => char < " " || char == "\x7F" ? " " : char).join("").trim();
  return text || fallback;
}

/** The schema.org types of the targets that we support */
export enum TopicLinkType {
  EMail = "EmailMessage",
  Person = "Person",
  Event = "Event",
  ChatMessage = "Message",
  File = "DigitalDocument",
  /** schema.org has no folder type. A folder is a collection of files. */
  Folder = "Collection",
}
