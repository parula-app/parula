import { TopicLinkType, type TopicLink } from "../Link/TopicLink";
import type { Topic } from "../Topic";
import type { TopicAccount } from "../TopicAccount";
import { FileTopicStorage, filenameForTopic } from "../File/FileTopicStorage";
import type { FileSharingAccount } from "../../Files/FileSharingAccount";
import type { Directory } from "../../Files/Directory";
import type { Share, Sharee } from "../../Files/Share";
import { appGlobal } from "../../app";
import { assert } from "../../util/util";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { gt } from "../../../l10n/l10n";
import type { Collection } from "svelte-collections";

/** What of a topic and its sub-topics the user shares, and what a `FileTopicStorage` writes and reads */
export enum TopicPart {
  /** The text of the page */
  Notes = "notes",
  Subtopics = "subtopics",
  EMails = "emails",
  Contacts = "contacts",
  Events = "events",
  Chats = "chats",
  /** Files and folders */
  Files = "files",
}

export const kAllTopicParts: TopicPart[] = Object.values(TopicPart);

/** @returns the part that the link belongs to, e.g. `EMails` for a link to an email */
export function topicPartOfLink(link: TopicLink): TopicPart {
  const kParts: Record<TopicLinkType, TopicPart> = {
    [TopicLinkType.EMail]: TopicPart.EMails,
    [TopicLinkType.Person]: TopicPart.Contacts,
    [TopicLinkType.CalEvent]: TopicPart.Events,
    [TopicLinkType.ChatMessage]: TopicPart.Chats,
    [TopicLinkType.File]: TopicPart.Files,
    [TopicLinkType.Folder]: TopicPart.Files,
  };
  return kParts[link.type];
}

/** @param json untrusted, e.g. from the files of a topic that another user shared
 * @returns the known parts in it, each once, in our order */
export function topicPartsFromJSON(json: any): TopicPart[] {
  return kAllTopicParts.filter(part => Array.isArray(json) && json.includes(part));
}

/** The Files accounts on which the user can share a topic with other people */
export function shareableFilesAccounts(): Collection<FileSharingAccount> {
  return appGlobal.fileSharingAccounts.filter(account => !account.disableShare);
}

/** @returns the folder of the topic in `Topics/` of the Files account, if the topics are stored there, and the topic has a folder,
 * i.e. sub-topics. Else null. */
export function topicFolderOnServer(topic: Topic, filesAccount: FileSharingAccount): Directory | null {
  let storage = topic.account.contentStorage.find(storage => storage.folder.account == filesAccount && !storage.branch);
  return storage?.topicFolder(topic) ?? null;
}

/** Shares the topic with its sub-topics, and with the content of their links, with these people and groups on the Files account.
 * With all parts, a topic that has its own folder in `Topics/` of that Files account shares this folder.
 * Else, the topic goes into a new folder `<directory>/<topic name>/`, which stays in sync with the topic.
 * @param canEdit The people may change the topics. Else, they can only read them.
 * @param directory In which the new folder is made. Default: the top folder of the Files account.
 * @param parts What to share. Default: all.
 * @param onProgress While writing the topics: `done` of `total`
 * @throws after sharing with all others, if some sharees failed. `publishedBranch()` then has the folder. */
export async function shareTopic(topic: Topic, sharees: Sharee[], canEdit: boolean,
    options: { filesAccount: FileSharingAccount, directory?: Directory, parts?: TopicPart[], onProgress?: (done: number, total: number) => void }):
    Promise<{ folder: Directory, shares: Share[] }> {
  assert(topic.parent, gt`Please share the sub-topics`);
  let account = topic.account;
  let filesAccount = options.filesAccount;
  let published = publishedBranch(topic)?.topic == topic ? publishedBranch(topic) : null;
  if (!published) {
    published = new PublishedBranch(account);
    published.topicID = topic.id;
    published.filesAccountID = filesAccount.id;
    published.parts = kAllTopicParts.filter(part => (options.parts ?? kAllTopicParts).includes(part));
    if (published.parts.length < kAllTopicParts.length || !topicFolderOnServer(topic, filesAccount)) {
      published.folderPath = (await newFolder(options.directory ?? await filesAccount.topFolder(), filenameForTopic(topic.name))).path;
    }
    await published.start(options.onProgress);
    account.publishedBranches.add(published);
    await account.save();
  }
  let shares: Share[] = [];
  let failed: string[] = [];
  let error: Error | null = null;
  for (let sharee of sharees) {
    try {
      shares.push(await filesAccount.addShare(published.folder, sharee, canEdit));
    } catch (ex) {
      failed.push(sharee.name);
      error ??= ex;
    }
  }
  if (error) {
    throw new Error(gt`Could not share with ${failed.join(", ")}` + ": " + error.message, { cause: error });
  }
  return { folder: published.folder, shares };
}

