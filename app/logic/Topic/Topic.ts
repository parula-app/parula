import type { TopicAccount } from "./TopicAccount";
import { Paragraph, type PageContent } from "./PageContent";
import type { TopicLink, TopicLinkType } from "./Link/TopicLink";
import { newTopicLinkForTarget } from "./Link/TopicLinks";
import { TopicImport } from "./Import/TopicImport";
import type { Person } from "../Abstract/Person";
import type { Group } from "../Abstract/Group";
import type { Message } from "../Abstract/Message";
import type { CalEvent } from "../Calendar/Event";
import type { FileOrDirectory } from "../Files/FileOrDirectory";
import { convertHTMLToMarkdown } from "../util/convertHTML";
import { fileExtensionForMIMEType } from "../Files/FileType/MIMETypes";
import { escapeHTML } from "../Files/FileType/htmlHelper";
import { appGlobal } from "../app";
import { Observable, notifyChangedProperty } from "../util/Observable";
import { NotReached, NotSupported, assert } from "../util/util";
import { catchErrors } from "../util/error";
import { gt } from "../../l10n/l10n";
import { ArrayColl, mergeColls, type Collection } from "svelte-collections";
import { sanitize } from "../../../lib/util/sanitizeDatatypes";

export class Topic extends Observable {
  id: string = crypto.randomUUID();
  account: TopicAccount;
  /** Title of the topic.
   * Shown in graph as node title, in page as page title, and
   * in linked data as tag name.
   * Also `#<name>` in text. */
  @notifyChangedProperty
  name: string;
  dbID: number;
  /** When the topic was last changed, to know whether its files are newer @see `FileTopicStorage` */
  @notifyChangedProperty
  lastMod: Date | null = null;
  /** Name of the person who changed the topic last. null, if not known, e.g. another app changed the file. */
  lastModBy: string | null = null;
  /** null, if not known, e.g. for topics from before we stored it */
  created: Date | null = new Date();
  /** Name of the person who created the topic */
  createdBy: string | null = appGlobal.me?.name || null;

  parent: Topic | null = null;
  /** Sub-topics */
  readonly children = new ArrayColl<Topic>();
  /** Connections to other objects (other than child/parent), e.g. emails and contacts.
   * In LinkedData, these are the object properties. */
  readonly links = new ArrayColl<TopicLink>();

  /**
   * Structured information about the topic.
   * In LinkedData, these are the non-object properties.
   */
  readonly properties = new ArrayColl<ValueProperty>();

  /** Paragraphs and data elements in the page.
   * In the order that they appear on the page. */
  readonly content = new ArrayColl<PageContent>();

  /** Type -> what `linkTargetsObservable()` returned */
  protected readonly observableLinkTargets = new Map<TopicLinkType, Collection<LinkTarget>>();

  trimEnd() {
    let p = this.content.last;
    while (p instanceof Paragraph && !p.hasContent) {
      this.content.remove(p);
      p = this.content.last;
    }
  }

  toHTML(level = 1): string {
    // Heading
    let html = `<h${level}>${escapeHTML(this.name)}</h${level}>`;

    // Text body
    for (let content of this.content) {
      if (content instanceof Paragraph) {
        if (content.hasContent) {
          html += content.html;
        }
      }
    }

    // Child topics
    level = Math.min(++level, 6);
    for (let child of this.children) {
      html += child.toHTML(level);
    }
    return html;
  }

  toFile(mimeType: string): globalThis.File {
    let html = this.toHTML();
    let fileContent: string;
    if (mimeType == "text/html") {
      fileContent = html;
    } else if (mimeType == "text/markdown") {
      fileContent = convertHTMLToMarkdown(html);
    } else {
      throw new NotReached(gt`File type ${mimeType} is not supported`);
    }
    return new globalThis.File(
      [fileContent],
      sanitize.filename(this.name + "." + fileExtensionForMIMEType(mimeType)),
      { type : mimeType });
  }


  /** @param position among the sub-topics. By default, the last. */
  async newChild(name: string, position = this.children.length): Promise<Topic> {
    assert(this.account, "Need account");
    let topic = new Topic();
    topic.account = this.account;
    topic.parent = this;
    this.children.splice(position, 0, topic);
    this.account.topics.add(topic);
    topic.name = name;
    await topic.save();
    // The sub-topics after it moved down
    for (let sibling of this.children.contents.slice(position + 1)) {
      await sibling.save();
    }
    return topic;
  }

  /** Links an email, contact, event, chat message, file or folder to this topic */
  async addLink(target: LinkTarget): Promise<void> {
    let link = newTopicLinkForTarget(this, target);
    if (!link.targetID) {
      throw new NotSupported(gt`${link.name} has no ID that others can find, so it cannot be added to a topic`);
    }
    if (this.links.find(other => other.targetID == link.targetID)) {
      return;
    }
    this.links.add(link);
    await this.save();
  }

