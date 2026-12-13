import { FileSharingAccount } from "../FileSharingAccount";
import { GoogleDriveDirectory } from "./GoogleDriveDirectory";
import { GoogleDriveFile } from "./GoogleDriveFile";
import { ReceivedShare } from "../ReceivedShare";
import { Sharee } from "../Share";
import { type Account, AuthMethod } from "../../Abstract/Account";
import { MailAccount } from "../../Mail/MailAccount";
import { setStorage } from "../Store/setStorage";
import { appGlobal } from "../../app";
import type { OAuth2 } from "../../Auth/OAuth2";
import { getOAuth2BuiltIn, getProvider } from "../../Auth/OAuth2Util";
import { Provider } from "../../Auth/OAuth2URLs";
import { GoogleAPI } from "./GoogleAPI";
import { kFileFields, kFolderMimeType, kShortcutMimeType, type TDrive, type TDriveChange, type TDriveChangeList, type TDriveFile } from "./TGoogleDrive";
import { ensureLicensed, isLicensed, licenseObservers } from "../../util/LicenseClient";
import { logErrorToServer } from "../../util/error";
import { Lock } from "../../util/flow/Lock";
import { LoopGuard } from "../../util/flow/LoopGuard";
import { RunOnce } from "../../util/flow/RunOnce";
import { isTransientError } from "../../util/netUtil";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { UserError, assert, sleep, waitTime } from "../../util/util";
import { gt } from "../../../l10n/l10n";
import { Buffer } from "buffer";
import { ArrayColl } from "svelte-collections";

/** Files on Google Drive, with the Drive API v3 <https://developers.google.com/workspace/drive/api/reference/rest/v3>
 * The root folders are My Drive, Shared with me, and the shared drives.
 * Drive has no paths, and a folder can have several files with the same name,
 * so `path` is made of the IDs, e.g. `/<root ID>/<folder ID>/<file ID>`.
 * The algorithm for the files on disk is in `GoogleDriveSync.md`. */
export class GoogleDriveAccount extends FileSharingAccount {
  readonly protocol: string = "google-drive";
  declare readonly rootDirs: ArrayColl<GoogleDriveDirectory>;
  readonly google = new GoogleAPI(this);
  /** Where `changes.list` continues. null = We did not list yet. */
  changesPageToken: string | null = null;
  /** For up- and downloads, in bytes. Uploads need a multiple of 256 KiB. */
  chunkSize = 8 * 1024 * 1024;
  /** The uploads of new versions that did not finish, e.g. because the app quit, so that the next upload of the same version continues there.
   * File ID -> the upload session */
  readonly uploadSessions = new Map<string, UploadSession>();
  protected readonly loginRunOnce = new RunOnce<void>();
  protected readonly changesLock = new Lock();

  constructor() {
    super();
    this.url = "https://www.googleapis.com";
    this.authMethod = AuthMethod.OAuth2;
  }

  /** At the start: Adds Google Drive to the Google mail accounts, now and when the license changes */
  static async startup() {
    licenseObservers.push(() => GoogleDriveAccount.addToGoogleMailAccounts()
      .catch(logErrorToServer));
    await GoogleDriveAccount.addToGoogleMailAccounts();
  }

  /** Adds Google Drive to each Google mail account that has none, if the user has a license.
   * At the start, when the user adds a Google mail account, and when the license changes. */
  static async addToGoogleMailAccounts() {
    if (!await isLicensed()) {
      return;
    }
    for (let mail of appGlobal.emailAccounts.contents.filter(account => GoogleDriveAccount.isGoogleMail(account))) {
      if (!mail.dependentAccounts().find(account => account instanceof GoogleDriveAccount)) {
        let drive = new GoogleDriveAccount();
        setStorage(drive);
        drive.errorCallback = console.error;
        await drive.addToGoogleMailAccount(mail);
      }
    }
  }

