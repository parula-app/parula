// @vitest-environment happy-dom
import "../../../frontend/Util/happyDOMForDOMPurify"; // reading a `.md` file sanitizes its HTML
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { Person, ContactEntry } from "../../../../logic/Abstract/Person";
import type { Topic } from "../../../../logic/Topic/Topic";
import { Paragraph } from "../../../../logic/Topic/PageContent";
import { TopicLinkType } from "../../../../logic/Topic/Link/TopicLink";
import type { TopicAccount } from "../../../../logic/Topic/TopicAccount";
import { createRootTopic, newTopicAccountForProtocol, readTopicAccounts, setContentStorage } from "../../../../logic/Topic/TopicAccounts";
import { getDatabase } from "../../../../logic/Topic/SQL/SQLDatabase";
import { myHarddrive } from "../../../../logic/Files/Harddrive/HarddriveAccount";
import type { Directory } from "../../../../logic/Files/Directory";
import { sanitize } from "../../../../../lib/util/sanitizeDatatypes";
import { InProcessSQLiteDatabase } from "../../util/inProcessSQLite";
import sql from "../../../../../lib/rs-sqlite";
import * as fs from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";

let filesDir: string;

beforeAll(() => {
  let tempDir = mkdtempSync(path.join(tmpdir(), "topic-files-test-"));
  filesDir = path.join(tempDir, "files");
  appGlobal.me = new Person();
  appGlobal.me.name = "Fred Test";
  appGlobal.remoteApp = {
    getSQLiteDatabase: (filename: string) =>
      new InProcessSQLiteDatabase(path.join(tempDir, filename)),
    async getFilesDir() { // The backend creates it
      await fs.mkdir(filesDir, { recursive: true });
      return filesDir;
    },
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
    await account.deleteIt();
  }
});

async function newAccount(saveAsLocalFiles = true): Promise<TopicAccount> {
  let account = newTopicAccountForProtocol("topic-local");
  account.name = "Test topics";
  account.saveAsLocalFiles = saveAsLocalFiles;
  await account.save();
  root.account = account;
  account.topics.add(root);
  await root.save();
  await setContentStorage(account);
  appGlobal.topicAccounts.add(account);
  return account;
}

function accountFolder(account: TopicAccount): string {
  return path.join(filesDir, "topics", account.id);
}

/** Reads the topics from the database and the files again, like at the next app start
 * @returns the root topic */
async function readAgain(): Promise<Topic> {
  appGlobal.topicAccounts.clear();
  appGlobal.topicAccounts.addAll(await readTopicAccounts());
  return appGlobal.topicAccounts.first.topics.find(topic => !topic.parent);
}

/** Like another device, which has only the files */
async function deleteFromDatabase(account: TopicAccount) {
  await (await getDatabase()).run(sql`
    DELETE FROM topic
    WHERE accountID = ${account.dbID} AND parentID IS NOT NULL
    `);
}

/** Like another app or device that changes the file later */
async function writeLater(file: string, content: string, offsetMS = 1000) {
  await fs.writeFile(file, content);
  let time = (Date.now() + offsetMS) / 1000;
  await fs.utimes(file, time, time);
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

test("Topics are .md and .jsonld files with the same name, a topic with sub-topics is a folder with main.md", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project A", "<p>The <strong>plan</strong></p>");
  let marketing = await newTopic(project, "Marketing", "<p>Social media</p>");
  project.properties.add({ name: "color", value: "blue" });
  await project.save();

  let folder = accountFolder(account);
  expect(account.contentStorage.first.folder.account).toBe(myHarddrive);
  expect(await fs.readdir(folder)).toEqual(["Project A"]);
  expect(await fs.readFile(path.join(folder, "Project A", "main.md"), "utf-8")).toContain("The **plan**");
  let json = JSON.parse(await fs.readFile(path.join(folder, "Project A", "main.jsonld"), "utf-8"));
  expect(json["@id"]).toContain(project.id);
  expect(json.name).toBe("Project A");
  expect(await fs.readFile(path.join(folder, "Project A", "Marketing.md"), "utf-8")).toContain("Social media");
  expect(JSON.parse(await fs.readFile(path.join(folder, "Project A", "Marketing.jsonld"), "utf-8"))["@id"]).toContain(marketing.id);

  let read = await readAgain();
  let readProject = read.children.find(topic => topic.id == project.id);
  expect(readProject.name).toBe("Project A");
  expect((readProject.content.first as Paragraph).rawHTMLDangerous).toContain("<strong>plan</strong>");
  expect(readProject.properties.contents).toEqual([{ name: "color", value: "blue" }]);
  expect(readProject.children.first.id).toBe(marketing.id);
  expect(readProject.children.first.parent).toBe(readProject);
  expect(appGlobal.topics.contains(readProject.children.first)).toBe(true);
});