/** @returns the published branch of the topic, or of the nearest topic above it that is published. null, if none. */
export function publishedBranch(topic: Topic): PublishedBranch | null {
  for (let above = topic; above; above = above.parent) {
    let published = topic.account.publishedBranches.find(published => published.topic == above && !!published.folder);
    if (published) {
      return published;
    }
  }
  return null;
}

/** A new folder in `directory`, with `name`, or `name 2` etc., if taken. Never an existing one. */
async function newFolder(directory: Directory, name: string): Promise<Directory> {
  await directory.listContents();
  let isTaken = (candidate: string) => [...directory.subDirs, ...directory.files].some(item => item.name.toLowerCase() == candidate.toLowerCase());
  let candidate = name;
  for (let i = 2; isTaken(candidate); i++) {
    candidate = `${name} ${i}`;
  }
  return await directory.createSubDirectory(candidate);
}

/** A topic that the user shares with other people, with its sub-topics and the content of their links,
 * in a folder on a Files account, which stays in sync with it. @see `shareTopic()` */
export class PublishedBranch {
  readonly account: TopicAccount;
  topicID: string;
  filesAccountID: string;
  /** `Directory.path` of the folder, a copy of the topic.
   * null = the folder of the topic in `Topics/` of the Files account, which follows the name of the topic. */
  folderPath: string | null = null;
  parts: TopicPart[] = kAllTopicParts;
  /** null, until `start()` found it */
  topic: Topic | null = null;
  /** The shared folder. null, until `start()` found it. */
  folder: Directory | null = null;

  constructor(account: TopicAccount) {
    this.account = account;
  }

  get filesAccount(): FileSharingAccount | null {
    return appGlobal.fileSharingAccounts.find(account => account.id == this.filesAccountID) ?? null;
  }

  /** Finds the topic and the folder, writes what the folder doesn't have yet, and keeps it in sync with the topic.
   * @param onProgress While writing the topics: `done` of `total`
   * @throws if the topic or the folder are not found */
  async start(onProgress?: (done: number, total: number) => void): Promise<void> {
    this.topic = this.account.topics.find(topic => topic.id == this.topicID) ?? null;
    let filesAccount = this.filesAccount;
    assert(this.topic && filesAccount, gt`The shared topic or its Files account no longer exist`);
    let storage = this.folderPath
      ? new FileTopicStorage(await filesAccount.findDirectoryByPath(this.folderPath), this.topic, this.parts)
      : this.account.contentStorage.find(storage => storage.folder.account == filesAccount && !storage.branch);
    assert(storage?.folder, gt`The shared folder of ${this.topic.name} is not on ${filesAccount.name}`);
    storage.published.add(this.topic);
    if (this.folderPath) {
      this.account.contentStorage.add(storage);
      await storage.sync(this.account, onProgress);
    }
    this.folder = storage.topicFolder(this.topic);
    // E.g. links that were added on another device, or whose content couldn't be read before
    let topics = [this.topic, ...this.topic.descendants];
    for (let i = 0; i < topics.length; i++) {
      await storage.writeLinkContents(topics[i]);
      if (!this.folderPath) {
        onProgress?.(i + 1, topics.length);
      }
    }
  }

  toConfigJSON(): any {
    return {
      topicID: this.topicID,
      filesAccountID: this.filesAccountID,
      folderPath: this.folderPath,
      parts: this.parts,
    };
  }

  /** @returns null, if it lacks a value */
  static fromConfigJSON(json: any, account: TopicAccount): PublishedBranch | null {
    let published = new PublishedBranch(account);
    published.topicID = sanitize.alphanumdash(json?.topicID, null);
    published.filesAccountID = sanitize.alphanumdash(json?.filesAccountID, null);
    published.folderPath = sanitize.nonemptystring(json?.folderPath, null);
    published.parts = topicPartsFromJSON(json?.parts);
    return published.topicID && published.filesAccountID ? published : null;
  }
}
