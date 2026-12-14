import type { FileOrDirectory } from "./FileOrDirectory";

/** A user or group on the server of a Files account, with whom we can share files and folders.
 * @see `FileSharingAccount.searchSharees()` */
export class Sharee {
  /** The server's ID of the user or group. Opaque, only for requests to the server. */
  id: string;
  /** Display name */
  name: string;
  isGroup = false;
  /** Tells apart people with the same name, e.g. the email address. May be "". */
  detail = "";
}

/** A file or folder that we shared with a user or group on the server.
 * @see `FileSharingAccount.addShare()` */
export class Share {
  /** The server's ID of the share. Opaque, only for requests to the server. */
  id: string;
  item: FileOrDirectory;
  sharee: Sharee;
  /** The sharee may change, add and delete files. Else, only read them. */
  canEdit = false;
}
