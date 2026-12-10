import { WebDAVAccount } from "../WebDAV/WebDAVAccount";
import { NextcloudDirectory } from "./NextcloudDirectory";
import type { EditorWebApp } from "../EditorWebApp";
import { ReceivedShare } from "../ReceivedShare";
import type { FileOrDirectory } from "../FileOrDirectory";
import { Share, Sharee } from "../Share";
import { AuthMethod } from "../../Abstract/Account";
import { appGlobal } from "../../app";
import { assert, NotReached } from "../../util/util";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { gt } from "../../../l10n/l10n";
import { ArrayColl } from "svelte-collections";

export class NextcloudAccount extends WebDAVAccount {
  readonly protocol: string = "webdav-nextcloud";
  declare readonly rootDirs: ArrayColl<NextcloudDirectory>;
  protected editorsCache: EditorWebApp[] | null = null;

  newDirectory(name: string, dir = new NextcloudDirectory()): NextcloudDirectory {
    return super.newDirectory(name, dir) as NextcloudDirectory;
  }

  /** For setup. Verify that the URL is a WebDAV endpoint and the credentials work. */
  async verifyLogin() {
    assert(this.url, gt`Need URL`);

    // Translate web frontend URL into WebDAV URL for Nextcloud
    let urlObj = new URL(this.url);
    if (urlObj.pathname == "/") {
      urlObj.pathname = `/remote.php/dav/files/${this.username}`;
      this.url = urlObj.href;
    }

    await super.verifyLogin();
  }

  /** List Nextcloud's enabled in-browser editors (Nextcloud Office, ONLYOFFICE, …).
   * Cached per account instance — to refresh after the admin enables/disables
   * an app, clear `editorsCache`. */
  async listApps(): Promise<EditorWebApp[]> {
    if (this.editorsCache) {
      return this.editorsCache;
    }
    this.editorsCache = [];
    let json = await this.ocsCall("GET", "/ocs/v2.php/apps/files/api/v1/directEditing");
    let editors = Object.values(json?.ocs?.data?.editors ?? {}) as any[];
    for (let editor of editors) {
      let id = sanitize.alphanumdash(editor?.id, null);
      if (!id) {
        continue;
      }
      let urlObj = new URL(this.url);
      urlObj.pathname = `/apps/${id}/img/app.svg`;
      let iconURL = urlObj.href;
      urlObj.pathname = `/apps/${id}`;
      let homeURL = urlObj.href;
      this.editorsCache.push({
        id: id,
        name: sanitize.nonemptylabel(editor?.name, id),
        mimetypes: sanitize.array(editor?.mimetypes).filter(mimetype => sanitize.nonemptystring(mimetype, null)),
        optionalMimetypes: sanitize.array(editor?.optionalMimetypes).filter(mimetype => sanitize.nonemptystring(mimetype, null)),
        icon: iconURL,
        homepage: homeURL,
      });
    }
    // richdocuments (Collabora) doesn't register with directEditing, so it's
    // missing from the editors list above. The capabilities endpoint reports
    // it (with the MIME types it can open) when the app is installed.
    let caps = await this.ocsCall("GET", "/ocs/v2.php/cloud/capabilities");
    let rd = caps?.ocs?.data?.capabilities?.richdocuments;
    if (rd) {
      let id = "richdocuments";
      let urlObj = new URL(this.url);
      urlObj.pathname = `/apps/${id}/img/app.svg`;
      let iconURL = urlObj.href;
      urlObj.pathname = `/apps/${id}`;
      let homeURL = urlObj.href;
      this.editorsCache.push({
        id: id,
        name: sanitize.nonemptylabel(rd.productName, "Office"),
        mimetypes: sanitize.array(rd.mimetypes).filter(mimetype => sanitize.nonemptystring(mimetype, null)),
        optionalMimetypes: sanitize.array(rd.mimetypesNoDefaultOpen).filter(mimetype => sanitize.nonemptystring(mimetype, null)),
        icon: iconURL,
        homepage: homeURL,
      });
    }
    return this.editorsCache;
  }

