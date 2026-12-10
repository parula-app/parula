/**
 * The files of the topics in a folder of a WebDAV account, as on a file server that the user
 * also uses in the Files app. Runs against an in-process WebDAV server, like WebDAV.test.ts.
 */
// @vitest-environment happy-dom
import "../../../frontend/Util/happyDOMForDOMPurify"; // reading a `.md` file sanitizes its HTML
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { Person } from "../../../../logic/Abstract/Person";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import type { Topic } from "../../../../logic/Topic/Topic";
import { Paragraph } from "../../../../logic/Topic/PageContent";
import type { TopicAccount } from "../../../../logic/Topic/TopicAccount";
import { FileTopicStorage } from "../../../../logic/Topic/File/FileTopicStorage";
import { createRootTopic, newTopicAccountForProtocol, readTopicAccounts } from "../../../../logic/Topic/TopicAccounts";
import { getDatabase } from "../../../../logic/Topic/SQL/SQLDatabase";
import { WebDAVAccount } from "../../../../logic/Files/WebDAV/WebDAVAccount";
import type { Directory } from "../../../../logic/Files/Directory";
import { DummyFileStorage } from "../../../../logic/Files/Store/DummyFileStorage";
import { InProcessSQLiteDatabase } from "../../util/inProcessSQLite";
import sql from "../../../../../lib/rs-sqlite";
import * as webdavServer from "webdav-server";
import * as webdavClient from "webdav";
import * as fs from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";

const v2 = (webdavServer as any).v2;
let server: any;
let serverURL: string;
/** What the server serves */
let serverDir: string;
/** Checks the files on the server, without our classes */
let verify: webdavClient.WebDAVClient;

beforeAll(async () => {
  let tempDir = mkdtempSync(path.join(tmpdir(), "topic-webdav-test-"));
  serverDir = path.join(tempDir, "server");
  await fs.mkdir(serverDir);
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
  root = createRootTopic("Fred");
  root.children.clear();
  root.dbID = null;
});

afterEach(async () => {
  for (let account of appGlobal.topicAccounts.contents) {
    await account.deleteIt();
  }
});

/** `/<name>/` on the server, with new objects, like at the start of the app */
async function serverFolder(name: string): Promise<Directory> {
  let webdav = new WebDAVAccount();
  webdav.storage = new DummyFileStorage();
  webdav.url = serverURL;
  webdav.username = "fred";
  webdav.password = "secret";
  webdav.authMethod = AuthMethod.Password;
  await webdav.sync();
  let top = webdav.rootDirs.first;
  await top.listContents();
  return top.subDirs.find(dir => dir.name == name) ?? await top.createSubDirectory(name);
}

async function addStorage(account: TopicAccount) {
  let storage = new FileTopicStorage(await serverFolder(account.id));
  account.contentStorage.add(storage);
  await storage.sync(account);
}

async function newAccount(): Promise<TopicAccount> {
  let account = newTopicAccountForProtocol("topic-local");
  account.name = "Test topics";
  account.saveAsLocalFiles = false;
  await account.save();
  root.account = account;
  account.topics.add(root);
  await root.save();
  await addStorage(account);
  appGlobal.topicAccounts.add(account);
  return account;
}

/** Like another device, which has only the files on the server
 * @returns the root topic, read from the files */
async function readFromServerOnly(account: TopicAccount): Promise<Topic> {
  await (await getDatabase()).run(sql`
    DELETE FROM topic
    WHERE accountID = ${account.dbID} AND parentID IS NOT NULL
    `);
  appGlobal.topicAccounts.clear();
  appGlobal.topicAccounts.addAll(await readTopicAccounts());
  let readAccount = appGlobal.topicAccounts.find(other => other.id == account.id);
  await addStorage(readAccount);
  return readAccount.topics.find(topic => !topic.parent);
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

test("Topics with sub-topics in a folder on a WebDAV server", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project A", "<p>The <strong>plan</strong></p>");
  await newTopic(project, "Q&A (2026)", "<p>Questions</p>");
  let folder = `/${account.id}/`;
  expect(await namesOnServer(folder)).toEqual(["Project A"]);
  expect(await namesOnServer(folder + "Project A")).toEqual(["Q&A (2026).jsonld", "Q&A (2026).md", "main.jsonld", "main.md"]);
  expect(await onServer(folder + "Project A/main.md")).toContain("The **plan**");

  // Changed text replaces the file
  (project.content.first as Paragraph).rawHTMLDangerous = "<p>New plan</p>";
  await project.save();
  expect(await onServer(folder + "Project A/main.md")).toContain("New plan");

  let read = await readFromServerOnly(account);
  let readProject = read.children.find(topic => topic.id == project.id);
  expect((readProject.content.first as Paragraph).rawHTMLDangerous).toContain("New plan");
  expect(readProject.children.first.name).toBe("Q&A (2026)");
});

