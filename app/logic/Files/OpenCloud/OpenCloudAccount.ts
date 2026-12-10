import { WebDAVAccount } from "../WebDAV/WebDAVAccount";
import { OpenCloudDirectory } from "./OpenCloudDirectory";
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
import type { FileStat, ResponseDataDetailed } from "webdav";

export class OpenCloudAccount extends WebDAVAccount {
  readonly protocol: string = "webdav-opencloud";
  declare readonly rootDirs: ArrayColl<OpenCloudDirectory>;
  protected editorsCache: EditorWebApp[] | null = null;
  /** Role ID -> what the role allows on a folder, e.g. `libre.graph/driveItem/upload/create` */
  protected roleActionsCache: Map<string, string[]> | null = null;

  newDirectory(name: string, dir = new OpenCloudDirectory()): OpenCloudDirectory {
    return super.newDirectory(name, dir) as OpenCloudDirectory;
  }

  /** For setup. Verify that the URL is a WebDAV endpoint and the credentials work. */
  async verifyLogin() {
    assert(this.url, gt`Need URL`);

    // Translate web frontend URL into WebDAV URL for openCloud / ownCloud.
    // Both openCloud's legacy-compat layer and ownCloud Classic accept the
    // `/remote.php/dav/files/<username>` path.
    let urlObj = new URL(this.url);
    if (urlObj.pathname == "/") {
      urlObj.pathname = `/remote.php/dav/files/${this.username}`;
      this.url = urlObj.href;
    }

    await super.verifyLogin();
  }

  /** List openCloud's enabled in-browser editors (Collabora, OnlyOffice, …).
   * Cached per account instance — to refresh after the admin enables/disables
   * an app, clear `editorsCache`. */
  async listApps(): Promise<EditorWebApp[]> {
    if (this.editorsCache) {
      return this.editorsCache;
    }
    let appsByID = new Map<string, EditorWebApp>();
    let json = await this.graphCall("GET", "/app/list");
    let entries = sanitize.array(json?.["mime-types"], []) as any[];
    // openCloud's response is grouped by MIME type, with each entry carrying
    // a list of app_providers. Flatten into a per-provider list.
    for (let entry of entries) {
      let mimeType = sanitize.nonemptystring(entry?.mime_type, null);
      let apps = entry?.app_providers;
      if (!mimeType || !sanitize.array(apps, null)) {
        continue;
      }
      for (let app of apps) {
        let name = sanitize.nonemptylabel(app?.name, null);
        if (!name) {
          continue;
        }
        let id = name.toLowerCase().replaceAll(" ", "-");
        let existingApp = appsByID.get(id);
        if (existingApp) {
          if (!existingApp.mimetypes.includes(mimeType)) {
            existingApp.mimetypes.push(mimeType);
          }
          continue;
        }
        let iconURL = new URL(this.url);
        iconURL.pathname = `/apps/${id}/img/app.svg`;
        let homeURL = new URL(this.url);
        homeURL.pathname = `/apps/${id}`;
        appsByID.set(id, {
          id: id,
          name: name,
          mimetypes: [mimeType],
          optionalMimetypes: [],
          icon: sanitize.url(app?.icon, iconURL.href),
          homepage: homeURL.href,
        });
      }
    }
    return this.editorsCache = Array.from(appsByID.values());
  }

  /** The folders and files that other users and groups shared with us, and which we accepted.
   * They are in the folder `Shares` among our files.
   * Libre Graph `sharedWithMe`: <https://github.com/opencloud-eu/libre-graph-api> */
  async listSharedWithMe(): Promise<ReceivedShare[]> {
    let json = await this.graphCall("GET", "/graph/v1beta1/me/drive/sharedWithMe");
    let shares: ReceivedShare[] = [];
    for (let item of sanitize.array(json?.value, [])) {
      try {
        // Not accepted, or hidden by the user
        if (item["@client.synchronize"] !== true || item["@UI.Hidden"] === true) {
          continue;
        }
        let remote = sanitize.object(item.remoteItem, {}) as any;
        let permission = sanitize.array(remote.permissions, [])[0];
        let share = new ReceivedShare(this);
        share.id = sanitize.nonemptystring(item.id);
        // The name in `Shares`. It goes into a path on the server, so it must be one folder.
        let name = sanitize.nonemptystring(item.name);
        assert(sanitize.filename(name, null) == name, `Bad share name ${name}`);
        share.path = "/Shares/" + name;
        share.name = name;
        let owner = permission?.invitation?.invitedBy?.user ?? remote.createdBy?.user;
        share.ownerName = sanitize.nonemptylabel(owner?.displayName, "");
        let group = permission?.grantedToV2?.group;
        let fromID = sanitize.nonemptystring((group ?? owner)?.id, null);
        if (fromID) {
          share.from = new Sharee();
          share.from.isGroup = !!group;
          share.from.id = fromID;
          share.from.name = sanitize.nonemptylabel((group ?? owner)?.displayName, fromID);
        }
        share.isFolder = !!remote.folder;
        share.lastMod = sanitize.date(remote.lastModifiedDateTime, null) ?? sanitize.date(item.lastModifiedDateTime, null);
        share.canEdit = await this.canEdit(sanitize.array(permission?.roles, []), sanitize.array(permission?.["@libre.graph.permissions.actions"], []));
        shares.push(share);
      } catch (ex) {
        this.dataError(ex);
      }
    }
    return shares;
  }

