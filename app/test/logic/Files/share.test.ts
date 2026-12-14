/**
 * Sharing files and folders with users and groups on Nextcloud and openCloud,
 * against fake servers that answer like the real APIs. All that the servers send is hostile.
 *
 * Note: modules are dynamically imported inside beforeAll(), like in disableShare.test.ts,
 * because of circular imports in the module graph.
 */
import { afterEach, beforeAll, expect, test } from "vitest";

let appGlobal: any;
let AuthMethod: any;
let NextcloudAccount: any;
let OpenCloudAccount: any;
let WebDAVAccount: any;
let Sharee: any;
let Share: any;

beforeAll(async () => {
  appGlobal = (await import("../../../logic/app")).appGlobal;
  AuthMethod = (await import("../../../logic/Abstract/Account")).AuthMethod;
  NextcloudAccount = (await import("../../../logic/Files/Nextcloud/NextcloudAccount")).NextcloudAccount;
  OpenCloudAccount = (await import("../../../logic/Files/OpenCloud/OpenCloudAccount")).OpenCloudAccount;
  WebDAVAccount = (await import("../../../logic/Files/WebDAV/WebDAVAccount")).WebDAVAccount;
  ({ Sharee, Share } = await import("../../../logic/Files/Share"));
});

interface Request {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body?: string;
  json?: any;
}
let requests: Request[];

/** The server: `answer(request)` returns the JSON of the response */
function fakeServer(answer: (request: Request) => any) {
  requests = [];
  appGlobal.remoteApp = {
    kyCreate: async (defaults: any) => {
      let call = (method: string) => async (url: string, options: any) => {
        let request: Request = { method, url: new URL(url), headers: { ...defaults.headers, ...options?.headers }, body: options?.body, json: options?.json };
        requests.push(request);
        return answer(request);
      };
      return { get: call("GET"), post: call("POST"), put: call("PUT"), patch: call("PATCH"), delete: call("DELETE") };
    },
  };
}

afterEach(() => {
  appGlobal.remoteApp = null;
});

const kHostileNames = ["../../etc/passwd", "$(id)", "`id`", "<img src=x onerror=alert(1)>", "C:\\Windows", "\\\\server\\share", "a\x00b"];

function newNextcloud() {
  let account = new NextcloudAccount();
  account.url = "https://cloud.example.com/remote.php/dav/files/fred/";
  account.username = "fred";
  account.password = "secret";
  account.authMethod = AuthMethod.Password;
  let top = account.newDirectory("Files");
  top.path = "/";
  let folder = top.newDirectory("Project A");
  return { account, folder };
}

function newSharee(id: string, isGroup = false) {
  let sharee = new Sharee();
  sharee.id = id;
  sharee.name = id;
  sharee.isGroup = isGroup;
  return sharee;
}

test("Nextcloud: Search users and groups", async () => {
  let { account } = newNextcloud();
  fakeServer(() => ({ ocs: { meta: { statuscode: 200 }, data: {
    exact: {
      users: [{ label: "Alice Smith", value: { shareType: 0, shareWith: "alice" }, shareWithDisplayNameUnique: "alice@example.com" }],
      groups: [],
    },
    users: [
      { label: "Alice Smith", value: { shareType: 0, shareWith: "alice" } }, // also in `exact`
      ...kHostileNames.map(name => ({ label: name, value: { shareType: 0, shareWith: name } })),
      { label: "No ID", value: { shareType: 0 } },
      { label: "A link", value: { shareType: 3, shareWith: "x" } },
      "not an object",
    ],
    groups: [{ label: "Sales team", value: { shareType: 1, shareWith: "sales" } }],
    remotes: [{ label: "Remote", value: { shareType: 6, shareWith: "bob@other.example" } }],
  } } }));
  let sharees = await account.searchSharees("al & ice?");
  let request = requests[0];
  expect(request.method).toBe("GET");
  expect(request.url.pathname).toBe("/ocs/v2.php/apps/files_sharing/api/v1/sharees");
  expect(request.url.searchParams.get("search")).toBe("al & ice?");
  expect(request.url.searchParams.getAll("shareType[]").sort()).toEqual(["0", "1"]);
  expect(request.headers["OCS-APIRequest"]).toBe("true");

  expect(sharees.filter(sharee => sharee.id == "alice").length).toBe(1);
  let alice = sharees.find(sharee => sharee.id == "alice");
  expect(alice.name).toBe("Alice Smith");
  expect(alice.detail).toContain("alice@example.com");
  expect(alice.isGroup).toBe(false);
  expect(sharees.find(sharee => sharee.id == "sales").isGroup).toBe(true);
  expect(sharees.find(sharee => sharee.name == "No ID" || sharee.name == "A link" || sharee.name == "Remote")).toBeUndefined();
  // Hostile IDs stay opaque values: only form values or encoded URL parts, see below
  expect(sharees.filter(sharee => kHostileNames.includes(sharee.id)).length).toBe(kHostileNames.length);
});