test("WebDAV: A topic moves into its folder, to another topic, and is deleted", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  let other = await newTopic(root, "Other");
  let folder = `/${account.id}/`;
  expect(await namesOnServer(folder)).toEqual(["Other.jsonld", "Other.md", "Project.jsonld", "Project.md"]);

  let task = await newTopic(project, "Task", "<p>Do it</p>");
  await newTopic(task, "Step", "<p>First</p>");
  expect(await namesOnServer(folder)).toEqual(["Other.jsonld", "Other.md", "Project"]);
  expect(await onServer(folder + "Project/Task/Step.md")).toContain("First");

  // A folder to another topic
  project.children.remove(task);
  task.parent = other;
  other.children.add(task);
  await task.save();
  expect(await namesOnServer(folder)).toEqual(["Other", "Project.jsonld", "Project.md"]);
  expect(await onServer(folder + "Other/Task/main.md")).toContain("Do it");
  expect(await onServer(folder + "Other/Task/Step.md")).toContain("First");

  await other.deleteIt();
  expect(await namesOnServer(folder)).toEqual(["Project.jsonld", "Project.md"]);
});

test("WebDAV: A topic that moves out of its folder doesn't replace the files of its parent", async () => {
  let account = await newAccount();
  let merger = await newTopic(root, "Merger", "<p>The deal</p>");
  let plan = await newTopic(merger, "Plan", "<p>The steps</p>");
  let step = await newTopic(plan, "Step");
  let folder = `/${account.id}/Merger/`;

  await step.deleteIt();
  expect(await namesOnServer(folder)).toEqual(["Plan.jsonld", "Plan.md", "main.jsonld", "main.md"]);
  expect(await onServer(folder + "Plan.md")).toContain("The steps");
  expect(await onServer(folder + "main.md")).toContain("The deal");
  expect(await onServer(folder + "main.jsonld")).toContain(merger.id);

  // And into it again, with a sub-topic that has its name
  await newTopic(plan, "Plan", "<p>Same name</p>");
  expect(await namesOnServer(folder)).toEqual(["Plan", "main.jsonld", "main.md"]);
  expect(await namesOnServer(folder + "Plan")).toEqual(["Plan.jsonld", "Plan.md", "main.jsonld", "main.md"]);
  expect(await onServer(folder + "Plan/main.md")).toContain("The steps");
  expect(await onServer(folder + "Plan/Plan.md")).toContain("Same name");
  expect(await onServer(folder + "main.md")).toContain("The deal");
});

test("WebDAV: Unchanged files are not read into the database again", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  let lastMod = project.lastMod.getTime();
  appGlobal.topicAccounts.clear();
  appGlobal.topicAccounts.addAll(await readTopicAccounts());
  let readAccount = appGlobal.topicAccounts.find(other => other.id == account.id);
  await addStorage(readAccount);
  let readProject = readAccount.topics.find(topic => topic.id == project.id);
  // The server gives the files its own time, so `dateModified` decides
  expect(readProject.lastMod.getTime()).toBe(lastMod);
  expect((readProject.content.first as Paragraph).rawHTMLDangerous).toContain("The plan");
});

test("WebDAV: A link to a folder on the server is in the .jsonld file, and is found again", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project");
  let offers = await serverFolder("Offers");
  await project.addLink(offers);
  let json = JSON.parse(await onServer(`/${account.id}/Project.jsonld`));
  expect(json.mentions[0]["@type"]).toBe("Collection");
  expect(json.mentions[0]["@id"]).toBe(serverURL + "Offers/");

  let link = (await readFromServerOnly(account)).children.first.links.first;
  appGlobal.fileSharingAccounts.add(offers.account);
  try {
    expect(await link.findTarget()).toBe(offers);
  } finally {
    appGlobal.fileSharingAccounts.remove(offers.account);
  }
});
