import { FileOrDirectory } from "./FileOrDirectory";
import { digestSHA256, type ByteRange, type ChangedRange } from "./FileRanges";
import { checkExecutableFile, executableMessage, ExecutableKind } from "./FileType/ExecutableFile";
import type { WebAppListed } from "../WebApps/WebAppListed";
import { openOSAppForFile } from "../util/os-integration";
import { getFilesDir } from "../util/backend-wrapper";
import { appGlobal } from "../app";
import { RunOnce } from "../util/flow/RunOnce";
import { notifyChangedProperty } from "../util/Observable";
import { NotImplemented, UserError, assert, type URLString } from "../util/util";
import { sanitize } from "../../../lib/util/sanitizeDatatypes";
import { ArrayColl, type Collection } from "svelte-collections";

export class File extends FileOrDirectory {
  /** substring of `name`, excluding `fileExt` and dot */
  nameWithoutExt: string;
  /** substring of `name`, just the part after the last dot */
  ext: string;
  @notifyChangedProperty
  mimetype: string;
  /** in bytes */
  @notifyChangedProperty
  size: number;
  /** lastMod as the server last reported it. Lets save() detect local edits.
   * Note: `lastMod` is in parent class */
  lastModOnServer: Date | null = null;
  @notifyChangedProperty
  url: URLString;
  /** null/undefined = not loaded. Does not mean that the file is empty. */
  @notifyChangedProperty
  contents: Blob;
  /** How opening this would run the code of whoever shared it. Checked once, when
   * we get the contents, and saved in the DB. null = none. undefined = not checked. */
  @notifyChangedProperty
  executable: ExecutableKind | null | undefined;
  protected readonly downloadRunOnce = new RunOnce<void>();
  protected readonly readFileRunOnce = new RunOnce<void>();
  protected readonly getURLRunOnce = new RunOnce<URLString | null>();

  /** If a File is GCed, the registered blob: URL is revoked automatically.
   * @see Abstract/Attachment. */
  protected static urlFinalizer = new FinalizationRegistry((url: URLString) => {
    URL.revokeObjectURL(url);
  });

  get account() {
    return this.parent?.account;
  }

  setFileName(val: string) {
    this.name = val;
    let pos = val.lastIndexOf(".");
    if (pos == -1) {
      this.ext = "";
      this.nameWithoutExt = val;
      return;
    }
    this.nameWithoutExt = val.substring(0, pos);
    this.ext = val.substring(pos + 1);
  }

  protected setName(name: string) {
    this.setFileName(name);
  }

  /** Refresh metadata for this file from the source. */
  async stat() {
  }

  get isDownloaded(): boolean {
    return !!this.contents;
  }

  async download() {
    throw new NotImplemented(`Download of ${this.account?.protocol ?? ""} file not yet implemented`);
  }

  async upload() {
    throw new NotImplemented(`Upload of ${this.account?.protocol ?? ""} file not yet implemented`);
  }

  /** Replaces the contents of the file, also on the server.
   * @param lastMod When the contents were changed. Default: now, or the time of the server. */
  async saveContents(contents: Blob, lastMod?: Date) {
    throw new NotImplemented(`Saving ${this.account?.protocol ?? ""} file not yet implemented`);
  }

  /** If the local file is newer than the server file,
   * upload it to the server.
   * @return We did an upload */
  async uploadIfChanged(): Promise<boolean> {
    if (await this.isLocalFileChanged()) {
      await this.upload();
      return true;
    } else {
      return false;
    }
  }

  /** The ranges of the server version that differ from the file on disk, with their new contents.
   * Lets a sync download only what changed, and write it with `applyChanges()`.
   * @returns null, if the protocol or the server can't tell, so that the caller downloads the whole file */
  protected async downloadChangedRanges(): Promise<ChangedRange[] | null> {
    return null;
  }

  /** Makes `bytes` the new contents on the server, but sends only the ranges that differ from the server version.
   * @param bytes The file on disk
   * @returns The server's ID for the new contents, e.g. the JMAP blob ID.
   *   null, if the protocol or the server can't, so that the caller uploads the whole file */
  protected async uploadChangedRanges(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
    return null;
  }