  /** The user added Google Drive in the Files setup.
   * @throws UserError, if the user has no license, or no Google mail account with this address, or it has Google Drive already */
  async addForEmailAddress(emailAddress: string) {
    if (!await isLicensed()) {
      throw new UserError(gt`Google Drive needs a license`);
    }
    let mail = appGlobal.emailAccounts.find(account => GoogleDriveAccount.isGoogleMail(account) && account.emailAddress?.toLowerCase() == emailAddress.toLowerCase());
    if (!mail) {
      throw new UserError(gt`Please first set up ${emailAddress} as mail account. Google Drive uses its login.`);
    }
    if (mail.dependentAccounts().find(account => account instanceof GoogleDriveAccount)) {
      throw new UserError(gt`Google Drive of ${emailAddress} is already set up`);
    }
    await this.addToGoogleMailAccount(mail);
  }

  /** With the login of the mail account, which asks for Drive, too */
  protected async addToGoogleMailAccount(mail: MailAccount) {
    let { name, url } = this;
    this.initFromMainAccount(mail);
    this.name = name || mail.name;
    this.url = url; // the API server, not the mail server
    appGlobal.fileSharingAccounts.add(this);
    await this.save();
  }

  static isGoogleMail(account: Account): account is MailAccount {
    return account instanceof MailAccount && !account.isDependentAccount &&
      getProvider(account) == Provider.Google && account.authMethod == AuthMethod.OAuth2;
  }

  newDirectory(name: string, dir = new GoogleDriveDirectory()): GoogleDriveDirectory {
    return super.newDirectory(name, dir) as GoogleDriveDirectory;
  }

  get isLoggedIn(): boolean {
    return !!(this.mainAccount ?? this).oAuth2?.isLoggedIn;
  }

  /** Under a Gmail account, we use its login, which asks for Drive, too */
  async login(interactive: boolean) {
    await this.loginRunOnce.runOnce(async () => {
      await ensureLicensed(); // Not in generic `Account`, to keep license code in the proprietary parts
      await super.login(interactive); // under a Gmail account: logs it in
      if (this.isDependentAccount) {
        return;
      }
      if (!this.oAuth2) {
        this.oAuth2 = getOAuth2BuiltIn(this);
        assert(this.oAuth2, gt`Need OAuth2 configuration`);
        (this.oAuth2 as OAuth2).scope = "https://www.googleapis.com/auth/drive"; // Not the mails, calendars and contacts of the user
      }
      await this.oAuth2.login(interactive);
    });
  }

  needsLicense(): boolean {
    return true;
  }

  /** Also checks that the user logged in with the Google account that they entered,
   * so that this account never gets the login of another one. */
  async verifyLogin() {
    await this.login(true);
    let about = await this.google.call("get", `${this.url}/drive/v3/about`, { params: { fields: "user(emailAddress)" } });
    let emailAddress = sanitize.emailAddress(about.user?.emailAddress, null);
    if (emailAddress?.toLowerCase() != this.username?.toLowerCase()) {
      await this.oAuth2?.reset(); // not the login of the mail account
      throw new UserError(gt`You logged in as ${emailAddress ?? "?"}, but this account is for ${this.username}`);
    }
  }

  async sync() {
    await this.login(false);
    if (this.rootDirs.isEmpty) {
      await this.addRootDirs();
    }
    if (this.changesPageToken) {
      await this.fetchChanges();
      return;
    }
    let pageToken = await this.startPageToken(null); // Before the listing, so that we miss no change
    for (let dir of this.allDirectories()) {
      if (this.allDirectories().contains(dir)) { // not removed by an earlier listing
        await dir.listChildren();
      }
    }
    this.changesPageToken = pageToken;
    await this.save();
  }

  /** Applies the changes on the server to the folders that we know.
   * Drive has no push for desktop apps, so we call this at the start, when the user opens
   * a folder or presses Refresh, and after our own changes.
   * <https://developers.google.com/workspace/drive/api/guides/manage-changes> */
  async fetchChanges() {
    if (!this.changesPageToken) {
      return; // `sync()` lists first
    }
    let changedFiles = new Set<GoogleDriveFile>();
    let lock = await this.changesLock.lock();
    try {
      let drivesChanged = await this.applyChanges(null, changedFiles);
      for (let drive of this.rootDirs.contents.filter(dir => dir.driveID && dir.syncState)) {
        await this.applyChanges(drive, changedFiles);
      }
      if (drivesChanged) {
        await this.listSharedDrives();
      }
      await this.save();
    } finally {
      lock.release();
    }
    for (let file of changedFiles) {
      try {
        await file.syncLocalCopy();
      } catch (ex) {
        this.errorCallback(ex);
      }
    }
  }