  async removeLink(link: TopicLink): Promise<void> {
    this.links.remove(link);
    await this.save();
  }

  /** Finds the emails, contacts etc. of the links in our accounts, as `link.target`.
   * In a topic that another user shared with us, those we don't have are read from their copy. */
  async findLinkTargets(type: TopicLinkType): Promise<void> {
    let imp = TopicImport.of(this);
    await Promise.all(this.links.contents.filter(link => link.isInSection(type)).map(async link => {
      try {
        link.target ??= await link.findTarget() ?? await imp?.linkTarget(link) ?? null;
      } catch (ex) {
        this.account.errorCallback(ex);
      }
    }));
  }

  /** Finds the emails, contacts etc. of this type in our accounts, and returns them, each once */
  async linkTargets(type: TopicLinkType, withSubtopics: boolean): Promise<ArrayColl<LinkTarget>> {
    let topics = withSubtopics ? [this, ...this.descendants] : [this];
    await Promise.all(topics.map(topic => topic.findLinkTargets(type)));
    return new ArrayColl([...new Set(topics.flatMap(topic => topic.foundLinkTargets(type)))]);
  }

  /** The emails, contacts etc. of this type that we already found, e.g. for the topic page */
  protected foundLinkTargets(type: TopicLinkType): LinkTarget[] {
    return this.links.contents
      .filter(link => link.isInSection(type) && link.target)
      .map(link => link.target);
  }

  /** Like `linkTargets(type, true)`, but returns right away. The list fills as the items are found, and follows changes of the links and subtopics. */
  linkTargetsObservable(type: TopicLinkType): Collection<LinkTarget> {
    let targets = this.observableLinkTargets.get(type);
    if (targets) {
      return targets;
    }
    // With those found already, e.g. by the topic page. A list that starts empty makes the Mail app drop the selected email.
    let ownTargets = new ArrayColl<LinkTarget>(this.foundLinkTargets(type));
    this.links.subscribe(() => catchErrors(async () =>
      ownTargets.replaceAll(await this.linkTargets(type, false)), this.account.errorCallback));
    targets = ownTargets.merge(mergeColls(this.children.map(child => child.linkTargetsObservable(type))));
    this.observableLinkTargets.set(type, targets);
    return targets;
  }

  async save() {
    this.lastModBy = appGlobal.me?.name || null;
    this.lastMod = new Date();
    await this.account.storage.saveTopic(this);
    for (let storage of this.account.contentStorage) {
      await storage.saveTopic(this);
    }
    this.notifyObservers("content");
  }

  /** Not the root topic, nor the sub-topics in a topic that another user shared with us */
  get canMove(): boolean {
    let imp = TopicImport.of(this);
    return !!this.parent && (!imp || imp.topic == this);
  }

  /** Makes it the last sub-topic of `parent`, with its sub-topics */
  async moveTo(parent: Topic): Promise<void> {
    assert(parent.account == this.account, "A topic can move only within its account");
    for (let above = parent; above; above = above.parent) {
      assert(above != this, gt`A topic cannot move into itself`);
    }
    let imp = this.account.imports.find(imp => imp.topic == this);
    // Else, its files would go into the folder that another user shared, or out of it
    assert(this.canMove && !TopicImport.of(parent),
      gt`A topic cannot move into or out of a topic that another user shared with you`);
    let oldParent = this.parent;
    let index = oldParent.children.indexOf(this);
    oldParent.children.remove(this);
    this.parent = parent;
    parent.children.add(this);
    if (imp) {
      await this.account.storage.saveTopic(this); // Only where it is among our topics. The files of the other user stay as they are.
      await imp.moved();
    } else {
      await this.save();
    }
    // The sub-topics after it moved up. Those of other users have no position among our topics.
    for (let sibling of oldParent.children.contents.slice(index)) {
      if (!this.account.imports.find(imp => imp.topic == sibling)) {
        await sibling.save();
      }
    }
  }

  /** Also deletes the sub-topics */
  async deleteIt() {
    // A topic that another user shared with us stays on the server
    await this.account.imports.find(imp => imp.topic == this)?.markRemoved();
    // From the last, so that the others keep their position
    for (let child of this.children.contents.toReversed()) {
      await child.deleteIt();
    }
    this.parent.children.remove(this);
    this.account.topics.remove(this);
    await this.account.storage.deleteTopic(this);
    for (let storage of this.account.contentStorage) {
      await storage.deleteTopic(this);
    }
  }

  /** The sub-topics, their sub-topics etc., in the order of the page */
  get descendants(): Topic[] {
    return this.children.contents.flatMap(child => [child, ...child.descendants]);
  }

  /** 0 for the root topic, 1 for its sub-topics etc. */
  get depth(): number {
    return this.parent ? this.parent.depth + 1 : 0;
  }
}

export type LinkTarget = Topic | Person | Group | Message | CalEvent | FileOrDirectory;

export type LinkType = string;

export interface ValueProperty {
  name: string;
  value: string | number | boolean;
}