  /** The SHA-256 of each range of the file on disk, read range by range.
   * null for a range that is not completely on disk. */
  protected async digestsOnDisk(ranges: ByteRange[]): Promise<(string | null)[]> {
    let file = await appGlobal.remoteApp.fs.open(this.filepathLocal, "r");
    try {
      let digests: (string | null)[] = [];
      for (let range of ranges) {
        let { bytesRead, buffer } = await file.read(new Uint8Array(range.length), 0, range.length, range.offset);
        digests.push(bytesRead == range.length ? await digestSHA256(buffer) : null);
      }
      return digests;
    } finally {
      await file.close();
    }
  }

  /** Writes the changes into the file on disk and into `contents`, without reading the rest of the file.
   * `contents`, if loaded, must be the same as the file on disk.
   * Then sets the modification time of the file on disk to that of the server.
   * @param changes In order, not overlapping. Everything after the end of the file on disk must be in them.
   * @param size Of the new contents. Cuts the file there.
   * @returns the stat of the file on disk */
  protected async applyChanges(changes: ChangedRange[], size: number) {
    let oldSize = (await appGlobal.remoteApp.statFile(this.filepathLocal)).size;
    let end = 0;
    for (let change of changes) {
      assert(change.offset >= end && change.offset <= Math.max(end, oldSize) && change.offset + change.bytes.length <= size,
        `${this.name}: The changes don't fit the file`); // Never write outside the file, nor leave a hole
      end = change.offset + change.bytes.length;
    }
    assert(size <= Math.max(end, oldSize), `${this.name}: The changes don't fit the file`);

    let file = await appGlobal.remoteApp.fs.open(this.filepathLocal, "r+");
    try {
      for (let change of changes) {
        await file.write(change.bytes, 0, change.bytes.length, change.offset);
      }
      await file.truncate(size);
    } finally {
      await file.close();
    }
    await appGlobal.remoteApp.fs.utimes(this.filepathLocal, new Date(), this.lastModOnServer);
    let stat = await appGlobal.remoteApp.statFile(this.filepathLocal);
    assert(stat.size == size, `${this.name}: The file on disk has the wrong size after the update`);

    if (this.contents) {
      let parts: BlobPart[] = [];
      let unchangedStart = 0;
      for (let change of changes) {
        parts.push(this.contents.slice(unchangedStart, change.offset), change.bytes);
        unchangedStart = change.offset + change.bytes.length;
      }
      parts.push(this.contents.slice(unchangedStart, size));
      this.clearURL();
      this.contents = new globalThis.File(parts, this.name, { type: this.mimetype });
    }
    return stat;
  }

  /**
   * stat()s the locally cached file, whether it has been changed.
   * If so, writes the `lastMod` to that of the local file.
   * @returns Has changed: Local file is newer than the server file.
   */
  async isLocalFileChanged(): Promise<boolean> {
    let stat = await appGlobal.remoteApp.statFile(this.filepathLocal);
    this.size = stat.size;
    if (this.lastMod.getTime() != stat.lastMod.getTime()) {
      this.lastMod = stat.lastMod;
    }
    return this.lastModOnServer &&
      this.lastMod.getTime() > this.lastModOnServer.getTime();
  }

  /** Reads the local cached file from disk into `this.contents`.
   * If fail, will return without touching `this.contents`, e.g. leaving it empty. */
  protected async readLocalFile(): Promise<void> {
    if (!this.filepathLocal) {
      return;
    }
    return await this.readFileRunOnce.runOnce(async () => {
      let array: Uint8Array;
      try {
        array = await appGlobal.remoteApp.readFile(this.filepathLocal);
      } catch (ex) {
        console.error(ex); // e.g. file was deleted
        return;
      }
      if (!array.length) {
        return;
      }
      this.contents = new globalThis.File([array], this.name, { type: this.mimetype });
    });
  }

  protected async saveAsLocalFile() {
    assert(this.contents, "Need contents");
    this.filepathLocal ??= await this.getLocalFilePath();
    let contents = new Uint8Array(await this.contents.arrayBuffer());
    await appGlobal.remoteApp.writeFile(this.filepathLocal, 0o600, contents);
    await this.saveLocally(); // file path as marker that we have the file on disk
    // TODO Watch local file for changes, in case user edited, and then trigger upload
  }