test("Sub-topics keep their order, also in the files", async () => {
  let account = await newAccount();
  let names = ["Zulu", "Alpha", "Mike"];
  for (let name of names) {
    await newTopic(root, name);
  }
  await root.children.find(topic => topic.name == "Alpha").deleteIt();
  await newTopic(root, "Bravo");
  let read = await readAgain();
  expect(read.children.contents.map(topic => topic.name)).toEqual(["Zulu", "Mike", "Bravo"]);

  await deleteFromDatabase(account);
  read = await readAgain();
  expect(read.children.contents.map(topic => topic.name)).toEqual(["Zulu", "Mike", "Bravo"]);
});

test("Rename and move a topic, with its sub-topics", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project");
  let other = await newTopic(root, "Other");
  let task = await newTopic(project, "Task", "<p>Do it</p>");
  await newTopic(task, "Step", "<p>First</p>");

  project.name = "Renamed";
  await project.save();
  let folder = accountFolder(account);
  expect(await fs.readdir(folder)).not.toContain("Project");
  expect(await fs.readdir(path.join(folder, "Renamed"))).toContain("main.md");
  expect(await fs.readFile(path.join(folder, "Renamed", "Task", "main.md"), "utf-8")).toContain("Do it");
  expect(await fs.readFile(path.join(folder, "Renamed", "Task", "Step.md"), "utf-8")).toContain("First");

  // Renamed lost its last sub-topic, Other got its first
  project.children.remove(task);
  task.parent = other;
  other.children.add(task);
  await task.save();
  expect(await fs.readdir(folder)).toEqual(expect.arrayContaining(["Renamed.md", "Renamed.jsonld", "Other"]));
  expect(await fs.readdir(folder)).not.toContain("Renamed");
  expect(await fs.readdir(folder)).not.toContain("Other.md");
  expect(await fs.readdir(path.join(folder, "Other"))).toContain("main.jsonld");
  expect(await fs.readFile(path.join(folder, "Other", "Task", "Step.md"), "utf-8")).toContain("First");

  let read = await readAgain();
  let readOther = read.children.find(topic => topic.id == other.id);
  expect(readOther.children.first.name).toBe("Task");
  expect(readOther.children.first.children.first.name).toBe("Step");
  expect(read.children.find(topic => topic.id == project.id).children.isEmpty).toBe(true);
});

test("Move a topic directly under the root topic, with its sub-topics", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  let task = await newTopic(project, "Task", "<p>Do it</p>");
  await newTopic(task, "Step", "<p>First</p>");

  await task.moveTo(root);
  expect(task.parent).toBe(root);
  expect(project.children.isEmpty).toBe(true);
  let folder = accountFolder(account);
  expect(await fs.readdir(folder)).toEqual(expect.arrayContaining(["Project.md", "Task"]));
  expect(await fs.readdir(folder)).not.toContain("Project");
  expect(await fs.readFile(path.join(folder, "Task", "main.md"), "utf-8")).toContain("Do it");
  expect(await fs.readFile(path.join(folder, "Task", "Step.md"), "utf-8")).toContain("First");

  let read = await readAgain();
  expect(read.children.contents.map(topic => topic.name)).toEqual(["Project", "Task"]);
  expect(read.children.find(topic => topic.id == task.id).children.first.name).toBe("Step");
});

