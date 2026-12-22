import { File } from "../File";
import type { WebDAVDirectory } from "./WebDAVDirectory";
import { appGlobal } from "../../app";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { Buffer } from "buffer";
import type { URLString } from "../../util/util";
import type { FileStat } from "webdav";

export class WebDAVFile extends File {
  declare parent: WebDAVDirectory;
  /** URL of the file on the WebDAV server.
   * Can HTTP GET, but only with auth headers, not loadable from the frontend. */
  serverURL: URLString | null = null;

  get account() {
    return this.parent?.account;
  }

  get etag(): string | null {
    return this.syncState as string;
  }
  set etag(val: string | null) {
    this.syncState = val;
  }

  fromDAV(stat: FileStat) {
    this.path = sanitize.nonemptystring(stat.filename);
    this.setFileName(sanitize.filename(stat.basename));
    this.mimetype = sanitize.nonemptystring(stat.mime, this.mimetype ?? "");
    let size = sanitize.integer(stat.size, 0)
    let etag = sanitize.nonemptystring(stat.etag, null);
    let lastMod = sanitize.date(stat.lastmod, new Date());
    if (this.lastModOnServer?.getTime() == this.lastMod.getTime() &&
        (this.size != size || this.etag != etag ||
         this.lastModOnServer?.getTime() != lastMod.getTime())) {
      this.deleteLocalCache()
        .catch(this.account.errorCallback);
    }
    this.size = size;
    this.etag = etag;
    if (this.lastMod.getTime() != lastMod.getTime()) {
      this.lastMod = lastMod;
    }
    if (this.lastModOnServer?.getTime() != this.lastMod.getTime()) {
      this.lastModOnServer = new Date(this.lastMod); // Make copy, not same object
    }
    this.serverURL = sanitize.url(new URL(this.path, this.account.url).href, null);
  }

  async download() {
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
      await this.account.login(false);
      let buffer = await this.account.client.getFileContents(this.path, { format: "binary" }) as ArrayBuffer;
      let blob = new Blob([buffer], this.mimetype ? { type: this.mimetype } : undefined);
      await this.saveContentsLocally(blob);
      await appGlobal.remoteApp.fs.utimes(this.filepathLocal, new Date(), this.lastModOnServer);
    });
  }

  async upload(): Promise<void> {
    await this.readLocalFile();
    await this.saveContentsOnServer(this.contents);
  }

  async saveContents(contents: Blob, lastMod?: Date) {
    await this.saveContentsLocally(contents);
    await this.saveContentsOnServer(contents, lastMod);
  }

  async saveContentsLocally(contents: Blob) {
    this.clearURL();
    this.contents = contents;
    await this.saveAsLocalFile();
  }

  /** @param lastMod Honored by ownCloud, Nextcloud, openCloud, SabreDAV. Other servers take the time of the upload. */
  async saveContentsOnServer(contents: Blob, lastMod?: Date) {
    await this.account.login(false);
    let bytes = Buffer.from(await contents.arrayBuffer()); // Buffer needed for JPC
    let headers: Record<string, string> = {};
    if (this.etag) {
      headers["If-Match"] = `"${this.etag}"`; // The `webdav` library removes the quotes from the ETag
    }
    if (lastMod) {
      headers["X-OC-MTime"] = Math.floor(lastMod.getTime() / 1000).toString();
    }
    await this.account.client.putFileContents(this.path, bytes, {
      overwrite: true,
      headers,
    });
    await this.stat();
    await this.saveLocally(); // Our next start needs the new ETag, else it takes our own upload for a change by somebody else
  }

  /** Refresh metadata for this file from the server.
   * WebDAV: PROPFIND on the single file. */
  async stat() {
    await this.account.login(false);
    let stat = await this.account.client.stat(this.path) as FileStat;
    this.fromDAV(stat);
  }

  /** Save lastMod changes to the server.
   * Size and mimetype are server-computed, so we don't send them. */
  async saveOnServer() {
    let lastModChanged = this.lastModOnServer &&
      this.lastMod.getTime() != this.lastModOnServer.getTime();
    if (!lastModChanged) {
      return;
    }
    await this.account.login(false);
    try {
      // PROPPATCH on D:getlastmodified. Honored by SabreDAV, Nextcloud,
      // ownCloud, openCloud. Plain WebDAV treats it as protected and 403s.
      let xml = `<?xml version="1.0" encoding="utf-8"?>\n` +
        `<D:propertyupdate xmlns:D="DAV:"><D:set><D:prop>` +
        `<D:getlastmodified>${this.lastMod.toUTCString()}</D:getlastmodified>` +
        `</D:prop></D:set></D:propertyupdate>`;
      await this.account.client.customRequest(this.path, {
        method: "PROPPATCH",
        headers: { "Content-Type": "application/xml; charset=utf-8" },
        data: xml,
      });
    } catch (ex) {
      if (ex.message?.includes("403")) { // TODO test
        console.log(ex);
      } else {
        throw ex;
      }
    }
    this.lastModOnServer = this.lastMod;
  }

  async renameOnServer(newName: string) {
    let renamedPath = this.parent.childPath(newName);
    await this.account.login(false);
    await this.account.client.moveFile(this.path, renamedPath, { overwrite: false });
    this.setPath(renamedPath);
    await this.parent.listContents();
    await this.moveLocalFile();
  }

  /** After a rename or move on the server, of the file or of a folder above it, moves our copy on disk to the same place */
  async moveLocalFile() {
    if (!this.filepathLocal) {
      return;
    }
    let path = await this.getLocalFilePath();
    if (path == this.filepathLocal) {
      return;
    }
    try {
      await appGlobal.remoteApp.fs.stat(path);
      return; // Taken by the copy of another file, so ours stays where it is
    } catch (ex) {
      if (ex.code != "ENOENT") {
        throw ex;
      }
    }
    await appGlobal.remoteApp.fs.rename(this.filepathLocal, path);
    await this.unwatchLocalFile();
    this.filepathLocal = path;
    await this.saveLocally();
    await this.watchLocalFile();
  }

  setPath(path: string) {
    this.path = path;
    this.serverURL = sanitize.url(new URL(this.path, this.account.url).href, null);
  }

  async deleteOnServer() {
    await this.account.login(false);
    await this.account.client.deleteFile(this.path);
  }

  /** Convert a full WebDAV server-relative path
   *   /remote.php/dav/files/<user>/Documents/foo.docx
   * to a path rooted at the user root
   *   /Documents/foo.docx
   * Uses the account URL as the base — `this.url` is the file's blob: URL
   * and is unset until `getURL()` runs. */
  userRelativePath(webdavPath: string): string {
    let prefix = new URL(this.account.url).pathname;
    if (!prefix.endsWith("/")) {
      prefix += "/";
    }
    if (webdavPath.startsWith(prefix)) {
      return "/" + webdavPath.slice(prefix.length);
    }
    return webdavPath;
  }
}
