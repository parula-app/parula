import type { TGooglePage } from "../../Google/TGoogleGeneric";

/** <https://developers.google.com/workspace/drive/api/reference/rest/v3/files#File>
 * Only the fields that we ask for, see `kFileFields` */
export interface TDriveFile {
  id: string;
  name: string;
  mimeType: string;
  /** Since 2020, at most one. None for the root folder, and for files shared with us, whose folder we may not see. */
  parents?: string[];
  /** int64, as string. Not for Google Docs, folders and shortcuts. */
  size?: string;
  modifiedTime?: string;
  /** Hex. Only for binary files, not for Google Docs. */
  md5Checksum?: string;
  /** Changes with every new version of the contents. Only for binary files. */
  headRevisionId?: string;
  trashed?: boolean;
  /** The shared drive that holds the file. Not in My Drive. */
  driveId?: string;
  ownedByMe?: boolean;
  owners?: TDriveUser[];
  sharingUser?: TDriveUser;
  capabilities?: TDriveFileCapabilities;
  /** Google Docs: MIME type -> URL of the export in that format */
  exportLinks?: Record<string, string>;
}

export interface TDriveFileCapabilities {
  canEdit?: boolean;
  canRename?: boolean;
  canTrash?: boolean;
  canAddChildren?: boolean;
  canDownload?: boolean;
}

export interface TDriveUser {
  displayName?: string;
  emailAddress?: string;
}

/** <https://developers.google.com/workspace/drive/api/reference/rest/v3/drives#Drive> */
export interface TDrive {
  id: string;
  name: string;
}

/** <https://developers.google.com/workspace/drive/api/reference/rest/v3/changes#Change> */
export interface TDriveChange {
  changeType: "file" | "drive" | string;
  /** We lost access to the file or drive, or it was deleted for good. Trashed files have `file.trashed` instead. */
  removed?: boolean;
  fileId?: string;
  file?: TDriveFile;
  driveId?: string;
  drive?: TDrive;
}

/** <https://developers.google.com/workspace/drive/api/reference/rest/v3/changes/list> */
export interface TDriveChangeList extends TGooglePage {
  changes: TDriveChange[];
  /** Only on the last page. The token for the next `changes.list`. */
  newStartPageToken?: string;
}

/** The fields of `TDriveFile` that we ask for */
export const kFileFields = "id,name,mimeType,parents,size,modifiedTime,md5Checksum,headRevisionId,trashed,driveId,ownedByMe,owners(displayName,emailAddress),sharingUser(displayName,emailAddress),capabilities(canEdit,canRename,canTrash,canAddChildren,canDownload)";

export const kFolderMimeType = "application/vnd.google-apps.folder";
export const kShortcutMimeType = "application/vnd.google-apps.shortcut";
