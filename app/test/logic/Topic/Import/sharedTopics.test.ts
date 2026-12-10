/**
 * Finding the topics that others shared with us: the share listing of a fake Nextcloud OCS API,
 * and the shared folders on an in-process WebDAV server. All that the server sends is hostile.
 */
// @vitest-environment happy-dom
import "../../../frontend/Util/happyDOMForDOMPurify";
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import { NextcloudAccount } from "../../../../logic/Files/Nextcloud/NextcloudAccount";
import { DummyFileStorage } from "../../../../logic/Files/Store/DummyFileStorage";
import { SharedTopics } from "../../../../logic/Topic/Import/SharedTopics";
import { TopicImport } from "../../../../logic/Topic/Import/TopicImport";
import * as webdavServer from "webdav-server";
import * as webdavClient from "webdav";
import * as fs from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

const v2 = (webdavServer as any).v2;
let server: any;
let serverURL: string;
let serverDir: string;
let tempDir: string;
let shares: any[];
let account: NextcloudAccount;

beforeAll(async () => {
  tempDir = mkdtempSync(path.join(tmpdir(), "shared-topics-test-"));
  serverDir = path.join(tempDir, "server");
  await fs.mkdir(serverDir);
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

beforeEach(async () => {
  await fs.rm(serverDir, { recursive: true, force: true });
  await fs.mkdir(serverDir);
  shares = [];
  appGlobal.remoteApp = {
    kyCreate: async () => ({ get: async () => ({ ocs: { data: shares } }) }),
    createWebDAVClient: (url: string, options: any) => webdavClient.createClient(url, options),
    getFilesDir: () => tempDir,
    async writeFile(filePath: string, permissions: number, contents: Uint8Array) {
      await fs.rm(filePath, { force: true });
      await fs.writeFile(filePath, contents, { mode: permissions });
    },
    readFile: (filePath: string) => fs.readFile(filePath),
    deleteFile: (filePath: string) => fs.unlink(filePath),
    fs,
    path: { dirname: path.dirname, join: path.join },
  } as any;
  account = new NextcloudAccount();
  account.id = "nc" + Math.random().toString().substring(2);
  account.storage = new DummyFileStorage();
  account.url = serverURL;
  account.username = "fred";
  account.password = "secret";
  account.authMethod = AuthMethod.Password;
  appGlobal.fileSharingAccounts.replaceAll([account]);
  appGlobal.topicAccounts.clear();
});

/** A folder on the server with the files that `FileTopicStorage` writes for a topic with sub-topics */
async function topicFolder(folder: string, name: string, extra: any = {}) {
  let dir = path.join(serverDir, folder);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "main.jsonld"), JSON.stringify({ "@context": "https://schema.org/", "@type": "CreativeWork", "@id": "urn:uuid:" + crypto.randomUUID(), name, ...extra }));
  await fs.writeFile(path.join(dir, "main.md"), "The text\n");
}

function share(id: string, sharePath: string, extra: any = {}) {
  shares.push({ id, uid_owner: "alice", displayname_owner: "Alice", permissions: 31, path: sharePath, item_type: "folder", item_mtime: 1765000000, ...extra });
}

test("Shows the shared folders that are topics, with the name from their files", async () => {
  await topicFolder("Marketing", "Marketing 2027");
  await topicFolder("Shared/Sales", "Sales");
  await fs.mkdir(path.join(serverDir, "Photos"));
  await fs.writeFile(path.join(serverDir, "Photos", "main.md"), "Not a topic, there's no main.jsonld");
  await fs.writeFile(path.join(serverDir, "notes.jsonld"), "{}");
  share("1", "/Marketing");
  share("2", "/Shared/Sales", { permissions: 17 });
  share("3", "/Photos");
  share("4", "/notes.jsonld", { item_type: "file" });
  share("5", "/Gone");
  let sharedTopics = new SharedTopics();

  await sharedTopics.refresh();

  expect(sharedTopics.available.contents.map(imp => imp.name).sort()).toEqual(["Marketing 2027", "Sales"]);
  let marketing = sharedTopics.available.find(imp => imp.name == "Marketing 2027");
  expect(marketing.share.ownerName).toBe("Alice");
  expect(marketing.share.path).toBe("/Marketing");
  expect(marketing.readonly).toBe(false);
  expect(marketing.topic).toBeNull();
  expect(sharedTopics.available.find(imp => imp.name == "Sales").readonly).toBe(true);
});

