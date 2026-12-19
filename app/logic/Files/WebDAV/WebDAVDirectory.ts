import { Directory } from "../Directory";
import { WebDAVFile } from "./WebDAVFile";
import type { WebDAVAccount } from "./WebDAVAccount";
import type { File } from "../File";
import { Lock } from "../../util/flow/Lock";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { Buffer } from "buffer";
import type { ArrayColl, Collection } from "svelte-collections";
import type { FileStat } from "webdav";

export class WebDAVDirectory extends Directory {
  declare account: WebDAVAccount;
  declare readonly files: ArrayColl<WebDAVFile>;
  declare readonly subDirs: ArrayColl<WebDAVDirectory>;
  protected readonly listLock = new Lock();

  newDirectory(name: string, dir = new WebDAVDirectory()): WebDAVDirectory {
    return super.newDirectory(name, dir) as WebDAVDirectory;
  }

  newFile(name: string, file = new WebDAVFile()): WebDAVFile {
    return super.newFile(name, file) as WebDAVFile;
  }

  get etag(): string | null {
    return this.syncState as string;
  }
  set etag(val: string | null) {
    this.syncState = val;
  }

  async listContents() {
    let lock = await this.listLock.lock();
    try {
      await this.account.login(false);
      let stats = await this.account.client.getDirectoryContents(this.path) as FileStat[];
      let curFiles = new Set<WebDAVFile>();
      let curDirs = new Set<WebDAVDirectory>();
      for (let stat of stats) {
        let path = sanitize.nonemptystring(stat.filename, null);
        if (!path) {
          continue;
        }
        if (stat.type == "directory") {
          let dirPath = path.endsWith("/") ? path : path + "/";
          let existing = this.subDirs.find(d => d.path == dirPath);
          if (existing) {
            existing.fromDAV(stat);
            curDirs.add(existing);
          } else {
            let dir = this.newDirectory("");
            dir.account = this.account;
            dir.parent = this;
            dir.fromDAV(stat);
            this.subDirs.add(dir);
            curDirs.add(dir);
          }
        } else {
          let existing = this.files.find(f => f.path == path);
          if (existing) {
            existing.fromDAV(stat);
            curFiles.add(existing);
          } else {
            let file = this.newFile("");
            file.parent = this;
            file.fromDAV(stat);
            this.files.add(file);
            curFiles.add(file);
          }
        }
      }

      let removedFiles = this.files.filterOnce(file => !curFiles.has(file));
      let removedDirs = this.subDirs.filterOnce(dir => !curDirs.has(dir));
      this.files.removeAll(removedFiles);
      this.subDirs.removeAll(removedDirs);
      for (let file of removedFiles) {
        file.clearURL();
        await file.deleteLocally();
      }
      for (let dir of removedDirs) {
        await dir.deleteLocally();
      }

      await this.saveLocally();
      for (let dir of curDirs) {
        await dir.saveLocally();
      }
      for (let file of curFiles) {
        await file.saveLocally();
      }
    } finally {
      lock.release();
    }
  }

  fromDAV(stat: FileStat) {
    let path = sanitize.nonemptystring(stat.filename);
    this.path = path.endsWith("/") ? path : path + "/";
    this.name = sanitize.filename(stat.basename);
    this.etag = sanitize.string(stat.etag, null);
    this.lastMod = sanitize.date(stat.lastmod, new Date());
  }

  protected async moveOrCopyFilesOnServer(action: "move" | "copy", files: Collection<WebDAVFile>) {
    let source = files.first.parent;
    await this.account.login(false);
    for (let file of files) {
      let target = this.childPath(filenameFromPath(file.path));
      if (action == "move") {
        await this.account.client.moveFile(file.path, target, { overwrite: false });
        file.parent = this;
        file.setPath(target);
        this.files.add(file);
      } else {
        await this.account.client.copyFile(file.path, target, { overwrite: false });
      }
    }
    await this.listContents();
    if (source && source != this) {
      await source.listContents();
    }
    if (action == "move") {
      for (let file of files) {
        await file.moveLocalFile();
      }
    }
  }

  async addFile(file: File) {
    await this.account.login(false);
    await file.download();
    let newFile = this.newFile(file.name);
    newFile.contents = file.contents;
    newFile.mimetype = file.mimetype;
    newFile.size = file.size;
    newFile.lastMod = file.lastMod ?? new Date();
    this.files.add(newFile);

    let bytes = Buffer.from(await file.contents.arrayBuffer()); // Buffer needed for JPC
    let headers: Record<string, string> = {};
    // Honored by ownCloud, Nextcloud, openCloud, SabreDAV. Plain WebDAV ignores it.
    headers["X-OC-MTime"] = Math.floor(file.lastMod.getTime() / 1000).toString();
    await this.account.client.putFileContents(newFile.path, bytes, { overwrite: false, headers });
    await newFile.stat();
    await newFile.save();
  }

  async createSubDirectory(name: string): Promise<WebDAVDirectory> {
    await this.account.login(false);
    let subDir = this.newDirectory(name);
    await this.account.client.createDirectory(subDir.path);
    await this.listContents();
    return this.subDirs.find(dir => dir.path == subDir.path) ?? subDir;
  }

  async moveFolderHere(folder: WebDAVDirectory) {
    await super.moveFolderHere(folder);
    await folder.moveLocalFiles();
  }

  protected async moveFolderOnServer(folder: WebDAVDirectory) {
    let path = this.childPath(filenameFromPath(folder.path), true);
    await this.account.login(false);
    await this.account.client.moveFile(folder.path, path, { overwrite: false });
    folder.setPath(path);
  }

  async renameOnServer(newName: string) {
    if (!this.parent) {
      return; // The root folder of the account
    }
    let path = this.parent.childPath(newName, true);
    await this.account.login(false);
    await this.account.client.moveFile(this.path, path, { overwrite: false });
    this.setPath(path);
  }

  async rename(newName: string) {
    await super.rename(newName);
    await this.moveLocalFiles();
  }

  /** After a rename or move of this folder, moves the copies on disk of the files in it and in its subfolders */
  protected async moveLocalFiles() {
    for (let file of this.files) {
      await file.moveLocalFile();
    }
    for (let dir of this.subDirs) {
      await dir.moveLocalFiles();
    }
  }

  /** Also changes the paths of the contents, which contain our name */
  setPath(path: string) {
    this.path = path;
    for (let file of this.files) {
      file.setPath(this.childPath(filenameFromPath(file.path)));
    }
    for (let dir of this.subDirs) {
      dir.setPath(this.childPath(filenameFromPath(dir.path), true));
    }
  }

  async deleteOnServer() {
    await this.account.login(false);
    await this.account.client.deleteFile(this.path);
  }
}

/** The name of the file or folder on the server, e.g. `b.txt` for `/a/b.txt` and `b` for `/a/b/`.
 * Server operations need it, because `name` is what `sanitize.filename()` made of it, which may be another file.
 * Unsanitized from the server, so only for requests to the server, never for a local file. */
function filenameFromPath(path: string): string {
  return path.split("/").filter(part => part).pop();
}
