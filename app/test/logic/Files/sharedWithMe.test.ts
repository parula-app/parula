/**
 * The folders and files that others shared with us on Nextcloud and openCloud,
 * against fake servers that answer like the real APIs, and an in-process WebDAV server for the folders.
 * All that the servers send is hostile.
 */
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { AuthMethod } from "../../../logic/Abstract/Account";
import { NextcloudAccount } from "../../../logic/Files/Nextcloud/NextcloudAccount";
import { OpenCloudAccount } from "../../../logic/Files/OpenCloud/OpenCloudAccount";
import { WebDAVAccount } from "../../../logic/Files/WebDAV/WebDAVAccount";
import { ReceivedShare } from "../../../logic/Files/ReceivedShare";
import { DummyFileStorage } from "../../../logic/Files/Store/DummyFileStorage";
import * as webdavServer from "webdav-server";
import * as webdavClient from "webdav";
import * as fs from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

const v2 = (webdavServer as any).v2;
let server: any;
let serverURL: string;
let tempDir: string;
let requests: { method: string, url: URL, headers: Record<string, string> }[];
/** What the fake OCS or Graph server answers for a URL path */
let answers: Record<string, any>;

beforeAll(async () => {
  tempDir = mkdtempSync(path.join(tmpdir(), "shared-with-me-test-"));
  let serverDir = path.join(tempDir, "server");
  for (let dir of ["Marketing/Plans", "Shared/Sales", "Other"]) {
    await fs.mkdir(path.join(serverDir, dir), { recursive: true });
  }
  let users = new v2.SimpleUserManager();
  let user = users.addUser("fred", "secret", false);
  let privileges = new v2.SimplePathPrivilegeManager();
  privileges.setRights(user, "/", ["all"]);
  server = new v2.WebDAVServer({ port: 0, httpAuthentication: new v2.HTTPBasicAuthentication(users, "test"), privilegeManager: privileges });
  await new Promise<void>(resolve => server.start((httpServer: any) => {
    serverURL = `http://127.0.0.1:${httpServer.address().port}/`;
    resolve();
  }));
  await new Promise<void>((resolve, reject) => server.setFileSystem("/", new v2.PhysicalFileSystem(serverDir),
    (success: boolean) => success ? resolve() : reject(new Error("setFileSystem failed"))));
});

afterAll(async () => {
  await new Promise<void>(resolve => server.stop(() => resolve()));
  await fs.rm(tempDir, { recursive: true, force: true });
});

beforeEach(() => {
  requests = [];
  answers = {};
  appGlobal.remoteApp = {
    kyCreate: async (defaults: any) => {
      let call = (method: string) => async (url: string, options: any) => {
        let request = { method, url: new URL(url), headers: { ...defaults.headers, ...options?.headers } };
        requests.push(request);
        return answers[request.url.pathname];
      };
      return { get: call("GET"), post: call("POST"), delete: call("DELETE") };
    },
    createWebDAVClient: (url: string, options: any) => webdavClient.createClient(url, options),
    getFilesDir: () => tempDir,
    fs,
    path: { dirname: path.dirname, join: path.join },
  } as any;
});

function setLogin(account: WebDAVAccount, url: string) {
  account.storage = new DummyFileStorage();
  account.url = url;
  account.username = "fred";
  account.password = "secret";
  account.authMethod = AuthMethod.Password;
}

const kHostileNames = ["..", "../../etc", "a/b", "a\\b", "C:\\Windows", "\\\\server\\share", "CON", "a\x00b", "$(id)", "`id`"];

test("Nextcloud: Lists the shares of others with one request, and tells read-only from editable", async () => {
  let account = new NextcloudAccount();
  setLogin(account, "https://cloud.example.com/remote.php/dav/files/fred/");
  answers["/ocs/v2.php/apps/files_sharing/api/v1/shares"] = { ocs: { data: [
    { id: "11", share_type: 0, uid_owner: "alice", displayname_owner: "Alice Smith", permissions: 31, path: "/Marketing", item_type: "folder", item_mtime: 1765000000 },
    { id: 12, share_type: 1, uid_owner: "bob", displayname_owner: "", permissions: 17, path: "/Shared/Sales", item_type: "folder" },
    { id: "13", uid_owner: "carol", permissions: 19, path: "/notes.md", item_type: "file" },
    // hostile
    { id: "14", permissions: 31, path: "../../etc", item_type: "folder" },
    { id: "15", permissions: 31, path: { toString: "/x" }, item_type: "folder" },
    { permissions: 31, path: "/NoID", item_type: "folder" },
    null,
    "garbage",
    { id: "16", displayname_owner: "<img src=x onerror=alert(1)>", permissions: "31", path: "/a/../../etc/passwd", item_type: "folder" },
  ] } };

  let shares = await account.listSharedWithMe();

  expect(requests).toHaveLength(1);
  expect(requests[0].method).toBe("GET");
  expect(requests[0].url.searchParams.get("shared_with_me")).toBe("true");
  expect(requests[0].headers["OCS-APIRequest"]).toBe("true");
  expect(shares.map(share => share.id)).toEqual(["11", "12", "13", "16"]);
  let [marketing, sales, notes, hostile] = shares;
  expect(marketing.path).toBe("/Marketing");
  expect(marketing.name).toBe("Marketing");
  expect(marketing.ownerName).toBe("Alice Smith");
  expect(marketing.isFolder).toBe(true);
  expect(marketing.canEdit).toBe(true);
  expect(marketing.lastMod.getTime()).toBe(1765000000 * 1000);
  expect(sales.ownerName).toBe("bob");
  expect(sales.canEdit).toBe(false); // read + share
  expect(notes.isFolder).toBe(false);
  expect(notes.canEdit).toBe(false); // read + update, but no create and delete
  // The name is only for display, and safe for a file name. The path stays the server's, only for requests.
  expect(hostile.name).toBe("passwd");
  expect(hostile.ownerName).toContain("<img"); // shown as text
  expect(account.dataErrors.length).toBeGreaterThanOrEqual(5);
  for (let share of shares) {
    expect(share.account).toBe(account);
  }
});

