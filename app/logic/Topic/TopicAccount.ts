import type { Topic } from "./Topic";
import type { FileTopicStorage } from "./File/FileTopicStorage";
import type { FileSharingAccount } from "../Files/FileSharingAccount";
import { PublishedBranch } from "./Share/TopicShare";
import { TopicImport } from "./Import/TopicImport";
import { Account } from "../Abstract/Account";
import { appGlobal } from "../app";
import { notifyChangedProperty } from "../util/Observable";
import { sanitize } from "../../../lib/util/sanitizeDatatypes";
import { ArrayColl } from "svelte-collections";

export class TopicAccount extends Account {
  readonly protocol: string = "topic-local";
  /** The database, with all topics. Reads them. */
  storage: TopicAccountStorage | null = null;
  /** Also store the topics as files, e.g. on this computer. They sync with `storage`. @see `FileTopicStorage` */
  readonly contentStorage = new ArrayColl<FileTopicStorage>();
  /** Also save the topics as Markdown files on this computer, for other apps @see `setContentStorage()` */
  @notifyChangedProperty
  saveAsLocalFiles = true;
  /** The Files account whose folder `Topics/` has all topics, to sync them between the devices of the user.
   * null = only on this computer. @see `setContentStorage()` */
  @notifyChangedProperty
  filesAccountID: string | null = null;

  /** The topics that the user shares with other people, each in a folder on a Files account. @see `shareTopic()` */
  readonly publishedBranches = new ArrayColl<PublishedBranch>();

  readonly topics = new ArrayColl<Topic>();
  /** Topics that other users shared with us, in these topics, and those that the user removed from them @see `SharedTopics` */
  readonly imports = new ArrayColl<TopicImport>();

  /** The account of `filesAccountID`. null, if none, or if it was removed. */
  get filesAccount(): FileSharingAccount | null {
    return this.filesAccountID ? appGlobal.fileSharingAccounts.find(account => account.id == this.filesAccountID) ?? null : null;
  }

  async save(): Promise<void> {
    await super.save();
    await this.storage?.saveAccount(this);
  }

  async deleteIt(): Promise<void> {
    await super.deleteIt();
    await this.storage?.deleteAccount(this);
    appGlobal.topicAccounts.remove(this);
  }

  fromConfigJSON(json: any) {
    super.fromConfigJSON(json);
    this.saveAsLocalFiles = sanitize.boolean(json.saveAsLocalFiles, true);
    this.filesAccountID = sanitize.alphanumdash(json.filesAccountID, null);
    this.publishedBranches.replaceAll(sanitize.array(json.publishedBranches, [])
      .map(published => PublishedBranch.fromConfigJSON(published, this))
      .filter(published => published));
    this.imports.replaceAll(sanitize.array(json.imports, []).map(importJSON => {
      try {
        return TopicImport.fromConfigJSON(importJSON, this);
      } catch (ex) {
        this.dataError(ex);
        return null;
      }
    }).filter(imp => imp));
  }
  toConfigJSON(): any {
    let json = super.toConfigJSON();
    json.saveAsLocalFiles = this.saveAsLocalFiles;
    json.filesAccountID = this.filesAccountID;
    json.publishedBranches = this.publishedBranches.contents.map(published => published.toConfigJSON());
    json.imports = this.imports.contents.map(imp => imp.toConfigJSON());
    return json;
  }
}

export interface TopicAccountStorage {
  saveAccount(account: TopicAccount): Promise<void>;
  deleteAccount(account: TopicAccount): Promise<void>;
  saveTopic(topic: Topic): Promise<void>;
  deleteTopic(topic: Topic): Promise<void>;
}