test("Nextcloud: Share a folder, list its shares, and remove one", async () => {
  let { account, folder } = newNextcloud();
  fakeServer(request => {
    if (request.method == "POST") {
      let form = new URLSearchParams(request.body);
      return { ocs: { data: { id: "17", share_type: Number(form.get("shareType")), share_with: form.get("shareWith"), share_with_displayname: "Alice Smith", permissions: Number(form.get("permissions")) } } };
    }
    if (request.method == "GET") {
      return { ocs: { data: [
        { id: "17", share_type: 0, share_with: "alice", share_with_displayname: "Alice Smith", permissions: 15 },
        { id: "18", share_type: 1, share_with: "sales", share_with_displayname: "Sales team", permissions: 1 },
        { id: "19", share_type: 3, token: "abc", permissions: 1 }, // a link
        { id: "../../ocs/v2.php/cloud/users", share_type: 0, share_with: "eve", permissions: 1 },
        { id: "20", share_type: 0, permissions: 1 }, // no sharee
      ] } };
    }
    return { ocs: { data: [] } };
  });

  let share = await account.addShare(folder, newSharee("alice"), true);
  let form = new URLSearchParams(requests[0].body);
  expect(requests[0].url.pathname).toBe("/ocs/v2.php/apps/files_sharing/api/v1/shares");
  expect(form.get("path")).toBe("/Project A");
  expect(form.get("shareType")).toBe("0");
  expect(form.get("shareWith")).toBe("alice");
  expect(Number(form.get("permissions")) & 2).toBe(2); // may change
  expect(share.id).toBe("17");
  expect(share.canEdit).toBe(true);
  expect(share.item).toBe(folder);

  await account.addShare(folder, newSharee("sales", true), false);
  form = new URLSearchParams(requests[1].body);
  expect(form.get("shareType")).toBe("1");
  expect(form.get("permissions")).toBe("1"); // read only

  let shares = await account.listShares(folder);
  expect(requests[2].url.searchParams.get("path")).toBe("/Project A");
  expect(shares.map(one => one.sharee.id)).toEqual(["alice", "sales"]);
  expect(shares[0].sharee.name).toBe("Alice Smith");
  expect(shares[0].canEdit).toBe(true);
  expect(shares[1].sharee.isGroup).toBe(true);
  expect(shares[1].canEdit).toBe(false);

  await account.removeShare(shares[1]);
  expect(requests[3].method).toBe("DELETE");
  expect(requests[3].url.pathname).toBe("/ocs/v2.php/apps/files_sharing/api/v1/shares/18");
});

test("Nextcloud: A hostile sharee ID is only a form value, never a path", async () => {
  let { account, folder } = newNextcloud();
  fakeServer(request => ({ ocs: { data: { id: "5", share_type: 0, share_with: new URLSearchParams(request.body).get("shareWith"), permissions: 1 } } }));
  for (let name of kHostileNames) {
    let share = await account.addShare(folder, newSharee(name), false);
    let request = requests.at(-1);
    expect(request.url.href).toBe("https://cloud.example.com/ocs/v2.php/apps/files_sharing/api/v1/shares");
    expect(new URLSearchParams(request.body).get("shareWith")).toBe(name);
    expect(share.sharee.name).toBe(name); // text, shown escaped by the UI
  }
});

