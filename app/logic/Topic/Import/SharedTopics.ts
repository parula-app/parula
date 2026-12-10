import { Topic } from "../Topic";
import type { TopicAccount } from "../TopicAccount";
import { TopicImport, kPlacementsFile } from "./TopicImport";
import { textFromJSONLD } from "../Link/TopicLink";
import type { FileTopicStorage } from "../File/FileTopicStorage";
import type { FileSharingAccount } from "../../Files/FileSharingAccount";
import type { ReceivedShare } from "../../Files/ReceivedShare";
import type { Directory } from "../../Files/Directory";
import type { File } from "../../Files/File";
import type { FileOrDirectory } from "../../Files/FileOrDirectory";
import { appGlobal } from "../../app";
import { Lock } from "../../util/flow/Lock";
import { gt } from "../../../l10n/l10n";
import type { Collection } from "svelte-collections";

/** Finds the topics that other users shared with us, on the servers of our Files accounts,
 * and adds them to our topics: under the root topic, in a topic for the person or group who shared it.
 * Per Files account, it asks the server for the list of shares and for the folders that they are in,
 * and reads the files of a shared folder only when it's new or changed.
 * It checks at the start of the app, and then whenever a Files account adds or removes a folder or file where shares
 * or shared topics are, e.g. because its server told it about a new share. No polling. @see `observe()` */
export class SharedTopics {
  /** Files account ID + share path -> `syncState` of a shared folder that has no topic. We look into it again when it changes. */
  protected readonly notTopics = new Map<string, string | number>();
  /** `syncState` of the placements file, when we read it last @see `TopicImport.placementsFolder()` */
  protected placementsState: string | number | null = null;
  /** One check at a time, so that two checks don't add the same share twice */
  protected readonly checkLock = new Lock();
  /** Files accounts that changed, whose check waits for the running one @see `checkChanged()` */
  protected readonly waiting = new Set<FileSharingAccount>();
  /** Files account -> stops observing its folders @see `observe()` */
  protected readonly unobserve = new Map<FileSharingAccount, (() => void)[]>();
  /** Since `start()` */
  protected observing = false;
  /** Called by the checks with the topics that others shared with us, which they just added to our topics. For a notification. */
  onNew: ((imports: TopicImport[]) => void) | null = null;

  /** Fields, because `registerObserver()` holds them only weakly */
  protected readonly accountsObserver = {
    added: (filesAccounts: FileSharingAccount[]) => this.checkChanged(filesAccounts),
    removed: (filesAccounts: FileSharingAccount[]) => this.removed(filesAccounts)
      .catch(console.error),
  };
  protected readonly foldersObserver = {
    added: (items: (File | Directory)[]) => items.length && this.checkChanged([items[0].account]),
    removed: (items: (File | Directory)[]) => items.length && this.checkChanged([items[0].account]),
  };
  /** The placements file is for the shared topics of all Files accounts @see `readPlacements()` */
  protected readonly placementsObserver = {
    added: (files: File[]) => files.length && this.checkChanged(appGlobal.fileSharingAccounts.contents),
    removed: (files: File[]) => files.length && this.checkChanged(appGlobal.fileSharingAccounts.contents),
  };
  /** Our topics on a Files account, once they are read, have the placements file @see `setServerStorage()` */
  protected readonly storagesObserver = {
    added: (storages: FileTopicStorage[]) => this.checkChanged(storages.filter(storage => !storage.branch).map(storage => storage.folder.account)),
    removed: () => {},
  };

  /** At the start of the app, before our other files of the topics sync, which skip the topics of others */
  findTopics(topicAccounts: Collection<TopicAccount>) {
    for (let account of topicAccounts) {
      for (let imp of account.imports) {
        imp.findTopic();
      }
    }
  }

  /** At the start of the app, once all accounts are in `appGlobal` and connected to their main accounts:
   * Syncs the shared topics in our topics, looks for new ones, and then observes the Files accounts */
  start() {
    this.observing = true;
    appGlobal.fileSharingAccounts.registerObserver(this.accountsObserver);
    appGlobal.topicAccounts.first?.contentStorage.registerObserver(this.storagesObserver);
    this.syncAll(appGlobal.topicAccounts)
      .catch(console.error);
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
    await this.check(appGlobal.fileSharingAccounts.contents);
  }

  /** Checks these Files accounts soon. Also if a check runs now, which may have listed their folders before this change. */
  protected checkChanged(filesAccounts: FileSharingAccount[]) {
    let notWaiting = filesAccounts.filter(filesAccount => !this.waiting.has(filesAccount));
    if (!notWaiting.length) {
      return; // Their check didn't start yet, so it sees this change
    }
    for (let filesAccount of notWaiting) {
      this.waiting.add(filesAccount);
    }
    this.check(notWaiting)
      .catch(console.error);
  }

