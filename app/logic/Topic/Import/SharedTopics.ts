import { Topic } from "../Topic";
import type { TopicAccount } from "../TopicAccount";
import { TopicImport, kPlacementsFile } from "./TopicImport";
import { textFromJSONLD } from "../Link/TopicLink";
import type { FileSharingAccount } from "../../Files/FileSharingAccount";
import { ReceivedShare } from "../../Files/ReceivedShare";
import { myHarddrive } from "../../Files/Harddrive/HarddriveAccount";
import type { Directory } from "../../Files/Directory";
import { appGlobal } from "../../app";
import { RunOnce } from "../../util/flow/RunOnce";
import { k1MinuteMS } from "../../util/date";
import { assert } from "../../util/util";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { gt } from "../../../l10n/l10n";
import type { Collection } from "svelte-collections";

/** Finds the topics that other users shared with us, on the servers of our Files accounts,
 * and adds them to our topics: under the root topic, in a topic for the person or group who shared it.
 * Per Files account, it asks the server for the list of shares and for the folders that they are in,
 * and reads the files of a shared folder only when it's new or changed. */
export class SharedTopics {
  /** Files account ID + share path -> `syncState` of a shared folder that has no topic. We look into it again when it changes. */
  protected readonly notTopics = new Map<string, string | number>();
  /** `syncState` of the placements file, when we read it last @see `TopicImport.placementsFolder()` */
  protected placementsState: string | number | null = null;
  protected readonly refreshOnce = new RunOnce<void>();
  /** Called by `refresh()` with the topics that others shared with us, which it just added to our topics. For a notification. */
  onNew: ((imports: TopicImport[]) => void) | null = null;

  /** At the start of the app: Syncs the shared topics in our topics, and then looks for new ones, now and every 15 minutes */
  start(topicAccounts: Collection<TopicAccount>) {
    // Before our other files of the topics sync, which skip the topics of others
    for (let account of topicAccounts) {
      for (let imp of account.imports) {
        imp.findTopic();
      }
    }
    this.syncAll(topicAccounts)
      .catch(console.error);
    setInterval(() => this.refresh()
      .catch(console.error), 15 * k1MinuteMS);
  }

  protected async syncAll(topicAccounts: Collection<TopicAccount>): Promise<void> {
    for (let account of topicAccounts) {
      for (let imp of account.imports.contents) {
        try {
          await imp.sync();
        } catch (ex) {
          account.errorCallback(ex);
        }
      }
    }
    await this.refresh();
  }

  /** Adds the topics that others newly shared with us, syncs those that changed on the server,
   * and follows what the user did with them on other devices */
  async refresh(): Promise<void> {
    await this.refreshOnce.runOnce(async () => {
      let account = appGlobal.topicAccounts.first;
      if (!account) {
        return;
      }
      let placements = new Map<string, string>();
      try {
        placements = await this.readPlacements(account);
      } catch (ex) {
        account.errorCallback(ex);
      }
      for (let filesAccount of appGlobal.fileSharingAccounts.contents) {
        try {
          await this.refreshAccount(filesAccount, account, placements);
        } catch (ex) {
          filesAccount.errorCallback(ex);
        }
      }
    });
  }

