import type { FileSharingAccount } from "./FileSharingAccount";
import type { Directory } from "./Directory";
import type { Sharee } from "./Share";

/** A folder or file that another user shared with us, on the server of `account`. @see `FileSharingAccount.listSharedWithMe()`
 * All values come from the server. */
export class ReceivedShare {
  readonly account: FileSharingAccount;
  /** The server's ID of the share. Only for requests to the server and as key. */
  id: string;
  /** The server's path of the shared folder or file among our files, verbatim: only for requests to the server and as lookup key, never for a local path */
  path: string;
  /** For display. Through `sanitize.filename()`. */
  name: string;
  /** Who shared it with us. For display. */
  ownerName: string;
  /** The person who shared it with us, or the group, if they shared it with a group that we are in. null, if not known. */
  from: Sharee | null = null;
  isFolder: boolean;
  /** We may change, add and delete files in it. false, if not sure. */
  canEdit = false;
  /** When something in it changed last, as the server says. null, if not known. */
  lastMod: Date | null = null;

  constructor(account: FileSharingAccount) {
    this.account = account;
  }

  /** @returns the shared folder, from the listings of the folders above it. null, if not found. */
  async folder(): Promise<Directory | null> {
    let path = this.path.endsWith("/") ? this.path : this.path + "/";
    if (this.account.rootDirs.isEmpty) {
      await this.account.sync();
    }
    let dir = this.account.rootDirs.find(root => path.startsWith(root.path));
    while (dir && dir.path != path) {
      // Only deeper, also if the server lists a folder in itself
      let find = () => dir.subDirs.find(subDir => subDir.path.length > dir.path.length && path.startsWith(subDir.path));
      if (!find()) {
        await dir.listContents();
      }
      dir = find();
    }
    return dir ?? null;
  }
}
