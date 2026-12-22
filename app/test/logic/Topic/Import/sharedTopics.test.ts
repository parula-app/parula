/**
 * The topics that others shared with us: the share listing of a fake Nextcloud OCS API,
 * and the shared folders on an in-process WebDAV server. All that the server sends is hostile.
 */
// @vitest-environment happy-dom
import "../../../frontend/Util/happyDOMForDOMPurify";
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import { NextcloudAccount } from "../../../../logic/Files/Nextcloud/NextcloudAccount";
import { DummyFileStorage } from "../../../../logic/Files/Store/DummyFileStorage";
import { Directory } from "../../../../logic/Files/Directory";
import { SharedTopics } from "../../../../logic/Topic/Import/SharedTopics";
import { TopicImport } from "../../../../logic/Topic/Import/TopicImport";
import { FileTopicStorage } from "../../../../logic/Topic/File/FileTopicStorage";
import { Topic } from "../../../../logic/Topic/Topic";
import { TopicAccount } from "../../../../logic/Topic/TopicAccount";
import { setContentStorage, syncContentStorage } from "../../../../logic/Topic/TopicAccounts";
import { TopicPart } from "../../../../logic/Topic/Share/TopicShare";
import { EMailLink } from "../../../../logic/Topic/Link/EMailLink";
import { FileLink } from "../../../../logic/Topic/Link/FileLink";
import { FolderLink } from "../../../../logic/Topic/Link/FolderLink";
import { myHarddrive } from "../../../../logic/Files/Harddrive/HarddriveAccount";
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
let nextcloud: NextcloudAccount;
let account: TopicAccount;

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
    async listDirectoryContents(dirPath: string, withStats = true, includeHidden = false) {
      let files = [];
      for (let entry of await fs.readdir(dirPath, { withFileTypes: true })) {
        if (!includeHidden && entry.name[0] == "." || !entry.isDirectory() && !entry.isFile()) {
          continue;
        }
        let filePath = path.join(entry.parentPath, entry.name);
        let stat = withStats ? await fs.stat(filePath) : null;
        files.push({ name: entry.name, path: filePath, isDirectory: entry.isDirectory(), size: stat?.size, lastMod: stat?.mtime });
      }
      return files;
    },
    fs,
    path: { dirname: path.dirname, join: path.join },
  } as any;
  nextcloud = newNextcloud();
  appGlobal.fileSharingAccounts.replaceAll([nextcloud]);
  account = newTopicAccount();
  appGlobal.topicAccounts.replaceAll([account]);
});

/** Our account on the server. Each device of the user has its own. */
function newNextcloud(): NextcloudAccount {
  let nextcloud = new NextcloudAccount();
  nextcloud.id = "nc" + Math.random().toString().substring(2);
  nextcloud.storage = new DummyFileStorage();
  nextcloud.url = serverURL;
  nextcloud.username = "fred";
  nextcloud.password = "secret";
  nextcloud.authMethod = AuthMethod.Password;
  return nextcloud;
}

/** Our topics, without database */
function newTopicAccount(): TopicAccount {
  let account = new TopicAccount();
  account.id = "topics" + Math.random().toString().substring(2);
  account.storage = { saveAccount: async () => {}, deleteAccount: async () => {}, saveTopic: async () => {}, deleteTopic: async () => {} };
  account.saveAsLocalFiles = false;
  let root = new Topic();
  root.id = "root"; // like `createRootTopic()`
  root.name = "Fred";
  root.account = account;
  account.topics.add(root);
  return account;
}

function rootOf(topicAccount = account): Topic {
  return topicAccount.topics.find(topic => !topic.parent);
}

/** A folder on the server with the files that `FileTopicStorage` writes for a topic with sub-topics */
async function topicFolder(folder: string, name: string, extra: any = {}): Promise<string> {
  let dir = path.join(serverDir, folder);
  await fs.mkdir(dir, { recursive: true });
  let id = crypto.randomUUID();
  await fs.writeFile(path.join(dir, "main.jsonld"), JSON.stringify({ "@context": "https://schema.org/", "@type": "CreativeWork", "@id": "urn:uuid:" + id, name, ...extra }));
  await fs.writeFile(path.join(dir, "main.md"), "The text\n");
  return id;
}

