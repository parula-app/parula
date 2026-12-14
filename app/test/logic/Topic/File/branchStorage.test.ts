/**
 * A `FileTopicStorage` with a `branch`: the folder is one topic with its sub-topics,
 * e.g. a topic that the user shares, or that another user shared with us.
 */
// @vitest-environment happy-dom
import "../../../frontend/Util/happyDOMForDOMPurify"; // reading a `.md` file sanitizes its HTML
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { Person, ContactEntry } from "../../../../logic/Abstract/Person";
import { Topic } from "../../../../logic/Topic/Topic";
import { Paragraph } from "../../../../logic/Topic/PageContent";
import { TopicLinkType } from "../../../../logic/Topic/Link/TopicLink";
import { topicLinksFromJSONLD } from "../../../../logic/Topic/Link/TopicLinks";
import { TopicAccount } from "../../../../logic/Topic/TopicAccount";
import { FileTopicStorage, kMainFile } from "../../../../logic/Topic/File/FileTopicStorage";
import { TopicPart } from "../../../../logic/Topic/Share/TopicShare";
import { createRootTopic, newTopicAccountForProtocol, setContentStorage } from "../../../../logic/Topic/TopicAccounts";
import { myHarddrive } from "../../../../logic/Files/Harddrive/HarddriveAccount";
import type { Directory } from "../../../../logic/Files/Directory";
import { InProcessSQLiteDatabase } from "../../util/inProcessSQLite";
import * as fs from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";

let tempDir: string;

beforeAll(() => {
  tempDir = mkdtempSync(path.join(tmpdir(), "topic-branch-test-"));
  appGlobal.me = new Person();
  appGlobal.me.name = "Fred Test";
  appGlobal.remoteApp = {
    getSQLiteDatabase: (filename: string) =>
      new InProcessSQLiteDatabase(path.join(tempDir, filename)),
    getFilesDir: () => tempDir,
    fs,
    // The backend functions that `HarddriveAccount` uses, as in desktop/backend/backend.ts
    async readFile(filePath: string): Promise<Uint8Array> {
      return new Uint8Array(await fs.readFile(filePath));
    },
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
    path: {
      dirname: path.dirname,
      join: path.join,
    },
  } as any;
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
    account.contentStorage.clear();
    await account.deleteIt();
  }
});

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

