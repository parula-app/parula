import type { Topic } from "../Topic";
import type { TopicAccount } from "../TopicAccount";
import { textFromJSONLD, TopicLinkType, type TopicLink } from "../Link/TopicLink";
import { FileTopicStorage, kMainFile } from "../File/FileTopicStorage";
import { kAllTopicParts, topicPartsFromJSON, type TopicPart } from "../Share/TopicShare";
import { ReceivedShare } from "../../Files/ReceivedShare";
import { Sharee } from "../../Files/Share";
import type { Directory } from "../../Files/Directory";
import type { File } from "../../Files/File";
import { appGlobal } from "../../app";
import { Observable, notifyChangedProperty } from "../../util/Observable";
import { assert } from "../../util/util";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { gt } from "../../../l10n/l10n";

/** A topic with its sub-topics that another user shared with us, in a folder on the server of one of our Files accounts.
 * We add it under the topic of the person who shared it. Then it's a topic of our account, and its files sync
 * both ways, like the other files of the topics, or only to us, if the share is read-only.
 * The account keeps it in `imports`, also when the user removed it from the topics, so that it doesn't come back.
 * @see `SharedTopics` finds them */
export class TopicImport extends Observable {
  readonly share: ReceivedShare;
  /** In whose `imports` it is */
  readonly account: TopicAccount;
  /** Of the shared topic, from its files. For display. */
  @notifyChangedProperty
  name: string;
  /** The shared topic among our topics. null, if the user removed it from the topics. */
  @notifyChangedProperty
  topic: Topic | null = null;
  /** The server still lists the share. If not, we keep our copy of the topics, read-only, but don't sync them any more. */
  @notifyChangedProperty
  isShared = true;
  /** Show the banner on the topic, which offers to move it elsewhere among the topics. Until the user closes it. */
  @notifyChangedProperty
  showBanner = true;
  /** The user removed it from the topics. It stays removed. */
  removed = false;
  /** The ID of the topic in its files. Of `topic`, from the config, until we have the topics. */
  topicID: string | null = null;
  /** What the other user shares of the topics, from its files */
  protected sharedParts: TopicPart[] = kAllTopicParts;
  /** Syncs `topic` and its sub-topics with the shared folder. null, while not connected. */
  protected storage: FileTopicStorage | null = null;
  /** `syncState` of the shared folder, when we synced last */
  protected syncedState: string | number | null = null;

  constructor(share: ReceivedShare, account: TopicAccount) {
    super();
    this.share = share;
    this.account = account;
  }

  /** We may not change it: the other user allowed us only to read it, or doesn't share it any more */
  get readonly(): boolean {
    return !this.share.canEdit || !this.isShared;
  }

  /** What the other user shares of the topics. All, if not known. */
  get parts(): TopicPart[] {
    return this.storage?.parts ?? this.sharedParts;
  }

  /** @returns the import of the topic in the shared folder, not added yet. null, if the folder has no topic.
   * @param folder of the share, with its contents listed */
  static async fromFolder(share: ReceivedShare, folder: Directory, account: TopicAccount): Promise<TopicImport | null> {
    const kMaxSize = 1000000;
    let file = folder.files.find(file => file.name == kMainFile + ".jsonld");
    if (!file || file.size > kMaxSize) {
      return null;
    }
    await file.download();
    if (!file.contents || file.contents.size > kMaxSize) {
      return null;
    }
    let json = sanitize.json(await file.contents.text(), null) as any;
    let id = typeof json?.["@id"] == "string" && json["@id"].startsWith("urn:uuid:") ? json["@id"].substring("urn:uuid:".length) : null;
    if (id?.length != 36 || !sanitize.alphanumdash(id, null)) {
      return null;
    }
    let imp = new TopicImport(share, account);
    imp.name = textFromJSONLD(json.name, share.name);
    imp.topicID = id;
    return imp;
  }

  /** Adds the shared topic with its sub-topics under `parent`, and keeps them in sync with the shared folder */
  async addTo(parent: Topic): Promise<Topic> {
    assert(!this.topic, "The shared topic is already among the topics");
    assert(parent.account == this.account, "The shared topic goes into the topics of its account");
    let storage = await this.newStorage(null);
    this.topic = await storage.readBranch(parent);
    this.topicID = this.topic.id;
    this.sharedParts = storage.parts;
    this.storage = storage;
    this.syncedState = storage.folder.syncState;
    this.account.contentStorage.add(storage);
    return this.topic;
  }