async function subTopic(folder: string, name: string) {
  await fs.writeFile(path.join(serverDir, folder, name + ".jsonld"), JSON.stringify({ "@id": "urn:uuid:" + crypto.randomUUID(), name }));
  await fs.writeFile(path.join(serverDir, folder, name + ".md"), "Sub text\n");
}

function share(id: string, sharePath: string, extra: any = {}) {
  shares.push({ id, share_type: 0, uid_owner: "alice", displayname_owner: "Alice", permissions: 31, path: sharePath, item_type: "folder", item_mtime: 1765000000, ...extra });
}

function names(topics: Topic[]): string[] {
  return topics.map(topic => topic.name).sort();
}

test("Adds the shared folders that are topics under the topic of the person or group who shared them", async () => {
  await topicFolder("Marketing", "Marketing 2027");
  await subTopic("Marketing", "Budget");
  await topicFolder("Shared/Sales", "Sales");
  await topicFolder("Team", "Team plan");
  await fs.mkdir(path.join(serverDir, "Photos"));
  await fs.writeFile(path.join(serverDir, "Photos", "main.md"), "Not a topic, there's no main.jsonld");
  await fs.writeFile(path.join(serverDir, "notes.jsonld"), "{}");
  share("1", "/Marketing");
  share("2", "/Shared/Sales", { permissions: 17 });
  share("3", "/Team", { share_type: 1, share_with: "sales-team", share_with_displayname: "Sales team" });
  share("4", "/Photos");
  share("5", "/notes.jsonld", { item_type: "file" });
  share("6", "/Gone");
  let sharedTopics = new SharedTopics();
  let notified: TopicImport[][] = [];
  sharedTopics.onNew = imports => notified.push(imports);

  await sharedTopics.refresh();

  expect(names(rootOf().children.contents)).toEqual(["Alice", "Sales team"]);
  let alice = rootOf().children.find(topic => topic.name == "Alice");
  expect(names(alice.children.contents)).toEqual(["Marketing 2027", "Sales"]);
  let marketing = alice.children.find(topic => topic.name == "Marketing 2027");
  expect(names(marketing.children.contents)).toEqual(["Budget"]);
  expect(names(rootOf().children.find(topic => topic.name == "Sales team").children.contents)).toEqual(["Team plan"]);
  let imp = TopicImport.of(marketing.children.first);
  expect(imp.topic).toBe(marketing);
  expect(imp.readonly).toBe(false);
  expect(imp.showBanner).toBe(true);
  expect(TopicImport.of(alice.children.find(topic => topic.name == "Sales")).readonly).toBe(true);
  expect(TopicImport.of(alice)).toBeNull();
  expect(account.imports.length).toBe(3);
  expect(notified.length).toBe(1);
  expect(notified[0].length).toBe(3);

  // Once
  await sharedTopics.refresh();
  expect(notified.length).toBe(1);
  expect(alice.children.length).toBe(2);
  expect(account.topics.length).toBe(1 + 2 + 3 + 1);
});

test("Syncs a shared topic again only when its folder changed", async () => {
  await topicFolder("Marketing", "Marketing");
  share("1", "/Marketing");
  let sharedTopics = new SharedTopics();
  await sharedTopics.refresh();
  let marketing = account.imports.first.topic;
  let downloads = vi.spyOn(nextcloud.client, "getFileContents");

  await sharedTopics.refresh();
  expect(downloads).not.toHaveBeenCalled();

  // The other user added a sub-topic, in the same second
  await subTopic("Marketing", "Plan");
  await sharedTopics.refresh();
  expect(names(marketing.children.contents)).toEqual(["Plan"]);
  downloads.mockRestore();
});

