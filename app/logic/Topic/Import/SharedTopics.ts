import type { Topic } from "../Topic";
import type { TopicAccount } from "../TopicAccount";
import { TopicImport } from "./TopicImport";
import { textFromJSONLD } from "../Link/TopicLink";
import type { FileSharingAccount } from "../../Files/FileSharingAccount";
import type { ReceivedShare } from "../../Files/ReceivedShare";
import { appGlobal } from "../../app";
import { RunOnce } from "../../util/flow/RunOnce";
import { k1MinuteMS } from "../../util/date";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { ArrayColl, type Collection } from "svelte-collections";

/** Finds the topics that other users shared with us, on the servers of our Files accounts.
 * Per Files account, it asks the server once for the list of shares,
 * and looks into a shared folder only when it's new or changed. */
export class SharedTopics {
  /** Shared with us, and not among our topics */
  readonly available = new ArrayColl<TopicImport>();
  /** Files account ID + share ID -> what we found in the shared folder, at `lastMod` of the share. `imp` null: not a topic. */
  protected readonly found = new Map<string, { lastMod: number, imp: TopicImport | null }>();
  protected readonly refreshOnce = new RunOnce<void>();

  /** At the start of the app: Syncs the shared topics that the user added, and then looks for new ones, now and every 15 minutes */
  start(topicAccounts: Collection<TopicAccount>) {
    this.syncAll(topicAccounts)
      .catch(console.error);
    setInterval(() => this.refresh()
      .catch(console.error), 15 * k1MinuteMS);
  }

  protected async syncAll(topicAccounts: Collection<TopicAccount>): Promise<void> {
    for (let account of topicAccounts) {
      for (let imp of account.imports.contents) {
        try {
          await imp.sync(account);
        } catch (ex) {
          account.errorCallback(ex);
        }
      }
    }
    await this.refresh();
  }

  /** Looks for new shared topics, and syncs those that the user added and that changed on the server */
  async refresh(): Promise<void> {
    await this.refreshOnce.runOnce(async () => {
      for (let filesAccount of appGlobal.fileSharingAccounts.contents) {
        try {
          await this.refreshAccount(filesAccount);
        } catch (ex) {
          filesAccount.errorCallback(ex);
        }
      }
    });
  }

  protected async refreshAccount(filesAccount: FileSharingAccount): Promise<void> {
    let shares = await filesAccount.listSharedWithMe();
    let added = appGlobal.topicAccounts.contents.flatMap(account => account.imports.contents).filter(imp => imp.share.account == filesAccount);
    for (let imp of added) {
      let share = shares.find(share => share.id == imp.share.id);
      imp.isShared = !!share;
      if (share && (share.lastMod?.getTime() != imp.share.lastMod?.getTime() || share.canEdit != imp.share.canEdit)) {
        imp.share.lastMod = share.lastMod;
        imp.share.canEdit = share.canEdit;
        await imp.sync(imp.topic.account);
        await imp.topic.account.save();
      }
    }
    let available: TopicImport[] = [];
    for (let share of shares) {
      if (!share.isFolder || added.some(imp => imp.share.id == share.id)) {
        continue;
      }
      let key = filesAccount.id + " " + share.id;
      let lastMod = share.lastMod?.getTime() ?? 0;
      let found = this.found.get(key);
      if (found?.lastMod != lastMod) {
        let name = await this.topicName(share);
        found = { lastMod, imp: name ? new TopicImport(share) : null };
        if (found.imp) {
          found.imp.name = name;
        }
        this.found.set(key, found);
      }
      if (found.imp) {
        available.push(found.imp);
      }
    }
    this.available.removeAll(this.available.contents.filter(imp => imp.share.account == filesAccount && !available.includes(imp)));
    this.available.addAll(available.filter(imp => !this.available.includes(imp)));
  }

  /** @returns the name of the topic in the shared folder, or null, if it's not the folder of a topic */
  protected async topicName(share: ReceivedShare): Promise<string | null> {
    const kMaxSize = 1000000;
    let folder = await share.folder();
    await folder?.listContents();
    let file = folder?.files.find(file => file.name == kMainJSONLD);
    if (!file || file.size > kMaxSize) {
      return null;
    }
    await file.download();
    if (!file.contents || file.contents.size > kMaxSize) {
      return null;
    }
    let json = sanitize.json(await file.contents.text(), null) as any;
    if (typeof json?.["@id"] != "string" || !json["@id"].startsWith("urn:uuid:")) {
      return null;
    }
    return textFromJSONLD(json.name, share.name);
  }

  /** Adds the shared topic with its sub-topics under `parent`, and keeps them in sync with the shared folder */
  async add(imp: TopicImport, parent: Topic): Promise<Topic> {
    let topic = await imp.addTo(parent);
    this.available.remove(imp);
    return topic;
  }
}

/** The files of a topic with sub-topics in its folder. @see `FileTopicStorage` */
const kMainJSONLD = "main.jsonld";

export const sharedTopics = new SharedTopics();