  /** Reads the changes of the others, and writes ours, if the share allows it. Also connects to the shared folder after the start of the app.
   * @param state of the shared folder now, e.g. its etag. Syncs only if it changed. undefined: always. */
  async sync(state?: string | number | null): Promise<void> {
    if (!this.isShared || state !== undefined && state == this.syncedState && state != null) {
      return;
    }
    this.findTopic();
    if (!this.topic) {
      return;
    }
    if (!this.storage) {
      this.storage = await this.newStorage(this.topic);
      this.account.contentStorage.add(this.storage);
    }
    this.storage.readonly = this.readonly;
    let syncState = this.storage.folder.syncState;
    await this.storage.sync(this.account);
    this.syncedState = state ?? syncState;
  }

  /** After the start: Finds our topic of the share among the topics of the account */
  findTopic() {
    if (!this.removed) {
      this.topic ??= this.account.topics.find(topic => topic.id == this.topicID) ?? null;
    }
  }

  /** Stops syncing, e.g. because the user removes it from the topics. The files on the server stay. */
  disconnect() {
    if (this.storage) {
      this.account.contentStorage.remove(this.storage);
      this.storage = null;
    }
  }

  /** Adds it to our topics, or follows what the user did with it on another device @see `placementsFolder()`
   * @param placement from the placements file. undefined: under the topic of the person who shared it.
   * @param sharerTopic returns the topic of the person or group who shared it */
  async applyPlacement(placement: string | undefined, sharerTopic: () => Promise<Topic>): Promise<void> {
    if (this.removed) {
      return;
    }
    if (placement == kRemoved || placement == kKept) {
      if (!this.topic) {
        this.removed = true; // Kept: Our own copy comes with our other topics
      } else if (placement == kRemoved) {
        await this.topic.deleteIt();
      } else {
        await this.keep();
      }
      return;
    }
    let parent = this.account.topics.find(topic => topic.id == placement);
    // Not into the topics of others, which would share it with them, nor into itself
    if (parent && TopicImport.of(parent)) {
      parent = null;
    }
    if (!this.topic) {
      await this.addTo(parent ?? await sharerTopic());
    } else if (parent && parent != this.topic.parent) {
      await this.topic.moveTo(parent);
    }
  }

  /** The user removes it from our topics: Stops syncing, and remembers it, so that it doesn't come back.
   * Only our copy goes away. The files on the server stay. Called by `Topic.deleteIt()`. */
  async markRemoved(): Promise<void> {
    this.disconnect();
    this.topic = null;
    this.removed = true;
    await this.account.save();
    await this.savePlacement(kRemoved);
  }

  /** The topics become our own, e.g. when the other user doesn't share them any more. They don't sync with the share any more. */
  async keep(): Promise<void> {
    let topic = this.topic;
    this.disconnect();
    this.account.imports.remove(this);
    await this.account.save();
    // Our other files skip the topics of others @see `FileTopicStorage.isInBranch()`
    for (let ownTopic of topic ? [topic, ...topic.descendants] : []) {
      for (let storage of this.account.contentStorage) {
        await storage.saveTopic(ownTopic);
      }
    }
    await this.savePlacement(kKept);
  }

  /** The user moved it elsewhere among the topics. Called by `Topic.moveTo()`. */
  async moved(): Promise<void> {
    await this.savePlacement(this.topic.parent.id);
  }

