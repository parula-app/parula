import { Directory } from "../Directory";
import { GoogleDriveFile } from "./GoogleDriveFile";
import type { GoogleDriveAccount } from "./GoogleDriveAccount";
import type { File } from "../File";
import { HTTPMethod } from "./GoogleAPI";
import { kFileFields, kFolderMimeType, type TDriveFile } from "./TGoogleDrive";
import { Lock } from "../../util/flow/Lock";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { assert } from "../../util/util";
import { gt } from "../../../l10n/l10n";
import { ArrayColl, type Collection } from "svelte-collections";

export class GoogleDriveDirectory extends Directory {
  declare account: GoogleDriveAccount;
  declare readonly files: ArrayColl<GoogleDriveFile>;
  declare readonly subDirs: ArrayColl<GoogleDriveDirectory>;
  declare parent: GoogleDriveDirectory;
  /** The ID on Drive. null for Shared with me, which exists only for us. */
  fileID: string | null = null;
  /** The shared drive that holds the folder. null = My Drive */
  driveID: string | null = null;
  protected readonly listLock = new Lock();

  newDirectory(name: string, dir = new GoogleDriveDirectory()): GoogleDriveDirectory {
    return super.newDirectory(name, dir) as GoogleDriveDirectory;
  }

  newFile(name: string, file = new GoogleDriveFile()): GoogleDriveFile {
    return super.newFile(name, file) as GoogleDriveFile;
  }

  fromDrive(json: TDriveFile) {
    this.fileID = sanitize.alphanumdash(json.id);
    this.name = sanitize.filename(json.name, gt`Folder`);
    this.path = this.parent.path + this.fileID + "/";
    this.driveID = sanitize.alphanumdash(json.driveId, null);
    this.lastMod = sanitize.date(json.modifiedTime, this.lastMod);
    this.canDelete = sanitize.boolean(json.capabilities?.canTrash, true);
  }

  /** Also gets the changes of the whole account, because Drive has no push */
  async listContents() {
    await this.account.fetchChanges();
    await this.listChildren();
  }

  /** Lists the files and folders in this folder on the server */
  async listChildren() {
    let lock = await this.listLock.lock();
    try {
      await this.account.login(false);
      let listed = new Set<string>();
      for (let json of await this.account.fetchChildren(this)) {
        try {
          let node = await this.account.applyServerNode(json, this);
          if (node) {
            listed.add(node.fileID);
          }
        } catch (ex) {
          this.account.dataError(ex);
        }
      }
      let vanished = [...this.files, ...this.subDirs].filter(node => node.fileID && !listed.has(node.fileID));
      for (let node of vanished) { // deleted, or moved elsewhere
        try {
          let json = await this.account.google.call(HTTPMethod.GET, this.account.fileURL(node.fileID), { params: { fields: kFileFields, supportsAllDrives: true } }) as TDriveFile;
          if (sanitize.boolean(json.trashed, false)) {
            await this.account.removedOnServer(node.fileID);
          } else {
            await this.account.applyServerNode(json);
          }
        } catch (ex) {
          if (ex.httpCode == 404) {
            await this.account.removedOnServer(node.fileID);
          } else {
            this.account.errorCallback(ex);
          }
        }
      }
      await this.saveLocally();
    } finally {
      lock.release();
    }
  }

  /** Also updates the paths of the contents, which contain our path */
  async saveLocally() {
    await super.saveLocally();
    for (let node of [...this.files, ...this.subDirs]) {
      let path = this.path + node.fileID + (node instanceof GoogleDriveDirectory ? "/" : "");
      if (node.fileID && node.path != path) {
        node.path = path;
        await node.saveLocally();
      }
    }
  }

  async renameOnServer(newName: string) {
    assert(this.fileID && this.parent, gt`You cannot rename ${this.name}`);
    await this.account.google.call(HTTPMethod.PATCH, this.account.fileURL(this.fileID), {
      params: { supportsAllDrives: true, fields: "id" },
      json: { name: newName },
    });
    await this.account.fetchChanges();
  }

  async createSubDirectory(name: string): Promise<GoogleDriveDirectory> {
    assert(this.fileID, gt`You cannot add folders to ${this.name}`);
    let json = await this.account.createOnce(`${this.account.url}/drive/v3/files`, { name, mimeType: kFolderMimeType, parents: [this.fileID] });
    let dir = await this.account.applyServerNode(json, this) as GoogleDriveDirectory;
    await this.account.fetchChanges();
    return dir;
  }

