import { appGlobal } from "../../../../logic/app";
import { JMAPFileAccount } from "../../../../logic/Files/JMAP/JMAPFileAccount";
import { JMAPDirectory } from "../../../../logic/Files/JMAP/JMAPDirectory";
import { Sharee } from "../../../../logic/Files/Share";
import { DummyFileStorage } from "../../../../logic/Files/Store/DummyFileStorage";
import { FakeFileNodeServer, kSharedAccountID } from "./fakeFileNodeServer";
import { expect, test } from "vitest";

appGlobal.remoteApp = {
  kyCreate: () => { throw new Error("The test should not talk to a real server") },
} as any;

const kRead = { mayRead: true, mayAddChildren: false, mayRename: false, mayDelete: false, mayModifyContent: false, mayShare: false };
const kEdit = { mayRead: true, mayAddChildren: true, mayRename: true, mayDelete: true, mayModifyContent: true, mayShare: false };
const kNone = { mayRead: false, mayAddChildren: false, mayRename: false, mayDelete: false, mayModifyContent: false, mayShare: false };

/** @param shared The files of another user (bob), who shared some of them with us */
function setup(shared = false) {
  let server = new FakeFileNodeServer();
  let jmapAccount = server.newAccount();
  if (shared) {
    jmapAccount.accountID = kSharedAccountID;
  }
  let files = new JMAPFileAccount();
  files.storage = new DummyFileStorage();
  files.initFromMainAccount(jmapAccount);
  let errors: Error[] = [];
  files.errorCallback = ex => errors.push(ex);
  files.dataError = ex => errors.push(ex);
  return { server, files, errors };
}

function newSharee(id: string, name = id): Sharee {
  let sharee = new Sharee();
  sharee.id = id;
  sharee.name = name;
  return sharee;
}

/** Our `/Docs/` and `/Docs/a.txt` */
async function setupWithDir() {
  let { server, files, errors } = setup();
  let docsID = server.addDirectory("Docs");
  let fileID = server.addFile("a.txt", "a", docsID);
  await files.sync();
  let docs = files.rootDir.subDirs.find(dir => dir.nodeID == docsID);
  await docs.listContents();
  let file = docs.files.find(file => file.nodeID == fileID);
  return { server, files, errors, docs, docsID, file, fileID };
}

function callsOf(server: FakeFileNodeServer, method: string): Record<string, any>[] {
  return server.calls.filter(([name]) => name == method).map(([, args]) => args);
}

test("Search sharees: users and groups, no rooms", async () => {
  let { server, files } = setup();
  server.principals = [
    { id: "p1", type: "individual", name: "bob@example.com", description: "Bob Smith", email: "bob@example.com" },
    { id: "p2", type: "group", name: "bob-team", email: "team@example.com" },
    { id: "p3", type: "resource", name: "bob's room" },
    { id: "p4", type: "individual", name: "other@example.com" },
  ];
  let sharees = await files.searchSharees("bob");
  expect(sharees.map(sharee => sharee.id).sort()).toEqual(["p1", "p2"]);
  let bob = sharees.find(sharee => sharee.id == "p1");
  expect(bob.name).toContain("Bob Smith");
  expect(bob.detail).toContain("bob@example.com");
  expect(bob.isGroup).toBe(false);
  expect(sharees.find(sharee => sharee.id == "p2").isGroup).toBe(true);
});

test("Search sharees: The text goes to the server as a JSON value", async () => {
  let { server, files } = setup();
  let text = `bob" } ], ["FileNode/set", {"destroy": ["n1"]}] /../$(rm -rf /)\``;
  await files.searchSharees(text);
  expect(callsOf(server, "Principal/query")[0].filter.text).toBe(text);
  expect(callsOf(server, "FileNode/set")).toHaveLength(0);
});

test("Search sharees: Hostile principal IDs are left out", async () => {
  let { server, files } = setup();
  server.principals = ["a/b", "../x", "x~1y", "", "a b", "x".repeat(10) + "\n", "$(id)", "`id`"]
    .map(id => ({ id, type: "individual", name: "bob" }));
  server.principals.push({ id: "ok-1", type: "individual", name: "bob\u0000\u202E" });
  let sharees = await files.searchSharees("bob");
  expect(sharees.map(sharee => sharee.id)).toEqual(["ok-1"]);
});