  /** @param account gets the new ones */
  protected async refreshAccount(filesAccount: FileSharingAccount, account: TopicAccount, placements: Map<string, string>): Promise<void> {
    let shares = (await filesAccount.listSharedWithMe()).filter(share => share.isFolder);
    let imports = appGlobal.topicAccounts.contents.flatMap(topicAccount => topicAccount.imports.contents).filter(imp => imp.share.account == filesAccount);
    // Added in the Files app, and the server doesn't list them @see `importFolder()`
    let added = imports.map(imp => imp.share).filter(share => !share.id && !shares.some(listed => listed.path == share.path));
    // `syncState` of a folder, e.g. the etag, changes with every change inside. A fresh one comes with the listing of the folder above.
    let folders = new Map<ReceivedShare, Directory>();
    for (let share of [...shares, ...added]) {
      let folder = await share.folder();
      if (folder) {
        folders.set(share, folder);
      }
    }
    for (let parent of new Set([...folders.values()].map(folder => folder.parent))) {
      await parent?.listContents();
    }
    // Deleted since we listed the folder above it. The server stops listing the others.
    for (let share of added) {
      let folder = folders.get(share);
      if (folder?.parent && !folder.parent.subDirs.includes(folder)) {
        folders.delete(share);
      }
    }

    for (let imp of imports) {
      try {
        // By the ID of the share, or by its path, e.g. shared again
        let share = shares.find(share => share.id == imp.share.id) ?? shares.find(share => share.path == imp.share.path) ?? added.find(share => share == imp.share);
        let folder = folders.get(share);
        if (share && (share.id != imp.share.id || share.canEdit != imp.share.canEdit) || imp.isShared != !!folder) {
          imp.share.id = share?.id ?? imp.share.id;
          imp.share.canEdit = share?.canEdit ?? imp.share.canEdit;
          imp.isShared = !!folder;
          await imp.account.save();
        }
        if (!folder) {
          imp.disconnect();
          if (imp.removed) {
            imp.account.imports.remove(imp);
            await imp.account.save();
          }
          continue;
        }
        if (imp.removed) {
          continue;
        }
        if (imp.account == account) {
          await imp.applyPlacement(placements.get(imp.topicID), () => this.sharerTopic(account, share));
        }
        await imp.sync(folder.syncState ?? folder.lastMod?.getTime());
      } catch (ex) {
        imp.account.errorCallback(ex);
      }
    }

    let newImports: TopicImport[] = [];
    for (let share of shares) {
      let folder = folders.get(share);
      let state = folder?.syncState ?? folder?.lastMod?.getTime();
      let key = filesAccount.id + " " + share.path;
      if (!folder || imports.some(imp => imp.share.id == share.id || imp.share.path == share.path) || this.notTopics.get(key) == state) {
        continue;
      }
      await folder.listContents();
      let imp = await TopicImport.fromFolder(share, folder, account);
      if (!imp) {
        this.notTopics.set(key, state);
        continue;
      }
      account.imports.add(imp);
      await imp.applyPlacement(placements.get(imp.topicID), () => this.sharerTopic(account, share));
      await account.save();
      if (imp.topic) {
        newImports.push(imp);
      }
    }
    if (newImports.length) {
      this.onNew?.(newImports);
    }
  }

  /** @returns where the user put the shared topics on other devices @see `TopicImport.placementsFolder()`. Reads the file only when it changed. */
  protected async readPlacements(account: TopicAccount): Promise<Map<string, string>> {
    let folder = TopicImport.placementsFolder(account);
    await folder?.listContents();
    let file = folder?.files.find(file => file.name == kPlacementsFile);
    let state = file?.syncState ?? file?.lastMod?.getTime() ?? null;
    if (!file || state == this.placementsState) {
      return new Map();
    }
    let placements = await TopicImport.readPlacements(folder);
    this.placementsState = state;
    return placements;
  }

  /** Removes the shared topic from our topics. Only our copy goes away, the files on the server stay. It doesn't come back. */
  async remove(imp: TopicImport): Promise<void> {
    await imp.topic.deleteIt();
  }

  /** The shared topic becomes our own topic, which doesn't sync with the share any more */
  async keep(imp: TopicImport): Promise<void> {
    await imp.keep();
  }