test("Hostile shared folders are not added", async () => {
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
  share("5", "/Name", { uid_owner: "../../etc", displayname_owner: "Evil\x00/../owner" });
  share("6", "/../Name");
  share("7", "/Name/../Huge");
  let sharedTopics = new SharedTopics();

  await sharedTopics.refresh();

  expect(account.imports.length).toBe(1);
  let imp = account.imports.first;
  expect(imp.share.id).toBe("5");
  expect(imp.name).not.toContain("\x00");
  expect(imp.name).not.toContain("\n");
  expect(imp.name.length).toBeLessThanOrEqual(1000);
  expect(imp.topic.parent.name).not.toContain("\x00");
});

test("A server error of one Files account doesn't stop the others", async () => {
  let errors: Error[] = [];
  nextcloud.errorCallback = ex => errors.push(ex);
  appGlobal.remoteApp.kyCreate = async () => ({ get: async () => { throw new Error("Server down"); } });
  let sharedTopics = new SharedTopics();
  await sharedTopics.refresh();
  expect(errors.map(ex => ex.message)).toContain("Server down");
  expect(account.imports.isEmpty).toBe(true);
});

test("A removed shared topic stays removed, and its files stay on the server", async () => {
  await topicFolder("Marketing", "Marketing");
  share("1", "/Marketing");
  let sharedTopics = new SharedTopics();
  await sharedTopics.refresh();
  let imp = account.imports.first;

  await imp.topic.deleteIt();
  expect(imp.topic).toBeNull();
  expect(imp.removed).toBe(true);
  expect(await fs.readdir(path.join(serverDir, "Marketing"))).toContain("main.jsonld");

  await sharedTopics.refresh();
  expect(account.imports.contents).toEqual([imp]);
  expect(imp.topic).toBeNull();
  expect(names(rootOf().children.first.children.contents)).toEqual([]);
  let restored = TopicImport.fromConfigJSON(imp.toConfigJSON(), account);
  expect(restored.removed).toBe(true);
});

test("When the owner stops sharing, the topic stays read-only, and the user can keep it", async () => {
  await topicFolder("Marketing", "Marketing");
  share("1", "/Marketing");
  let sharedTopics = new SharedTopics();
  await sharedTopics.refresh();
  let imp = account.imports.first;
  let marketing = imp.topic;
  expect(imp.readonly).toBe(false);

  shares = [];
  await sharedTopics.refresh();
  expect(imp.isShared).toBe(false);
  expect(imp.readonly).toBe(true);
  expect(imp.topic).toBe(marketing);

  await imp.keep();
  expect(account.imports.isEmpty).toBe(true);
  expect(TopicImport.of(marketing)).toBeNull();
  expect(account.topics.contents).toContain(marketing);
});

test("Moves topics, but not into or out of a topic that another user shared", async () => {
  await topicFolder("Marketing", "Marketing");
  await subTopic("Marketing", "Budget");
  share("1", "/Marketing");
  let sharedTopics = new SharedTopics();
  await sharedTopics.refresh();
  let marketing = account.imports.first.topic;
  let budget = marketing.children.first;
  let work = await rootOf().newChild("Work");
  let plan = await rootOf().newChild("Plan");

  await plan.moveTo(work);
  expect(plan.parent).toBe(work);
  expect(rootOf().children.contents).not.toContain(plan);
  await marketing.moveTo(work);
  expect(marketing.parent).toBe(work);
  expect(TopicImport.of(budget).topic).toBe(marketing);

  await expect(plan.moveTo(budget)).rejects.toThrow();
  await expect(budget.moveTo(work)).rejects.toThrow();
  expect(budget.canMove).toBe(false);
  expect(marketing.canMove).toBe(true);
  expect(plan.canMove).toBe(true);
  expect(rootOf().canMove).toBe(false);
  await expect(work.moveTo(plan)).rejects.toThrow();
  await expect(work.moveTo(work)).rejects.toThrow();
  expect(budget.parent).toBe(marketing);
});