test("A topic moves into its folder with its first sub-topic, and out of it with its last one", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  let folder = accountFolder(account);
  expect(await fs.readdir(folder)).toEqual(["Project.jsonld", "Project.md"]);

  let task = await newTopic(project, "Task", "<p>Do it</p>");
  expect(await fs.readdir(folder)).toEqual(["Project"]);
  expect(await fs.readFile(path.join(folder, "Project", "main.md"), "utf-8")).toContain("The plan");
  expect(await fs.readFile(path.join(folder, "Project", "Task.md"), "utf-8")).toContain("Do it");
  let read = await readAgain();
  expect((read.children.first.content.first as Paragraph).rawHTMLDangerous).toContain("The plan");
  expect(read.children.first.children.first.id).toBe(task.id);

  await task.deleteIt();
  expect(await fs.readdir(folder)).toEqual(["Project.jsonld", "Project.md"]);
  expect(await fs.readFile(path.join(folder, "Project.md"), "utf-8")).toContain("The plan");
});

test("In the folder of its parent, a topic moves out of its folder with its last sub-topic, and is deleted", async () => {
  let account = await newAccount();
  let merger = await newTopic(root, "Merger", "<p>The deal</p>");
  let plan = await newTopic(merger, "Plan", "<p>The steps</p>");
  let step = await newTopic(plan, "Step");
  await newTopic(merger, "Stays");
  let folder = path.join(accountFolder(account), "Merger");

  await step.deleteIt();
  expect(await fs.readdir(folder)).toEqual(["Plan.jsonld", "Plan.md", "Stays.jsonld", "Stays.md", "main.jsonld", "main.md"]);
  expect(await fs.readFile(path.join(folder, "Plan.md"), "utf-8")).toContain("The steps");
  expect(await fs.readFile(path.join(folder, "main.md"), "utf-8")).toContain("The deal");

  await newTopic(plan, "Step");
  await plan.deleteIt();
  expect(await fs.readdir(folder)).toEqual(["Stays.jsonld", "Stays.md", "main.jsonld", "main.md"]);
  expect(await fs.readFile(path.join(folder, "main.md"), "utf-8")).toContain("The deal");
  expect(merger.children.contents.map(topic => topic.name)).toEqual(["Stays"]);
});

test("A sub-topic called main doesn't replace the files of its parent", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  await newTopic(project, "main", "<p>Sub-topic</p>");
  let projectFolder = path.join(accountFolder(account), "Project");
  expect(await fs.readFile(path.join(projectFolder, "main.md"), "utf-8")).toContain("The plan");
  expect((await fs.readdir(projectFolder)).length).toBe(4);

  await deleteFromDatabase(account);
  let read = await readAgain();
  let readProject = read.children.first;
  expect((readProject.content.first as Paragraph).rawHTMLDangerous).toContain("The plan");
  expect(readProject.children.contents.map(topic => topic.name)).toEqual(["main"]);
  expect((readProject.children.first.content.first as Paragraph).rawHTMLDangerous).toContain("Sub-topic");
});

test("A .md file next to the folder of its sub-topics moves into the folder, once", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  await newTopic(project, "Task");
  // e.g. from an older version, or from another app
  let folder = accountFolder(account);
  for (let extension of [".md", ".jsonld"]) {
    await fs.rename(path.join(folder, "Project", "main" + extension), path.join(folder, "Project" + extension));
  }
  let read = await readAgain();
  expect(read.children.first.id).toBe(project.id);
  expect(await fs.readdir(folder)).toEqual(["Project"]);
  let mainFile = path.join(folder, "Project", "main.md");
  expect(await fs.readFile(mainFile, "utf-8")).toContain("The plan");

  // Not read nor written again
  let time = (await fs.stat(mainFile)).mtimeMs;
  let lastMod = read.children.first.lastMod.getTime();
  await new Promise(resolve => setTimeout(resolve, 20));
  read = await readAgain();
  expect(read.children.first.lastMod.getTime()).toBe(lastMod);
  expect((await fs.stat(mainFile)).mtimeMs).toBe(time);
  expect(await fs.readdir(folder)).toEqual(["Project"]);
});

