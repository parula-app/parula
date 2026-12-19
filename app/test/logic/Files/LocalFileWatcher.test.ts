import { appGlobal } from "../../../logic/app";
import { JMAPFileAccount } from "../../../logic/Files/JMAP/JMAPFileAccount";
import type { JMAPFile } from "../../../logic/Files/JMAP/JMAPFile";
import { DummyFileStorage } from "../../../logic/Files/Store/DummyFileStorage";
import { FakeFileNodeServer } from "./JMAP/fakeFileNodeServer";
import { execFile } from "node:child_process";
import fs, { mkdtempSync } from "node:fs";
import * as fsPromises from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, expect, test, vi } from "vitest";

const tempDir = mkdtempSync(path.join(tmpdir(), "mustang-local-file-watcher-"));
/** Directory on disk -> how the backend tells us about a change of a file in it */
const watches = new Map<string, (filename: string | null) => Promise<void>>();
/** Files that we read from disk */
const reads: string[] = [];

/** Like the backend, but the test makes the events */
async function fakeWatchDirectory(dirPath: string, onChange: (filename: string | null) => Promise<void>) {
  watches.set(dirPath, onChange);
  return async () => {
    watches.delete(dirPath);
  };
}

// <copied from="desktop/backend/backend.ts">
function watchDirectory(dirPath: string, onChange: (filename: string | null) => Promise<void>): () => void {
  let running = new Set<string | null>();
  let watcher = fs.watch(dirPath, async (eventType, filename) => {
    if (running.has(filename)) {
      return;
    }
    running.add(filename);
    try {
      await onChange(filename);
    } catch (ex) {
      console.error(ex);
    } finally {
      running.delete(filename);
    }
  });
  watcher.on("error", ex => {
    console.error(ex);
    onChange(null)
      .catch(console.error);
  });
  return () => watcher.close();
}
// </copied>

appGlobal.remoteApp = {
  kyCreate: () => { throw new Error("The test should not talk to a real server") },
  getFilesDir: async () => tempDir,
  readFile: async (filepath: string) => {
    reads.push(filepath);
    return new Uint8Array(await fsPromises.readFile(filepath));
  },
  writeFile: async (filepath: string, permissions: number, contents: Uint8Array) => {
    await fsPromises.rm(filepath, { force: true });
    await fsPromises.writeFile(filepath, contents, { mode: permissions });
  },
  deleteFile: async (filepath: string) => await fsPromises.unlink(filepath),
  statFile: async (filepath: string) => {
    let s = await fsPromises.stat(filepath);
    return { size: s.size, lastMod: s.mtime };
  },
  watchDirectory: fakeWatchDirectory,
  fs: fsPromises,
  path: { dirname: path.dirname, join: path.join },
} as any;

afterEach(() => {
  vi.useRealTimers();
  appGlobal.remoteApp.watchDirectory = fakeWatchDirectory;
});

/** A server with `/Docs/a.txt`, and the file on disk */
async function setup() {
  let server = new FakeFileNodeServer();
  let jmapAccount = server.newAccount();
  let uploads: string[] = [];
  let uploadBlob = jmapAccount.uploadBlob;
  jmapAccount.uploadBlob = async (bytes: any, mimeType: string, filename: string) => {
    uploads.push(new TextDecoder().decode(bytes));
    return await uploadBlob(bytes, mimeType, filename);
  };
  let files = new JMAPFileAccount();
  files.storage = new DummyFileStorage();
  files.initFromMainAccount(jmapAccount);
  let errors: Error[] = [];
  files.errorCallback = ex => errors.push(ex);
  files.dataError = ex => errors.push(ex);
  appGlobal.fileSharingAccounts.add(files);
  let docsID = server.addDirectory("Docs");
  let fileID = server.addFile("a.txt", "original", docsID);
  await files.sync();
  let docs = files.rootDir.subDirs.find(dir => dir.nodeID == docsID);
  await docs.listContents();
  let file = docs.files.find(file => file.nodeID == fileID);
  await file.download();
  reads.length = 0;
  return { server, jmapAccount, files, errors, uploads, docs, file, fileID };
}

function dirOnDisk(file: JMAPFile): string {
  return path.dirname(file.filepathLocal);
}

/** The backend saw a change of `filename` in the directory of `file` */
async function event(file: JMAPFile, filename = "a.txt") {
  await watches.get(dirOnDisk(file))(filename);
}

/** Another app saved the file */
async function editOnDisk(file: JMAPFile, contents: string) {
  let lastMod = new Date(2026, 9, 21, 14, 3, 59);
  await fsPromises.writeFile(file.filepathLocal, contents);
  await fsPromises.utimes(file.filepathLocal, lastMod, lastMod);
}

