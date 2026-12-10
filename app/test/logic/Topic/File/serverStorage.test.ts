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
import { TopicPart, publishedBranch, shareTopic, shareableFilesAccounts, topicFolderOnServer } from "../../../../logic/Topic/Share/TopicShare";
import { Share, Sharee } from "../../../../logic/Files/Share";
import { ContactEntry } from "../../../../logic/Abstract/Person";
import type { Directory } from "../../../../logic/Files/Directory";
import type { FileOrDirectory } from "../../../../logic/Files/FileOrDirectory";
import { createRootTopic, newTopicAccountForProtocol, readTopicAccounts, setContentStorage, syncContentStorage, topicFilesAccounts } from "../../../../logic/Topic/TopicAccounts";
import { WebDAVAccount } from "../../../../logic/Files/WebDAV/WebDAVAccount";
import { DummyFileStorage } from "../../../../logic/Files/Store/DummyFileStorage";
import { myHarddrive } from "../../../../logic/Files/Harddrive/HarddriveAccount";
import { Cancelled } from "../../../../logic/util/flow/Abortable";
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
/** The files of the server on the disk */
let serverDir: string;
/** Checks the files on the server, without our classes */
let verify: webdavClient.WebDAVClient;

beforeAll(async () => {
  let tempDir = mkdtempSync(path.join(tmpdir(), "topic-server-test-"));
  serverDir = path.join(tempDir, "server");
  for (let i = 1; i <= 16; i++) { // one or two per test, because the files stay on the server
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
    // For a linked folder on this computer, as `HarddriveDirectory` lists it
    async listDirectoryContents(dirPath: string, withStats = true, includeHidden = false) {
      let files = [];
      for (let entry of await fs.readdir(dirPath, { withFileTypes: true })) {
        if (!includeHidden && entry.name[0] == ".") {
          continue;
        }
        let filePath = path.join(entry.parentPath, entry.name);
        let stat = await fs.stat(filePath);
        files.push({ name: entry.name, path: filePath, isDirectory: entry.isDirectory(), size: stat.size, lastMod: stat.mtime });
      }
      return files;
    },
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

/** Like Nextcloud: WebDAV, and shares with people. The shares are only in `shares`. */
class ShareableAccount extends WebDAVAccount {
  shares: Share[] = [];
  get disableShare(): false | string {
    return false;
  }
  async addShare(item: FileOrDirectory, sharee: Sharee, canEdit: boolean): Promise<Share> {
    if (sharee.id == "unknown") {
      throw new Error("No such user");
    }
    let share = new Share();
    share.id = String(this.shares.length + 1);
    share.item = item;
    share.sharee = sharee;
    share.canEdit = canEdit;
    this.shares.push(share);
    return share;
  }
}

function newSharee(id: string): Sharee {
  let sharee = new Sharee();
  sharee.id = id;
  sharee.name = id;
  return sharee;
}

/** A Files account with the folder `/<folder>/` on the server as its top folder */
function newFilesAccount(folder: string, password = "secret", account = new WebDAVAccount()): WebDAVAccount {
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

test("A Files account that already has the topics: only the changed ones are written, by name, time and size in the listing", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  await newTopic(project, "Task", "<p>Do it</p>");
  let other = await newTopic(root, "Other", "<p>Later</p>");
  let cloud = newFilesAccount("cloud13");
  await cloud.login(false);
  let uploads: string[] = [];
  let downloads: string[] = [];
  let realPut = cloud.client.putFileContents.bind(cloud.client);
  vi.spyOn(cloud.client, "putFileContents").mockImplementation(async (filePath: string, data: any, options?: any) => {
    uploads.push(filePath);
    let result = await realPut(filePath, data, options);
    // Like Nextcloud: the file gets the time of `X-OC-MTime`, in seconds
    let time = new Date(Number(options.headers["X-OC-MTime"]) * 1000);
    await fs.utimes(path.join(serverDir, "cloud13", filePath), time, time);
    return result;
  });
  let realGet = cloud.client.getFileContents.bind(cloud.client);
  vi.spyOn(cloud.client, "getFileContents").mockImplementation(async (filePath: string, options?: any) => {
    downloads.push(filePath);
    return await realGet(filePath, options);
  });
  account.filesAccountID = cloud.id;
  await setContentStorage(account);
  expect(uploads.length).toBeGreaterThan(0);

  // Back to this computer only, a change there, and then again to the Files account
  account.filesAccountID = null;
  await setContentStorage(account);
  (other.content.first as Paragraph).rawHTMLDangerous = "<p>Changed</p>";
  await other.save();
  uploads.length = 0;
  downloads.length = 0;
  account.filesAccountID = cloud.id;
  await setContentStorage(account);
  expect(uploads.length).toBeGreaterThan(0);
  for (let upload of uploads) {
    expect(upload).toContain("Other.");
  }
  expect(downloads).toEqual([]);
  expect(await onServer("/cloud13/Topics/Other.md")).toContain("Changed");
});

test("A server that gives the files the time of the upload, e.g. Stalwart: choosing it again writes nothing", async () => {
  // The topics change in the same second as the upload, so the server's time, in seconds, is before them
  await new Promise(resolve => setTimeout(resolve, 1000 - Date.now() % 1000));
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  await newTopic(project, "Task", "<p>Do it</p>");
  let cloud = newFilesAccount("cloud16");
  account.filesAccountID = cloud.id;
  await setContentStorage(account);
  account.filesAccountID = null;
  await setContentStorage(account);

  await cloud.login(false);
  let upload = vi.spyOn(cloud.client, "putFileContents");
  account.filesAccountID = cloud.id;
  await setContentStorage(account);
  expect(upload).not.toHaveBeenCalled();
});

test("Cancel while copying the topics to another Files account: the old one stays in use with all topics, and a new try copies the rest", async () => {
  let account = await newAccount();
  for (let i = 1; i <= 5; i++) {
    await newTopic(root, "Topic " + i, `<p>Text ${i}</p>`);
  }
  account.filesAccountID = newFilesAccount("cloud14").id;
  await setContentStorage(account);
  let old = account.contentStorage.first;

  let cloud = newFilesAccount("cloud15");
  account.filesAccountID = cloud.id;
  let abort = new AbortController();
  let onProgress = (done: number) => {
    if (done == 2) {
      abort.abort();
    }
  };
  await expect(setContentStorage(account, onProgress, abort)).rejects.toBeInstanceOf(Cancelled);
  expect(account.contentStorage.contents).toEqual([old]);
  expect(await namesOnServer("/cloud15/Topics")).not.toContain("Topic 5.md");

  // The Settings set the old Files account again, and it stays in use
  account.filesAccountID = old.folder.account.id;
  await setContentStorage(account);
  expect(account.contentStorage.contents).toEqual([old]);
  await newTopic(root, "After the cancel", "<p>Still here</p>");
  expect(await onServer("/cloud14/Topics/After the cancel.md")).toContain("Still here");
  expect(await namesOnServer("/cloud14/Topics")).toContain("Topic 5.md");

  account.filesAccountID = cloud.id;
  await setContentStorage(account);
  expect(await namesOnServer("/cloud15/Topics")).toEqual(await namesOnServer("/cloud14/Topics"));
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

function newPerson(name: string, emailAddress: string): Person {
  let person = new Person();
  person.name = name;
  person.emailAddresses.add(new ContactEntry(emailAddress));
  return person;
}

async function contentName(topic: Topic, index = 0): Promise<string> {
  return await topic.links.get(index).contentName();
}

test("Share a topic that is only on this computer: a new folder with the topic, its sub-topics and the content of the links", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  let task = await newTopic(project, "Task", "<p>Do it</p>");
  await project.addLink(newPerson("Lena Weber", "lena@example.com"));
  let cloud = newFilesAccount("cloud8", "secret", new ShareableAccount()) as ShareableAccount;
  appGlobal.fileSharingAccounts.add(newFilesAccount("cloud12")); // can't share
  expect(shareableFilesAccounts().contents).toEqual([cloud]);
  // A file in a folder that the topic links to
  await verify.createDirectory("/cloud8/Offers");
  await verify.putFileContents("/cloud8/Offers/Offer 1.txt", "Price: 100");
  let top = await cloud.topFolder();
  let offers = top.subDirs.find(dir => dir.name == "Offers");
  await task.addLink(offers);
  // The name is taken: never overwrite
  await verify.createDirectory("/cloud8/Project");
  await verify.putFileContents("/cloud8/Project/main.md", "Other");

  let progress: number[][] = [];
  let { folder, shares } = await shareTopic(project, [newSharee("lena"), newSharee("team")], true, { filesAccount: cloud, onProgress: (done, total) => progress.push([done, total]) });
  expect(folder.path).toBe("/Project 2/");
  expect(await onServer("/cloud8/Project/main.md")).toBe("Other");
  expect(await namesOnServer("/cloud8/Project 2")).toEqual([".links", "Task.jsonld", "Task.md", "main.jsonld", "main.md"]);
  expect(await onServer("/cloud8/Project 2/main.md")).toContain("The plan");
  expect(JSON.parse(await onServer("/cloud8/Project 2/main.jsonld")).sharedParts.length).toBe(7);
  expect(await onServer(`/cloud8/Project 2/.links/${await contentName(project)}.vcf`)).toContain("lena@example.com");
  expect(await onServer(`/cloud8/Project 2/.links/${await contentName(task)}/Offer 1.txt`)).toBe("Price: 100");
  expect(progress.at(-1)[0]).toBe(progress.at(-1)[1]);
  expect(shares.map(share => share.sharee.id)).toEqual(["lena", "team"]);
  expect(shares.every(share => share.item == folder && share.canEdit)).toBe(true);

  // The topic and its sub-topics know where they are shared
  expect(publishedBranch(task).topic).toBe(project);
  expect(publishedBranch(project).folder).toBe(folder);
  expect(publishedBranch(project).filesAccount).toBe(cloud);
  expect(publishedBranch(root)).toBeNull();

  // Later changes go there too, with the content of new links
  let step = await newTopic(task, "Step");
  await step.addLink(newPerson("Max Muster", "max@example.com"));
  expect(await onServer(`/cloud8/Project 2/.links/${await contentName(step)}.vcf`)).toContain("max@example.com");
  expect(await onServer("/cloud8/Project 2/Task/main.md")).toContain("Do it");

  // Sharing again with more people uses the same folder
  let more = await shareTopic(project, [newSharee("max")], false, { filesAccount: cloud });
  expect(more.folder).toBe(folder);
  expect(cloud.shares.length).toBe(3);

  // At the next start, it's found again
  let config = account.toConfigJSON();
  account.publishedBranches.clear();
  account.contentStorage.clear();
  account.fromConfigJSON(config);
  expect(publishedBranch(project)).toBeNull(); // not yet started
  await setContentStorage(account);
  expect(publishedBranch(task).folder.path).toBe("/Project 2/");
  expect(account.contentStorage.find(storage => storage.branch == project)).toBeTruthy();
  account.contentStorage.clear();
});

test("Share a topic that is in Topics/ of the Files account, as it is: its folder is shared, and gets the content of the links", async () => {
  let account = await newAccount();
  let cloud = newFilesAccount("cloud9", "secret", new ShareableAccount()) as ShareableAccount;
  account.filesAccountID = cloud.id;
  await setContentStorage(account);
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  let task = await newTopic(project, "Task");
  await task.addLink(newPerson("Lena Weber", "lena@example.com"));
  expect(topicFolderOnServer(project, cloud).path).toBe("/Topics/Project/");
  expect(topicFolderOnServer(task, cloud)).toBeNull(); // no sub-topics

  let { folder } = await shareTopic(project, [newSharee("lena")], true, { filesAccount: cloud });
  expect(folder.path).toBe("/Topics/Project/");
  expect(await namesOnServer("/cloud9")).toEqual(["Topics"]); // no copy
  expect(await onServer(`/cloud9/Topics/Project/.links/${await contentName(task)}.vcf`)).toContain("lena@example.com");

  // Without sub-topics, it keeps its folder, which is shared
  await task.deleteIt();
  await syncContentStorage(account);
  expect(await namesOnServer("/cloud9/Topics/Project")).toEqual([".links", "main.jsonld", "main.md"]);
  expect(await namesOnServer("/cloud9/Topics")).toEqual(["Project"]);
  expect(publishedBranch(project).folder.path).toBe("/Topics/Project/");
});

test("A topic without sub-topics, or with only some parts, is shared as a copy, with only these parts", async () => {
  let account = await newAccount();
  let cloud = newFilesAccount("cloud10", "secret", new ShareableAccount()) as ShareableAccount;
  account.filesAccountID = cloud.id;
  await setContentStorage(account);
  let note = await newTopic(root, "Note", "<p>Secret</p>");
  await note.addLink(newPerson("Lena Weber", "lena@example.com"));
  await expect(shareTopic(note, [newSharee("lena"), newSharee("unknown"), newSharee("max")], false,
    { filesAccount: cloud, parts: [TopicPart.Subtopics, TopicPart.EMails] })).rejects.toThrow("unknown");
  expect(cloud.shares.map(share => share.sharee.id)).toEqual(["lena", "max"]); // the others are shared
  let published = publishedBranch(note);
  expect(published.folder.path).toBe("/Note/");
  expect(published.parts).toEqual([TopicPart.Subtopics, TopicPart.EMails]);
  expect(await namesOnServer("/cloud10/Note")).toEqual(["main.jsonld"]); // no notes, no contacts
  let json = JSON.parse(await onServer("/cloud10/Note/main.jsonld"));
  expect(json.mentions).toEqual([]);
  expect(json.sharedParts).toEqual([TopicPart.Subtopics, TopicPart.EMails]);
  await expect(shareTopic(root, [newSharee("lena")], false, { filesAccount: cloud })).rejects.toThrow();
  account.contentStorage.clear();
});

test("Hostile names: the shared folder and the content of the links get only safe names, and nothing goes outside the shared folder", async () => {
  let account = await newAccount();
  let cloud = newFilesAccount("cloud11", "secret", new ShareableAccount()) as ShareableAccount;
  let project = await newTopic(root, "../../$(id)`x`<img src=x>/CON");
  // A linked folder on this computer, with names that a server would refuse
  let localPath = path.join(tmpdir(), "topic-share-hostile-" + Date.now());
  await fs.mkdir(path.join(localPath, "sub:dir"), { recursive: true });
  for (let name of ["a:b.txt", "$(id).txt", "`id`.txt", ".hidden", "CON", "x\\..\\y.txt", "ok.txt"]) {
    await fs.writeFile(path.join(localPath, name), "content of " + name);
  }
  await fs.writeFile(path.join(localPath, "sub:dir", "in sub.txt"), "deeper");
  let local = await myHarddrive.getFileOrDirectory(localPath + "/") as Directory;
  await project.addLink(local);
  let shared = await cloud.topFolder();
  await shared.listContents();
  let target = await shared.createSubDirectory("Shared");

  let requests: string[] = [];
  for (let method of ["putFileContents", "createDirectory", "moveFile", "copyFile", "deleteFile"] as const) {
    let real = (cloud.client as any)[method].bind(cloud.client);
    vi.spyOn(cloud.client, method).mockImplementation(async (...args: any[]) => {
      requests.push(...args.filter(arg => typeof arg == "string"));
      return await real(...args);
    });
  }
  let { folder } = await shareTopic(project, [newSharee("lena")], true, { filesAccount: cloud, directory: target });
  expect(folder.path.startsWith("/Shared/")).toBe(true);
  expect(folder.name).not.toContain("/");
  expect(folder.name).not.toContain("..");
  expect(folder.name).not.toContain("$(");
  expect(folder.name).not.toContain("`");
  for (let request of requests) {
    expect(request.startsWith(folder.path)).toBe(true);
    expect(request.split("/")).not.toContain("..");
    expect(request).not.toContain("\\");
    expect(request).not.toContain("$(");
    expect(request).not.toContain("`");
  }
  let linksPath = "/cloud11" + folder.path + ".links/" + await contentName(project);
  let copied = await namesOnServer(linksPath);
  expect(copied).toContain("ok.txt");
  expect(copied).toContain("ab.txt");
  expect(copied).toContain("subdir");
  expect(copied).not.toContain(".hidden");
  expect(copied.every(name => !["CON", "a:b.txt", "$(id).txt"].includes(name))).toBe(true);
  expect(await onServer(linksPath + "/subdir/in sub.txt")).toBe("deeper");
  account.contentStorage.clear();
});
