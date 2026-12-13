import { File } from "../File";
import type { GoogleDriveDirectory } from "./GoogleDriveDirectory";
import type { GoogleDriveAccount } from "./GoogleDriveAccount";
import { HTTPMethod } from "./GoogleAPI";
import { kFileFields, type TDriveFile } from "./TGoogleDrive";
import { appGlobal } from "../../app";
import { getFilesDir } from "../../util/backend-wrapper";
import { Lock } from "../../util/flow/Lock";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { UserError, assert, getOwnProperty } from "../../util/util";
import { gt } from "../../../l10n/l10n";
import { md5 } from "@noble/hashes/legacy.js";
import { bytesToHex } from "@noble/hashes/utils.js";

/** A file on Google Drive.
 * If we have it on disk, `syncLocalCopy()` keeps the file on disk and the file on the server
 * in sync, using the algorithm in `GoogleDriveSync.md`. */
export class GoogleDriveFile extends File {
  declare parent: GoogleDriveDirectory;
  /** The ID on Drive. null = not yet on the server */
  fileID: string | null = null;
  /** Google Docs, Sheets, Slides and Drawings: Their type, e.g. `application/vnd.google-apps.document`.
   * They have no file contents, so we get an export, in `mimetype`. null = a normal file. */
  googleType: string | null = null;
  /** Of the contents on the server. null = The server did not tell. */
  md5: string | null = null;
  canEdit = true;
  /** The file on disk, as we last wrote it or uploaded it.
   * null = We don't have it on disk. */
  localCopy: LocalCopy | null = null;
  /** The download that did not finish, e.g. because the app quit. Its bytes are in `partialFilePath()`.
   * It continues when the user opens the file again. null = none */
  partialDownload: ServerVersion | null = null;
  protected readonly syncLock = new Lock();

  get account(): GoogleDriveAccount {
    return this.parent?.account;
  }

  /** The version of the contents on the server. Changes with every new version. */
  get revision(): string | null {
    return this.syncState as string;
  }
  set revision(val: string | null) {
    this.syncState = val;
  }

  fromDrive(json: TDriveFile) {
    this.fileID = sanitize.alphanumdash(json.id);
    let mimeType = sanitize.nonemptystring(json.mimeType, "application/octet-stream");
    this.googleType = mimeType.startsWith("application/vnd.google-apps.") ? mimeType : null;
    let exportAs = this.googleType ? getOwnProperty(kExports, this.googleType) : null;
    let name = sanitize.filename(json.name, gt`File`);
    this.setFileName(exportAs && !name.endsWith("." + exportAs.ext) ? name + "." + exportAs.ext : name);
    this.path = this.parent.path + this.fileID;
    this.mimetype = exportAs?.mimeType ?? (this.googleType ? "application/octet-stream" : mimeType);
    this.size = sanitize.integerRange(json.size, 0, Number.MAX_SAFE_INTEGER, 0);
    this.md5 = sanitize.alphanumdash(json.md5Checksum, null);
    this.lastModOnServer = sanitize.date(json.modifiedTime, new Date());
    this.lastMod = new Date(this.lastModOnServer);
    let revision = sanitize.alphanumdash(json.headRevisionId, null) ?? this.lastModOnServer.toISOString(); // Google Docs have no revision
    if (this.contents && revision != this.revision && !this.filepathLocal) {
      this.clearURL();
      this.contents = null;
    }
    this.revision = revision;
    this.canEdit = sanitize.boolean(json.capabilities?.canEdit, true) && !this.googleType;
    this.canDelete = sanitize.boolean(json.capabilities?.canTrash, true);
  }

  /** Refreshes the metadata from the server */
  async stat() {
    let json = await this.account.google.call(HTTPMethod.GET, this.account.fileURL(this.fileID), { params: { fields: kFileFields, supportsAllDrives: true } }) as TDriveFile;
    this.fromDrive(json);
    await this.saveLocally();
  }

