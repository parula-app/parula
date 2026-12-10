/**
 * The topics on a Files account (Settings | Topics | stored on), to sync them between the devices of the user.
 * Runs against an in-process WebDAV server, like webdavStorage.test.ts.
 */
// @vitest-environment happy-dom
import "../../../frontend/Util/happyDOMForDOMPurify"; // reading a `.md` file sanitizes its HTML
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { Person } from "../../../../logic/Abstract/Person";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import { Topic } from "../../../../logic/Topic/Topic";
import { Paragraph } from "../../../../logic/Topic/PageContent";
import { TopicAccount } from "../../../../logic/Topic/TopicAccount";
import { FileTopicStorage } from "../../../../logic/Topic/File/FileTopicStorage";
import { createRootTopic, newTopicAccountForProtocol, readTopicAccounts, setContentStorage, syncContentStorage, topicFilesAccounts } from "../../../../logic/Topic/TopicAccounts";
import { WebDAVAccount } from "../../../../logic/Files/WebDAV/WebDAVAccount";
import { DummyFileStorage } from "../../../../logic/Files/Store/DummyFileStorage";
import { myHarddrive } from "../../../../logic/Files/Harddrive/HarddriveAccount";
import { InProcessSQLiteDatabase } from "../../util/inProcessSQLite";
import * as webdavServer from "webdav-server";
import * as webdavClient from "webdav";
import * as fs from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const v2 = (webdavServer as any).v2;
let server: any;
let serverURL: string;
/** Checks the files on the server, without our classes */
let verify: webdavClient.WebDAVClient;

beforeAll(async () => {
  let tempDir = mkdtempSync(path.join(tmpdir(), "topic-server-test-"));
  let serverDir = path.join(tempDir, "server");
  for (let i = 1; i <= 7; i++) { // one or two per test, because the files stay on the server
    await fs.mkdir(path.join(serverDir, "cloud" + i), { recursive: true });
  }
  appGlobal.me = new Person();
  appGlobal.me.name = "Fred Test";
  appGlobal.remoteApp = {
    getSQLiteDatabase: (filename: string) =>
      new InProcessSQLiteDatabase(path.join(tempDir, filename)),
    getFilesDir: () => tempDir,
    createWebDAVClient: (url: string, options: any) => webdavClient.createClient(url, options),
    // The backend functions that `WebDAVFile` uses for its local copies, as in desktop/backend/backend.ts
    async writeFile(filePath: string, permissions: number, contents: Uint8Array) {
      await fs.rm(filePath, { force: true });
      await fs.writeFile(filePath, contents, { mode: permissions });
    },
    readFile: (filePath: string) => fs.readFile(filePath),
    deleteFile: (filePath: string) => fs.unlink(filePath),
    fs,
    path: {
      dirname: path.dirname,
      join: path.join,
    },
  } as any;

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
  verify = webdavClient.createClient(serverURL, { username: "fred", password: "secret" });
});

afterAll(async () => {
  await new Promise<void>(resolve => server.stop(() => resolve()));
});

let root: Topic;
beforeEach(() => {
  appGlobal.topicAccounts.clear();
  appGlobal.fileSharingAccounts.clear();
  root = createRootTopic("Fred");
  root.children.clear();
  root.dbID = null;
});

afterEach(async () => {
  for (let account of appGlobal.topicAccounts.contents) {
    await account.deleteIt();
  }
  appGlobal.fileSharingAccounts.clear();
  vi.restoreAllMocks();
});

/** A Files account with the folder `/<folder>/` on the server as its top folder */
function newFilesAccount(folder: string, password = "secret"): WebDAVAccount {
  let account = new WebDAVAccount();
  account.storage = new DummyFileStorage();
  account.url = serverURL + folder + "/";
  account.username = "fred";
  account.password = password;
  account.authMethod = AuthMethod.Password;
  appGlobal.fileSharingAccounts.add(account);
  return account;
}

async function newAccount(): Promise<TopicAccount> {
  let account = newTopicAccountForProtocol("topic-local");
  account.name = "Test topics";
  account.saveAsLocalFiles = false;
  await account.save();
  root.account = account;
  account.topics.add(root);
  await root.save();
  await setContentStorage(account);
  appGlobal.topicAccounts.add(account);
  return account;
}

async function newTopic(parent: Topic, name: string, html?: string): Promise<Topic> {
  let topic = await parent.newChild(name);
  if (html) {
    let paragraph = new Paragraph(topic);
    paragraph.rawHTMLDangerous = html;
    await topic.save();
  }
  return topic;
}

async function onServer(file: string): Promise<string> {
  return await verify.getFileContents(file, { format: "text" }) as string;
}

async function namesOnServer(folder: string): Promise<string[]> {
  return (await verify.getDirectoryContents(folder) as webdavClient.FileStat[]).map(stat => stat.basename).sort();
}