test("A shared topic that we may change keeps the parts that the owner shares", async () => {
  await topicFolder("Marketing", "Marketing", { sharedParts: ["notes", "subtopics", "evil"] });
  share("1", "/Marketing");
  let sharedTopics = new SharedTopics();
  await sharedTopics.refresh();
  let imp = account.imports.first;
  expect(imp.parts).toEqual([TopicPart.Notes, TopicPart.Subtopics]);

  // After the start of the app
  let restarted = newTopicAccount();
  let topic = account.imports.first.topic;
  topic.parent.children.remove(topic);
  topic.parent = rootOf(restarted);
  rootOf(restarted).children.add(topic);
  for (let other of [topic, ...topic.descendants]) {
    other.account = restarted;
    restarted.topics.add(other);
  }
  let json = imp.toConfigJSON();
  json.parts.push("evil", "../x");
  let restored = TopicImport.fromConfigJSON(json, restarted);
  restarted.imports.add(restored);
  appGlobal.topicAccounts.replaceAll([restarted]);
  restored.findTopic();
  expect(restored.topic).toBe(topic);
  await restored.sync();
  expect(restored.parts).toEqual([TopicPart.Notes, TopicPart.Subtopics]);

  topic.name = "Marketing and sales";
  await topic.save();
  let written = JSON.parse(await fs.readFile(path.join(serverDir, "Marketing", "main.jsonld"), "utf8"));
  expect(written.name).toBe("Marketing and sales");
  expect(written.sharedParts).toEqual(["notes", "subtopics"]);
});

test("A read-only shared topic is never written", async () => {
  await topicFolder("Marketing", "Marketing");
  share("1", "/Marketing", { permissions: 1 });
  let sharedTopics = new SharedTopics();
  await sharedTopics.refresh();
  let topic = account.imports.first.topic;
  let before = await fs.readFile(path.join(serverDir, "Marketing", "main.jsonld"), "utf8");
  topic.name = "Changed";
  await topic.save();
  await topic.newChild("New");
  expect(await fs.readFile(path.join(serverDir, "Marketing", "main.jsonld"), "utf8")).toBe(before);
  expect(await fs.readdir(path.join(serverDir, "Marketing"))).not.toContain("New.md");
});

test("The config of a shared topic is sanitized when read", () => {
  let good = { filesAccountID: nextcloud.id, shareID: "1", path: "/Marketing", shareName: "Marketing", ownerName: "Alice",
    from: { id: "alice", name: "Alice", isGroup: false }, canEdit: true, name: "Marketing", topicID: crypto.randomUUID(), parts: ["notes"] };
  let imp = TopicImport.fromConfigJSON(good, account);
  expect(imp.share.account).toBe(nextcloud);
  expect(imp.readonly).toBe(false);
  expect(TopicImport.fromConfigJSON(imp.toConfigJSON(), account).toConfigJSON()).toEqual(imp.toConfigJSON());

  for (let bad of [
    { filesAccountID: "other" },
    { path: "Marketing" },
    { path: { length: 1 } },
    { shareID: "" },
    { topicID: "../../etc" },
    { topicID: null },
    { from: { id: "" } },
  ]) {
    expect(() => TopicImport.fromConfigJSON({ ...good, ...bad }, account), JSON.stringify(bad)).toThrow();
  }
  expect(() => TopicImport.fromConfigJSON(null, account)).toThrow();
  let hostile = TopicImport.fromConfigJSON({ ...good, shareName: "../../etc", name: "a\x00\nb", canEdit: "yes", parts: "notes", isShared: "no" }, account);
  expect(hostile.share.name).not.toContain("/");
  expect(hostile.name).toBe("a  b");
  expect(hostile.readonly).toBe(true);
  expect(hostile.parts.length).toBeGreaterThan(1);
});

