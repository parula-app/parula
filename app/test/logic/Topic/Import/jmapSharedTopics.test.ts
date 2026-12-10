/**
 * The topics that another user shared with us on a JMAP server (FileNode), like on Stalwart:
 * the folders above the shared folder are hidden from us.
 */
// @vitest-environment happy-dom
import "../../../frontend/Util/happyDOMForDOMPurify";
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { JMAPAccount } from "../../../../logic/Mail/JMAP/JMAPAccount";
import { JMAPFileAccount } from "../../../../logic/Files/JMAP/JMAPFileAccount";
import { DummyFileStorage } from "../../../../logic/Files/Store/DummyFileStorage";
import { SharedTopics, sharedTopics } from "../../../../logic/Topic/Import/SharedTopics";
import { TopicImport } from "../../../../logic/Topic/Import/TopicImport";
import { Topic } from "../../../../logic/Topic/Topic";
import { TopicAccount } from "../../../../logic/Topic/TopicAccount";
import { readTopicAccounts } from "../../../../logic/Topic/TopicAccounts";
import { SQLTopicStorage } from "../../../../logic/Topic/SQL/SQLTopicStorage";
import { setMainAccounts } from "../../../../logic/Abstract/Account";
import { FakeFileNodeServer, kSharedAccountID } from "../../Files/JMAP/fakeFileNodeServer";
import { mkdtempSync } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ArrayColl } from "svelte-collections";
import { afterAll, expect, test, vi } from "vitest";

const tempDir = mkdtempSync(path.join(tmpdir(), "jmap-shared-topics-"));
appGlobal.remoteApp = {
  kyCreate: () => { throw new Error("The test should not talk to a real server") },
  getFilesDir: async () => tempDir,
  readFile: async (filePath: string) => new Uint8Array(await fs.readFile(filePath)),
  async writeFile(filePath: string, permissions: number, contents: Uint8Array) {
    await fs.rm(filePath, { force: true });
    await fs.writeFile(filePath, contents, { mode: permissions });
  },
  deleteFile: (filePath: string) => fs.unlink(filePath),
  statFile: async (filePath: string) => {
    let stat = await fs.stat(filePath);
    return { size: stat.size, lastMod: stat.mtime };
  },
  fs,
  path: { dirname: path.dirname, join: path.join },
} as any;