test("Nextcloud: Change the access of a share", async () => {
  let { account, folder } = newNextcloud();
  fakeServer(request => ({ ocs: { data: { id: "17", share_type: 0, share_with: "alice", share_with_displayname: "Alice Smith", permissions: Number(new URLSearchParams(request.body).get("permissions")) } } }));
  let share = await account.addShare(folder, newSharee("alice"), false);
  expect(share.canEdit).toBe(false);
  let updated = await account.updateShare(share, true);
  let request = requests.at(-1);
  expect(request.method).toBe("PUT");
  expect(request.url.href).toBe("https://cloud.example.com/ocs/v2.php/apps/files_sharing/api/v1/shares/17");
  expect(Number(new URLSearchParams(request.body).get("permissions")) & 2).toBe(2);
  expect(updated.canEdit).toBe(true);
  expect(updated.item).toBe(folder);
  await account.updateShare(updated, false);
  expect(new URLSearchParams(requests.at(-1).body).get("permissions")).toBe("1");

  // A server that doesn't confirm it
  fakeServer(() => ({ ocs: { data: {} } }));
  await expect(account.updateShare(share, true)).rejects.toThrow();
});

function newOpenCloud(resourceID = "storage-1$space-1!node-7") {
  let account = new OpenCloudAccount();
  account.url = "https://open.example.com/remote.php/dav/files/fred/";
  account.username = "fred";
  account.password = "secret";
  account.authMethod = AuthMethod.Password;
  account.client = { // logged in, WebDAV PROPFIND for `oc:fileid`
    stat: async () => ({ data: { props: { fileid: resourceID } } }),
  };
  let top = account.newDirectory("Files");
  top.path = "/";
  let folder = top.newDirectory("Project A");
  return { account, folder };
}

test("openCloud: Search users and groups", async () => {
  let { account } = newOpenCloud();
  fakeServer(request => request.url.pathname.endsWith("/users")
    ? { value: [
      { id: "u-1", displayName: "Alice Smith", mail: "alice@example.com" },
      ...kHostileNames.map(name => ({ id: name, displayName: name })),
      { displayName: "No ID" },
    ] }
    : { value: [{ id: "g-1", displayName: "Sales team" }] });
  let sharees = await account.searchSharees('ali"ce');
  expect(requests.map(request => request.url.pathname)).toEqual(["/graph/v1.0/users", "/graph/v1.0/groups"]);
  expect(requests[0].url.searchParams.get("$search")).toBe('"alice"');
  expect(sharees.find(sharee => sharee.id == "u-1").detail).toBe("alice@example.com");
  expect(sharees.find(sharee => sharee.id == "g-1").isGroup).toBe(true);
  expect(sharees.find(sharee => sharee.name == "No ID")).toBeUndefined();
  expect(sharees.filter(sharee => kHostileNames.includes(sharee.id)).length).toBe(kHostileNames.length);
});

test("openCloud: Change the access of a share", async () => {
  let { account, folder } = newOpenCloud();
  const kEditor = "fb6c3e19-e378-47e5-b277-9732f9de6e21";
  const kViewer = "b1e2218d-eef8-4d4c-b82d-0f1a1b48f3b5";
  fakeServer(request => ({ id: "perm/1", roles: request.json?.roles ?? [kViewer], grantedToV2: { user: { id: "u-1", displayName: "Alice Smith" } } }));
  let share = new Share();
  share.id = "perm/1";
  share.item = folder;
  share.sharee = newSharee("u-1");
  let updated = await account.updateShare(share, true);
  let request = requests.at(-1);
  expect(request.method).toBe("PATCH");
  expect(request.url.pathname).toBe("/graph/v1beta1/drives/storage-1%24space-1/items/storage-1%24space-1!node-7/permissions/perm%2F1");
  expect(request.json.roles).toEqual([kEditor]);
  expect(updated.canEdit).toBe(true);
  await account.updateShare(share, false);
  expect(requests.at(-1).json.roles).toEqual([kViewer]);
});

