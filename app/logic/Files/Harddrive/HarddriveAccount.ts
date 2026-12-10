import { FileSharingAccount } from "../FileSharingAccount";
import { HarddriveDirectory } from "./HarddriveDirectory";
import type { HarddriveFile } from "./HarddriveFile";
import type { ArrayColl } from "svelte-collections";
import { appGlobal } from "../../app";
import { RunOnce } from "../../util/flow/RunOnce";
import { UserError } from "../../util/util";
import { gt } from "../../../l10n/l10n";

export class HarddriveAccount extends FileSharingAccount {
  readonly protocol: string = "harddrive";
  name = gt`My computer *=> My local harddrives`;
  declare readonly rootDirs: ArrayColl<HarddriveDirectory>;
  protected readonly initRunOnce = new RunOnce<void>();

  get isLoggedIn(): boolean {
    return true;
  }

  newDirectory(name: string): HarddriveDirectory {
    return super.newDirectory(name, new HarddriveDirectory()) as HarddriveDirectory;
  }

  async sync() {
    if (this.rootDirs.isEmpty) {
      await this.initRunOnce.runOnce(() => this.init());
    }
  }

  async init() {
    let platform = await appGlobal.remoteApp.platform();
    const isWindows = platform == "win32";
    const isMac = platform == "darwin";
    const isUnix = platform == "linux" || platform == "sunos" || platform?.includes("bsd");
    const isDesktop = isWindows || isMac || isUnix;

    if (isDesktop) {
      if (isUnix || isMac) {
        this.addRootDir(gt`Root *=> Highest level of the file system on the Linux computer`, "/");
      }
      await this.addSpecialDir(gt`Home folder *=> The user's personal folder on the computer, not a start page`, "home");
      await this.addSpecialDir(gt`Documents *=> Directory where the user document files are`, "documents");
      await this.addSpecialDir(gt`Downloads *=> Directory where the download files are`, "downloads");
      await this.addSpecialDir(gt`Pictures`, "pictures");
      if (isWindows) {
        await this.addSpecialDir(gt`Recent *=> Recently opened files`, "recent");
        await this.addDriveLetters();
      }
      if (isMac) {
        await this.addDrivesDir(["/Volumes/"]);
      }
      if (isUnix) {
        // udisks mounts USB sticks etc. at `/media/<user>/` (Debian, Ubuntu) or `/run/media/<user>/` (Fedora, Arch)
        let user = (await appGlobal.remoteApp.directory("home")).split("/").pop();
        await this.addDrivesDir([`/media/${user}/`, `/run/media/${user}/`]);
      }
    }
  }

  protected addRootDir(label: string, path: string) {
    let dir = this.newDirectory(label);
    dir.path = dir.filepathLocal = path.endsWith("/") ? path : path + "/";
    this.rootDirs.add(dir);
  }

  /** The first of `paths` that exists, as the folder with the mounted drives */
  protected async addDrivesDir(paths: string[]) {
    for (let path of paths) {
      if (await this.exists(path)) {
        this.addRootDir(gt`Drives *=> Folder with the USB sticks, external disks and other drives`, path);
        return;
      }
    }
  }

  /** Windows: The drives `C:` to `Z:` that exist */
  protected async addDriveLetters() {
    let letters = [..."CDEFGHIJKLMNOPQRSTUVWXYZ"];
    let results = await Promise.allSettled(letters.map(letter => appGlobal.remoteApp.fs.access(letter + ":/")));
    for (let [i, result] of results.entries()) {
      if (result.status == "fulfilled") {
        this.addRootDir(letters[i] + ":", letters[i] + ":/");
      }
    }
  }

  protected async addSpecialDir(label: string, dirname: string) {
    try {
      let path = await appGlobal.remoteApp.directory(dirname);
      if (this.rootDirs.find(dir => dir.path == path + "/")) {
        return;
      }
      let entries = await appGlobal.remoteApp.listDirectoryContents(path, false, false);
      if (!entries?.length) {
        return;
      }
      this.addRootDir(label, path);
    } catch (ex) {
      this.errorCallback(ex);
    }
  }

  /** The file or folder at the absolute `path` on this computer, also outside of `rootDirs`,
   * from the root folder that it's in, or from the root of the disk.
   * @see `HarddriveDirectory.getFileOrDirectory()` */
  async getFileOrDirectory(path: string, create = false): Promise<HarddriveFile | HarddriveDirectory | null> {
    let root = this.rootDirs.contents.filter(dir => path.startsWith(dir.path)).sort((a, b) => b.path.length - a.path.length)[0];
    if (!root) {
      root = this.newDirectory("/");
      root.path = root.filepathLocal = path.startsWith("/") ? "/" : path.substring(0, 3); // `C:\` on Windows
    }
    return await root.getFileOrDirectory(path.substring(root.path.length).replaceAll("\\", "/"), create);
  }

  async exists(path: string): Promise<boolean> {
    try {
      await appGlobal.remoteApp.fs.access(path);
      return true;
    } catch (ex) {
      if (ex.code == "ENOENT") {
        return false;
      }
      throw ex;
    }
  }

  /** @throws if there is already a file or directory at `path` */
  async checkFree(path: string) {
    if (await this.exists(path)) {
      throw new UserError(gt`${path} already exists`);
    }
  }
}

export const myHarddrive = new HarddriveAccount();