afterAll(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

const kRead = { mayRead: true, mayAddChildren: false, mayRename: false, mayDelete: false, mayModifyContent: false, mayShare: false };
const kNone = { mayRead: false, mayAddChildren: false, mayRename: false, mayDelete: false, mayModifyContent: false, mayShare: false };

/** Bob shared his folder `Projects/Plan/` with us. It has the topic "Plan 2027" with the sub-topic "Budget".
 * We can't see `Projects/`, as on Stalwart. */
function setup() {
  let server = new FakeFileNodeServer();
  let projectsID = server.addDirectory("Projects");
  let planID = server.addDirectory("Plan", projectsID);
  let topicID = crypto.randomUUID();
  server.addFile("main.jsonld", JSON.stringify({ "@context": "https://schema.org/", "@type": "CreativeWork", "@id": "urn:uuid:" + topicID, name: "Plan 2027" }), planID);
  server.addFile("main.md", "The text\n", planID);
  server.addFile("Budget.jsonld", JSON.stringify({ "@id": "urn:uuid:" + crypto.randomUUID(), name: "Budget" }), planID);
  server.addFile("Budget.md", "Sub text\n", planID);
  for (let node of server.nodes.values()) {
    node.myRights = node.id == projectsID ? kNone : kRead;
  }
  server.hidden.add(projectsID);

  let main = server.newAccount();
  // The account of the other user, as at the start of the app: not started yet, so without session
  let theirs = new JMAPAccount();
  theirs.initFromMainAccount(main);
  theirs.accountID = kSharedAccountID;
  theirs.httpPost = main.httpPost;
  theirs.downloadBlob = main.downloadBlob;
  let files = new JMAPFileAccount();
  files.storage = new DummyFileStorage();
  files.initFromMainAccount(theirs);
  let errors: Error[] = [];
  files.errorCallback = ex => errors.push(ex);
  files.dataError = ex => errors.push(ex);
  appGlobal.fileSharingAccounts.replaceAll([files]);

  let account = new TopicAccount();
  account.id = "topics" + Math.random().toString().substring(2);
  account.storage = { saveAccount: async () => {}, deleteAccount: async () => {}, saveTopic: async () => {}, deleteTopic: async () => {} };
  account.saveAsLocalFiles = false;
  account.errorCallback = ex => errors.push(ex);
  let root = new Topic();
  root.name = "Fred";
  root.account = account;
  account.topics.add(root);
  appGlobal.topicAccounts.replaceAll([account]);
  return { server, planID, root, errors, account, main, theirs, files };
}

test("A topic folder that another user shared on a JMAP server appears under the topic of that user, already at the start of the app", async () => {
  let { root, errors } = setup();

  await new SharedTopics().refresh();

  expect(errors).toEqual([]);
  let sharer = root.children.first;
  expect(sharer?.name).toContain("bob@example.com");
  let plan = sharer.children.first;
  expect(plan?.name).toBe("Plan 2027");
  expect(plan.children.contents.map(topic => topic.name)).toEqual(["Budget"]);
  expect(TopicImport.of(plan).readonly).toBe(true);
});

test("The changes of the other user in a shared topic on a JMAP server arrive", async () => {
  let { server, planID, root, errors } = setup();
  let sharedTopics = new SharedTopics();
  await sharedTopics.refresh();
  await sharedTopics.refresh();
  let plan = root.children.first.children.first;
  let budgetID = server.find("Budget.jsonld", planID).id;

  // Stalwart doesn't change the `modified` of a folder when something inside changes
  server.addFile("Ideas.jsonld", JSON.stringify({ "@id": "urn:uuid:" + crypto.randomUUID(), name: "Ideas" }), planID);
  server.addFile("Ideas.md", "More\n", planID);
  server.changeFile(budgetID, JSON.stringify({ "@id": JSON.parse(server.contents(budgetID))["@id"], name: "Budget 2027" }));
  await sharedTopics.refresh();

  expect(errors).toEqual([]);
  expect(plan.children.contents.map(topic => topic.name).sort()).toEqual(["Budget 2027", "Ideas"]);
});

test("A topic that another user shared on a JMAP server appears right after the start of the app", async () => {
  let { root, errors, account, main, theirs, files } = setup();
  // As read from the database: not yet in `appGlobal`, and not yet connected to their main accounts
  appGlobal.topicAccounts.clear();
  appGlobal.emailAccounts.replaceAll([main, theirs]);
  theirs.mainAccount = null;
  theirs._mainAccountID = main.id;
  files.mainAccount = null;
  files._mainAccountID = theirs.id;
  vi.spyOn(SQLTopicStorage, "readTopicAccounts").mockResolvedValue(new ArrayColl([account]));

  // As `getStartObjects()`
  appGlobal.topicAccounts.addAll(await readTopicAccounts());
  setMainAccounts();
  sharedTopics.start();

  await vi.waitFor(() => expect(root.children.first?.children.first?.name).toBe("Plan 2027"));
  expect(errors).toEqual([]);
  vi.restoreAllMocks();
  appGlobal.emailAccounts.clear();
  stopObserving(sharedTopics);
});

/** `start()` observes the Files accounts, also in the next tests, which have other ones */
function stopObserving(sharedTopics: SharedTopics) {
  appGlobal.fileSharingAccounts.unregisterObserver((sharedTopics as any).accountsObserver);
}

test("A topic that another user shared on a JMAP server appears right away, when we get the Files account of that user", async () => {
  let { root, errors, files } = setup();
  appGlobal.fileSharingAccounts.clear();
  let sharedTopics = new SharedTopics();
  sharedTopics.start();
  await sharedTopics.refresh(); // After the check at the start

  // As `JMAPAccount.addFileSharingAccount()`, after the server told us that the other user shared files with us
  appGlobal.fileSharingAccounts.add(files);

  await vi.waitFor(() => expect(root.children.first?.children.first?.name).toBe("Plan 2027"));
  expect(errors).toEqual([]);
  stopObserving(sharedTopics);
});

test("A topic that another user shares on a JMAP server while we run appears right away, when the server tells us about the share", async () => {
  let { server, planID, root, errors, files } = setup();
  let plan = [...server.nodes.values()].filter(node => node.id == planID || node.parentId == planID);
  for (let node of plan) {
    server.hidden.add(node.id); // Not shared yet
  }
  let sharedTopics = new SharedTopics();
  sharedTopics.start();
  await sharedTopics.refresh(); // After the check at the start
  expect(root.children.length).toBe(0);

  // The other user shares it. Like Stalwart, the server reports a change of a node in a folder that we can't see.
  for (let node of plan) {
    server.hidden.delete(node.id);
  }
  server.update(planID, {});
  await files.syncOnStartup(); // As after a `ShareNotification` @see `JMAPAccount.updateSharedAccount()`

  await vi.waitFor(() => expect(root.children.first?.children.first?.name).toBe("Plan 2027"));
  expect(errors).toEqual([]);
  stopObserving(sharedTopics);
});

test("The changes of the other user in a shared topic on a JMAP server arrive right away, when we list its folder", async () => {
  let { server, planID, root, errors, files } = setup();
  let sharedTopics = new SharedTopics();
  sharedTopics.start();
  await vi.waitFor(() => expect(root.children.first?.children.first?.name).toBe("Plan 2027"));
  let plan = root.children.first.children.first;

  server.addFile("Ideas.jsonld", JSON.stringify({ "@id": "urn:uuid:" + crypto.randomUUID(), name: "Ideas" }), planID);
  server.addFile("Ideas.md", "More\n", planID);
  await files.findDirectory(planID).listContents(); // e.g. the user opens it in the Files app

  await vi.waitFor(() => expect(plan.children.contents.map(topic => topic.name).sort()).toEqual(["Budget", "Ideas"]));
  expect(errors).toEqual([]);
  stopObserving(sharedTopics);
});

test("When we no longer have the Files account, its shared topics stay, read-only", async () => {
  let { root, errors, files } = setup();
  let sharedTopics = new SharedTopics();
  sharedTopics.start();
  await vi.waitFor(() => expect(root.children.first?.children.first?.name).toBe("Plan 2027"));
  let imp = TopicImport.of(root.children.first.children.first);

  appGlobal.fileSharingAccounts.remove(files);

  await vi.waitFor(() => expect(imp.isShared).toBe(false));
  expect(imp.readonly).toBe(true);
  expect(root.children.first.children.first.name).toBe("Plan 2027");
  expect(errors).toEqual([]);
  stopObserving(sharedTopics);
});