test("openCloud: Share a folder, list its shares, and remove one", async () => {
  let { account, folder } = newOpenCloud();
  const kEditor = "fb6c3e19-e378-47e5-b277-9732f9de6e21";
  const kViewer = "b1e2218d-eef8-4d4c-b82d-0f1a1b48f3b5";
  fakeServer(request => {
    if (request.method == "POST") {
      let recipient = request.json.recipients[0];
      return { value: [{ id: "perm-1", roles: request.json.roles, grantedToV2: { [recipient["@libre.graph.recipient.type"]]: { id: recipient.objectId, displayName: "Alice Smith" } } }] };
    }
    if (request.method == "GET") {
      return { value: [
        { id: "perm-1", roles: [kEditor], grantedToV2: { user: { id: "u-1", displayName: "Alice Smith" } } },
        { id: "perm-2", roles: [kViewer], grantedToV2: { group: { id: "g-1", displayName: "Sales team" } } },
        { id: "perm-3", link: { type: "view", webUrl: "https://open.example.com/s/x" } }, // a link
      ] };
    }
    return "";
  });

  let share = await account.addShare(folder, newSharee("u-1"), true);
  let request = requests[0];
  expect(request.url.pathname).toBe("/graph/v1beta1/drives/storage-1%24space-1/items/storage-1%24space-1!node-7/invite");
  expect(request.json.recipients).toEqual([{ objectId: "u-1", "@libre.graph.recipient.type": "user" }]);
  expect(request.json.roles).toEqual([kEditor]);
  expect(share.id).toBe("perm-1");
  expect(share.canEdit).toBe(true);

  await account.addShare(folder, newSharee("g-1", true), false);
  expect(requests[1].json.recipients[0]["@libre.graph.recipient.type"]).toBe("group");
  expect(requests[1].json.roles).toEqual([kViewer]);

  let shares = await account.listShares(folder);
  expect(requests[2].url.pathname).toBe("/graph/v1beta1/drives/storage-1%24space-1/items/storage-1%24space-1!node-7/permissions");
  expect(shares.map(one => one.sharee.id)).toEqual(["u-1", "g-1"]);
  expect(shares[1].sharee.isGroup).toBe(true);
  expect(shares[1].canEdit).toBe(false);

  await account.removeShare(shares[1]);
  expect(requests[3].method).toBe("DELETE");
  expect(requests[3].url.pathname).toBe("/graph/v1beta1/drives/storage-1%24space-1/items/storage-1%24space-1!node-7/permissions/perm-2");
});

test("openCloud: Hostile IDs from the server stay inside their part of the URL", async () => {
  let { account, folder } = newOpenCloud("../../x$y!/../../graph/v1.0/users");
  fakeServer(() => ({ value: [{ id: "../../../me", roles: [], grantedToV2: { user: { id: "u-1", displayName: "x" } } }] }));
  let shares = await account.listShares(folder);
  await account.removeShare(shares[0]);
  for (let request of requests) {
    expect(request.url.host).toBe("open.example.com");
    expect(request.url.pathname.startsWith("/graph/v1beta1/drives/")).toBe(true);
    expect(request.url.pathname.split("/")).not.toContain("..");
    expect(request.url.pathname.split("/").length).toBe(request.method == "DELETE" ? 9 : 8);
  }
});

test("WebDAV: Sharing with people is not possible, and says why", async () => {
  let account = new WebDAVAccount();
  let folder = account.newDirectory("Files");
  folder.path = "/";
  expect(typeof account.disableShare).toBe("string");
  await expect(account.searchSharees("alice")).rejects.toThrow(account.disableShare);
  await expect(account.addShare(folder, newSharee("alice"), false)).rejects.toThrow();
  let { account: nextcloud, folder: nextcloudFolder } = newNextcloud();
  expect(nextcloud.disableShare).toBe(false);
  expect(nextcloudFolder.disableShare).toBe(false);
  expect(newOpenCloud().folder.disableShare).toBe(false);
});
