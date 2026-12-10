import { File } from "../File";
import type { HarddriveDirectory } from "./HarddriveDirectory";
import { appGlobal } from "../../app";
import { gt } from "../../../l10n/l10n";

export class HarddriveFile extends File {
  declare parent: HarddriveDirectory;

  async download() {
    if (this.contents) {
      return;
    }
    await this.downloadRunOnce.runOnce(async () => {
      if (this.contents) {
        return;
      }
      let bytes = await appGlobal.remoteApp.readFile(this.path);
      this.contents = new Blob([bytes], { type: this.mimetype });
    });
  }

  /** The file on disk is the file itself, not a cache */
  async deleteLocalCache() {
    this.clearURL();
    this.contents = null;
    this.executable = undefined;
  }

  async deleteOnServer() {
    await appGlobal.remoteApp.deleteFile(this.path);
  }

  async saveOnServer() {
    if (!this.contents) {
      return;
    }
    let contents = new Uint8Array(await this.contents.arrayBuffer());
    await appGlobal.remoteApp.fs.writeFile(this.path, contents, { mode: 0o600 });
  }

  async saveContents(contents: Blob, lastMod = new Date()) {
    this.clearURL();
    this.contents = contents;
    await appGlobal.remoteApp.fs.writeFile(this.path, new Uint8Array(await contents.arrayBuffer()), { mode: 0o600 });
    await appGlobal.remoteApp.fs.utimes(this.path, new Date(), lastMod); // access time, last mod
    this.size = contents.size;
    this.lastMod = lastMod;
  }

  async renameOnServer(newName: string) {
    await this.parent.renameChild(this, newName);
  }

  /** Moves the file on disk, and changes its path. Never overwrites. */
  async move(path: string) {
    await this.parent.account.checkFree(path);
    try {
      await appGlobal.remoteApp.fs.rename(this.path, path);
    } catch (ex) {
      if (ex.code == "EXDEV") { // to another drive
        await this.copy(path);
        await appGlobal.remoteApp.fs.rm(this.path);
      } else {
        throw ex;
      }
    }
    this.setPath(path);
  }

  /** Copies the file on disk. Never overwrites. */
  async copy(path: string) {
    await this.parent.account.checkFree(path);
    await appGlobal.remoteApp.fs.cp(this.path, path, {
      errorOnExist: true,
      force: false,
      preserveTimestamps: true,
    });
  }

  setPath(path: string) {
    this.path = this.filepathLocal = path;
  }

  get disableShareURL(): false | string {
    return gt`Files on your computer have no web address`;
  }
}