test("The shared copy of a linked email or file, only under the name computed from the link, and of its type", async () => {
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
  let hostileFile = new FileLink(new Topic());
  hostileFile.targetID = "https://cloud.example.com/Evil.pdf";
  let folder = new FolderLink(new Topic());
  folder.targetID = "https://cloud.example.com/Docs/";
  await fs.writeFile(path.join(links, await hash(email.targetID) + ".eml"), "Subject: Offer\r\n\r\nHello\r\n");
  await fs.writeFile(path.join(links, await hash(file.targetID) + ".pdf"), "%PDF");
  // Not the type of the link, not our hash, a name that is not an extension, and a file for a folder
  await fs.writeFile(path.join(links, await hash(hostile.targetID) + ".exe"), "MZ");
  await fs.writeFile(path.join(links, "evil.eml"), "x");
  await fs.writeFile(path.join(links, await hash(hostileFile.targetID) + ".pdf.exe"), "MZ");
  await fs.writeFile(path.join(links, await hash(folder.targetID) + ".bin"), "x");
  share("1", "/Marketing");
  let sharedTopics = new SharedTopics();
  await sharedTopics.refresh();
  let imp = account.imports.first;

  let emailFile = await imp.linkContent(email);
  expect(emailFile.name).toBe(await hash(email.targetID) + ".eml");
  expect((await imp.linkContent(file)).name).toBe(await hash(file.targetID) + ".pdf");
  expect(await imp.linkContent(other)).toBeNull();
  expect(await imp.linkContent(hostile)).toBeNull();
  expect(await imp.linkContent(hostileFile)).toBeNull();
  expect(await imp.linkContent(folder)).toBeNull();
  expect(emailFile).not.toBeInstanceOf(Directory);
});

/** Device A and device B of the same user, with their topics in `Topics/` of the same server */
async function twoDevices() {
  let devices = [];
  for (let device of ["A", "B"]) {
    let topicAccount = newTopicAccount();
    let filesAccount = newNextcloud();
    appGlobal.fileSharingAccounts.replaceAll([filesAccount]);
    appGlobal.topicAccounts.replaceAll([topicAccount]);
    topicAccount.filesAccountID = filesAccount.id;
    await setContentStorage(topicAccount);
    devices.push({ topicAccount, filesAccount, sharedTopics: new SharedTopics() });
  }
  return devices;
}

async function onDevice(device: { topicAccount: TopicAccount, filesAccount: NextcloudAccount }) {
  appGlobal.fileSharingAccounts.replaceAll([device.filesAccount]);
  appGlobal.topicAccounts.replaceAll([device.topicAccount]);
  await syncContentStorage(device.topicAccount);
}

test("All devices of the user have the shared topic in the same place, and no copy of it in our Topics folder", async () => {
  await topicFolder("Marketing", "Marketing");
  await subTopic("Marketing", "Budget");
  share("1", "/Marketing");
  let [a, b] = await twoDevices();

  await onDevice(a);
  await a.sharedTopics.refresh();
  let aliceA = rootOf(a.topicAccount).children.find(topic => topic.name == "Alice");
  let work = await rootOf(a.topicAccount).newChild("Work");
  await a.topicAccount.imports.first.topic.moveTo(work);
  await syncContentStorage(a.topicAccount);
  // Our own topics, but not the shared ones
  expect((await fs.readdir(path.join(serverDir, "Topics"))).sort()).toEqual([".shared-with-me.json", "Alice.jsonld", "Alice.md", "Work"]);
  expect((await fs.readdir(path.join(serverDir, "Topics", "Work"))).sort()).toEqual(["main.jsonld", "main.md"]);

  await onDevice(b);
  await b.sharedTopics.refresh();
  let rootB = rootOf(b.topicAccount);
  expect(names(rootB.children.contents)).toEqual(["Alice", "Work"]);
  expect(rootB.children.find(topic => topic.name == "Alice").id).toBe(aliceA.id);
  let workB = rootB.children.find(topic => topic.name == "Work");
  expect(names(workB.children.contents)).toEqual(["Marketing"]);
  expect(names(workB.children.first.children.contents)).toEqual(["Budget"]);

  // Directly under the root topic
  await onDevice(a);
  await a.topicAccount.imports.first.topic.moveTo(rootOf(a.topicAccount));
  await onDevice(b);
  await b.sharedTopics.refresh();
  expect(names(rootB.children.contents)).toContain("Marketing");
  expect(workB.children.isEmpty).toBe(true);

  // Removed on device A
  await onDevice(a);
  await a.topicAccount.imports.first.topic.deleteIt();
  await onDevice(b);
  await b.sharedTopics.refresh();
  expect(names(rootB.children.contents)).not.toContain("Marketing");
  expect(b.topicAccount.imports.first.removed).toBe(true);
});