  /** @param drive null: The changes of the user, in My Drive and Shared with me.
   *   Else: The changes in this shared drive, which has its own, with its own page token in `syncState`.
   * @param changedFiles Adds the files that changed
   * @returns A shared drive was added, removed or renamed */
  protected async applyChanges(drive: GoogleDriveDirectory | null, changedFiles: Set<GoogleDriveFile>): Promise<boolean> {
    let { items, lastPage } = await this.google.getAll<TDriveChange, TDriveChangeList>(`${this.url}/drive/v3/changes`, {
      pageToken: drive ? drive.syncState as string : this.changesPageToken,
      driveId: drive?.driveID,
      pageSize: 1000,
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
      includeRemoved: true,
      fields: `nextPageToken,newStartPageToken,changes(changeType,removed,fileId,file(${kFileFields}),driveId)`,
    }, "changes");
    let drivesChanged = false;
    for (let change of items) { // oldest first
      try {
        if (change.changeType == "drive") {
          drivesChanged = true;
        } else if (sanitize.boolean(change.removed, false) || sanitize.boolean(change.file?.trashed, false)) {
          await this.removedOnServer(sanitize.alphanumdash(change.fileId));
        } else {
          let node = await this.applyServerNode(change.file);
          if (node instanceof GoogleDriveFile) {
            changedFiles.add(node);
          }
        }
      } catch (ex) {
        this.dataError(ex);
      }
    }
    let pageToken = sanitize.nonemptystring(lastPage.newStartPageToken, null);
    if (pageToken && drive) {
      drive.syncState = pageToken;
      await drive.saveLocally();
    } else if (pageToken) {
      this.changesPageToken = pageToken;
    }
    return drivesChanged;
  }

  /** The page token for the changes from now on
   * @param driveID null: The changes of the user. Else: The changes of this shared drive. */
  protected async startPageToken(driveID: string | null): Promise<string> {
    let json = await this.google.call("get", `${this.url}/drive/v3/changes/startPageToken`, {
      params: { driveId: driveID, supportsAllDrives: true },
    });
    return sanitize.nonemptystring(json.startPageToken);
  }

  /** My Drive, Shared with me, and the shared drives */
  protected async addRootDirs() {
    let json = await this.google.call("get", `${this.url}/drive/v3/files/root`, { params: { fields: "id" } }) as TDriveFile;
    let myDrive = this.newDirectory(gt`My Drive`);
    myDrive.fileID = sanitize.alphanumdash(json.id);
    myDrive.path = `/${myDrive.fileID}/`;
    let sharedWithMe = this.newDirectory(gt`Shared with me`);
    sharedWithMe.path = kSharedWithMePath;
    for (let dir of [myDrive, sharedWithMe]) {
      this.rootDirs.add(dir);
      await dir.saveLocally();
    }
    await this.listSharedDrives();
  }

  get myDrive(): GoogleDriveDirectory {
    return this.rootDirs.find(dir => dir.fileID && !dir.driveID);
  }

  /** The folder of the files that others shared with us. They show up there, because we may not see their folders. */
  get sharedWithMe(): GoogleDriveDirectory {
    return this.rootDirs.find(dir => dir.path == kSharedWithMePath);
  }

  /** Each shared drive is a root folder. Only Google Workspace has them. */
  protected async listSharedDrives() {
    let { items } = await this.google.getAll<TDrive>(`${this.url}/drive/v3/drives`, {
      pageSize: 100,
      fields: "nextPageToken,drives(id,name)",
    }, "drives");
    let listed = new Set<string>();
    for (let json of items) {
      try {
        let driveID = sanitize.alphanumdash(json.id); // The root folder of a shared drive has the ID of the drive
        let dir = this.rootDirs.find(dir => dir.fileID == driveID);
        let isNew = !dir;
        if (isNew) {
          dir = this.newDirectory("");
          dir.fileID = driveID;
          dir.driveID = driveID;
          dir.path = `/${driveID}/`;
          dir.syncState = await this.startPageToken(driveID); // Each shared drive has its own changes
          this.rootDirs.add(dir);
        }
        dir.name = sanitize.filename(json.name, gt`Shared drive`);
        listed.add(driveID);
        await dir.saveLocally();
        if (isNew && this.changesPageToken) { // else `sync()` lists it
          await dir.listChildren();
        }
      } catch (ex) {
        this.dataError(ex);
      }
    }
    for (let dir of this.rootDirs.contents.filter(dir => dir.driveID && !listed.has(dir.driveID))) {
      await dir.removedOnServer(this.myDrive); // We left the shared drive, or it was deleted
    }
  }