test("A .md file next to the folder of a topic with main.md is another topic", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>The plan</p>");
  await newTopic(project, "Task");
  // e.g. a copy from an older version, with other text
  let folder = accountFolder(account);
  await fs.copyFile(path.join(folder, "Project", "main.jsonld"), path.join(folder, "Project.jsonld"));
  await writeLater(path.join(folder, "Project.md"), "Other text\n");
  let read = await readAgain();
  let readProject = read.children.find(topic => topic.id == project.id);
  expect((readProject.content.first as Paragraph).rawHTMLDangerous).toContain("The plan");
  expect(readProject.children.first.name).toBe("Task");
  let other = read.children.find(topic => topic.id != project.id);
  expect(other.name).toBe("Project");
  expect((other.content.first as Paragraph).rawHTMLDangerous).toContain("Other text");
  expect(await fs.readdir(folder)).toEqual(["Project", "Project 2.jsonld", "Project 2.md"]);
  expect(await fs.readdir(path.join(folder, "Project"))).toEqual(["Task.jsonld", "Task.md", "main.jsonld", "main.md"]);

  read = await readAgain();
  expect(read.children.contents.map(topic => topic.id)).toEqual([project.id, other.id]);
  expect(await fs.readdir(folder)).toEqual(["Project", "Project 2.jsonld", "Project 2.md"]);
});

test("A folder with main.md made by another app is a topic, and a newer main.md wins", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>Old text</p>");
  await newTopic(project, "Task");
  await writeLater(path.join(accountFolder(account), "Project", "main.md"), "New *text*\n");
  await fs.mkdir(path.join(accountFolder(account), "Their notes"));
  await fs.writeFile(path.join(accountFolder(account), "Their notes", "main.md"), "Their *page*\n");
  await fs.writeFile(path.join(accountFolder(account), "Their notes", "Details.md"), "More\n");
  let read = await readAgain();
  let readProject = read.children.find(topic => topic.id == project.id);
  expect((readProject.content.first as Paragraph).rawHTMLDangerous).toContain("<em>text</em>");
  let theirs = read.children.find(topic => topic.name == "Their notes");
  expect((theirs.content.first as Paragraph).rawHTMLDangerous).toContain("<em>page</em>");
  expect(theirs.children.contents.map(topic => topic.name)).toEqual(["Details"]);
});

test("Delete a topic with its sub-topics", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project");
  await newTopic(project, "Task");
  await newTopic(root, "Stays");
  await project.deleteIt();
  expect(await fs.readdir(accountFolder(account))).toEqual(["Stays.jsonld", "Stays.md"]);
});

test("Topics with the same name, or with characters that files can't have", async () => {
  let account = await newAccount();
  await newTopic(root, "Same", "<p>1</p>");
  await newTopic(root, "same", "<p>2</p>");
  await newTopic(root, "../../Escape: a/b", "<p>3</p>");
  await newTopic(root, "..", "<p>4</p>");
  let files = await fs.readdir(accountFolder(account));
  expect(files.length).toBe(8);
  expect(await fs.readdir(filesDir)).toEqual(["topics"]);

  await deleteFromDatabase(account);
  let read = await readAgain();
  expect(read.children.contents.map(topic => topic.name)).toEqual(["Same", "same", "../../Escape: a/b", ".."]);
});

