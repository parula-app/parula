import { FileLink } from "./FileLink";
import { TopicLinkType } from "./TopicLink";
import { Directory } from "../../Files/Directory";
import { myHarddrive } from "../../Files/Harddrive/HarddriveAccount";

/** A `file:` URL of a folder on the harddrive, or the URL of the folder on the server. Both end with `/`. */
export class FolderLink extends FileLink {
  readonly type = TopicLinkType.Folder;
  static readonly targetClass = Directory;
  declare target: Directory | null;

  isInSection(type: TopicLinkType): boolean {
    return type == TopicLinkType.File || super.isInSection(type);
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