  async getURL(): Promise<URLString | null> {
    if (this.url) {
      return this.url;
    }
    return await this.getURLRunOnce.runOnce(async () => {
      if (this.url) {
        return this.url;
      }
      await this.download();
      if (!this.contents) {
        return null;
      }
      this.url = URL.createObjectURL(this.contents); // blob: URL
      File.urlFinalizer.register(this, this.url, this);
      return this.url;
    });
  }

  /** Release the cached blob: URL, if any.
   * Call when dropping the file or replacing `this.contents`. */
  clearURL() {
    if (this.url?.startsWith("blob:")) {
      URL.revokeObjectURL(this.url);
      File.urlFinalizer.unregister(this);
    }
    this.url = null;
  }

  async saveLocally() {
    await this.account.storage?.saveFile(this);
  }

  async deleteLocalCache() {
    this.clearURL();
    this.contents = null;
    this.executable = undefined;
    let filepathLocal = this.filepathLocal;
    this.filepathLocal = null; // the "on disk" marker, @see saveAsLocalFile()
    if (filepathLocal) {
      await appGlobal.remoteApp.deleteFile(filepathLocal);
    }
  }

  async deleteLocally() {
    await this.deleteLocalCache();
    this.parent?.files.remove(this);
    await this.account.storage?.deleteFile(this);
  }

  /** Imports the browser `File` with its content
   * and meta-data into this object.
   * Call this on a new object. */
  fromBrowserFile(fileBlob: globalThis.File) {
    this.name = fileBlob.name;
    this.contents = fileBlob;
    this.mimetype = fileBlob.type;
    this.size = fileBlob.size;
    this.lastMod = new Date(fileBlob.lastModified);
  }

  /** Open the native desktop app with this file */
  async openOSApp() {
    if (!this.contents) {
      await this.download();
    }
    if (this.executable === undefined) { // `download()` is per protocol, so it may not have checked
      await this.checkExecutable();
    }
    if (this.executable) {
      throw new UserError(executableMessage(this.executable));
    }
    console.log("open", this.filepathLocal);
    await openOSAppForFile(this.filepathLocal);
  }
  /** Call this whenever we got the contents */
  async checkExecutable(): Promise<void> {
    if (!this.contents) {
      // The download gave us no contents, so read the file. Never open one that we could not check.
      await this.readLocalFile();
    }
    this.executable = await checkExecutableFile(this.name, this.mimetype, this.filepathLocal, this.contents);
  }
  /** The `json` column of the DB row, for properties without a column of their own */
  toExtraJSON(): any {
    let json: any = {};
    json.executable = this.executable;
    return json;
  }
  fromExtraJSON(json: any) {
    this.executable = json?.executable === undefined
      ? undefined
      : sanitize.enum(json.executable, Object.values(ExecutableKind), null);
  }

  async availableOnlineEditors(): Promise<Collection<WebAppListed>> {
    return new ArrayColl();
  }

  async preferredOnlineEditor(): Promise<WebAppListed | null> {
    let editors = await this.availableOnlineEditors();
    // TODO read preference (and set it in <FileRightPane>)
    return editors.first; // may be null
  }

  /** Only from the sanitized names of the file and its folders, never from `path`, which is the server's */
  protected async getLocalFilePath(): Promise<string> {
    filesDir ??= await getFilesDir();
    let accountDir = `${filesDir}/files/cloud/${this.account.id}`;
    let folders = "";
    for (let dir = this.parent; dir.parent; dir = dir.parent) { // without the root folder of the account
      folders = "/" + sanitize.filename(dir.name) + folders;
    }
    let fullDir = accountDir + folders;
    let filePath = `${fullDir}/${sanitize.filename(this.name)}`;
    await File.assertInFolder(filePath, accountDir); // The names come from the server
    await appGlobal.remoteApp.fs.mkdir(fullDir, { recursive: true, mode: 0o700 });
    return filePath;
  }
}

let filesDir: string = null;