test("Share a folder and a file: add, list, change and remove", async () => {
  let { server, files, docs, docsID, file, fileID } = await setupWithDir();
  server.principals = [{ id: "p1", type: "individual", name: "bob@example.com", description: "Bob", email: "bob@example.com" }];
  expect(docs.disableShare).toBe(false);
  expect(file.disableShare).toBe(false);
  expect(files.rootDir.disableShare).toBeTruthy();
  let [bob] = await files.searchSharees("bob");

  let share = await files.addShare(docs, bob, false);
  expect(share.canEdit).toBe(false);
  expect(server.nodes.get(docsID).shareWith).toEqual({ p1: kRead });

  let shares = await files.listShares(docs);
  expect(shares).toHaveLength(1);
  expect(shares[0].sharee.id).toBe("p1");
  expect(shares[0].sharee.name).toContain("Bob");
  expect(shares[0].canEdit).toBe(false);
  expect(shares[0].item).toBe(docs);

  let updated = await files.updateShare(shares[0], true);
  expect(updated.canEdit).toBe(true);
  expect(server.nodes.get(docsID).shareWith).toEqual({ p1: kEdit });
  expect((await files.listShares(docs))[0].canEdit).toBe(true);

  await files.removeShare(updated);
  expect(server.nodes.get(docsID).shareWith).toEqual({});
  expect(await files.listShares(docs)).toEqual([]);

  await files.addShare(file, bob, true);
  expect(server.nodes.get(fileID).shareWith).toEqual({ p1: kEdit });
  expect((await files.listShares(file)).map(share => share.sharee.id)).toEqual(["p1"]);
});

test("Share: A sharee ID that would change the patch path is refused", async () => {
  let { server, files, docs } = await setupWithDir();
  for (let id of ["p1/mayShare", "p1~1mayShare", "../p1", "", "p 1", "p1\n"]) {
    await expect(files.addShare(docs, newSharee(id), false)).rejects.toThrow();
  }
  let share = await files.addShare(docs, newSharee("p1"), false);
  share.sharee.id = "p1/mayShare";
  await expect(files.updateShare(share, true)).rejects.toThrow();
  await expect(files.removeShare(share)).rejects.toThrow();
  expect(callsOf(server, "FileNode/set").flatMap(args => Object.values(args.update ?? {}).flatMap(patch => Object.keys(patch))))
    .toEqual(["shareWith/p1"]);
});

test("List shares: Hostile `shareWith` from the server", async () => {
  let { server, files, docs, docsID } = await setupWithDir();
  server.principals = [{ id: "p1", type: "individual", name: "bob", email: "<script>" }];
  server.nodes.get(docsID).shareWith = { "a/b": kRead, "../x": kRead, "": kRead, "p1": kRead, "p2": "yes", "p3": { mayRead: "1; DROP" }, "p4": kNone };
  let shares = await files.listShares(docs);
  expect(shares.map(share => share.sharee.id)).toEqual(["p1"]);
  expect(shares[0].sharee.detail).not.toContain("<");
  expect(callsOf(server, "Principal/get")[0].ids).toEqual(["p1"]);

  server.nodes.get(docsID).shareWith = "abc" as any;
  expect(await files.listShares(docs)).toEqual([]);
  server.nodes.get(docsID).shareWith = null;
  expect(await files.listShares(docs)).toEqual([]);
});

test("Shared with me: Our own files account has none", async () => {
  let { server, files } = await setupWithDir();
  server.calls = [];
  expect(await files.listSharedWithMe()).toEqual([]);
  expect(server.calls).toHaveLength(0);
});

/** Bob's files, with `/Projects/Plan/` and `/Projects/notes.txt` shared with us, and `/Public/` with edit rights.
 * @param stalwart We can't see `/Projects/`, like on Stalwart. Else, we see it without read rights, as in the draft. */
function setupShared(stalwart: boolean) {
  let { server, files, errors } = setup(true);
  let projectsID = server.addDirectory("Projects");
  let planID = server.addDirectory("Plan", projectsID);
  let docID = server.addFile("doc.md", "plan", planID);
  let notesID = server.addFile("notes.txt", "notes", projectsID);
  server.addDirectory("Secret", projectsID);
  let publicID = server.addDirectory("Public");
  for (let id of server.nodes.keys()) {
    server.nodes.get(id).myRights = kNone;
  }
  for (let id of [planID, docID, notesID]) {
    server.nodes.get(id).myRights = kRead;
  }
  server.nodes.get(publicID).myRights = kEdit;
  for (let id of server.nodes.keys()) {
    if (server.nodes.get(id).myRights == kNone && (stalwart || id != projectsID)) {
      server.hidden.add(id);
    }
  }
  return { server, files, errors, projectsID, planID, docID, notesID, publicID };
}

for (let stalwart of [true, false]) {
  test(`Shared with me: The files and folders that another user shared, at our top level${stalwart ? ", Stalwart" : ""}`, async () => {
    let { files, errors, planID, docID, notesID, publicID } = setupShared(stalwart);
    let shares = await files.listSharedWithMe();
    expect(shares.map(share => share.name).sort()).toEqual(["Plan", "Public", "notes.txt"]);
    expect(files.rootDir.subDirs.contents.map(dir => dir.name).sort()).toEqual(["Plan", "Public"]);
    expect(files.rootDir.files.contents.map(file => file.name)).toEqual(["notes.txt"]);

    let plan = shares.find(share => share.id == planID);
    expect(plan.isFolder).toBe(true);
    expect(plan.canEdit).toBe(false);
    expect(plan.ownerName).toContain("bob@example.com");
    expect(plan.from.id).toBe(kSharedAccountID);
    expect(shares.find(share => share.id == publicID).canEdit).toBe(true);
    expect(shares.find(share => share.id == notesID).isFolder).toBe(false);

    let folder = await plan.folder();
    expect(folder).toBeInstanceOf(JMAPDirectory);
    expect((folder as JMAPDirectory).nodeID).toBe(planID);
    await folder.listContents();
    expect(folder.files.contents.map(file => (file as any).nodeID)).toEqual([docID]);
    expect(errors).toEqual([]);
  });
}