/** The app of another user: only the files, no database */
function otherUser(): { account: TopicAccount, root: Topic } {
  let account = new TopicAccount();
  account.name = "Other user";
  account.storage = { saveAccount: async () => {}, deleteAccount: async () => {}, saveTopic: async () => {}, deleteTopic: async () => {} };
  account.saveAsLocalFiles = false;
  let otherRoot = new Topic();
  otherRoot.id = "root";
  otherRoot.name = "Lena";
  otherRoot.account = account;
  account.topics.add(otherRoot);
  return { account, root: otherRoot };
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

let folderCount = 0;
/** A new empty folder on this computer, like the shared folder on a server */
async function newFolder(): Promise<{ dir: Directory, dirPath: string }> {
  let dirPath = path.join(tempDir, "share" + ++folderCount);
  let dir = await myHarddrive.getFileOrDirectory(dirPath + "/", true) as Directory;
  return { dir, dirPath };
}

async function names(dirPath: string): Promise<string[]> {
  return (await fs.readdir(dirPath)).sort();
}

async function readJSON(file: string): Promise<any> {
  return JSON.parse(await fs.readFile(file, "utf-8"));
}

/** Like another app or user that changes the file later */
async function writeLater(file: string, content: string, offsetMS = 2000) {
  await fs.writeFile(file, content);
  let time = (Date.now() + offsetMS) / 1000;
  await fs.utimes(file, time, time);
}

/** Work › Project (with text) › Task, and Other */
async function projectTopics(): Promise<{ project: Topic, task: Topic, other: Topic }> {
  let work = await newTopic(root, "Work");
  let project = await newTopic(work, "Project", "<p>The plan</p>");
  let task = await newTopic(project, "Task", "<p>Do it</p>");
  let other = await newTopic(root, "Other");
  return { project, task, other };
}

test("A branch is main.md and main.jsonld at the top of its folder, with its sub-topics, and nothing else", async () => {
  let account = await newAccount();
  let { project, task } = await projectTopics();
  let { dir, dirPath } = await newFolder();
  let storage = new FileTopicStorage(dir, project);
  await storage.sync(account);
  account.contentStorage.add(storage);

  expect(await names(dirPath)).toEqual(["Task.jsonld", "Task.md", "main.jsonld", "main.md"]);
  expect(await fs.readFile(path.join(dirPath, "main.md"), "utf-8")).toContain("The plan");
  let json = await readJSON(path.join(dirPath, "main.jsonld"));
  expect(json["@id"]).toBe("urn:uuid:" + project.id);
  expect(json.name).toBe("Project");
  expect(json.sharedParts).toEqual(expect.arrayContaining([TopicPart.Notes, TopicPart.Subtopics, TopicPart.EMails]));
  expect((await readJSON(path.join(dirPath, "Task.jsonld"))).sharedParts).toBeUndefined();
  expect(FileTopicStorage.isTopicFolder(dir)).toBe(true);
  expect(kMainFile + ".jsonld").toBe("main.jsonld");

  // Later changes inside the branch go there, those outside don't
  await newTopic(task, "Step", "<p>First</p>");
  expect(await fs.readFile(path.join(dirPath, "Task", "Step.md"), "utf-8")).toContain("First");
  await newTopic(root, "Elsewhere");
  project.name = "Project renamed";
  await project.save();
  expect(await names(dirPath)).toEqual(["Task", "main.jsonld", "main.md"]);
  expect((await readJSON(path.join(dirPath, "main.jsonld"))).name).toBe("Project renamed");

  // A sub-topic that moves out of the branch leaves it
  project.children.remove(task);
  task.parent = root;
  root.children.add(task);
  await task.save();
  expect(await names(dirPath)).toEqual(["main.jsonld", "main.md"]);

  // Syncing again changes nothing
  let count = account.topics.length;
  await storage.sync(account);
  await storage.sync(account);
  expect(account.topics.length).toBe(count);
  expect(await names(dirPath)).toEqual(["main.jsonld", "main.md"]);

  // Deleting the topic deletes its files, but not the shared folder
  await project.deleteIt();
  expect(await names(dirPath)).toEqual([]);
});

test("A folder without main.jsonld is not a topic folder", async () => {
  let { dir, dirPath } = await newFolder();
  await fs.writeFile(path.join(dirPath, "Notes.md"), "Hello");
  await dir.listContents();
  expect(FileTopicStorage.isTopicFolder(dir)).toBe(false);
});

test("readBranch(): A shared folder becomes a sub-topic anywhere, also deep, with its sub-topics and links, and syncing again makes no copies", async () => {
  let account = await newAccount();
  let { project, task } = await projectTopics();
  let person = new Person();
  person.name = "Lena Weber";
  person.emailAddresses.add(new ContactEntry("lena@example.com"));
  await task.addLink(person);
  let { dir } = await newFolder();
  await new FileTopicStorage(dir, project).sync(account);

  let other = otherUser();
  let a = new Topic();
  a.name = "A";
  a.account = other.account;
  a.parent = other.root;
  other.root.children.add(a);
  other.account.topics.add(a);
  let b = new Topic();
  b.name = "B";
  b.account = other.account;
  b.parent = a;
  a.children.add(b);
  other.account.topics.add(b);

  let received = new FileTopicStorage(dir);
  received.readonly = true;
  let topic = await received.readBranch(b);
  expect(received.branch).toBe(topic);
  expect(topic.parent).toBe(b);
  expect(b.children.contents).toEqual([topic]);
  expect(topic.id).toBe(project.id);
  expect(topic.name).toBe("Project");
  expect((topic.content.first as Paragraph).rawHTMLDangerous).toContain("The plan");
  expect(topic.children.contents.map(child => child.name)).toEqual(["Task"]);
  let receivedTask = topic.children.first;
  expect(receivedTask.id).toBe(task.id);
  expect(receivedTask.links.first.targetID).toBe("mailto:lena@example.com");
  expect(other.account.topics.contains(receivedTask)).toBe(true);

  let count = other.account.topics.length;
  await received.sync(other.account);
  await received.sync(other.account);
  expect(other.account.topics.length).toBe(count);
  expect(topic.children.length).toBe(1);
});

test("readBranch(): Topics with the IDs of our own topics are new topics, and ours stay where they are", async () => {
  let account = await newAccount();
  let { project, task } = await projectTopics();
  let { dir, dirPath } = await newFolder();
  await new FileTopicStorage(dir, project).sync(account);
  let inbox = await newTopic(root, "Inbox");
  let projectParent = project.parent;

  let received = new FileTopicStorage(dir);
  received.readonly = true;
  let topic = await received.readBranch(inbox);
  expect(topic).not.toBe(project);
  expect(topic.id).not.toBe(project.id);
  expect(topic.parent).toBe(inbox);
  expect(topic.children.first).not.toBe(task);
  expect(topic.children.first.id).not.toBe(task.id);
  expect(project.parent).toBe(projectParent);
  expect(task.parent).toBe(project);
  expect(project.children.contents).toEqual([task]);

  // Also when the files change later
  let json = await readJSON(path.join(dirPath, "Task.jsonld"));
  json.name = "Task changed";
  json.dateModified = new Date(Date.now() + 1000).toISOString();
  await writeLater(path.join(dirPath, "Task.jsonld"), JSON.stringify(json));
  let count = account.topics.length;
  await received.sync(account);
  expect(account.topics.length).toBe(count);
  expect(topic.children.first.name).toBe("Task changed");
  expect(task.name).toBe("Task");
  expect(task.parent).toBe(project);
});

test("Parts: only the shared parts are written, and reading the files keeps the parts that are not shared", async () => {
  let account = await newAccount();
  let { project } = await projectTopics();
  let person = new Person();
  person.name = "Lena Weber";
  person.emailAddresses.add(new ContactEntry("lena@example.com"));
  await project.addLink(person);
  project.links.addAll(topicLinksFromJSONLD(project, [{ "@type": TopicLinkType.EMail, "@id": "mid:offer@example.com", name: "Offer" }]));
  await project.save();
  let { dir, dirPath } = await newFolder();
  let storage = new FileTopicStorage(dir, project, [TopicPart.Contacts]);
  await storage.sync(account);
  account.contentStorage.add(storage);

  expect(await names(dirPath)).toEqual(["main.jsonld"]); // no notes, no sub-topics
  let json = await readJSON(path.join(dirPath, "main.jsonld"));
  expect(json.mentions.map((link: any) => link["@type"])).toEqual([TopicLinkType.Person]);
  expect(json.sharedParts).toEqual([TopicPart.Contacts]);

  // Another user changes the file: the contact comes in, the rest stays
  json.mentions = [
    { "@type": TopicLinkType.Person, "@id": "mailto:max@example.com", name: "Max" },
    { "@type": TopicLinkType.EMail, "@id": "mid:evil@example.com", name: "Not shared" },
  ];
  json.dateModified = new Date(Date.now() + 1000).toISOString();
  await writeLater(path.join(dirPath, "main.jsonld"), JSON.stringify(json));
  await fs.writeFile(path.join(dirPath, "main.md"), "Not shared");
  await fs.writeFile(path.join(dirPath, "New.md"), "Not shared");
  await storage.sync(account);
  expect(project.links.contents.map(link => link.targetID).sort()).toEqual(["mailto:max@example.com", "mid:offer@example.com"]);
  expect((project.content.first as Paragraph).rawHTMLDangerous).toContain("The plan");
  expect(project.children.contents.map(child => child.name)).toEqual(["Task"]);

  // The receiver reads the parts from the files
  let other = otherUser();
  let received = new FileTopicStorage(dir);
  let topic = await received.readBranch(other.root);
  expect(received.parts).toEqual([TopicPart.Contacts]);
  expect(topic.content.isEmpty).toBe(true);
  expect(topic.children.isEmpty).toBe(true);
});

test("The parts in the files of another user are checked", async () => {
  let other = otherUser();
  for (let hostile of [["notes", "../x", "<img>", 3, null, { a: 1 }], "notes", 42, { notes: true }]) {
    let { dir, dirPath } = await newFolder();
    await fs.writeFile(path.join(dirPath, "main.jsonld"), JSON.stringify({ "@id": "urn:uuid:" + crypto.randomUUID(), name: "X", sharedParts: hostile }));
    let received = new FileTopicStorage(dir);
    received.readonly = true;
    await received.readBranch(other.root);
    expect(received.parts.every(part => Object.values(TopicPart).includes(part))).toBe(true);
    expect(received.parts.length).toBe(Array.isArray(hostile) ? 1 : 7);
  }
});

test("readonly: never writes, renames, moves or deletes anything, and sync() only reads", async () => {
  let account = await newAccount();
  let { project } = await projectTopics();
  let { dir, dirPath } = await newFolder();
  await new FileTopicStorage(dir, project).sync(account);
  /** Path → content and time of all files and folders */
  let snapshot = async () => {
    let result: Record<string, string> = {};
    for (let entry of await fs.readdir(dirPath, { recursive: true, withFileTypes: true })) {
      let entryPath = path.join(entry.parentPath, entry.name);
      let stat = await fs.stat(entryPath);
      result[entryPath] = (entry.isFile() ? await fs.readFile(entryPath, "utf-8") : "folder") + " " + stat.mtimeMs;
    }
    return result;
  };
  let before = await snapshot();

  let other = otherUser();
  let received = new FileTopicStorage(dir);
  received.readonly = true;
  let topic = await received.readBranch(other.root);
  other.account.contentStorage.add(received);
  // Local changes, newer than the files
  await new Promise(resolve => setTimeout(resolve, 10));
  (topic.content.first as Paragraph).rawHTMLDangerous = "<p>Changed</p>";
  await topic.save();
  topic.name = "Renamed";
  await topic.save();
  let task = topic.children.first;
  task.name = "Task renamed";
  await task.save();
  await topic.newChild("New");
  await received.sync(other.account);
  await task.deleteIt();
  await topic.deleteIt();
  expect(await snapshot()).toEqual(before);
});