  /** @returns the files and folders in `dir`, as the server has them */
  async fetchChildren(dir: GoogleDriveDirectory): Promise<TDriveFile[]> {
    let { items } = await this.google.getAll<TDriveFile>(`${this.url}/drive/v3/files`, {
      // The ID goes into the query, so it must not contain `'`
      q: (dir == this.sharedWithMe ? "sharedWithMe" : `'${sanitize.alphanumdash(dir.fileID)}' in parents`) + " and trashed = false",
      fields: `nextPageToken,files(${kFileFields})`,
      pageSize: 1000,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
      corpora: dir.driveID ? "drive" : undefined,
      driveId: dir.driveID ?? undefined,
    }, "files");
    return items;
  }

  /** Puts a file or folder from the server into our tree, or updates it there.
   * @param listedIn The folder whose listing has it, e.g. Shared with me, where its own folder is not visible for us
   * @returns null, if it is not in a folder that we know, or a type that we skip */
  async applyServerNode(json: TDriveFile, listedIn?: GoogleDriveDirectory): Promise<GoogleDriveFile | GoogleDriveDirectory | null> {
    let mimeType = sanitize.nonemptystring(json.mimeType, "application/octet-stream");
    if (mimeType == kShortcutMimeType) {
      return null; // TODO Show the target
    }
    let node = this.findNode(sanitize.alphanumdash(json.id));
    if (node && !node.parent) {
      return node; // Root folders keep our names
    }
    let parentID = sanitize.alphanumdash(sanitize.array(json.parents, [])[0], null);
    let parent = this.findDirectory(parentID) ?? listedIn ??
      (node?.parent == this.sharedWithMe ? this.sharedWithMe : null);
    if (!parent) {
      if (!node) {
        return null; // In a folder that the user did not open yet. `listContents()` will get it.
      }
      parent = await this.fetchDirectory(parentID); // We know it, and it was moved there
    }
    let isFolder = mimeType == kFolderMimeType;
    if (!node) {
      node = isFolder ? parent.newDirectory("") : parent.newFile("");
      node.fromDrive(json);
      if (node instanceof GoogleDriveFile) {
        parent.files.add(node);
      } else {
        parent.subDirs.add(node);
      }
    } else {
      assert(node instanceof GoogleDriveDirectory == isFolder, `${this.name}: The server changed the type of ${node.name}`);
      node.moveTo(parent);
      node.fromDrive(json);
    }
    await node.saveLocally();
    return node;
  }

  /** Our tree has only the folders that the user opened. So adds the folder and
   * the folders above it, without their other contents. */
  protected async fetchDirectory(fileID: string | null): Promise<GoogleDriveDirectory> {
    let ancestors: TDriveFile[] = [];
    const kMaxDepth = 100;
    for (let id = fileID; id && !this.findDirectory(id) && ancestors.length < kMaxDepth;) {
      let json = await this.google.call("get", this.fileURL(id), { params: { fields: kFileFields, supportsAllDrives: true } }) as TDriveFile;
      ancestors.push(json);
      id = sanitize.alphanumdash(sanitize.array(json.parents, [])[0], null);
    }
    for (let json of ancestors.reverse()) {
      await this.applyServerNode(json);
    }
    let dir = this.findDirectory(fileID);
    assert(dir, `${this.name}: Folder ${fileID} not found`);
    return dir;
  }

  /** The server deleted or trashed it, or we lost access */
  async removedOnServer(fileID: string) {
    let node = this.findNode(fileID);
    if (!node?.parent) {
      return; // Not in our tree. Shared drives go with `listSharedDrives()`.
    }
    await node.removedOnServer(node.parent.fileID ? node.parent : this.myDrive);
  }