/** Like the app on another device of the user, with the same Files account: only the files on the server, no database
 * @param cloudFolder The top folder of the Files account on the server
 * @returns its topic account, with the topics read from the server */
async function otherDevice(cloudFolder: string): Promise<TopicAccount> {
  let other = new TopicAccount();
  other.name = "Other device";
  other.storage = { saveAccount: async () => {}, deleteAccount: async () => {}, saveTopic: async () => {}, deleteTopic: async () => {} };
  other.saveAsLocalFiles = false;
  let otherRoot = new Topic();
  otherRoot.id = "root";
  otherRoot.name = "Fred";
  otherRoot.account = other;
  other.topics.add(otherRoot);
  other.filesAccountID = newFilesAccount(cloudFolder).id;
  await setContentStorage(other);
  return other;
}

test("The Files accounts for the topics are all but this computer", () => {
  let cloud = newFilesAccount("cloud1");
  appGlobal.fileSharingAccounts.add(myHarddrive);
  expect(topicFilesAccounts().contents).toEqual([cloud]);
});

test("Topics move to a Files account: all are written to Topics/, with progress, and another Files account gets a copy", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  await newTopic(project, "Task", "<p>Do it</p>");
  await newTopic(root, "Other");

  let cloud1 = newFilesAccount("cloud1");
  account.filesAccountID = cloud1.id;
  await account.save();
  let progress: number[][] = [];
  await setContentStorage(account, (done, total) => progress.push([done, total]));
  expect(await namesOnServer("/cloud1/Topics")).toEqual(["Other.jsonld", "Other.md", "Project"]);
  expect(await onServer("/cloud1/Topics/Project/Task.md")).toContain("Do it");
  expect(progress.length).toBeGreaterThanOrEqual(3);
  expect(progress.at(-1)[0]).toBe(progress.at(-1)[1]);

  // Later changes go to the server
  await newTopic(project, "Step", "<p>First</p>");
  expect(await onServer("/cloud1/Topics/Project/Step.md")).toContain("First");

  // Another Files account: a copy there, and the old one keeps its files
  let cloud2 = newFilesAccount("cloud2");
  account.filesAccountID = cloud2.id;
  await account.save();
  await setContentStorage(account);
  expect(await onServer("/cloud2/Topics/Project/Step.md")).toContain("First");
  expect(await onServer("/cloud2/Topics/Project/main.md")).toContain("The plan");
  expect(await namesOnServer("/cloud1/Topics")).toEqual(["Other.jsonld", "Other.md", "Project"]);
  expect(account.contentStorage.length).toBe(1);
  expect(account.contentStorage.first.folder.account).toBe(cloud2);

  // The setting survives the next start
  let config = account.toConfigJSON();
  let read = new TopicAccount();
  read.fromConfigJSON(config);
  expect(read.filesAccountID).toBe(cloud2.id);
  expect(read.filesAccount).toBe(cloud2);

  // Back to this computer only
  account.filesAccountID = null;
  await setContentStorage(account);
  expect(account.contentStorage.isEmpty).toBe(true);
});

test("Sync between devices: Changes and new topics of another device come in, and syncing again makes no copies", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Shared plan", "<p>Version 1</p>");
  account.filesAccountID = newFilesAccount("cloud3").id;
  await setContentStorage(account);

  // The other device reads the topics from the server
  let other = await otherDevice("cloud3");
  let otherProject = other.topics.find(topic => topic.id == project.id);
  expect((otherProject.content.first as Paragraph).rawHTMLDangerous).toContain("Version 1");
  // ... and changes it, and adds a topic
  await new Promise(resolve => setTimeout(resolve, 1100)); // the file times are in seconds
  (otherProject.content.first as Paragraph).rawHTMLDangerous = "<p>Version 2</p>";
  await otherProject.save();
  await otherProject.newChild("From the laptop");

  await syncContentStorage(account);
  expect((project.content.first as Paragraph).rawHTMLDangerous).toContain("Version 2");
  expect(project.children.contents.map(topic => topic.name)).toEqual(["From the laptop"]);
  let count = account.topics.length;
  await syncContentStorage(account);
  await syncContentStorage(account);
  expect(account.topics.length).toBe(count);
  expect(root.children.contents.map(topic => topic.name)).toEqual(["Shared plan"]);
});

test("Other storages of single topics stay when the Files account of the topics changes", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  let cloud = newFilesAccount("cloud7");
  await cloud.login(false);
  await cloud.sync();
  let top = cloud.rootDirs.first;
  let branch = new FileTopicStorage(await top.createSubDirectory("Shared project"), project);
  account.contentStorage.add(branch);

  account.filesAccountID = cloud.id;
  await setContentStorage(account);
  expect(account.contentStorage.contents).toContain(branch);
  expect(account.contentStorage.length).toBe(2);
  expect(await namesOnServer("/cloud7/Topics")).toEqual(["Project.jsonld", "Project.md"]);

  account.filesAccountID = null;
  await setContentStorage(account);
  expect(account.contentStorage.contents).toEqual([branch]);
  account.contentStorage.clear();
});

