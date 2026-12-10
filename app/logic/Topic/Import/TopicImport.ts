import type { Topic } from "../Topic";
import type { TopicAccount } from "../TopicAccount";
import { textFromJSONLD, TopicLinkType, type TopicLink } from "../Link/TopicLink";
import { FileTopicStorage } from "../File/FileTopicStorage";
import { ReceivedShare } from "../../Files/ReceivedShare";
import type { File } from "../../Files/File";
import { appGlobal } from "../../app";
import { Observable, notifyChangedProperty } from "../../util/Observable";
import { assert } from "../../util/util";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { gt } from "../../../l10n/l10n";

/** A topic with its sub-topics that another user shared with us, in a folder on the server of one of our Files accounts.
 * The user adds it under one of their topics. Then it's a topic of that account, and its files sync
 * both ways, like the other files of the topics, or only to us, if the share is read-only.
 * The account keeps it in `imports`, and the topic stays where the user moved it.
 * @see `SharedTopics` finds them */
export class TopicImport extends Observable {
  readonly share: ReceivedShare;
  /** Of the shared topic, from its files. For display. */
  @notifyChangedProperty
  name: string;
  /** The shared topic among our topics. null, if the user didn't add it. */
  @notifyChangedProperty
  topic: Topic | null = null;
  /** The server still lists the share. If not, we keep our copy of the topics, but don't sync them any more. */
  @notifyChangedProperty
  isShared = true;
  /** Syncs `topic` and its sub-topics with the shared folder. null, while not connected. */
  protected storage: FileTopicStorage | null = null;
  /** Of `topic`, from the config, until we have the topics */
  protected topicID: string | null = null;

  constructor(share: ReceivedShare) {
    super();
    this.share = share;
  }

  /** The other user allowed us only to read it */
  get readonly(): boolean {
    return !this.share.canEdit;
  }

  /** Adds the shared topic with its sub-topics under `parent`, and keeps them in sync with the shared folder */
  async addTo(parent: Topic): Promise<Topic> {
    assert(!this.topic, "The shared topic is already among the topics");
    let storage = await this.newStorage(null);
    this.topic = await storage.readBranch(parent);
    this.storage = storage;
    parent.account.contentStorage.add(storage);
    parent.account.imports.add(this);
    await parent.account.save();
    return this.topic;
  }

  /** Reads the changes of the others, and writes ours, if the share allows it. Also connects to the shared folder after the start of the app. */
  async sync(account: TopicAccount): Promise<void> {
    if (!this.isShared) {
      return;
    }
    if (!this.storage) {
      this.topic ??= account.topics.find(topic => topic.id == this.topicID) ?? null;
      if (!this.topic) {
        return;
      }
      this.storage = await this.newStorage(this.topic);
      account.contentStorage.add(this.storage);
    }
    await this.storage.sync(account);
  }

  /** Stops syncing, e.g. because the user removes the topic from their topics. The files on the server stay. */
  async disconnect(): Promise<void> {
    let account = this.topic.account;
    if (this.storage) {
      account.contentStorage.remove(this.storage);
      this.storage = null;
    }
    this.topic = null;
    account.imports.remove(this);
    await account.save();
  }

  /** @returns the copy of the email, contact, event, chat message or file of the link, which the other user shared with the topics.
   * For readers who don't have it in their own accounts. null, if it's not shared.
   * The file name is computed from the link, never taken from the share: `.links/<hash>.<extension>`
   * with the first 16 hex digits of the SHA-256 of `link.targetID`. */
  async linkContent(link: TopicLink): Promise<File | null> {
    const kExtensions: Record<string, string> = {
      [TopicLinkType.EMail]: "eml",
      [TopicLinkType.Person]: "vcf",
      [TopicLinkType.Event]: "ics",
      [TopicLinkType.ChatMessage]: "txt",
    };
    if (!link.targetID || link.type == TopicLinkType.Folder) {
      return null;
    }
    let folder = await this.share.folder();
    let find = () => folder?.subDirs.find(dir => dir.name == kLinksFolder);
    if (!find()) {
      await folder?.listContents();
    }
    let linksFolder = find();
    if (!linksFolder) {
      return null;
    }
    let hash = (await sha256Hex(link.targetID)).substring(0, 16);
    let isContent = (name: string) => name.startsWith(hash + ".") && isExtension(name.substring(hash.length + 1), kExtensions[link.type]);
    if (!linksFolder.files.find(file => isContent(file.name))) {
      await linksFolder.listContents();
    }
    return linksFolder.files.find(file => isContent(file.name)) ?? null;
  }

  protected async newStorage(branch: Topic | null): Promise<FileTopicStorage> {
    let folder = await this.share.folder();
    assert(folder, gt`The folder ${this.share.name} that ${this.share.ownerName} shared is not on the server`);
    let storage = new FileTopicStorage(folder, branch);
    storage.readonly = this.readonly;
    return storage;
  }

  /** @returns the shared topic that `topic` is, or is in. null, if it's none of ours. */
  static of(topic: Topic): TopicImport | null {
    for (let above = topic; above; above = above.parent) {
      let found = above.account?.imports.find(imp => imp.topic == above);
      if (found) {
        return found;
      }
    }
    return null;
  }

  toConfigJSON(): any {
    let share = this.share;
    return {
      filesAccountID: share.account.id,
      shareID: share.id,
      path: share.path,
      shareName: share.name,
      ownerName: share.ownerName,
      canEdit: share.canEdit,
      lastMod: share.lastMod?.getTime(),
      name: this.name,
      topicID: this.topic?.id ?? this.topicID,
    };
  }

  /** @throws if the Files account is gone, or the JSON is bad */
  static fromConfigJSON(json: any): TopicImport {
    let filesAccount = appGlobal.fileSharingAccounts.find(account => account.id == json?.filesAccountID);
    assert(filesAccount, `The Files account of the shared topic ${json?.name} is gone`);
    let share = new ReceivedShare(filesAccount);
    share.id = sanitize.nonemptystring(json.shareID);
    assert(typeof json.path == "string" && json.path.startsWith("/"), "Shared topic without path");
    share.path = json.path;
    share.name = sanitize.filename(json.shareName, gt`Shared`);
    share.ownerName = sanitize.label(json.ownerName, "");
    share.isFolder = true;
    share.canEdit = sanitize.boolean(json.canEdit, false);
    share.lastMod = sanitize.date(json.lastMod, null);
    let imp = new TopicImport(share);
    imp.name = textFromJSONLD(json.name, share.name);
    imp.topicID = sanitize.alphanumdash(json.topicID);
    return imp;
  }
}

/** In the shared folder of a topic, with the copies of the emails, contacts, events, chat messages and files of its links */
const kLinksFolder = ".links";

/** @param expected for an email, contact etc. For files: undefined, which allows their own extension: up to 10 of a-z and 0-9, or `bin` */
function isExtension(extension: string, expected: string | undefined): boolean {
  return expected ? extension == expected :
    extension.length >= 1 && extension.length <= 10 && Array.from(extension).every(char => char >= "a" && char <= "z" || char >= "0" && char <= "9");
}

async function sha256Hex(text: string): Promise<string> {
  let hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}