  /** Whether a permission with these roles or actions allows us to change, add and delete files in a folder.
   * The role IDs are opaque, so we get what they allow from the server. */
  protected async canEdit(roles: string[], actions: string[]): Promise<boolean> {
    if (!actions.length && roles.length) {
      if (!this.roleActionsCache) {
        let definitions = await this.graphCall("GET", "/graph/v1beta1/roleManagement/permissions/roleDefinitions");
        this.roleActionsCache = new Map(sanitize.array(definitions, []).map(role => [String(role?.id),
          sanitize.array(role?.rolePermissions, [])
            .filter(permission => typeof permission?.condition != "string" || permission.condition.includes("@Resource.Folder"))
            .flatMap(permission => sanitize.array(permission.allowedResourceActions, []))]));
      }
      actions = roles.flatMap(role => this.roleActionsCache.get(role) ?? []);
    }
    return actions.includes("libre.graph/driveItem/standard/allTasks") ||
      ["upload/create", "children/create", "standard/delete", "path/update"].every(action => actions.includes("libre.graph/driveItem/" + action));
  }

  get disableShare(): false | string {
    return false;
  }

  /** Libre Graph `GET /graph/v1.0/users` and `/groups` with `$search`
   * <https://github.com/opencloud-eu/libre-graph-api/blob/main/api/openapi-spec/v1.0.yaml>.
   * The search term in quotes, as OData `$search` takes a phrase. */
  async searchSharees(text: string): Promise<Sharee[]> {
    let search = new URLSearchParams({ $search: `"${text.replaceAll('"', "")}"` });
    let sharees: Sharee[] = [];
    for (let isGroup of [false, true]) {
      let json = await this.graphCall("GET", `/graph/v1.0/${isGroup ? "groups" : "users"}?` + search);
      for (let entry of sanitize.array(json?.value, [])) {
        let id = sanitize.nonemptystring(entry?.id, null);
        if (!id) {
          continue;
        }
        let sharee = new Sharee();
        sharee.id = id;
        sharee.isGroup = isGroup;
        sharee.name = sanitize.nonemptylabel(entry.displayName, id);
        sharee.detail = sanitize.label(entry.mail ?? entry.onPremisesSamAccountName, "");
        sharees.push(sharee);
      }
    }
    return sharees;
  }

  /** Libre Graph `GET /graph/v1beta1/drives/{drive-id}/items/{item-id}/permissions`.
   * Only the permissions of users and groups (`grantedToV2`), not the links. */
  async listShares(item: FileOrDirectory): Promise<Share[]> {
    let json = await this.graphCall("GET", await this.itemGraphPath(item) + "/permissions");
    return sanitize.array(json?.value, [])
      .map(permission => shareFromGraph(permission, item))
      .filter(share => share);
  }

  /** Libre Graph `POST /graph/v1beta1/drives/{drive-id}/items/{item-id}/invite`
   * with `recipients: [{ objectId, "@libre.graph.recipient.type" }]` and `roles`. Returns the new permissions in `value`. */
  async addShare(item: FileOrDirectory, sharee: Sharee, canEdit: boolean): Promise<Share> {
    let json = await this.graphCall("POST", await this.itemGraphPath(item) + "/invite", {
      recipients: [{
        objectId: sharee.id,
        "@libre.graph.recipient.type": sharee.isGroup ? "group" : "user",
      }],
      roles: [canEdit ? kRoleEditor : kRoleViewer],
    });
    let share = shareFromGraph(sanitize.array(json?.value, [])[0], item);
    assert(share, gt`The server did not confirm the share with ${sharee.name}`);
    return share;
  }