test("Looks into a shared folder again only when it changed, and drops shares that are gone", async () => {
  await topicFolder("Marketing", "Marketing");
  await topicFolder("Sales", "Sales");
  share("1", "/Marketing");
  share("2", "/Sales");
  let sharedTopics = new SharedTopics();
  await sharedTopics.refresh();
  expect(sharedTopics.available.length).toBe(2);
  let marketing = sharedTopics.available.find(imp => imp.name == "Marketing");
  let listings = vi.spyOn(account.client, "getDirectoryContents");
  let downloads = vi.spyOn(account.client, "getFileContents");

  await sharedTopics.refresh();
  expect(listings).not.toHaveBeenCalled();
  expect(downloads).not.toHaveBeenCalled();
  expect(sharedTopics.available.find(imp => imp.name == "Marketing")).toBe(marketing);

  // The other user renamed the topic
  await topicFolder("Marketing", "Marketing and sales");
  shares[0].item_mtime++;
  shares.pop();
  await sharedTopics.refresh();
  expect(sharedTopics.available.contents.map(imp => imp.name)).toEqual(["Marketing and sales"]);
  expect(listings.mock.calls.length).toBeLessThanOrEqual(2);
  listings.mockRestore();
  downloads.mockRestore();
});

test("Hostile shared folders are not shown as topics", async () => {
  // Too big, not our JSON-LD, not JSON, no UUID, and a name with control characters and markup
  await fs.mkdir(path.join(serverDir, "Huge"));
  await fs.writeFile(path.join(serverDir, "Huge", "main.jsonld"), JSON.stringify({ "@id": "urn:uuid:" + crypto.randomUUID(), name: "x".repeat(2000000) }));
  await topicFolder("NoUUID", "No UUID", { "@id": "https://evil.example.com/" });
  await topicFolder("NotObject", "", { "@id": ["urn:uuid:1"] });
  await fs.mkdir(path.join(serverDir, "NotJSON"));
  await fs.writeFile(path.join(serverDir, "NotJSON", "main.jsonld"), "<script>alert(1)</script>");
  await topicFolder("Name", "Evil\x00\nname <img src=x onerror=alert(1)> " + "y".repeat(2000));
  share("1", "/Huge");
  share("2", "/NoUUID");
  share("3", "/NotObject");
  share("4", "/NotJSON");
  share("5", "/Name");
  share("6", "/../Name");
  share("7", "/Name/../Huge");
  let sharedTopics = new SharedTopics();

  await sharedTopics.refresh();

  expect(sharedTopics.available.length).toBe(1);
  let name = sharedTopics.available.first.name;
  expect(name).not.toContain("\x00");
  expect(name).not.toContain("\n");
  expect(name.length).toBeLessThanOrEqual(1000);
  expect(sharedTopics.available.first.share.id).toBe("5");
});

test("A server error of one Files account doesn't stop the others", async () => {
  let errors: Error[] = [];
  account.errorCallback = ex => errors.push(ex);
  appGlobal.remoteApp.kyCreate = async () => ({ get: async () => { throw new Error("Server down"); } });
  let sharedTopics = new SharedTopics();
  await sharedTopics.refresh();
  expect(errors.map(ex => ex.message)).toContain("Server down");
  expect(sharedTopics.available.isEmpty).toBe(true);
});