  /** Uploads with the resumable upload protocol, and continues after a broken connection.
   * A new version continues also after the app quit, when the same version is uploaded again.
   * <https://developers.google.com/workspace/drive/api/guides/manage-uploads#resumable>
   * @param fileID The file whose contents we replace. null: Creates a new file with `metadata`.
   * @returns the file, as the server has it now */
  async uploadContents(fileID: string | null, metadata: Partial<TDriveFile>, contents: Blob): Promise<TDriveFile> {
    let size = contents.size;
    let stored = fileID ? this.uploadSessions.get(fileID) : null;
    // Same size and time: the same file on disk. Our access token and the contents go to the session URL.
    let sessionURL = stored?.size == size && stored.modifiedTime == metadata.modifiedTime && this.isAPIServer(stored.url) ? stored.url : null;
    let offset = 0;
    let askOffset = !!sessionURL; // The server tells us how much it got before
    let failures = 0;
    let restarted = false;
    let json: TDriveFile;
    const kMaxFailures = 5;
    let loop = new LoopGuard(Math.ceil(size / this.chunkSize) + 3 * kMaxFailures + 4, () => {
      throw new Error(`${this.name}: The upload of ${metadata.name ?? fileID} does not finish`);
    });
    while (loop.nextRound()) {
      let response: Response;
      try {
        if (!sessionURL) {
          sessionURL = await this.startUpload(fileID, metadata, contents);
          offset = 0;
          askOffset = false;
          if (fileID) {
            this.uploadSessions.set(fileID, { url: sessionURL, size, modifiedTime: metadata.modifiedTime });
            await this.save();
          }
        }
        let end = Math.min(offset + this.chunkSize, size);
        response = await this.google.callForResponse("put", sessionURL, {
          body: askOffset ? undefined : Buffer.from(await contents.slice(offset, end).arrayBuffer()), // Buffer needed for JPC
          headers: { "Content-Range": askOffset || !size ? `bytes */${size}` : `bytes ${offset}-${end - 1}/${size}` },
          timeoutSec: 300,
        });
      } catch (ex) {
        if (sessionURL && !restarted && ex.httpCode >= 400 && ex.httpCode < 500 && !isTransientError(ex)) {
          sessionURL = null; // e.g. 404: The session expired. Google says to start again.
          restarted = true;
          continue;
        }
        if (!isTransientError(ex) || ++failures > kMaxFailures) {
          throw ex;
        }
        await sleep(failures * 2 * waitTime.factor); // tests wait less
        askOffset = !!sessionURL; // e.g. the connection broke. The server tells us how much it got.
        continue;
      }
      askOffset = false;
      if (await response.status != 308) {
        json = await response.json();
        if (this.uploadSessions.delete(fileID)) {
          await this.save();
        }
        break;
      }
      // `Range: bytes=0-<last byte that the server has>`. None: It has nothing yet.
      let range = await (await response.headers).get("Range");
      offset = range ? sanitize.integerRange(range.split("-")[1], 0, size - 1) + 1 : 0;
    }
    return json;
  }

  /** @returns the URL of the upload session */
  protected async startUpload(fileID: string | null, metadata: Partial<TDriveFile>, contents: Blob): Promise<string> {
    let response = await this.google.callForResponse(fileID ? "patch" : "post", `${this.url}/upload/drive/v3/files` + (fileID ? "/" + sanitize.alphanumdash(fileID) : ""), {
      params: { uploadType: "resumable", supportsAllDrives: true, fields: kFileFields },
      json: metadata,
      headers: {
        "X-Upload-Content-Type": metadata.mimeType || contents.type || "application/octet-stream",
        "X-Upload-Content-Length": String(contents.size),
      },
    });
    let sessionURL = await (await response.headers).get("Location");
    // Our access token and the contents go there
    assert(this.isAPIServer(sessionURL), `${this.name}: The server wants the upload of ${metadata.name ?? fileID} elsewhere`);
    return sessionURL;
  }

  /** Our access token may go there */
  protected isAPIServer(url: string): boolean {
    return URL.parse(url)?.origin == new URL(this.url).origin;
  }