  /** Libre Graph `PATCH /graph/v1beta1/drives/{drive-id}/items/{item-id}/permissions/{perm-id}` with `roles`. Returns the permission. */
  async updateShare(share: Share, canEdit: boolean): Promise<Share> {
    let json = await this.graphCall("PATCH", await this.itemGraphPath(share.item) + "/permissions/" + encodeURIComponent(share.id), {
      roles: [canEdit ? kRoleEditor : kRoleViewer],
    });
    let updated = shareFromGraph(json, share.item);
    assert(updated, gt`The server did not confirm the share with ${share.sharee.name}`);
    return updated;
  }

  /** Libre Graph `DELETE /graph/v1beta1/drives/{drive-id}/items/{item-id}/permissions/{perm-id}` */
  async removeShare(share: Share): Promise<void> {
    await this.graphCall("DELETE", await this.itemGraphPath(share.item) + "/permissions/" + encodeURIComponent(share.id));
  }

  /** @returns `/graph/v1beta1/drives/{drive-id}/items/{item-id}` of the file or folder */
  protected async itemGraphPath(item: FileOrDirectory): Promise<string> {
    let resourceID = await this.getResourceID(item.path);
    // resourceID = "<storageID>$<spaceID>!<opaqueID>"; drive ID is the part
    // before "!", item ID is the whole resource ID.
    let bang = resourceID.indexOf("!");
    assert(bang > 0, `Malformed openCloud file ID: ${resourceID}`);
    return `/graph/v1beta1/drives/${encodeURIComponent(resourceID.substring(0, bang))}/items/${encodeURIComponent(resourceID)}`;
  }

  /** @returns openCloud/CS3 `oc:fileid` of the file or folder at the WebDAV `path`, format `<storageID>$<spaceID>!<opaqueID>` */
  async getResourceID(path: string): Promise<string> {
    await this.login(false);
    const kBody =
      `<?xml version="1.0" encoding="utf-8"?>` +
      `<d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">` +
        `<d:prop><oc:fileid/></d:prop>` +
      `</d:propfind>`;
    let result = await this.client.stat(path, {
      details: true,
      data: kBody,
      headers: { "Content-Type": "application/xml; charset=utf-8" },
    }) as ResponseDataDetailed<FileStat>;
    let id = sanitize.nonemptystring(result?.data?.props?.fileid as any, null);
    assert(id, gt`Could not get the openCloud resource ID for ${path}`);
    return id;
  }

  /**
   * Libre-Graph HTTPS request with JSON body.
   * openCloud uses this for drives, items, permissions, and link shares.
   * @param path server-absolute
   *  e.g. `/graph/v1beta1/drives/.../createLink` or `/app/list`
   */
  async graphCall(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, jsonBody?: any): Promise<any> {
    let url = new URL(path, this.url).href;
    let headers: Record<string, string> = {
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
    let ky = await appGlobal.remoteApp.kyCreate({ headers, result: "json", timeout: 10000 });
    if (method == "GET") {
      return await ky.get(url, {});
    } else if (method == "POST" || method == "PATCH") {
      return await ky[method.toLowerCase()](url, {
        json: jsonBody ?? {},
      });
    } else if (method == "DELETE") {
      return await ky.delete(url, {});
    } else {
      throw new NotReached();
    }
  }
}

/** IDs of the unified roles "Can view" and "Can edit" of openCloud, in the
 * `@libre.graph.permissions.roles.allowedValues` of `/permissions`
 * (`services/graph/pkg/unifiedrole/roles.go` of openCloud and ownCloud Infinite Scale) */
const kRoleViewer = "b1e2218d-eef8-4d4c-b82d-0f1a1b48f3b5";
const kRoleEditor = "fb6c3e19-e378-47e5-b277-9732f9de6e21";

/** @param permission A permission from Libre Graph, from the server
 * @returns null, if it's not for a user or group, e.g. a link */
function shareFromGraph(permission: any, item: FileOrDirectory): Share | null {
  let id = sanitize.nonemptystring(permission?.id, null);
  let granted = permission?.grantedToV2;
  let isGroup = !granted?.user && !!granted?.group;
  let sharee = isGroup ? granted.group : granted?.user;
  let shareeID = sanitize.nonemptystring(sharee?.id, null);
  if (!id || !shareeID) {
    return null;
  }
  let share = new Share();
  share.id = id;
  share.item = item;
  share.sharee = new Sharee();
  share.sharee.id = shareeID;
  share.sharee.isGroup = isGroup;
  share.sharee.name = sanitize.nonemptylabel(sharee.displayName, shareeID);
  share.canEdit = sanitize.array(permission.roles, []).includes(kRoleEditor);
  return share;
}