  protected async check(filesAccounts: FileSharingAccount[]): Promise<void> {
    let lock = await this.checkLock.lock();
    try {
      for (let filesAccount of filesAccounts) {
        this.waiting.delete(filesAccount); // A change from now on needs another check
      }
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
      // Changed placements are for the shared topics of all Files accounts
      for (let filesAccount of placements.size ? appGlobal.fileSharingAccounts.contents : filesAccounts) {
        if (!appGlobal.fileSharingAccounts.contains(filesAccount)) {
          continue; // Removed meanwhile
        }
        try {
          await this.refreshAccount(filesAccount, account, placements);
        } catch (ex) {
          filesAccount.errorCallback(ex);
        }
        if (!this.unobserve.has(filesAccount)) { // e.g. offline at the start
          this.observe(filesAccount, []);
        }
      }
    } finally {
      lock.release();
    }
  }

  /** The Files accounts are gone: We keep our copies of their shared topics, read-only, as when the other user stops sharing */
  protected async removed(filesAccounts: FileSharingAccount[]): Promise<void> {
    let lock = await this.checkLock.lock();
    try {
      for (let filesAccount of filesAccounts) {
        this.observe(filesAccount, null);
        for (let imp of appGlobal.topicAccounts.contents.flatMap(topicAccount => topicAccount.imports.contents).filter(imp => imp.share.account == filesAccount)) {
          imp.disconnect();
          imp.isShared = false;
          if (imp.removed) {
            imp.account.imports.remove(imp);
          }
          await imp.account.save();
        }
      }
    } finally {
      lock.release();
    }
  }

  /** Observes the folders of the Files account where shares or shared topics can change, until the next check of it:
   * its top level, the folders that have the shares, which can also be elsewhere, e.g. `/Shares/` on openCloud,
   * the shared topics with their sub-topics, and the placements of the shared topics by our other devices.
   * The Files account changes them when it lists them, e.g. when the user opens them, or when its server tells it about changes.
   * @param folders The folders that have the shares, and those of the shared topics. null: stops observing. */
  protected observe(filesAccount: FileSharingAccount, folders: Directory[] | null) {
    for (let unobserve of this.unobserve.get(filesAccount) ?? []) {
      unobserve();
    }
    this.unobserve.delete(filesAccount);
    if (!folders || !this.observing) {
      return;
    }
    let unobserve: (() => void)[] = [];
    let observe = (items: Collection<FileOrDirectory>, observer: any) => {
      items.registerObserver(observer);
      unobserve.push(() => items.unregisterObserver(observer));
    };
    if (!filesAccount.disableShare) { // Not e.g. My computer, which has no shares
      observe(filesAccount.rootDirs, this.foldersObserver);
      for (let folder of new Set([...filesAccount.rootDirs, ...folders])) {
        observe(folder.subDirs, this.foldersObserver);
        observe(folder.files, this.foldersObserver);
        for (let file of folder.files) { // e.g. a topic that the other user changed
          unobserve.push(file.subscribe((file, property, oldValue) => property == "lastMod" && oldValue?.getTime() != file.lastMod?.getTime() &&
            this.checkChanged([filesAccount])));
        }
      }
    }
    let placements = TopicImport.placementsFolder(appGlobal.topicAccounts.first);
    if (placements?.account == filesAccount) {
      observe(placements.files, this.placementsObserver);
    }
    this.unobserve.set(filesAccount, unobserve);
  }

  /** @param account gets the new ones */
  protected async refreshAccount(filesAccount: FileSharingAccount, account: TopicAccount, placements: Map<string, string>): Promise<void> {
    let shares = (await filesAccount.listSharedWithMe()).filter(share => share.isFolder);
    let imports = appGlobal.topicAccounts.contents.flatMap(topicAccount => topicAccount.imports.contents).filter(imp => imp.share.account == filesAccount);
    // `syncState` of a folder, e.g. the etag, changes with every change inside. A fresh one comes with the listing of the folder above.
    let folders = new Map<ReceivedShare, Directory>();
    for (let share of shares) {
      let folder = await share.folder();
      if (folder) {
        folders.set(share, folder);
      }
    }
    let parents = new Set([...folders.values()].map(folder => folder.parent).filter(parent => parent));
    for (let parent of parents) {
      await parent.listContents();
    }

    for (let imp of imports) {
      try {
        // By the ID of the share, or by its path, e.g. shared again
        let share = shares.find(share => share.id == imp.share.id) ?? shares.find(share => share.path == imp.share.path);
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
    let allImports = appGlobal.topicAccounts.contents.flatMap(topicAccount => topicAccount.imports.contents).filter(imp => imp.share.account == filesAccount && !imp.removed);
    let topicFolders = [...folders].filter(([share]) => allImports.some(imp => imp.share.id == share.id || imp.share.path == share.path)).map(([, folder]) => folder);
    let withSubFolders = (folder: Directory): Directory[] => [folder, ...folder.subDirs.contents.flatMap(withSubFolders)];
    this.observe(filesAccount, [...parents, ...topicFolders.flatMap(withSubFolders)]);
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

async function sha256Hex(text: string): Promise<string> {
  let hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}

export const sharedTopics = new SharedTopics();
