import { ArrayColl, Collection } from "svelte-collections";
import { Account } from "../Abstract/Account";
import { Directory } from "./Directory";
import type { File } from "./File";
import { LocalFileWatcher } from "./LocalFileWatcher";
import type { ReceivedShare } from "./ReceivedShare";
import type { FileOrDirectory } from "./FileOrDirectory";
import type { Share, Sharee } from "./Share";
import { appGlobal } from "../app";
import { NotSupported, assert } from "../util/util";
import { gt } from "../../l10n/l10n";

export class FileSharingAccount extends Account {
  readonly protocol: string = "files";
  readonly rootDirs = new ArrayColl<Directory>;
  storage: FileStorage;
  readonly localFileWatcher = new LocalFileWatcher(ex => this.errorCallback(ex));

  newDirectory(name: string, dir = new Directory()): Directory {
    dir.name = name;
    dir.account = this;
    dir.parent = null;
    return dir;
  }

  async syncOnStartup() {
    await super.syncOnStartup();
    await this.sync();
  }

  async sync() {
  }

  /** Starts watching our copies on disk of the files, for when another app changes them */
  protected async watchLocalCopies(dirs: Collection<Directory> = this.rootDirs) {
    for (let dir of dirs) {
      for (let file of dir.files) {
        await file.watchLocalFile();
      }
      await this.watchLocalCopies(dir.subDirs);
    }
  }

  async disconnect() {
    await this.localFileWatcher.unwatchAll();
    await super.disconnect();
  }

  /** The folders and files that other users shared with us. Empty, if the protocol has no sharing. */
  async listSharedWithMe(): Promise<ReceivedShare[]> {
    return [];
  }

  async readFromDB() {
    if (this.rootDirs.isEmpty) {
      await this.storage?.readDirectoryHierarchy(this);
    }
  }

  /** The first folder of the account, e.g. the files of the user on a WebDAV server, with its contents listed */
  async topFolder(): Promise<Directory> {
    await this.readFromDB();
    if (this.rootDirs.isEmpty) {
      await this.sync();
    }
    let top = this.rootDirs.first;
    assert(top, gt`${this.name} has no folders`);
    await top.listContents();
    return top;
  }

  /** @param path `Directory.path` of a folder, as the server has it
   * @returns the folder, found through the listings of the folders above it. null, if not found. */
  async findDirectoryByPath(path: string): Promise<Directory | null> {
    await this.readFromDB();
    if (this.rootDirs.isEmpty) {
      await this.sync();
    }
    let dir = this.rootDirs.find(root => path.startsWith(root.path));
    while (dir && dir.path != path) {
      // Only deeper, also if the server lists a folder in itself
      let find = () => dir.subDirs.find(subDir => subDir.path.length > dir.path.length && path.startsWith(subDir.path));
      if (!find()) {
        await dir.listContents();
      }
      dir = find();
    }
    return dir ?? null;
  }

  async save(): Promise<void> {
    await super.save();
    await this.storage?.saveAccount(this);
  }

  async deleteIt(): Promise<void> {
    await this.storage?.deleteAccount(this);
    await super.deleteIt();
    appGlobal.fileSharingAccounts.remove(this);
  }

  /** @returns false, if this account can share files and folders with other people on the server.
   * If not, a string with the reason why it's not possible. */
  get disableShare(): false | string {
    return gt`Not possible for this type of account`;
  }

  /** @returns the users and groups on the server whose name, ID or email address contains `text` */
  async searchSharees(text: string): Promise<Sharee[]> {
    throw new NotSupported(this.disableShare as string);
  }

  /** @returns with whom the file or folder is shared, without the shared links */
  async listShares(item: FileOrDirectory): Promise<Share[]> {
    throw new NotSupported(this.disableShare as string);
  }

  /** Shares the file or folder with the user or group
   * @param canEdit The sharee may change, add and delete files. Else, only read them. */
  async addShare(item: FileOrDirectory, sharee: Sharee, canEdit: boolean): Promise<Share> {
    throw new NotSupported(this.disableShare as string);
  }

  /** Changes whether the sharee may change, add and delete files
   * @returns the share as the server has it now */
  async updateShare(share: Share, canEdit: boolean): Promise<Share> {
    throw new NotSupported(this.disableShare as string);
  }

  async removeShare(share: Share): Promise<void> {
    throw new NotSupported(this.disableShare as string);
  }
}

export interface FileStorage {
  saveAccount(account: FileSharingAccount): Promise<void>;
  deleteAccount(account: FileSharingAccount): Promise<void>;
  readDirectoryHierarchy(account: FileSharingAccount): Promise<void>;
  saveDirectory(directory: Directory): Promise<void>;
  deleteDirectory(directory: Directory): Promise<void>;
  readFile(file: File): Promise<void>;
  readFileContent(file: File): Promise<void>;
  saveFile(file: File): Promise<void>;
  saveFiles(files: Collection<File>): Promise<void>;
  saveFileTags(file: File): Promise<void>;
  deleteFile(file: File): Promise<void>;
  readAllFiles(directory: Directory, limit?: number, startWith?: number): Promise<ArrayColl<File>>;
}