test("The config of a shared topic is sanitized when read", () => {
  let good = { filesAccountID: account.id, shareID: "1", path: "/Marketing", shareName: "Marketing", ownerName: "Alice", canEdit: true, lastMod: 1765000000000, name: "Marketing", topicID: crypto.randomUUID() };
  let imp = TopicImport.fromConfigJSON(good);
  expect(imp.share.account).toBe(account);
  expect(imp.readonly).toBe(false);
  expect(TopicImport.fromConfigJSON(imp.toConfigJSON()).toConfigJSON()).toEqual(imp.toConfigJSON());

  for (let bad of [
    { filesAccountID: "other" },
    { path: "Marketing" },
    { path: { length: 1 } },
    { shareID: "" },
    { topicID: "../../etc" },
  ]) {
    expect(() => TopicImport.fromConfigJSON({ ...good, ...bad }), JSON.stringify(bad)).toThrow();
  }
  expect(() => TopicImport.fromConfigJSON(null)).toThrow();
  let hostile = TopicImport.fromConfigJSON({ ...good, shareName: "../../etc", name: "a\x00\nb", canEdit: "yes" });
  expect(hostile.share.name).not.toContain("/");
  expect(hostile.name).toBe("a  b");
  expect(hostile.readonly).toBe(true);
});

test("The shared copy of a linked email or file, only under the name computed from the link", async () => {
  let { EMailLink } = await import("../../../../logic/Topic/Link/EMailLink");
  let { FileLink } = await import("../../../../logic/Topic/Link/FileLink");
  let { FolderLink } = await import("../../../../logic/Topic/Link/FolderLink");
  let { Topic } = await import("../../../../logic/Topic/Topic");
  let hash = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
    byte => byte.toString(16).padStart(2, "0")).join("").substring(0, 16);
  await topicFolder("Marketing", "Marketing");
  let links = path.join(serverDir, "Marketing", ".links");
  await fs.mkdir(links);
  let email = new EMailLink(new Topic());
  email.targetID = "mid:offer@example.com";
  let file = new FileLink(new Topic());
  file.targetID = "https://cloud.example.com/Offer.pdf";
  let other = new EMailLink(new Topic());
  other.targetID = "mid:other@example.com";
  let hostile = new EMailLink(new Topic());
  hostile.targetID = "mid:hostile@example.com";
  let folder = new FolderLink(new Topic());
  folder.targetID = "https://cloud.example.com/Docs/";
  await fs.writeFile(path.join(links, await hash(email.targetID) + ".eml"), "Subject: Offer\r\n\r\nHello\r\n");
  await fs.writeFile(path.join(links, await hash(file.targetID) + ".pdf"), "%PDF");
  // Not the type of the link, a folder, not our hash, and a name that is not an extension
  await fs.writeFile(path.join(links, await hash(hostile.targetID) + ".exe"), "MZ");
  await fs.mkdir(path.join(links, await hash(hostile.targetID) + ".eml"));
  await fs.writeFile(path.join(links, "evil.eml"), "x");
  await fs.writeFile(path.join(links, await hash(folder.targetID) + ".bin"), "x");
  await fs.writeFile(path.join(links, await hash(file.targetID) + ".pdf.exe"), "MZ");
  share("1", "/Marketing");
  let sharedTopics = new SharedTopics();
  await sharedTopics.refresh();
  let imp = sharedTopics.available.first;

  let emailFile = await imp.linkContent(email);
  expect(emailFile.name).toBe(await hash(email.targetID) + ".eml");
  await emailFile.download();
  expect(await emailFile.contents.text()).toContain("Subject: Offer");
  expect((await imp.linkContent(file)).name).toBe(await hash(file.targetID) + ".pdf");
  expect(await imp.linkContent(other)).toBeNull();
  expect(await imp.linkContent(hostile)).toBeNull();
  expect(await imp.linkContent(folder)).toBeNull();
  // The local copy of the shared file stays in the cache folder of the Files account
  expect(emailFile.filepathLocal.startsWith(path.join(tempDir, "files", "cloud", account.id) + "/")).toBe(true);
});