  /** Creates a file or folder, or a copy, with an ID that we got before.
   * So when `call()` tries again after a broken connection, the server does not create it twice.
   * @param url `files.create` or `files.copy` */
  async createOnce(url: string, metadata: Partial<TDriveFile>): Promise<TDriveFile> {
    let ids = await this.google.call("get", `${this.url}/drive/v3/files/generateIds`, { params: { count: 1, space: "drive", type: "files" } });
    let id = sanitize.alphanumdash(sanitize.array(ids.ids, [])[0]);
    try {
      return await this.google.call("post", url, {
        params: { supportsAllDrives: true, fields: kFileFields },
        json: { ...metadata, id },
      });
    } catch (ex) {
      if (ex.httpCode != 409) {
        throw ex;
      }
      // The first try created it
      return await this.google.call("get", this.fileURL(id), { params: { supportsAllDrives: true, fields: kFileFields } });
    }
  }

  /** The files and folders that others shared with us, in the Shared with me folder */
  async listSharedWithMe(): Promise<ReceivedShare[]> {
    await this.readFromDB();
    if (this.rootDirs.isEmpty) {
      await this.sync();
    }
    let shares: ReceivedShare[] = [];
    for (let json of await this.fetchChildren(this.sharedWithMe)) {
      try {
        let node = await this.applyServerNode(json, this.sharedWithMe);
        if (!node) {
          continue;
        }
        let from = json.sharingUser ?? sanitize.array(json.owners, [])[0];
        let share = new ReceivedShare(this);
        share.id = node.fileID;
        share.path = node.path;
        share.name = node.name;
        share.from = new Sharee();
        share.from.detail = sanitize.emailAddress(from?.emailAddress, "");
        share.from.id = share.from.detail;
        share.from.name = sanitize.nonemptylabel(from?.displayName, share.from.detail);
        share.ownerName = share.from.name;
        share.isFolder = node instanceof GoogleDriveDirectory;
        share.canEdit = sanitize.boolean(json.capabilities?.canEdit, false);
        share.lastMod = node.lastMod;
        shares.push(share);
      } catch (ex) {
        this.dataError(ex);
      }
    }
    return shares;
  }

  /** For requests about the file or folder */
  fileURL(fileID: string): string {
    return `${this.url}/drive/v3/files/${sanitize.alphanumdash(fileID)}`;
  }

  findNode(fileID: string): GoogleDriveFile | GoogleDriveDirectory | null {
    return this.findDirectory(fileID) ?? this.allFiles().find(file => file.fileID == fileID) ?? null;
  }

  findDirectory(fileID: string | null): GoogleDriveDirectory | null {
    return fileID ? this.allDirectories().find(dir => dir.fileID == fileID) ?? null : null;
  }

  allDirectories(): ArrayColl<GoogleDriveDirectory> {
    let dirs = new ArrayColl<GoogleDriveDirectory>();
    for (let root of this.rootDirs) {
      dirs.addAll(root.getInclusiveDescendants());
    }
    return dirs;
  }

  allFiles(): ArrayColl<GoogleDriveFile> {
    let files = new ArrayColl<GoogleDriveFile>();
    for (let dir of this.allDirectories()) {
      files.addAll(dir.files);
    }
    return files;
  }

  fromConfigJSON(json: any) {
    super.fromConfigJSON(json);
    this.changesPageToken = sanitize.nonemptystring(json.changesPageToken, null);
    this.uploadSessions.clear();
    for (let session of sanitize.array(json.uploadSessions, [])) {
      try {
        this.uploadSessions.set(sanitize.alphanumdash(session.fileID), {
          url: sanitize.url(session.url),
          size: sanitize.integerRange(session.size, 0, Number.MAX_SAFE_INTEGER),
          modifiedTime: sanitize.nonemptystring(session.modifiedTime, null),
        });
      } catch (ex) {
        this.dataError(ex);
      }
    }
  }
  toConfigJSON(): any {
    let json = super.toConfigJSON();
    json.changesPageToken = this.changesPageToken;
    json.uploadSessions = [...this.uploadSessions].map(([fileID, session]) => ({ fileID, ...session }));
    return json;
  }
}

interface UploadSession {
  /** Where the server takes the upload */
  url: string;
  /** of the file on disk */
  size: number;
  /** of the file on disk, as we sent it in `modifiedTime` */
  modifiedTime: string | null;
}

/** Not an ID, because IDs have no spaces */
const kSharedWithMePath = "/shared with me/";
