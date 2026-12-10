import { TopicLink, TopicLinkType } from "./TopicLink";
import { File } from "../../Files/File";
import type { Directory } from "../../Files/Directory";
import { HarddriveFile } from "../../Files/Harddrive/HarddriveFile";
import { HarddriveDirectory } from "../../Files/Harddrive/HarddriveDirectory";
import { appGlobal } from "../../app";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";

/** A `file:` URL on the harddrive, or the URL of the file on the server */
export class FileLink extends TopicLink {
  readonly type: TopicLinkType = TopicLinkType.File;
  static readonly targetClass: Function = File;
  protected readonly idProperty = "@id";
  protected readonly dateProperty = "dateModified";
  /** A `Directory` for `FolderLink` */
  declare target: File | Directory | null;

  setTarget(file: File | Directory) {
    super.setTarget(file);
    let url = file.account?.url;
    this.targetID = file instanceof HarddriveFile || file instanceof HarddriveDirectory ? "file://" + encodeURI(file.filepathLocal ?? file.path)
      : url ? (url.endsWith("/") ? url : url + "/") + (file.path.startsWith("/") ? file.path.substring(1) : file.path)
      : null;
    this.name = file.name;
    this.date = file.lastMod;
  }

  /** Not ending with `/`, which is a folder @see `FolderLink` */
  protected isValidTargetID(targetID: string): boolean {
    return !targetID.endsWith("/") && FileLink.isValidURL(targetID);
  }

  /** A `file:` URL with an absolute path on this computer, without `..`, and not on the network like `\\server\share` on Windows.
   * Or an http(s) URL. */
  protected static isValidURL(targetID: string): boolean {
    if (!targetID.startsWith("file://")) {
      return !!sanitize.url(targetID, null) && !!URL.parse(targetID);
    }
    let path: string;
    try {
      path = decodeURI(targetID.substring("file://".length));
    } catch (ex) { // malformed % escapes
      return false;
    }
    let isAbsolute = path.startsWith("/") && path[1] != "/" && path[1] != "\\" || path[1] == ":" && (path[2] == "/" || path[2] == "\\");
    return isAbsolute &&
      !path.replaceAll("\\", "/").split("/").includes("..") &&
      !Array.from(path).some(char => char < " " || char == "\x7F");
  }

  /** The file itself. The extension only with letters and digits, else `bin`. */
  protected async content() {
    let file = this.target ?? await this.findTarget();
    if (!(file instanceof File)) {
      return null;
    }
    await file.download();
    let extension = file.ext?.toLowerCase() ?? "";
    let isSafe = extension.length <= 10 && Array.from(extension).every(char => char >= "a" && char <= "z" || char >= "0" && char <= "9");
    return { contents: file.contents, extension: isSafe && extension || "bin" };
  }

  async findTarget(): Promise<File | Directory | null> {
    if (this.targetID.startsWith("file://")) {
      let path = decodeURI(this.targetID.substring("file://".length));
      try {
        await appGlobal.remoteApp.fs.access(path);
      } catch (ex) {
        return this.target = null;
      }
      return this.target = this.newLocalTarget(path);
    }
    for (let account of appGlobal.fileSharingAccounts) {
      let url = account.url?.endsWith("/") ? account.url : account.url + "/";
      if (account.url && this.targetID.startsWith(url)) {
        let path = this.targetID.substring(url.length);
        let file = findFileOrFolder(account.rootDirs.contents, path) ?? findFileOrFolder(account.rootDirs.contents, "/" + path);
        if (file) {
          return this.target = file;
        }
      }
    }
    return this.target = null;
  }

  /** @param path of a file that exists on this computer */
  protected newLocalTarget(path: string): File | Directory {
    let file = new HarddriveFile();
    file.setFileName(path.substring(path.lastIndexOf("/") + 1));
    file.path = file.filepathLocal = path;
    file.lastMod = this.date ?? file.lastMod;
    return file;
  }
}

/** Only in the directories that we already listed. The path of a folder ends with `/`, that of a file doesn't. */
function findFileOrFolder(dirs: Directory[], path: string): File | Directory | null {
  for (let dir of dirs) {
    let found = dir.path == path ? dir : dir.files.find(file => file.path == path) ?? findFileOrFolder(dir.subDirs.contents, path);
    if (found) {
      return found;
    }
  }
  return null;
}