test("Topic names with characters that file names can't have", async () => {
  let account = await newAccount();
  let names = ["Ben's topic", "Q&A (2026)", "QA 2026", "विपणन योजना", "แผนการตลาด", "🚀 Launch", "🚀", "CON", "a."];
  for (let [i, name] of names.entries()) {
    let topic = await newTopic(root, name, `<p>Page ${i}</p>`);
    await newTopic(topic, name + " (part 2)");
  }
  let files = await fs.readdir(accountFolder(account), { recursive: true });
  expect(files.length).toBe(names.length * 5); // the folder with `main.md`, `main.jsonld` and the 2 files of the sub-topic
  for (let file of files.flatMap(file => file.split(path.sep))) {
    expect(sanitize.filename(file, null)).toBe(file);
  }

  await deleteFromDatabase(account);
  let read = await readAgain();
  expect(read.children.contents.map(topic => topic.name)).toEqual(names);
  for (let [i, topic] of read.children.contents.entries()) {
    expect((topic.content.first as Paragraph).rawHTMLDangerous).toContain(`Page ${i}`);
    expect(topic.children.first.name).toBe(topic.name + " (part 2)");
  }
});

test("A .md file made by another app is a topic", async () => {
  let account = await newAccount();
  await newTopic(root, "Ours");
  await fs.mkdir(path.join(accountFolder(account), "Ours"));
  await fs.writeFile(path.join(accountFolder(account), "Ours", "Their notes.md"), "# Heading\n\nSome *text*\n");
  let read = await readAgain();
  let theirs = read.children.first.children.first;
  expect(theirs.name).toBe("Their notes");
  expect((theirs.content.first as Paragraph).rawHTMLDangerous).toContain("<em>text</em>");
  expect(await fs.readdir(path.join(accountFolder(account), "Ours"))).toContain("main.md");

  await newTopic(theirs.parent, "Ours too");
  read = await readAgain();
  expect(read.children.first.children.contents.map(topic => topic.name)).toEqual(["Their notes", "Ours too"]);
});

test("A .md file that another app changed later wins", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>Old text</p>");
  project.properties.add({ name: "color", value: "blue" });
  await project.save();
  await writeLater(path.join(accountFolder(account), "Project.md"), "New *text*\n");
  let read = await readAgain();
  let readProject = read.children.find(topic => topic.id == project.id);
  expect((readProject.content.first as Paragraph).rawHTMLDangerous).toContain("<em>text</em>");
  expect(readProject.properties.contents).toEqual([{ name: "color", value: "blue" }]);

  // Now in the database
  account.saveAsLocalFiles = false;
  await account.save();
  read = await readAgain();
  expect((read.children.first.content.first as Paragraph).rawHTMLDangerous).toContain("<em>text</em>");
});

test("Files older than the database are not read, but written again", async () => {
  let account = await newAccount();
  await newTopic(root, "Project", "<p>Ours</p>");
  let file = path.join(accountFolder(account), "Project.md");
  await writeLater(file, "Theirs\n", -60000);
  let read = await readAgain();
  expect((read.children.first.content.first as Paragraph).rawHTMLDangerous).toContain("Ours");
  expect(await fs.readFile(file, "utf-8")).toContain("Ours");
});

test("A newer .jsonld file wins, if its dateModified is newer", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project");
  let file = path.join(accountFolder(account), "Project.jsonld");
  let json = JSON.parse(await fs.readFile(file, "utf-8"));

  // e.g. an old copy from a file server
  json.name = "Old";
  json.dateModified = new Date(project.lastMod.getTime() - 60000).toISOString();
  await writeLater(file, JSON.stringify(json));
  let read = await readAgain();
  expect(read.children.first.name).toBe("Project");
  expect(JSON.parse(await fs.readFile(file, "utf-8")).name).toBe("Project");

  // e.g. from another device
  json.name = "New";
  json.dateModified = new Date(project.lastMod.getTime() + 60000).toISOString();
  await writeLater(file, JSON.stringify(json));
  read = await readAgain();
  expect(read.children.first.name).toBe("New");
});