  /** The folders and files that other users and groups shared with us, and which we accepted.
   * OCS Share API: <https://docs.nextcloud.com/server/latest/developer_manual/client_apis/OCS/ocs-share-api.html> */
  async listSharedWithMe(): Promise<ReceivedShare[]> {
    const kUpdate = 2, kCreate = 4, kDelete = 8;
    let json = await this.ocsCall("GET", "/ocs/v2.php/apps/files_sharing/api/v1/shares?shared_with_me=true");
    let shares: ReceivedShare[] = [];
    for (let data of sanitize.array(json?.ocs?.data, [])) {
      try {
        let share = new ReceivedShare(this);
        share.id = sanitize.nonemptystring(data.id);
        // Relative to our files, as for WebDAV, e.g. `/Marketing`. Not shown, so not sanitized.
        assert(typeof data.path == "string" && data.path.startsWith("/"), "Share without path");
        share.path = data.path;
        share.name = sanitize.filename(data.path.split("/").filter(part => part).pop(), gt`Shared`);
        share.ownerName = sanitize.nonemptylabel(data.displayname_owner, null) ?? sanitize.nonemptylabel(data.uid_owner, "");
        let isGroup = sanitize.integer(data.share_type, null) == kShareTypeGroup;
        let fromID = sanitize.nonemptystring(isGroup ? data.share_with : data.uid_owner, null);
        if (fromID) {
          share.from = new Sharee();
          share.from.isGroup = isGroup;
          share.from.id = fromID;
          share.from.name = isGroup ? sanitize.nonemptylabel(data.share_with_displayname, fromID) : share.ownerName || fromID;
        }
        share.isFolder = data.item_type == "folder";
        let permissions = sanitize.integer(data.permissions, 0);
        share.canEdit = !!(permissions & kUpdate) && !!(permissions & kCreate) && !!(permissions & kDelete);
        let mtime = sanitize.integer(data.item_mtime, null); // in s
        share.lastMod = mtime ? new Date(mtime * 1000) : null;
        // The same folder, shared with us and with a group that we are in
        let same = shares.find(other => other.path == share.path);
        if (same) {
          same.canEdit ||= share.canEdit;
          if (!same.from || same.from.isGroup) {
            same.from = share.from;
          }
          continue;
        }
        shares.push(share);
      } catch (ex) {
        this.dataError(ex);
      }
    }
    return shares;
  }

  get disableShare(): false | string {
    return false;
  }

  /** Users and groups. Nextcloud Sharee API
   * <https://docs.nextcloud.com/server/latest/developer_manual/client_apis/OCS/ocs-sharee-api.html>.
   * The answer has the full matches in `exact`, the others next to it, as `users` and `groups`,
   * each `{ label, value: { shareType, shareWith }, shareWithDisplayNameUnique }`
   * (`ShareesAPIController` in Nextcloud server's `apps/files_sharing`). */
  async searchSharees(text: string): Promise<Sharee[]> {
    let params = new URLSearchParams({ search: text, itemType: "folder", lookup: "false", perPage: "50" });
    params.append("shareType[]", String(kShareTypeUser));
    params.append("shareType[]", String(kShareTypeGroup));
    let json = await this.ocsCall("GET", "/ocs/v2.php/apps/files_sharing/api/v1/sharees?" + params);
    let data = json?.ocs?.data;
    let sharees: Sharee[] = [];
    for (let entry of [data?.exact?.users, data?.exact?.groups, data?.users, data?.groups].flatMap(list => sanitize.array(list, []))) {
      let shareType = sanitize.integer(entry?.value?.shareType, null);
      let id = sanitize.nonemptystring(entry?.value?.shareWith, null);
      if (!id || ![kShareTypeUser, kShareTypeGroup].includes(shareType) ||
          sharees.find(other => other.id == id && other.isGroup == (shareType == kShareTypeGroup))) {
        continue;
      }
      let sharee = new Sharee();
      sharee.id = id;
      sharee.isGroup = shareType == kShareTypeGroup;
      sharee.name = sanitize.nonemptylabel(entry.label, id);
      sharee.detail = sanitize.label(entry.shareWithDisplayNameUnique, "");
      sharees.push(sharee);
    }
    return sharees;
  }

  /** OCS Share API, GET `shares?path=` <https://docs.nextcloud.com/server/latest/developer_manual/client_apis/OCS/ocs-share-api.html>.
   * Each share as in `ShareAPIController::formatShare()` of Nextcloud server: `id`, `share_type`, `share_with`,
   * `share_with_displayname`, `permissions`. Only the shares with users and groups, not the links. */
  async listShares(item: FileOrDirectory): Promise<Share[]> {
    let params = new URLSearchParams({ path: ocsPath(item), reshares: "false", subfiles: "false" });
    let json = await this.ocsCall("GET", "/ocs/v2.php/apps/files_sharing/api/v1/shares?" + params);
    return sanitize.array(json?.ocs?.data, [])
      .map(data => shareFromOCS(data, item))
      .filter(share => share);
  }