  async addFile(file: File) {
    assert(this.fileID, gt`You cannot add files to ${this.name}`);
    if (!file.contents) {
      await file.download();
    }
    assert(file.contents, `${file.name}: Could not read the file`);
    let json = await this.account.uploadContents(null, {
      name: file.name,
      parents: [this.fileID],
      mimeType: file.mimetype || file.contents.type || undefined,
      modifiedTime: file.lastMod?.toISOString(),
    }, file.contents);
    await this.account.applyServerNode(json, this);
    await this.account.fetchChanges();
  }

  protected async moveOrCopyFilesOnServer(action: "move" | "copy", files: Collection<File>) {
    assert(this.fileID, gt`You cannot add files to ${this.name}`);
    let driveFiles = files as Collection<GoogleDriveFile>;
    let source = driveFiles.first.parent;
    for (let file of driveFiles) {
      if (action == "copy") {
        let json = await this.account.createOnce(this.account.fileURL(file.fileID) + "/copy", { parents: [this.fileID] });
        await this.account.applyServerNode(json, this);
        continue;
      }
      let json: TDriveFile;
      try {
        json = await this.account.google.call(HTTPMethod.PATCH, this.account.fileURL(file.fileID), {
          params: { addParents: this.fileID, removeParents: source.fileID, supportsAllDrives: true, fields: kFileFields },
          json: {},
        });
      } catch (ex) {
        source.files.addAll(driveFiles.filterOnce(file => file.parent == source && !source.files.contains(file)));
        throw ex;
      }
      file.moveTo(this);
      file.fromDrive(json);
      await file.saveLocally();
    }
    await this.account.fetchChanges();
  }

  protected async moveFolderOnServer(folder: GoogleDriveDirectory) {
    assert(this.fileID && folder.fileID && folder.parent, gt`You cannot move ${folder.name} there`);
    await this.account.google.call(HTTPMethod.PATCH, this.account.fileURL(folder.fileID), {
      params: { addParents: this.fileID, removeParents: folder.parent.fileID, supportsAllDrives: true, fields: "id" },
      json: {},
    });
    folder.path = this.path + folder.fileID + "/"; // `saveLocally()` then changes the paths of the contents
  }

  async deleteIt() {
    assert(this.fileID && this.parent, gt`You cannot delete ${this.name}`);
    await super.deleteIt();
  }

  /** Moves it to the trash of Drive, like Nextcloud does for a WebDAV delete. The user can restore it there for 30 days. */
  async deleteOnServer() {
    await this.account.google.call(HTTPMethod.PATCH, this.account.fileURL(this.fileID), {
      params: { supportsAllDrives: true, fields: "id" },
      json: { trashed: true },
    });
    await this.account.fetchChanges();
  }

  /** Also deletes the files on disk */
  async deleteLocally() {
    for (let dir of this.getInclusiveDescendants()) {
      for (let file of dir.files) {
        try {
          await file.deleteLocalCache();
        } catch (ex) {
          this.account.errorCallback(ex);
        }
      }
    }
    await super.deleteLocally();
  }

  /** The server deleted or trashed this folder, or we lost access.
   * @param survivor Where to put files that the user changed on disk, so that they are not lost */
  async removedOnServer(survivor: GoogleDriveDirectory) {
    for (let dir of this.getInclusiveDescendants()) {
      for (let file of dir.files.contents) {
        await file.removedOnServer(survivor);
      }
    }
    await this.deleteLocally();
  }

  moveTo(parent: GoogleDriveDirectory) {
    if (parent != this.parent) {
      assert(!parent.getAncestors().contains(this) && parent != this,
        `${this.name}: The server made the folder its own parent or a subfolder of itself`);
      this.parent?.subDirs.remove(this);
      this.parent = parent;
    }
    if (!parent.subDirs.contains(this)) {
      parent.subDirs.add(this);
    }
    this.path = parent.path + this.fileID + "/";
  }

  getInclusiveDescendants(): ArrayColl<GoogleDriveDirectory> {
    let dirs = new ArrayColl<GoogleDriveDirectory>([this]);
    for (let dir of this.subDirs) {
      dirs.addAll(dir.getInclusiveDescendants());
    }
    return dirs;
  }

  getAncestors(): ArrayColl<GoogleDriveDirectory> {
    let ancestors = new ArrayColl<GoogleDriveDirectory>();
    for (let dir = this.parent; dir && !ancestors.contains(dir); dir = dir.parent) {
      ancestors.add(dir);
    }
    return ancestors;
  }

  toExtraJSON(): any {
    let json = super.toExtraJSON();
    json.fileID = this.fileID;
    json.driveID = this.driveID;
    return json;
  }
  fromExtraJSON(json: any) {
    super.fromExtraJSON(json);
    this.fileID = sanitize.alphanumdash(json?.fileID, null);
    this.driveID = sanitize.alphanumdash(json?.driveID, null);
  }
}