test("Broken and malicious files from other apps or users", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project", "<p>Ours</p>");
  await newTopic(project, "Task");
  let folder = accountFolder(account);
  let later = async (file: string, content: any) =>
    await writeLater(path.join(folder, file), typeof content == "string" ? content : JSON.stringify(content));
  await later("Script.md", "<script>alert(1)</script> <img src=x onerror=alert(2)> [link](javascript:alert(3))\n");
  await later("Broken.jsonld", "{ broken");
  await later("Null.jsonld", "null");
  await later("Name.jsonld", { name: "<b>Bold</b>\nsecond line\u0000" + "x".repeat(5000) });
  await later("Object name.jsonld", { name: { evil: true } });
  await later("Properties.jsonld", { additionalProperty: [null, { value: 1 }, { name: {}, value: 2 }, { name: "ok", value: { a: 1 } }, { name: "color", value: "blue" }] });
  await later("Bad ID.jsonld", { "@id": "urn:uuid:../../" + "a".repeat(30), name: "Bad ID" });
  await later("Copy.jsonld", { "@id": "urn:uuid:" + project.id, name: "Copy" });
  await later("Project/Loop.jsonld", { "@id": "urn:uuid:" + project.id, name: "Loop" });
  await later("Future.jsonld", { name: "Future", dateModified: "9999-01-01T00:00:00Z" });
  await later("Bad date.jsonld", { name: "Bad date", dateModified: "yesterday" });
  await later("Control\u0001char.md", "Hidden\n");

  let read = await readAgain();
  let byName = (name: string) => read.children.find(topic => topic.name == name);
  let script = (byName("Script").content.first as Paragraph).rawHTMLDangerous;
  expect(script).not.toContain("<script");
  expect(script).not.toContain("<img");
  expect(script).not.toContain('href="javascript:');
  expect(byName("Broken")).toBeDefined();
  expect(byName("Null")).toBeDefined();
  let name = read.children.find(topic => topic.name.startsWith("<b>Bold</b>")).name;
  expect(name).not.toContain("\n");
  expect(name).not.toContain("\u0000");
  expect(name.length).toBeLessThanOrEqual(1000);
  expect(byName("Object name")).toBeDefined();
  expect(byName("Properties").properties.contents).toEqual([{ name: "color", value: "blue" }]);
  expect(byName("Bad ID").id).not.toContain("..");
  // Copies of the files get their own ID, also inside the topic itself
  let readProject = read.children.find(topic => topic.id == project.id);
  expect(readProject.name).toBe("Project");
  expect(readProject.parent).toBe(read);
  expect(byName("Copy").id).not.toBe(project.id);
  expect(readProject.children.find(topic => topic.name == "Loop").id).not.toBe(project.id);
  expect(byName("Future").lastMod.getTime()).toBeLessThan(Date.now() + 10000);
  expect(byName("Bad date")).toBeDefined();
  expect(read.children.find(topic => topic.name.includes("Hidden") || topic.name.startsWith("Control"))).toBeUndefined();
  expect(new Set(appGlobal.topics.contents.map(topic => topic.id)).size).toBe(appGlobal.topics.length);

  // The name is text in HTML
  expect(read.children.find(topic => topic.name.startsWith("<b>Bold</b>")).toHTML()).not.toContain("<b>");
});

test("File names are not too long", async () => {
  let account = await newAccount();
  await newTopic(root, "漢字".repeat(100));
  for (let file of await fs.readdir(accountFolder(account))) {
    expect(Buffer.byteLength(file)).toBeLessThanOrEqual(255);
  }
});