  async closeBanner(): Promise<void> {
    this.showBanner = false;
    await this.account.save();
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
    let storage = new FileTopicStorage(folder, branch, this.sharedParts);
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

  /** Where the user put the topics that others shared with us, for the other devices of the user,
   * if not under the topic of the person who shared it:
   * In the folder with the topics on the Files account, a JSON object: ID of the shared topic -> ID of its parent topic, or `kRemoved` or `kKept`.
   * @returns the folder, or null, if the topics are not on a Files account */
  static placementsFolder(account: TopicAccount): Directory | null {
    return account.contentStorage.find(storage => !storage.branch && storage.folder.account == account.filesAccount)?.folder ?? null;
  }

  /** @param folder `placementsFolder()`, with its contents listed
   * @returns ID of the shared topic -> ID of its parent topic, or `kRemoved` or `kKept`. Empty, if the file is missing or bad. */
  static async readPlacements(folder: Directory): Promise<Map<string, string>> {
    const kMaxSize = 1000000;
    let placements = new Map<string, string>();
    let file = folder.files.find(file => file.name == kPlacementsFile);
    if (!file || file.size > kMaxSize) {
      return placements;
    }
    await file.download();
    if (!file.contents || file.contents.size > kMaxSize) {
      return placements;
    }
    let json = sanitize.json(await file.contents.text(), null);
    for (let [id, placement] of Object.entries(json && typeof json == "object" && !Array.isArray(json) ? json : {})) {
      if (isUUID(id) && (isUUID(placement) || placement == kRemoved || placement == kKept)) {
        placements.set(id, placement as string);
      }
    }
    return placements;
  }

  /** Saves where the user put it, for the other devices of the user @see `placementsFolder()` */
  protected async savePlacement(placement: string): Promise<void> {
    let folder = TopicImport.placementsFolder(this.account);
    if (!folder || !this.topicID) {
      return;
    }
    await folder.listContents();
    let placements = await TopicImport.readPlacements(folder);
    if (placements.get(this.topicID) == placement) {
      return;
    }
    placements.set(this.topicID, placement);
    await folder.files.find(file => file.name == kPlacementsFile)?.deleteIt(); // `addFile()` never overwrites
    let file = folder.newFile(kPlacementsFile);
    file.contents = new Blob([JSON.stringify(Object.fromEntries(placements), null, 2) + "\n"]);
    await folder.addFile(file);
  }

  toConfigJSON(): any {
    let share = this.share;
    return {
      filesAccountID: share.account.id,
      shareID: share.id,
      path: share.path,
      shareName: share.name,
      ownerName: share.ownerName,
      from: share.from ? { id: share.from.id, name: share.from.name, isGroup: share.from.isGroup } : null,
      canEdit: share.canEdit,
      name: this.name,
      topicID: this.topicID,
      removed: this.removed,
      isShared: this.isShared,
      showBanner: this.showBanner,
      parts: this.parts,
    };
  }

  /** @throws if the Files account is gone, or the JSON is bad */
  static fromConfigJSON(json: any, account: TopicAccount): TopicImport {
    let filesAccount = appGlobal.fileSharingAccounts.find(filesAccount => filesAccount.id == json?.filesAccountID);
    assert(filesAccount, `The Files account of the shared topic ${json?.name} is gone`);
    let share = new ReceivedShare(filesAccount);
    share.id = sanitize.nonemptystring(json.shareID);
    assert(typeof json.path == "string" && json.path.startsWith("/"), "Shared topic without path");
    share.path = json.path;
    share.name = sanitize.filename(json.shareName, gt`Shared`);
    share.ownerName = sanitize.label(json.ownerName, "");
    if (json.from) {
      share.from = new Sharee();
      share.from.id = sanitize.nonemptystring(json.from.id);
      share.from.name = sanitize.label(json.from.name, "");
      share.from.isGroup = sanitize.boolean(json.from.isGroup, false);
    }
    share.isFolder = true;
    share.canEdit = sanitize.boolean(json.canEdit, false);
    let imp = new TopicImport(share, account);
    imp.name = textFromJSONLD(json.name, share.name);
    assert(isUUID(json.topicID), "Shared topic without ID");
    imp.topicID = json.topicID;
    // The topic comes with the topics of the account @see `sync()`
    imp.isShared = sanitize.boolean(json.isShared ?? true, true);
    imp.showBanner = sanitize.boolean(json.showBanner ?? true, true);
    imp.sharedParts = Array.isArray(json.parts) ? topicPartsFromJSON(json.parts) : kAllTopicParts;
    imp.removed = sanitize.boolean(json.removed ?? false, false);
    return imp;
  }
}

/** In the shared folder of a topic, with the copies of the emails, contacts, events, chat messages and files of its links */
const kLinksFolder = ".links";
/** @see `TopicImport.placementsFolder()` */
export const kPlacementsFile = ".shared-with-me.json";
const kRemoved = "removed";
const kKept = "kept";

function isUUID(id: any): boolean {
  return typeof id == "string" && id.length == 36 && !!sanitize.alphanumdash(id, null);
}

/** @param expected for an email, contact etc. For files: undefined, which allows their own extension: up to 10 of a-z and 0-9, or `bin` */
function isExtension(extension: string, expected: string | undefined): boolean {
  return expected ? extension == expected :
    extension.length >= 1 && extension.length <= 10 && Array.from(extension).every(char => char >= "a" && char <= "z" || char >= "0" && char <= "9");
}

export async function sha256Hex(text: string): Promise<string> {
  let hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}