test("A Files account that can't be reached: setContentStorage() throws, and nothing is written", async () => {
  let account = await newAccount();
  await newTopic(root, "Project", "<p>The plan</p>");
  account.filesAccountID = newFilesAccount("cloud4", "wrong password").id;
  await expect(setContentStorage(account)).rejects.toThrow();
  expect(account.contentStorage.isEmpty).toBe(true);
});

test("At the start, the app doesn't wait for the server", async () => {
  let account = await newAccount();
  let cloud = newFilesAccount("cloud5");
  account.filesAccountID = cloud.id;
  await account.save();
  let list = vi.spyOn(WebDAVAccount.prototype, "readFromDB").mockImplementation(() => new Promise(() => {})); // never answers
  appGlobal.topicAccounts.clear();
  let accounts = await readTopicAccounts();
  expect(accounts.find(other => other.id == account.id)).toBeTruthy();
  expect(list).toHaveBeenCalled();
  appGlobal.topicAccounts.add(account);
});

test("The Files account in the config: only an account ID", () => {
  let account = new TopicAccount();
  account.name = "Topics";
  let config = account.toConfigJSON();
  for (let hostile of ["../../etc", "a/b", "$(id)", "`id`", "<img src=x onerror=alert(1)>", "C:\\x", { id: "x" }]) {
    account.fromConfigJSON({ ...config, filesAccountID: hostile });
    expect(account.filesAccountID).toBeNull();
  }
  account.fromConfigJSON({ ...config, filesAccountID: "account3_7-x" });
  expect(account.filesAccountID).toBe("account3_7-x");
  expect(account.filesAccount).toBeNull(); // no such account
});

test("Hostile names on the server stay names: no path, no HTML, only requests inside Topics/", async () => {
  let account = await newAccount();
  let cloud = newFilesAccount("cloud6");
  account.filesAccountID = cloud.id;
  await setContentStorage(account);
  await cloud.login(false);
  let hostile = ["../../evil.md", "..\\evil.md", "/etc/passwd.md", "C:\\evil.md", "$(id).md", "`id`.md", "<img src=x onerror=alert(1)>.md", "NUL.md", "a\x01b.md"];
  let topicsPath = account.contentStorage.first.folder.path;
  let realList = cloud.client.getDirectoryContents.bind(cloud.client);
  vi.spyOn(cloud.client, "getDirectoryContents").mockImplementation(async (dirPath: string, options?: any) => {
    let stats = await realList(dirPath, options) as webdavClient.FileStat[];
    if (dirPath != topicsPath) {
      return stats;
    }
    return [...stats, ...hostile.map(name => ({ filename: topicsPath + name, basename: name, type: "file", size: 10, lastmod: new Date(Date.now() + 5000).toUTCString(), etag: "x", mime: "text/markdown" }))] as any;
  });
  let realGet = cloud.client.getFileContents.bind(cloud.client);
  vi.spyOn(cloud.client, "getFileContents").mockImplementation(async (filePath: string, options?: any) => {
    if (hostile.some(name => filePath == topicsPath + name)) {
      return new TextEncoder().encode("<script>alert(1)</script> $(id) [x](javascript:alert(1))").buffer as any;
    }
    return await realGet(filePath, options);
  });
  let requests: string[] = [];
  for (let method of ["putFileContents", "createDirectory", "moveFile", "copyFile", "deleteFile"] as const) {
    let real = (cloud.client as any)[method].bind(cloud.client);
    vi.spyOn(cloud.client, method).mockImplementation(async (...args: any[]) => {
      requests.push(...args.filter(arg => typeof arg == "string"));
      return await real(...args);
    });
  }

  await syncContentStorage(account);
  for (let request of requests) {
    expect(request.startsWith(topicsPath)).toBe(true);
    expect(request.split("/")).not.toContain("..");
    expect(request).not.toContain("\\");
  }
  for (let topic of root.children) {
    expect(topic.name).not.toContain("/");
    expect(topic.name).not.toContain("\\");
    expect(topic.toHTML()).not.toContain("<img");
    for (let content of topic.content) {
      expect((content as Paragraph).rawHTMLDangerous).not.toContain("<script");
      expect((content as Paragraph).rawHTMLDangerous).not.toContain("<a"); // `javascript:` stays text
    }
  }
  expect(root.children.length).toBeGreaterThan(3); // read, as topics with harmless names
  expect(root.children.contents.map(topic => topic.name)).toContain("etcpasswd");
});