test("The folder of the topics is made once, and found again at the next start", async () => {
  let account = await newAccount();
  await newTopic(root, "Project", "<p>The plan</p>");
  let folder = account.contentStorage.first.folder;
  expect(folder.name).toBe(account.id);
  expect(folder.path).toBe(accountFolder(account) + "/");

  await fs.writeFile(path.join(accountFolder(account), "Other file.txt"), "Stays");
  let read = await readAgain();
  expect((read.children.first.content.first as Paragraph).rawHTMLDangerous).toContain("The plan");
  expect(appGlobal.topicAccounts.first.contentStorage.first.folder.path).toBe(folder.path);
  expect(await fs.readFile(path.join(accountFolder(account), "Other file.txt"), "utf-8")).toBe("Stays");
});

test("Files only when the user wants them", async () => {
  let account = await newAccount(false);
  await newTopic(root, "Project", "<p>Text</p>");
  await expect(fs.access(accountFolder(account))).rejects.toThrow();

  account.saveAsLocalFiles = true;
  await account.save();
  await setContentStorage(account);
  expect(await fs.readFile(path.join(accountFolder(account), "Project.md"), "utf-8")).toContain("Text");
});

test("A link to a folder is in the database and the .jsonld file, and is found again", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project");
  let folderPath = path.join(path.dirname(filesDir), "Offers");
  await fs.mkdir(folderPath);
  let folder = myHarddrive.newDirectory("Offers");
  folder.path = folder.filepathLocal = folderPath + "/";
  await project.addLink(folder);

  let json = JSON.parse(await fs.readFile(path.join(accountFolder(account), "Project.jsonld"), "utf-8"));
  expect(json.mentions[0]["@type"]).toBe("Collection");

  // From the database
  let link = (await readAgain()).children.first.links.first;
  expect(link.type).toBe(TopicLinkType.Folder);
  expect((await link.findTarget() as Directory)?.filepathLocal).toBe(folder.filepathLocal);

  // Only from the file, like on another device
  await deleteFromDatabase(account);
  link = (await readAgain()).children.first.links.first;
  expect(link.type).toBe(TopicLinkType.Folder);
  expect((await link.findTarget() as Directory)?.filepathLocal).toBe(folder.filepathLocal);
});

test("Links to emails etc. are in the .jsonld file", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project");
  let person = new Person();
  person.name = "Fred Test";
  person.emailAddresses.add(new ContactEntry("fred@example.com"));
  await project.addLink(person);

  let json = JSON.parse(await fs.readFile(path.join(accountFolder(account), "Project.jsonld"), "utf-8"));
  expect(json.mentions[0]["@type"]).toBe("Person");
  expect(json.mentions[0]["@id"]).toBe("mailto:fred@example.com");

  let read = await readAgain();
  let link = read.children.first.links.first;
  expect(link.targetID).toBe("mailto:fred@example.com");
  expect(link.name).toBe("Fred Test");
  expect(link.topic).toBe(read.children.first);
  expect(appGlobal.topicLinks.contains(link)).toBe(true);
});

test("Who created and changed the topic, and when, also in the files", async () => {
  let account = await newAccount();
  let project = await newTopic(root, "Project");
  let created = project.created.getTime();
  let json = JSON.parse(await fs.readFile(path.join(accountFolder(account), "Project.jsonld"), "utf-8"));
  expect(json.creator.name).toBe("Fred Test");
  expect(json.editor.name).toBe("Fred Test");
  expect(new Date(json.dateCreated).getTime()).toBe(created);

  let read = await readAgain();
  expect(read.children.first.created.getTime()).toBe(created);
  expect(read.children.first.createdBy).toBe("Fred Test");
  expect(read.children.first.lastModBy).toBe("Fred Test");

  // Only the files
  await deleteFromDatabase(account);
  read = await readAgain();
  expect(read.children.first.created.getTime()).toBe(created);
  expect(read.children.first.createdBy).toBe("Fred Test");

  // We don't know who changed it in another app
  await writeLater(path.join(accountFolder(account), "Project.md"), "Their text\n");
  read = await readAgain();
  expect(read.children.first.lastModBy).toBeNull();
  expect(read.children.first.createdBy).toBe("Fred Test");
});