test("A hostile placements file changes nothing", async () => {
  await topicFolder("Marketing", "Marketing");
  share("1", "/Marketing");
  let [a] = await twoDevices();
  await onDevice(a);
  let mine = await rootOf(a.topicAccount).newChild("Mine");
  for (let content of ["not JSON", "[]", JSON.stringify({ "../../etc": mine.id, "__proto__": { polluted: 1 } }), "x".repeat(2000000)]) {
    await fs.writeFile(path.join(serverDir, "Topics", ".shared-with-me.json"), content);
    let sharedTopics = new SharedTopics();
    a.topicAccount.imports.first?.disconnect();
    a.topicAccount.imports.clear();
    for (let topic of rootOf(a.topicAccount).children.contents.filter(topic => topic != mine)) {
      await topic.deleteIt();
    }
    let errors = [];
    a.topicAccount.errorCallback = a.filesAccount.errorCallback = ex => errors.push(ex);
    await sharedTopics.refresh();
    expect(errors).toEqual([]);
    expect(a.topicAccount.imports.first.topic.parent.name).toBe("Alice");
    expect(({} as any).polluted).toBeUndefined();
  }
});

/** The folder on the server, listed, as the Files app shows it */
async function filesFolder(folder: string): Promise<Directory> {
  let dir = await nextcloud.findDirectoryByPath("/" + folder + "/");
  await dir.listContents();
  return dir;
}

test("A topic folder in the Files app, which the server doesn't list as shared, goes where the user chose it, read-only", async () => {
  await topicFolder("Bob/Launch", "Product launch");
  await subTopic("Bob/Launch", "Press kit");
  let sharedTopics = new SharedTopics();
  let work = await rootOf().newChild("Work");
  let dir = await filesFolder("Bob/Launch");
  expect(FileTopicStorage.isTopicFolder(dir)).toBe(true);
  expect(FileTopicStorage.isTopicFolder(await filesFolder("Bob"))).toBe(false);
  expect(sharedTopics.topicOfFolder(dir)).toBeNull();

  let topic = await sharedTopics.importFolder(dir, work);
  expect(topic.parent).toBe(work);
  expect(topic.name).toBe("Product launch");
  expect(names(topic.children.contents)).toEqual(["Press kit"]);
  expect(sharedTopics.topicOfFolder(dir)).toBe(topic);
  let imp = TopicImport.of(topic);
  expect(imp.readonly).toBe(true);
  expect(await sharedTopics.importFolder(dir, rootOf())).toBe(topic);
  expect(account.imports.length).toBe(1);

  // The server doesn't list it, but it stays, and it syncs
  await subTopic("Bob/Launch", "Website");
  await sharedTopics.refresh();
  expect(imp.isShared).toBe(true);
  expect(names(topic.children.contents)).toEqual(["Press kit", "Website"]);

  // After the start of the app
  let restored = TopicImport.fromConfigJSON(imp.toConfigJSON(), account);
  expect(restored.share.id).toBeNull();
  expect(restored.topicID).toBe(topic.id);

  // Removed, and added again
  await topic.deleteIt();
  expect(sharedTopics.topicOfFolder(dir)).toBeNull();
  let again = await sharedTopics.importFolder(dir, work);
  expect(again.parent).toBe(work);
  expect(account.imports.contents).toEqual([imp]);
  expect(imp.removed).toBe(false);

  // Deleted on the server
  await fs.rm(path.join(serverDir, "Bob", "Launch"), { recursive: true });
  await sharedTopics.refresh();
  expect(imp.isShared).toBe(false);
  expect(again.parent).toBe(work);
});