  /** Adds the topic in the folder with its sub-topics under `parent`, and keeps them in sync with the folder.
   * E.g. a folder that another user gave us, on a server that doesn't list the shares.
   * Only on a Files server, not on this computer.
   * Read-only, because we don't know whether we may change it.
   * @param dir with the files of a topic @see `FileTopicStorage.isTopicFolder()`
   * @returns our topic of the folder */
  async importFolder(dir: Directory, parent: Topic): Promise<Topic> {
    let topic = this.topicOfFolder(dir);
    if (topic) {
      return topic;
    }
    // Else, its files would go into the folder of the other user
    assert(!TopicImport.of(parent), gt`${parent.name} is a topic that another user shared with you`);
    // This computer only gets the files of `saveAsLocalFiles`
    assert(dir.account != myHarddrive, gt`Only folders on a Files server can be added to your topics`);
    let account = parent.account;
    // E.g. one that the user removed from the topics before
    let imp = account.imports.find(imp => isSameFolder(imp.share, dir));
    if (!imp) {
      await dir.listContents();
      let share = new ReceivedShare(dir.account);
      share.id = null; // Not listed by the server @see `refreshAccount()`
      share.path = dir.path;
      share.name = sanitize.filename(dir.name, gt`Shared`);
      share.ownerName = dir.account.name; // We don't know who
      share.isFolder = true;
      imp = await TopicImport.fromFolder(share, dir, account);
      assert(imp, gt`The folder ${share.name} has no topic`);
      imp.showBanner = false; // The user just chose where it goes
      account.imports.add(imp);
    }
    imp.removed = false;
    await imp.addTo(parent);
    await account.save();
    await imp.moved(); // For the other devices of the user
    return imp.topic;
  }

  /** @returns our topic of the folder: one of our own, or one that another user shared with us. null, if none.
   * Only from what we know, without server calls. */
  topicOfFolder(dir: Directory): Topic | null {
    for (let account of appGlobal.topicAccounts) {
      // Also before the shared folder synced after the start
      let imp = account.imports.find(imp => imp.topic && isSameFolder(imp.share, dir));
      if (imp) {
        return imp.topic;
      }
      for (let storage of account.contentStorage) {
        let topic = storage.folder.account == dir.account && dir.path.startsWith(storage.folder.path) &&
          account.topics.find(topic => isSameFolder(storage.topicFolder(topic), dir));
        if (topic) {
          return topic;
        }
      }
    }
    return null;
  }

  /** The topic of the person or group who shared it with us, under the root topic.
   * Its ID is made from the server and their ID there, so that all devices of the user have the same topic. */
  protected async sharerTopic(account: TopicAccount, share: ReceivedShare): Promise<Topic> {
    let from = share.from;
    let server = URL.parse(share.account.url ?? "")?.hostname ?? share.account.id;
    let hash = await sha256Hex([server, from?.isGroup ? "group" : "user", from?.id ?? share.ownerName].join("\n"));
    let id = [hash.substring(0, 8), hash.substring(8, 12), hash.substring(12, 16), hash.substring(16, 20), hash.substring(20, 32)].join("-");
    let topic = account.topics.find(topic => topic.id == id);
    // Not one that another user shared, which would put this share into theirs
    if (topic && !TopicImport.of(topic)) {
      return topic;
    }
    let root = account.topics.find(topic => !topic.parent);
    topic = new Topic();
    if (!account.topics.find(other => other.id == id)) {
      topic.id = id;
    }
    topic.account = account;
    topic.name = textFromJSONLD(from?.name || share.ownerName, null) ?? gt`Shared with me`;
    topic.parent = root;
    root.children.add(topic);
    account.topics.add(topic);
    await topic.save();
    return topic;
  }
}

/** Whether `folder` is `dir`. Server paths, which may end with `/` or not. */
function isSameFolder(folder: { account: FileSharingAccount, path: string } | null, dir: Directory): boolean {
  let withSlash = (path: string) => path.endsWith("/") ? path : path + "/";
  return folder?.account == dir.account && withSlash(folder.path) == withSlash(dir.path);
}

async function sha256Hex(text: string): Promise<string> {
  let hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}

export const sharedTopics = new SharedTopics();