  /** OCS Share API, POST `shares` <https://docs.nextcloud.com/server/latest/developer_manual/client_apis/OCS/ocs-share-api.html> */
  async addShare(item: FileOrDirectory, sharee: Sharee, canEdit: boolean): Promise<Share> {
    let json = await this.ocsCall("POST", "/ocs/v2.php/apps/files_sharing/api/v1/shares", {
      path: ocsPath(item),
      shareType: String(sharee.isGroup ? kShareTypeGroup : kShareTypeUser),
      shareWith: sharee.id,
      permissions: String(canEdit ? kPermissionsEdit : kPermissionRead),
    });
    let share = shareFromOCS(json?.ocs?.data, item);
    assert(share, gt`The server did not confirm the share with ${sharee.name}`);
    return share;
  }

  /** OCS Share API, PUT `shares/<share id>` with `permissions` <https://docs.nextcloud.com/server/latest/developer_manual/client_apis/OCS/ocs-share-api.html> */
  async updateShare(share: Share, canEdit: boolean): Promise<Share> {
    let json = await this.ocsCall("PUT", "/ocs/v2.php/apps/files_sharing/api/v1/shares/" + encodeURIComponent(share.id), {
      permissions: String(canEdit ? kPermissionsEdit : kPermissionRead),
    });
    let updated = shareFromOCS(json?.ocs?.data, share.item);
    assert(updated, gt`The server did not confirm the share with ${share.sharee.name}`);
    return updated;
  }

  /** OCS Share API, DELETE `shares/<share id>` <https://docs.nextcloud.com/server/latest/developer_manual/client_apis/OCS/ocs-share-api.html> */
  async removeShare(share: Share): Promise<void> {
    await this.ocsCall("DELETE", "/ocs/v2.php/apps/files_sharing/api/v1/shares/" + encodeURIComponent(share.id));
  }

  /** Generic OCS HTTPS request, with Authorization and OCS-APIRequest headers. */
  async ocsCall(method: "GET" | "POST" | "PUT" | "DELETE", path: string,
                          formBody?: Record<string, string>): Promise<any> {
    let url = new URL(path, this.url).href;
    let headers: Record<string, string> = {
      "OCS-APIRequest": "true",
      "Accept": "application/json",
    };
    if (this.authMethod == AuthMethod.OAuth2) {
      if (!this.oAuth2.isLoggedIn) {
        await this.oAuth2.login(false);
      }
      headers["Authorization"] = "Bearer " + this.oAuth2.accessToken;
    } else if (this.authMethod == AuthMethod.Password) {
      headers["Authorization"] = "Basic " + btoa(`${this.username}:${this.password}`);
    }
    let ky = await appGlobal.remoteApp.kyCreate({ headers, result: "json", timeout: 2000 });
    if (method == "GET") {
      return await ky.get(url, {});
    } else if (method == "POST" || method == "PUT") {
      let body = formBody ? new URLSearchParams(formBody).toString() : "";
      return await ky[method.toLowerCase()](url, {
        body,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      });
    } else if (method == "DELETE") {
      return await ky.delete(url, {});
    } else {
      throw new NotReached();
    }
  }
}

/** OCS `shareType` <https://docs.nextcloud.com/server/latest/developer_manual/client_apis/OCS/ocs-share-api.html> */
const kShareTypeUser = 0;
const kShareTypeGroup = 1;
/** OCS `permissions`: 1 = read, 2 = update, 4 = create, 8 = delete, 16 = share */
const kPermissionRead = 1;
const kPermissionsEdit = 1 | 2 | 4 | 8;

/** The path of the file or folder for the OCS API: relative to the files of the user, without `/` at the end.
 * `path` is relative to the WebDAV URL of the account, which is `/remote.php/dav/files/<user>/`. */
function ocsPath(item: FileOrDirectory): string {
  return item.path.length > 1 && item.path.endsWith("/") ? item.path.slice(0, -1) : item.path;
}

/** @param data A share from the OCS Share API, from the server
 * @returns null, if it's not a share with a user or group, e.g. a link */
function shareFromOCS(data: any, item: FileOrDirectory): Share | null {
  let shareType = sanitize.integer(data?.share_type, null);
  let id = sanitize.alphanumdash(String(data?.id ?? ""), null);
  let shareWith = sanitize.nonemptystring(data?.share_with, null);
  if (!id || !shareWith || ![kShareTypeUser, kShareTypeGroup].includes(shareType)) {
    return null;
  }
  let share = new Share();
  share.id = id;
  share.item = item;
  share.sharee = new Sharee();
  share.sharee.id = shareWith;
  share.sharee.isGroup = shareType == kShareTypeGroup;
  share.sharee.name = sanitize.nonemptylabel(data.share_with_displayname, shareWith);
  share.canEdit = (sanitize.integer(data.permissions, kPermissionRead) & kPermissionsEdit & ~kPermissionRead) != 0; // update, create or delete
  return share;
}