test("A hostile topic folder in the Files app can't change our topics, and isn't written", async () => {
  let sharedTopics = new SharedTopics();
  let work = await rootOf().newChild("Work");
  let plan = await work.newChild("Plan");
  // Too big, not JSON, no UUID
  await fs.mkdir(path.join(serverDir, "Huge"));
  await fs.writeFile(path.join(serverDir, "Huge", "main.jsonld"), JSON.stringify({ "@id": "urn:uuid:" + crypto.randomUUID(), name: "x".repeat(2000000) }));
  await fs.mkdir(path.join(serverDir, "NotJSON"));
  await fs.writeFile(path.join(serverDir, "NotJSON", "main.jsonld"), "<script>alert(1)</script>");
  await topicFolder("NoUUID", "No UUID", { "@id": "../../etc" });
  for (let folder of ["Huge", "NotJSON", "NoUUID"]) {
    await expect(sharedTopics.importFolder(await filesFolder(folder), work), folder).rejects.toThrow();
  }
  expect(account.imports.isEmpty).toBe(true);
  expect(names(work.children.contents)).toEqual(["Plan"]);

  // The IDs of our topics, hostile names
  await topicFolder("Evil", "Evil\x00\n<img src=x onerror=alert(1)> ", { "@id": "urn:uuid:" + work.id });
  await fs.writeFile(path.join(serverDir, "Evil", "Stolen.jsonld"), JSON.stringify({ "@id": "urn:uuid:" + plan.id, name: "Stolen" }));
  for (let name of ["CON", "COM3", "$(touch pwned) `id`", "y".repeat(250)]) {
    await fs.writeFile(path.join(serverDir, "Evil", name + ".md"), "Text\n");
  }
  let dir = await filesFolder("Evil");
  // As a server could send it, if a Files account didn't sanitize it
  dir.name = "../../C:\\CON $(id) `x`\x00";
  let topic = await sharedTopics.importFolder(dir, work);
  let imp = TopicImport.of(topic);
  for (let bad of ["/", "\\", "$", "`", "\x00"]) {
    expect(imp.share.name).not.toContain(bad);
  }
  expect(topic.id).not.toBe(work.id);
  expect(topic.name).not.toContain("\x00");
  expect(topic.name).not.toContain("\n");
  expect(work.parent).toBe(rootOf());
  expect(plan.parent).toBe(work);
  expect(plan.name).toBe("Plan");
  expect(topic.descendants).not.toContain(plan);
  expect(account.topics.contents.filter(other => other.id == plan.id)).toEqual([plan]);

  // Read-only: Our changes don't go into the folder
  let before = (await fs.readdir(path.join(serverDir, "Evil"))).sort();
  let main = await fs.readFile(path.join(serverDir, "Evil", "main.jsonld"), "utf8");
  topic.name = "Changed";
  await topic.save();
  await topic.newChild("New");
  await topic.children.first.deleteIt();
  expect((await fs.readdir(path.join(serverDir, "Evil"))).sort()).toEqual(before);
  expect(await fs.readFile(path.join(serverDir, "Evil", "main.jsonld"), "utf8")).toBe(main);

  // Not into a topic that another user shared, where its files would go into the folder of the other user
  await topicFolder("Other", "Other");
  await expect(sharedTopics.importFolder(await filesFolder("Other"), topic)).rejects.toThrow();
  expect(account.imports.length).toBe(1);
});

test("A topic folder on this computer is not added to the topics", async () => {
  let sharedTopics = new SharedTopics();
  await topicFolder("Mine", "Mine");
  let dir = myHarddrive.newDirectory("Mine");
  dir.path = path.join(serverDir, "Mine") + "/";
  expect(sharedTopics.topicOfFolder(dir)).toBeNull();
  await expect(sharedTopics.importFolder(dir, rootOf())).rejects.toThrow();
  expect(account.imports.isEmpty).toBe(true);
  expect(names(rootOf().children.contents)).toEqual([]);
});

test("A folder of our own topics on the Files account is our topic, not a new one", async () => {
  account.filesAccountID = nextcloud.id;
  await setContentStorage(account);
  let work = await rootOf().newChild("Work");
  await work.newChild("Plan");
  let sharedTopics = new SharedTopics();
  let dir = await filesFolder("Topics/Work");
  expect(FileTopicStorage.isTopicFolder(dir)).toBe(true);

  expect(sharedTopics.topicOfFolder(dir)).toBe(work);
  expect(await sharedTopics.importFolder(dir, rootOf())).toBe(work);
  expect(account.imports.isEmpty).toBe(true);
  expect(sharedTopics.topicOfFolder(await filesFolder("Topics"))).toBeNull();
});
