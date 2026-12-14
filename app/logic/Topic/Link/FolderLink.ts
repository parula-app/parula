import { FileLink } from "./FileLink";
import { TopicLinkType } from "./TopicLink";
import { Directory } from "../../Files/Directory";
import { myHarddrive } from "../../Files/Harddrive/HarddriveAccount";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { ArrayColl } from "svelte-collections";

/** A `file:` URL of a folder on the harddrive, or the URL of the folder on the server. Both end with `/`. */
export class FolderLink extends FileLink {
  readonly type = TopicLinkType.Folder;
  static readonly targetClass = Directory;
  declare target: Directory | null;

  isInSection(type: TopicLinkType): boolean {
    return type == TopicLinkType.File || super.isInSection(type);
  }

  /** A copy of the folder `<name>/`, with its files and sub-folders */
  async saveContent(dir: Directory, name: string): Promise<void> {
    let folder = this.target ?? await this.findTarget();
    if (folder instanceof Directory) {
      await copyFolder(folder, await dir.createSubDirectory(name), 10);
    }
  }

  protected isValidTargetID(targetID: string): boolean {
    return targetID.endsWith("/") && FileLink.isValidURL(targetID);
  }

  /** @param path of a folder that exists on this computer, ending with `/` */
  protected newLocalTarget(path: string): Directory {
    let dir = myHarddrive.newDirectory(path.split("/").at(-2));
    dir.path = dir.filepathLocal = path;
    dir.lastMod = this.date ?? dir.lastMod;
    return dir;
  }
}

/** Copies the files and sub-folders of `folder` into `target`, with names that `sanitize.filename()` allows, without hidden ones.
 * On the same Files account, the server copies the files. Else, they are downloaded and uploaded.
 * @param depth How many levels of sub-folders, against loops */
async function copyFolder(folder: Directory, target: Directory, depth: number) {
  let safeName = (name: string) => name.startsWith(".") ? null : sanitize.filename(name, null);
  await folder.listContents();
  let sameName = folder.files.contents.filter(file => safeName(file.name) == file.name);
  if (sameName.length) {
    await target.copyFilesHere(new ArrayColl(sameName));
  }
  for (let file of folder.files.contents.filter(file => !sameName.includes(file) && safeName(file.name))) {
    await file.download();
    let copy = target.newFile(safeName(file.name));
    copy.contents = file.contents;
    await target.addFile(copy);
  }
  for (let subDir of depth > 0 ? folder.subDirs.contents : []) {
    if (safeName(subDir.name)) {
      await copyFolder(subDir, await target.createSubDirectory(safeName(subDir.name)), depth - 1);
    }
  }
}