test("Watches the directory of a downloaded file, once for all its files, and stops with the last one", async () => {
  let { server, docs, file, errors } = await setup();
  expect([...watches.keys()]).toContain(dirOnDisk(file));
  let watchesBefore = watches.size;
  server.addFile("b.txt", "b", docs.nodeID);
  await docs.listContents();
  let other = docs.files.find(f => f.name == "b.txt");
  await other.download();
  expect(watches.size).toBe(watchesBefore);

  await file.deleteLocalCache();
  expect(watches.has(dirOnDisk(other))).toBe(true);
  await other.deleteLocalCache();
  expect(watches.size).toBe(watchesBefore - 1);
  expect(errors).toEqual([]);
});

test("Uploads once, 2 seconds after the last of many writes", async () => {
  let { server, file, fileID, uploads, errors } = await setup();
  let changedOnDisk = vi.spyOn(file, "changedOnDisk");
  vi.useFakeTimers();
  for (let i = 1; i <= 5; i++) {
    await editOnDisk(file, "edit " + i);
    await event(file);
    await vi.advanceTimersByTimeAsync(500);
  }
  await vi.advanceTimersByTimeAsync(1499);
  expect(changedOnDisk).not.toHaveBeenCalled();
  expect(uploads).toEqual([]);

  await vi.advanceTimersByTimeAsync(1);
  expect(changedOnDisk).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
  await changedOnDisk.mock.results[0].value;
  expect(uploads).toEqual(["edit 5"]);
  expect(server.contents(fileID)).toBe("edit 5");
  expect(file.blobID).toBe(server.nodes.get(fileID).blobId);
  expect(errors).toEqual([]);
});

test("Our own writes cost no read and no upload", async () => {
  let { server, jmapAccount, file, fileID, uploads, errors } = await setup();
  server.changeFile(fileID, "changed on server", "2026-10-20T08:00:00.000Z");
  await jmapAccount.sync("FileNode", "s" + server.state); // writes the file on disk
  expect(await fsPromises.readFile(file.filepathLocal, "utf-8")).toBe("changed on server");
  let changedOnDisk = vi.spyOn(file, "changedOnDisk");
  vi.useFakeTimers();
  await event(file); // of our write
  await vi.advanceTimersByTimeAsync(2000);
  vi.useRealTimers();
  await changedOnDisk.mock.results[0].value;
  expect(reads).toEqual([]);
  expect(uploads).toEqual([]);
  expect(errors).toEqual([]);
});

test("Doesn't read a file with unchanged size and modification time", async () => {
  let { file, uploads, errors } = await setup();
  let stat = await fsPromises.stat(file.filepathLocal);
  await fsPromises.writeFile(file.filepathLocal, "ORIGINAL"); // same size
  await fsPromises.utimes(file.filepathLocal, stat.atime, stat.mtime);
  let changedOnDisk = vi.spyOn(file, "changedOnDisk");
  vi.useFakeTimers();
  await event(file);
  await vi.advanceTimersByTimeAsync(2000);
  vi.useRealTimers();
  await changedOnDisk.mock.results[0].value;
  expect(reads).toEqual([]);
  expect(uploads).toEqual([]);
  expect(errors).toEqual([]);
});

test("Ignores the other files in the directory, e.g. the temp file of an editor", async () => {
  let { file, errors } = await setup();
  let changedOnDisk = vi.spyOn(file, "changedOnDisk");
  vi.useFakeTimers();
  await fsPromises.writeFile(path.join(dirOnDisk(file), ".~lock.a.txt#"), "lock");
  await event(file, ".~lock.a.txt#");
  await vi.advanceTimersByTimeAsync(5000);
  expect(changedOnDisk).not.toHaveBeenCalled();
  expect(errors).toEqual([]);
});

test("An editor that renames its temp file over ours", async () => {
  let { server, file, fileID, uploads, errors } = await setup();
  let changedOnDisk = vi.spyOn(file, "changedOnDisk");
  vi.useFakeTimers();
  let temp = path.join(dirOnDisk(file), "lu12345.tmp");
  await fsPromises.writeFile(temp, "saved via temp file");
  await event(file, "lu12345.tmp");
  await fsPromises.rename(temp, file.filepathLocal);
  await event(file, "lu12345.tmp");
  await event(file);
  await vi.advanceTimersByTimeAsync(2000);
  vi.useRealTimers();
  await changedOnDisk.mock.results[0].value;
  expect(uploads).toEqual(["saved via temp file"]);
  expect(server.contents(fileID)).toBe("saved via temp file");
  expect(errors).toEqual([]);
});

test("When the user deletes our file on disk, we forget it, and stop watching", async () => {
  let { server, file, fileID, uploads, errors } = await setup();
  let dir = dirOnDisk(file);
  let changedOnDisk = vi.spyOn(file, "changedOnDisk");
  vi.useFakeTimers();
  await fsPromises.rm(file.filepathLocal);
  await event(file);
  await vi.advanceTimersByTimeAsync(2000);
  vi.useRealTimers();
  await changedOnDisk.mock.results[0].value;
  expect(file.filepathLocal).toBeNull();
  expect(watches.has(dir)).toBe(false);
  expect(server.contents(fileID)).toBe("original");
  expect(uploads).toEqual([]);
  expect(errors).toEqual([]);
});