test("Shared with me: A shared folder stays at our top level when it changes", async () => {
  let { server, files, errors, planID } = setupShared(true);
  await files.listSharedWithMe();
  (files as any).hiddenDirIDs.clear(); // as after a restart
  server.update(planID, { name: "Plan 2" });
  await files.fetchChanges();
  expect(files.rootDir.subDirs.contents.map(dir => dir.name).sort()).toEqual(["Plan 2", "Public"]);
  expect(errors).toEqual([]);
});

test("Shared with me: Hostile names and IDs", async () => {
  let { server, files, errors } = setup(true);
  let ids = ["../..", "..", "/etc/passwd", "C:\\Windows", "\\\\server\\share", "CON", "a\u0000b", "$(id)", "`id`", "x".repeat(300)]
    .map(name => server.addDirectory(name));
  let badID = server.addDirectory("bad id");
  server.nodes.set("a/b", { ...server.nodes.get(badID), id: "a/b" });
  server.nodes.delete(badID);
  for (let node of server.nodes.values()) {
    node.myRights = kRead;
  }
  let shares = await files.listSharedWithMe();
  expect(shares.length).toBeGreaterThan(ids.length / 2); // Names that `sanitize.filename()` can't fix are left out
  for (let share of shares) {
    expect(share.name).not.toContain("/");
    expect(share.name).not.toContain("\\");
    expect(share.name).not.toContain("\u0000");
    expect(share.name).not.toMatch(/^\.+$/);
    expect(share.path.split("/")).not.toContain("..");
    expect(share.id).toMatch(/^[a-zA-Z0-9_-]+$/);
  }
  expect(shares.map(share => share.id)).not.toContain("a/b");
  expect(errors.length).toBeGreaterThan(0);
});

/** Our `/Docs/` with `a.txt`, `Sub/b.txt` and `Sub/Deep/c.txt`, and `/other.txt`
 * @param draft14 The server implements draft -14, like Stalwart v0.16 */
async function setupWithTree(draft14: boolean) {
  let { server, files } = setup();
  server.draft14 = draft14;
  files.jmapAccount.session = server.session();
  let docsID = server.addDirectory("Docs");
  server.addFile("a.txt", "a", docsID);
  let subID = server.addDirectory("Sub", docsID);
  server.addFile("b.txt", "b", subID);
  let deepID = server.addDirectory("Deep", subID);
  server.addFile("c.txt", "c", deepID);
  let otherID = server.addFile("other.txt", "o");
  await files.sync();
  let docs = files.rootDir.subDirs.find(dir => dir.nodeID == docsID);
  let inside = [...server.nodes.keys()].filter(id => id != docsID && id != otherID);
  return { server, files, docs, docsID, otherID, inside };
}

test("Share a folder on Stalwart v0.16: The files and folders deeper inside get the share too, also when it changes or ends", async () => {
  let { server, files, docs, docsID, otherID, inside } = await setupWithTree(true);
  let share = await files.addShare(docs, newSharee("p1"), false);
  for (let id of [docsID, ...inside]) {
    expect(server.nodes.get(id).shareWith).toEqual({ p1: kRead });
  }

  share = await files.updateShare(share, true);
  for (let id of [docsID, ...inside]) {
    expect(server.nodes.get(id).shareWith).toEqual({ p1: kEdit });
  }

  await files.removeShare(share);
  for (let id of [docsID, ...inside]) {
    expect(server.nodes.get(id).shareWith).toEqual({});
  }
  expect(server.nodes.get(otherID).shareWith).toBeUndefined();
});

test("Share a folder on a server with a newer draft: Only the folder gets the share, without extra calls", async () => {
  let { server, files, docs, docsID, inside } = await setupWithTree(false);
  server.calls = [];
  await files.addShare(docs, newSharee("p1"), false);
  expect(server.nodes.get(docsID).shareWith).toEqual({ p1: kRead });
  for (let id of inside) {
    expect(server.nodes.get(id).shareWith).toBeUndefined();
  }
  expect(server.calls.map(([method]) => method)).toEqual(["FileNode/set"]);
});

test("Share a folder on Stalwart v0.16: Hostile IDs in the listing of the folder are left out", async () => {
  let { server, files, docs } = await setupWithTree(true);
  server.changeResponse = (method, args, response) => {
    if (method == "FileNode/query") {
      response.ids = [...response.ids, "a/b", "../x", "x~1y", "shareWith/p2"];
    }
  };
  await files.addShare(docs, newSharee("p1"), false);
  let updated = callsOf(server, "FileNode/set").flatMap(args => Object.keys(args.update));
  expect(updated.length).toBeGreaterThan(1);
  for (let id of updated) {
    expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
  }
});