  async download() {
    if (this.filepathLocal) {
      try {
        await this.syncLocalCopy();
      } catch (ex) {
        this.account.errorCallback(ex); // e.g. offline. The file on disk is still there.
      }
    }
    if (this.contents) {
      return;
    }
    await this.readLocalFile();
    if (this.contents) {
      return;
    }
    await this.downloadRunOnce.runOnce(async () => {
      if (this.contents) {
        return;
      }
      let contents = await this.downloadServerVersion();
      this.clearURL();
      this.contents = contents;
      // #if [!WEBMAIL]
      await this.writeLocalFile(contents);
      // #endif
    });
  }

  /** Downloads in parts. After a broken connection, `call()` gets the same part again,
   * so we lose at most one part. The parts also go to disk, so when the app quit during the download,
   * we continue there, the next time that the user opens the file.
   * Google Docs: an export, in one part, which Drive can't resume.
   * <https://developers.google.com/workspace/drive/api/guides/manage-downloads> */
  protected async downloadServerVersion(): Promise<Blob> {
    assert(this.fileID, `${this.name}: Not on the server`);
    if (this.googleType) {
      let exportAs = getOwnProperty(kExports, this.googleType);
      if (!exportAs) {
        throw new UserError(gt`${this.name} is a Google file that only Google Drive can open`);
      }
      // `exportLinks`, because `files.export` gives at most 10 MB
      let json = await this.account.google.call(HTTPMethod.GET, this.account.fileURL(this.fileID), { params: { fields: "exportLinks", supportsAllDrives: true } }) as TDriveFile;
      let url = sanitize.url(getOwnProperty(json.exportLinks ?? {}, exportAs.mimeType), null);
      // Our access token goes there
      assert([new URL(this.account.url).origin, "https://docs.google.com"].includes(URL.parse(url)?.origin), `${this.name}: The server did not give a download for this file`);
      let bytes = await this.account.google.call(HTTPMethod.GET, url, { result: "arrayBuffer", timeoutSec: 300 });
      return new Blob([bytes], { type: this.mimetype });
    }
    let chunkSize = this.account.chunkSize;
    let chunks: Uint8Array[] = [];
    let hash = md5.create();
    let offset = 0;
    // #if [!WEBMAIL]
    let partialPath = await this.partialFilePath();
    let partial = await this.startPartialDownload(partialPath);
    chunks.push(partial);
    hash.update(partial);
    offset = partial.length;
    // #endif
    do {
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await this.account.google.call(HTTPMethod.GET, this.account.fileURL(this.fileID), {
          params: { alt: "media", supportsAllDrives: true },
          headers: { Range: `bytes=${offset}-${offset + chunkSize - 1}` },
          result: "arrayBuffer", // JPC gives a Uint8Array
          timeoutSec: 300,
        }));
      } catch (ex) {
        if (ex.httpCode == 416) {
          break; // Nothing after `offset`, e.g. in an empty file
        }
        throw ex;
      }
      if (bytes.length > chunkSize) { // The server sent all, because it ignores `Range`
        chunks = [bytes];
        hash = md5.create();
        hash.update(bytes);
        break;
      }
      chunks.push(bytes);
      hash.update(bytes);
      offset += bytes.length;
      // #if [!WEBMAIL]
      await appGlobal.remoteApp.fs.appendFile(partialPath, bytes, { mode: 0o600 });
      // #endif
      if (bytes.length < chunkSize) {
        break;
      }
    } while (offset < this.size);
    // #if [!WEBMAIL]
    await this.deletePartialDownload(); // done, or broken, which starts again
    // #endif
    if (this.md5 && bytesToHex(hash.digest()) != this.md5) {
      throw new Error(gt`${this.name}: The download is broken, or the file changed meanwhile. Please try again.`);
    }
    return new Blob(chunks as BlobPart[], { type: this.mimetype });
  }

  /** Checks the bytes of a download that did not finish, and starts a new one, if they don't fit.
   * @returns the bytes that we have */
  protected async startPartialDownload(partialPath: string): Promise<Uint8Array> {
    if (this.partialDownload) {
      await this.stat(); // The server may have a new version since
      let partial = this.partialDownload;
      if (partial.revision == this.revision && partial.md5 == this.md5 && partial.size == this.size) {
        try {
          let bytes = await appGlobal.remoteApp.readFile(partialPath);
          if (bytes.length <= this.size) {
            return bytes;
          }
        } catch (ex) { // e.g. the user deleted it
        }
      }
    }
    await appGlobal.remoteApp.fs.rm(partialPath, { force: true });
    await appGlobal.remoteApp.fs.mkdir(await appGlobal.remoteApp.path.dirname(partialPath), { recursive: true, mode: 0o700 });
    this.partialDownload = { revision: this.revision, md5: this.md5, size: this.size };
    await this.saveLocally();
    return new Uint8Array();
  }

  protected async deletePartialDownload() {
    this.partialDownload = null;
    await appGlobal.remoteApp.fs.rm(await this.partialFilePath(), { force: true });
    await this.saveLocally();
  }

  /** `<files dir>/files/cloud/<account ID>/<file ID>.partial`, not in the folder of the file, so that nobody opens it as the file */
  protected async partialFilePath(): Promise<string> {
    let accountDir = `${await getFilesDir()}/files/cloud/${this.account.id}`;
    let filePath = `${accountDir}/${sanitize.alphanumdash(this.fileID)}.partial`;
    await GoogleDriveFile.assertInFolder(filePath, accountDir); // The ID comes from the server
    return filePath;
  }

  async upload() {
    await this.syncLocalCopy();
  }

  /** Replaces the contents, on disk and on the server */
  async saveContents(contents: Blob, lastMod = new Date()) {
    this.clearURL();
    this.contents = contents;
    this.localCopy ??= { revision: this.revision, lastMod: new Date(0), size: -1 }; // based on the server version
    this.filepathLocal ??= await this.getLocalFilePath();
    await appGlobal.remoteApp.writeFile(this.filepathLocal, 0o600, new Uint8Array(await contents.arrayBuffer()));
    await appGlobal.remoteApp.fs.utimes(this.filepathLocal, new Date(), lastMod);
    await this.saveLocally();
    await this.syncLocalCopy();
  }

  /** Brings the file on disk and the file on the server to the same state.
   * @see GoogleDriveSync.md */
  async syncLocalCopy() {
    if (!this.filepathLocal) {
      return;
    }
    let lock = await this.syncLock.lock();
    try {
      let localChanged: boolean;
      try {
        localChanged = await this.isLocalFileChanged();
      } catch (ex) {
        if (ex.code != "ENOENT") {
          throw ex;
        }
        // The user deleted the file on disk. It was only our copy.
        await this.deleteLocalCache();
        await this.saveLocally();
        return;
      }
      await this.moveLocalFile();
      if (localChanged) {
        await this.stat(); // Drive has no conditional update, so we check right before
      }
      let serverChanged = this.revision != this.localCopy?.revision;
      if (!localChanged) {
        if (serverChanged) {
          await this.deleteLocalCache(); // `download()` gets the new version, when the user opens it next
          await this.saveLocally();
        }
        return;
      }
      if (serverChanged || !this.canEdit) {
        await this.keepLocalChanges(this.parent); // Both changed it, or we may not change it
        await this.deleteLocalCache();
        await this.saveLocally();
        return;
      }
      let stat = await appGlobal.remoteApp.statFile(this.filepathLocal); // before reading, so that a change while we read is noticed next time
      let lastMod = new Date(stat.lastMod);
      let json = await this.account.uploadContents(this.fileID, { modifiedTime: lastMod.toISOString() }, await this.readFromDisk());
      this.fromDrive(json);
      this.localCopy = { revision: this.revision, lastMod, size: stat.size };
      await this.saveLocally();
    } finally {
      lock.release();
    }
    await this.account.fetchChanges();
  }

  /** @returns The file on disk is different from what we wrote or uploaded
   * @throws ENOENT, when the file is no longer on disk */
  async isLocalFileChanged(): Promise<boolean> {
    if (!this.filepathLocal) {
      return false;
    }
    let stat = await appGlobal.remoteApp.statFile(this.filepathLocal);
    return !this.localCopy || stat.size != this.localCopy.size ||
      Math.floor(new Date(stat.lastMod).getTime() / 1000) != Math.floor(this.localCopy.lastMod.getTime() / 1000);
  }

  /** The server deleted or trashed this file, or we lost access.
   * @param survivor If the user changed the file on disk, then we upload it there, as new file. */
  async removedOnServer(survivor: GoogleDriveDirectory) {
    let lock = await this.syncLock.lock();
    try {
      let localChanged = false;
      try {
        localChanged = await this.isLocalFileChanged();
      } catch (ex) {
        if (ex.code != "ENOENT") {
          throw ex;
        }
      }
      if (localChanged) {
        await this.keepLocalChanges(survivor);
      }
      await this.deleteLocally();
    } finally {
      lock.release();
    }
  }

  /** Uploads the file on disk as new file `<name>-modified-<date>.<ext>`, so that the changes of the user are not lost */
  protected async keepLocalChanges(folder: GoogleDriveDirectory) {
    folder = folder.fileID ? folder : this.account.myDrive; // not in Shared with me, which exists only for us
    let stat = await appGlobal.remoteApp.statFile(this.filepathLocal);
    let lastMod = new Date(stat.lastMod);
    let json = await this.account.uploadContents(null, {
      name: this.conflictName(lastMod),
      parents: [folder.fileID],
      mimeType: this.mimetype,
      modifiedTime: lastMod.toISOString(),
    }, await this.readFromDisk());
    await this.account.applyServerNode(json, folder);
  }

  async renameOnServer(newName: string) {
    if (!this.fileID) {
      return;
    }
    await this.account.google.call(HTTPMethod.PATCH, this.account.fileURL(this.fileID), {
      params: { supportsAllDrives: true, fields: "id" },
      json: { name: newName },
    });
    await this.account.fetchChanges();
  }

  /** Moves it to the trash of Drive, like Nextcloud does for a WebDAV delete. The user can restore it there for 30 days. */
  async deleteOnServer() {
    if (!this.fileID) {
      return;
    }
    await this.account.google.call(HTTPMethod.PATCH, this.account.fileURL(this.fileID), {
      params: { supportsAllDrives: true, fields: "id" },
      json: { trashed: true },
    });
    await this.account.fetchChanges();
  }

  async deleteLocalCache() {
    this.localCopy = null;
    let filepath = this.filepathLocal;
    await super.deleteLocalCache();
    if (filepath) {
      await appGlobal.remoteApp.fs.rm(await appGlobal.remoteApp.path.dirname(filepath), { recursive: true, force: true }); // the folder of the file ID
    }
    if (this.partialDownload) {
      await this.deletePartialDownload();
    }
  }

  moveTo(parent: GoogleDriveDirectory) {
    if (parent != this.parent) {
      this.parent?.files.remove(this);
      this.parent = parent;
    }
    if (!parent.files.contains(this)) {
      parent.files.add(this);
    }
    this.path = parent.path + this.fileID;
  }

  /** Writes the server version into our file on disk */
  protected async writeLocalFile(contents: Blob) {
    this.filepathLocal ??= await this.getLocalFilePath();
    await appGlobal.remoteApp.writeFile(this.filepathLocal, 0o600, new Uint8Array(await contents.arrayBuffer()));
    await appGlobal.remoteApp.fs.utimes(this.filepathLocal, new Date(), this.lastModOnServer);
    let stat = await appGlobal.remoteApp.statFile(this.filepathLocal);
    this.localCopy = { revision: this.revision, lastMod: new Date(stat.lastMod), size: stat.size };
    await this.saveLocally();
  }

  protected async readFromDisk(): Promise<Blob> {
    let bytes = await appGlobal.remoteApp.readFile(this.filepathLocal);
    return new Blob([bytes], { type: this.mimetype });
  }

  /** `<files dir>/files/cloud/<account ID>/<file ID>/<name>`, because names repeat on Drive, but IDs don't */
  protected async getLocalFilePath(): Promise<string> {
    let accountDir = `${await getFilesDir()}/files/cloud/${this.account.id}`;
    let dir = `${accountDir}/${sanitize.alphanumdash(this.fileID)}`;
    let name = sanitize.filename(this.name);
    if (name.length > 60) { // File systems allow 255 bytes, and a character can have 4
      name = sanitize.filename(name.substring(0, 45) + name.substring(name.length - 15));
    }
    let filePath = `${dir}/${name}`;
    await GoogleDriveFile.assertInFolder(filePath, accountDir); // The name comes from the server
    await appGlobal.remoteApp.fs.mkdir(dir, { recursive: true, mode: 0o700 });
    return filePath;
  }

  /** After a rename on the server, renames the file on disk, too. If another app has the file locked, it stays, and the next sync tries again. */
  protected async moveLocalFile() {
    let wanted = await this.getLocalFilePath();
    if (wanted == this.filepathLocal) {
      return;
    }
    try {
      await appGlobal.remoteApp.fs.rename(this.filepathLocal, wanted);
    } catch (ex) {
      if (["EBUSY", "EPERM", "EACCES"].includes(ex?.code)) {
        return; // Another app has the file open, and the operating system doesn't let us change it, e.g. on Windows
      }
      throw ex;
    }
    this.filepathLocal = wanted;
    await this.saveLocally();
  }

  /** E.g. `report-modified-26-10-21-14-03-59.docx`. The date is in local time. */
  protected conflictName(date: Date): string {
    let stamp = [date.getFullYear() % 100, date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()]
      .map(number => String(number).padStart(2, "0"))
      .join("-");
    return `${this.nameWithoutExt}-modified-${stamp}` + (this.ext ? "." + this.ext : "");
  }

  toExtraJSON(): any {
    let json = super.toExtraJSON();
    json.fileID = this.fileID;
    json.googleType = this.googleType;
    json.md5 = this.md5;
    json.canEdit = this.canEdit;
    json.localCopy = this.localCopy && {
      revision: this.localCopy.revision,
      lastMod: this.localCopy.lastMod.toISOString(),
      size: this.localCopy.size,
    };
    json.partialDownload = this.partialDownload;
    return json;
  }
  fromExtraJSON(json: any) {
    super.fromExtraJSON(json);
    this.fileID = sanitize.alphanumdash(json?.fileID, null);
    this.googleType = sanitize.nonemptystring(json?.googleType, null);
    this.md5 = sanitize.alphanumdash(json?.md5, null);
    this.canEdit = sanitize.boolean(json?.canEdit, true);
    this.localCopy = json?.localCopy
      ? {
        revision: sanitize.string(json.localCopy.revision, null),
        lastMod: sanitize.date(json.localCopy.lastMod, new Date(0)),
        size: sanitize.integer(json.localCopy.size, -1),
      }
      : null;
    this.partialDownload = json?.partialDownload
      ? {
        revision: sanitize.string(json.partialDownload.revision, null),
        md5: sanitize.alphanumdash(json.partialDownload.md5, null),
        size: sanitize.integerRange(json.partialDownload.size, 0, Number.MAX_SAFE_INTEGER, -1),
      }
      : null;
  }
}

/** A version of the file on the server */
interface ServerVersion {
  revision: string | null;
  md5: string | null;
  /** in bytes */
  size: number;
}

interface LocalCopy {
  /** The server version that the file on disk is based on */
  revision: string | null;
  /** of the file on disk */
  lastMod: Date;
  /** of the file on disk */
  size: number;
}

/** Google Docs, Sheets, Slides and Drawings: As what we download them */
const kExports: Record<string, { mimeType: string, ext: string }> = {
  "application/vnd.google-apps.document": { mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx" },
  "application/vnd.google-apps.spreadsheet": { mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx" },
  "application/vnd.google-apps.presentation": { mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ext: "pptx" },
  "application/vnd.google-apps.drawing": { mimeType: "application/pdf", ext: "pdf" },
};