test("Reads the new contents for the preview, and releases the old blob: URL", async () => {
  let { file, errors } = await setup();
  let oldURL = await file.getURL();
  let revoke = vi.spyOn(URL, "revokeObjectURL");
  let changedOnDisk = vi.spyOn(file, "changedOnDisk");
  vi.useFakeTimers();
  await editOnDisk(file, "new contents");
  await event(file);
  await vi.advanceTimersByTimeAsync(2000);
  vi.useRealTimers();
  await changedOnDisk.mock.results[0].value;
  expect(revoke).toHaveBeenCalledWith(oldURL);
  expect(file.url).toBeTruthy();
  expect(file.url).not.toBe(oldURL);
  expect(await file.contents.text()).toBe("new contents");
  expect(errors).toEqual([]);
  revoke.mockRestore();
});

test("Without a preview, doesn't keep the contents in memory", async () => {
  let { file, errors } = await setup();
  expect(file.contents).toBeTruthy(); // from the download
  let changedOnDisk = vi.spyOn(file, "changedOnDisk");
  vi.useFakeTimers();
  await editOnDisk(file, "new contents");
  await event(file);
  await vi.advanceTimersByTimeAsync(2000);
  vi.useRealTimers();
  await changedOnDisk.mock.results[0].value;
  expect(file.contents).toBeFalsy();
  expect(reads).toEqual([file.filepathLocal]); // only for the upload
  await file.download(); // when needed
  expect(await file.contents.text()).toBe("new contents");
  expect(errors).toEqual([]);
});

test("After a rename on the server, watches the file under its new name", async () => {
  let { server, jmapAccount, file, fileID, errors } = await setup();
  server.update(fileID, { name: "renamed.txt" });
  await jmapAccount.sync("FileNode", "s" + server.state); // moves the file on disk
  expect(path.basename(file.filepathLocal)).toBe("renamed.txt");
  let changedOnDisk = vi.spyOn(file, "changedOnDisk");
  vi.useFakeTimers();
  await event(file, "a.txt");
  await vi.advanceTimersByTimeAsync(2000);
  expect(changedOnDisk).not.toHaveBeenCalled();
  await event(file, "renamed.txt");
  await vi.advanceTimersByTimeAsync(2000);
  expect(changedOnDisk).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
  await changedOnDisk.mock.results[0].value;
  expect(errors).toEqual([]);
});

test("Watches the copy that a conflict makes", async () => {
  let { server, files, docs, file, fileID, errors } = await setup();
  await editOnDisk(file, "changed on disk");
  server.changeFile(fileID, "changed on server");
  await files.syncLocalCopies();
  let modified = docs.files.find(f => f.name.includes("-modified-"));
  expect(modified.filepathLocal).toBeTruthy();
  let changedOnDisk = vi.spyOn(modified, "changedOnDisk");
  vi.useFakeTimers();
  await event(file, path.basename(modified.filepathLocal));
  await vi.advanceTimersByTimeAsync(2000);
  expect(changedOnDisk).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
  await changedOnDisk.mock.results[0].value;
  expect(errors).toEqual([]);
});

test("Logout stops all watches, and the next start watches the files on disk again", async () => {
  let { files, file, errors } = await setup();
  let dir = dirOnDisk(file);
  await files.disconnect();
  expect(watches.has(dir)).toBe(false);
  await files.syncOnStartup();
  expect(watches.has(dir)).toBe(true);
  expect(errors).toEqual([]);
});

test("Without file watching, e.g. on mobile, nothing breaks", async () => {
  appGlobal.remoteApp.watchDirectory = undefined;
  let { file, errors } = await setup();
  expect(watches.has(dirOnDisk(file))).toBe(false);
  await file.deleteLocalCache();
  expect(errors).toEqual([]);
});

test("Another app saves the file: real file watch, and exactly one upload", async () => {
  appGlobal.remoteApp.watchDirectory = watchDirectory;
  let { server, file, fileID, uploads, errors } = await setup();
  await file.getURL(); // shown in the UI
  // Like an app that writes the file in many pieces
  let script = `const fs = require("fs"); let fd = fs.openSync(process.argv[1], "w");
    for (let i = 0; i < 200; i++) fs.writeSync(fd, "line " + i + "\\n"); fs.closeSync(fd);`;
  await promisify(execFile)(process.execPath, ["-e", script, file.filepathLocal]);
  let expected = Array.from({ length: 200 }, (_, i) => `line ${i}\n`).join("");

  await vi.waitFor(() => expect(server.contents(fileID)).toBe(expected), { timeout: 10000, interval: 100 });
  await vi.waitFor(() => expect(file.url).toBeTruthy(), { timeout: 2000 });
  expect(await file.contents.text()).toBe(expected);
  await new Promise(resolve => setTimeout(resolve, 2500)); // no second upload comes
  expect(uploads.length).toBe(1);
  expect(errors).toEqual([]);
  await file.deleteLocalCache(); // closes the watch
}, 20000);