test("Nextcloud: No shares, or a broken answer", async () => {
  let account = new NextcloudAccount();
  setLogin(account, "https://cloud.example.com/remote.php/dav/files/fred/");
  for (let answer of [undefined, null, {}, { ocs: { data: {} } }, { ocs: { data: "x" } }, { ocs: { data: [] } }]) {
    answers["/ocs/v2.php/apps/files_sharing/api/v1/shares"] = answer;
    expect(await account.listSharedWithMe()).toEqual([]);
  }
});

test("openCloud: Lists the accepted shares in Shares/, and asks the server once what the roles allow", async () => {
  let account = new OpenCloudAccount();
  setLogin(account, "https://cloud.example.com/remote.php/dav/files/fred/");
  let item = (id: string, name: string, role: string, extra: any = {}) => ({
    id, name, "@client.synchronize": true, "@UI.Hidden": false, lastModifiedDateTime: "2026-12-01T10:00:00Z",
    remoteItem: {
      id: "remote-" + id, name, folder: {}, lastModifiedDateTime: "2026-12-02T10:00:00Z",
      permissions: [{ id: "perm-" + id, roles: [role], invitation: { invitedBy: { user: { id: "u1", displayName: "Alice Smith" } } } }],
    },
    ...extra,
  });
  answers["/graph/v1beta1/me/drive/sharedWithMe"] = { value: [
    item("1", "Marketing", "editor-role"),
    item("2", "Sales", "viewer-role"),
    item("3", "Pending", "editor-role", { "@client.synchronize": false }),
    item("4", "Hidden", "editor-role", { "@UI.Hidden": true }),
    item("5", "Unknown role", "made-up-role"),
    item("6", "Custom", "", { remoteItem: { folder: {}, permissions: [{ "@libre.graph.permissions.actions": ["libre.graph/driveItem/upload/create", "libre.graph/driveItem/children/create", "libre.graph/driveItem/standard/delete", "libre.graph/driveItem/path/update"] }] } }),
    ...kHostileNames.map((name, i) => item("h" + i, name, "editor-role")),
    null,
    { id: "7" },
  ] };
  answers["/graph/v1beta1/roleManagement/permissions/roleDefinitions"] = [
    // Like the example of the spec: the Viewer may upload into a file drop, but not change the folder
    { id: "viewer-role", rolePermissions: [{ allowedResourceActions: ["libre.graph/driveItem/basic/read", "libre.graph/driveItem/upload/create"], condition: "exists @Resource.Folder" }] },
    { id: "editor-role", rolePermissions: [
      { allowedResourceActions: ["libre.graph/driveItem/basic/read"], condition: "exists @Resource.File" },
      { allowedResourceActions: ["libre.graph/driveItem/standard/allTasks"], condition: "exists @Resource.Folder" },
    ] },
    "garbage",
  ];

  let shares = await account.listSharedWithMe();

  expect(shares.map(share => share.name)).toEqual(["Marketing", "Sales", "Unknown role", "Custom"]);
  let [marketing, sales, unknown, custom] = shares;
  expect(marketing.path).toBe("/Shares/Marketing");
  expect(marketing.id).toBe("1");
  expect(marketing.ownerName).toBe("Alice Smith");
  expect(marketing.isFolder).toBe(true);
  expect(marketing.lastMod.toISOString()).toBe("2026-12-02T10:00:00.000Z");
  expect(marketing.canEdit).toBe(true);
  expect(sales.canEdit).toBe(false);
  expect(unknown.canEdit).toBe(false);
  expect(custom.canEdit).toBe(true);
  expect(requests.filter(request => request.url.pathname.endsWith("/roleDefinitions"))).toHaveLength(1);
  await account.listSharedWithMe();
  expect(requests.filter(request => request.url.pathname.endsWith("/roleDefinitions"))).toHaveLength(1);
});

test("Plain WebDAV has no shares", async () => {
  let account = new WebDAVAccount();
  expect(await account.listSharedWithMe()).toEqual([]);
});

test("The shared folder, also in a sub-folder, but never another folder for a hostile path", async () => {
  let account = new NextcloudAccount();
  setLogin(account, serverURL);
  let share = new ReceivedShare(account);
  share.path = "/Marketing";
  expect((await share.folder()).path).toBe("/Marketing/");
  share.path = "/Shared/Sales";
  let sales = await share.folder();
  expect(sales.path).toBe("/Shared/Sales/");
  expect(sales.name).toBe("Sales");
  for (let path of ["/Shared/../Marketing", "/../Marketing", "Marketing", "/Marketing/../Other", "/Nothing", "/Marketing/Plans/../../Other", "//Marketing"]) {
    share.path = path;
    expect(await share.folder(), path).toBeNull();
  }
});
