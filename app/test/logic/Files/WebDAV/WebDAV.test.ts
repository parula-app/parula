/**
 * Integration test for WebDAV.
 *
 * Spins up an in-process WebDAV server (webdav-server npm) against a temp
 * directory, stubs the IPC bridge so the renderer-side WebDAVAccount talks to
 * the webdav client directly in this process, then drives the full File/
 * Directory API surface. No dev backend needed.
 *
 * Note: modules are dynamically imported inside beforeAll() because the
 * Mail/Encryption module graph has circular imports that fail when triggered
 * at top-level by an unrelated test file.
 */
import * as webdavServer from "webdav-server";
import * as webdavClient from "webdav";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

const v2 = (webdavServer as any).v2;
const USERNAME = "testuser";
const PASSWORD = "testpass";

let server: any;
let port: number;
let storageDir: string;      // what the server serves
let localDir: string;        // where the app caches downloaded files
let account: any;            // WebDAVAccount
let ArrayColl: any;
let WebDAVDirectoryCls: any;
/** What the OS was asked to open, and what was in the file at that moment */
let openedFiles: { path: string, contents: string | null }[] = [];
/** Directory on disk -> how the backend tells us about a change of a file in it */
let watches = new Map<string, (filename: string | null) => Promise<void>>();
/** Runs for each PUT after its If-Match check, before the write, e.g. to make an upload slow */
let beforePUTWrite = async () => {};
/** Path of the file on the server -> what the DB has of the file */
let filesInDB = new Map<string, any>();

async function startServer(): Promise<void> {
  storageDir = await fs.mkdtemp(path.join(os.tmpdir(), "mustang-webdav-test-"));
  let userManager = new v2.SimpleUserManager();
  let user = userManager.addUser(USERNAME, PASSWORD, false);
  let privilegeManager = new v2.SimplePathPrivilegeManager();
  privilegeManager.setRights(user, "/", ["all"]);

  server = new v2.WebDAVServer({
    port: 0,
    httpAuthentication: new v2.HTTPBasicAuthentication(userManager, "test"),
    privilegeManager,
  });
  // If-Match like Nextcloud's SabreDAV `Server::checkPreconditions()`: the ETag exactly as in PROPFIND, with its quotes. webdav-server ignores If-Match.
  server.beforeRequest(async (ctx: any, next: () => void) => {
    let ifMatch: string = ctx.request.headers["if-match"];
    let etag = ifMatch && await ctx.getResourceAsync().then((resource: any) => resource.etagAsync()).catch(() => null);
    if (ifMatch && ifMatch != "*" && !ifMatch.split(",").some(tag => tag.trim() == etag)) {
      ctx.setCode(412);
      ctx.exit();
      return;
    }
    if (ctx.request.method == "PUT") {
      await beforePUTWrite();
    }
    next();
  });
  await new Promise<void>(resolve => server.start((httpServer: any) => {
    port = httpServer.address().port;
    resolve();
  }));
  await new Promise<void>((resolve, reject) =>
    server.setFileSystem("/", new v2.PhysicalFileSystem(storageDir), (success: boolean) =>
      success ? resolve() : reject(new Error("setFileSystem failed"))));
}

async function stopServer(): Promise<void> {
  await new Promise<void>(resolve => server.stop(() => resolve()));
  await fs.rm(storageDir, { recursive: true, force: true });
  await fs.rm(localDir, { recursive: true, force: true });
}

/** Independent verification client — talks to the WebDAV server directly, not
 *  through our WebDAVAccount, so we can prove changes are really on the server. */
let verify: webdavClient.WebDAVClient;

beforeAll(async () => {
  let app = await import("../../../../logic/app");
  let { WebDAVAccount } = await import("../../../../logic/Files/WebDAV/WebDAVAccount");
  let { WebDAVDirectory } = await import("../../../../logic/Files/WebDAV/WebDAVDirectory");
  let { AuthMethod } = await import("../../../../logic/Abstract/Account");
  let { DummyFileStorage } = await import("../../../../logic/Files/Store/DummyFileStorage");
  ArrayColl = (await import("svelte-collections")).ArrayColl;
  WebDAVDirectoryCls = WebDAVDirectory;

  localDir = await fs.mkdtemp(path.join(os.tmpdir(), "mustang-webdav-local-"));
  app.appGlobal.remoteApp = {
    createWebDAVClient(serverURL: string, options: any) {
      return webdavClient.createClient(serverURL, options);
    },
    getFilesDir: () => localDir,
    // <copied from="desktop/backend/backend.ts">
    async writeFile(filepath: string, permissions: number, contents: Uint8Array): Promise<void> {
      await fs.rm(filepath, { force: true });
      let fileHandle = await fs.open(filepath, "w", permissions);
      await fileHandle.write(contents);
      await fileHandle.close();
    },
    readFile: (filepath: string) => fs.readFile(filepath),
    deleteFile: (filepath: string) => fs.unlink(filepath),
    async statFile(filepath: string) {
      let s = await fs.stat(filepath);
      let stat = {} as any;
      stat.size = s.size;
      stat.lastMod = s.mtime;
      return stat;
    },
    fs,
    path: {
      dirname: path.dirname,
      join: path.join,
    },
    // </copied>
    async watchDirectory(dirPath: string, onChange: (filename: string | null) => Promise<void>) {
      watches.set(dirPath, onChange);
      return async () => {
        watches.delete(dirPath);
      };
    },
    async openFileInNativeApp(filepath: string) {
      let contents = filepath ? await fs.readFile(filepath, "utf8").catch(() => null) : null;
      openedFiles.push({ path: filepath, contents });
    },
  };
  await startServer();
  verify = webdavClient.createClient(`http://127.0.0.1:${port}/`, {
    username: USERNAME,
    password: PASSWORD,
  });
  account = new WebDAVAccount();
  account.storage = new DummyFileStorage();
  account.storage.saveFile = async (file: any) => {
    filesInDB.set(file.path, { lastMod: file.lastMod, lastModOnServer: file.lastModOnServer, etag: file.etag });
  };
  account.url = `http://127.0.0.1:${port}/`;
  account.username = USERNAME;
  account.password = PASSWORD;
  account.authMethod = AuthMethod.Password;
  await account.login(false);
});

afterAll(async () => {
  await stopServer();
});

test("sync creates exactly one root directory labelled Files", async () => {
  await account.sync();
  expect(account.rootDirs.length).toBe(1);
  let root = account.rootDirs.first;
  expect(root).toBeInstanceOf(WebDAVDirectoryCls);
  expect(root.path).toBe("/");
});

test("listContents on empty root returns nothing", async () => {
  let root = account.rootDirs.first;
  await root.listContents();
  expect(root.files.length).toBe(0);
  expect(root.subDirs.length).toBe(0);
});

test("uploaded file appears on the server (via independent verify client)", async () => {
  let root = account.rootDirs.first;
  let payload = new TextEncoder().encode("Hello WebDAV world\n");
  let stub = root.newFile("hello.txt");
  stub.contents = new Blob([payload], { type: "text/plain" });
  stub.mimetype = "text/plain";
  await root.addFile(stub);

  let serverListing = await verify.getDirectoryContents("/") as webdavClient.FileStat[];
  expect(serverListing.map(s => s.basename)).toContain("hello.txt");
  let bytes = await verify.getFileContents("/hello.txt", { format: "binary" }) as ArrayBuffer;
  expect(new TextDecoder().decode(new Uint8Array(bytes))).toBe("Hello WebDAV world\n");
});

test("downloaded file bytes match what was uploaded", async () => {
  let root = account.rootDirs.first;
  await root.listContents();
  let file = root.files.find(f => f.name == "hello.txt");
  expect(file).toBeDefined();
  expect(file.size).toBe("Hello WebDAV world\n".length);

  file.contents = null;
  await file.download();
  let downloaded = new Uint8Array(await file.contents.arrayBuffer());
  expect(new TextDecoder().decode(downloaded)).toBe("Hello WebDAV world\n");
});

test("created subdirectory appears on the server", async () => {
  let root = account.rootDirs.first;
  await root.createSubDirectory("subdir");

  let serverListing = await verify.getDirectoryContents("/") as webdavClient.FileStat[];
  let subStat = serverListing.find(s => s.basename == "subdir");
  expect(subStat).toBeDefined();
  expect(subStat!.type).toBe("directory");

  await root.listContents();
  let sub = root.subDirs.find(d => d.name == "subdir");
  expect(sub).toBeDefined();
  expect(sub.path).toBe("/subdir/");
});

test("move file across directories is reflected on the server", async () => {
  let root = account.rootDirs.first;
  await root.listContents();
  let file = root.files.find(f => f.name == "hello.txt");
  expect(file).toBeDefined();
  let sub = root.subDirs.find(d => d.name == "subdir");
  expect(sub).toBeDefined();

  await sub.moveFilesHere(new ArrayColl([file]));

  let rootOnServer = await verify.getDirectoryContents("/") as webdavClient.FileStat[];
  let subOnServer = await verify.getDirectoryContents("/subdir") as webdavClient.FileStat[];
  expect(rootOnServer.map(s => s.basename)).not.toContain("hello.txt");
  expect(subOnServer.map(s => s.basename)).toContain("hello.txt");
});

test("copy file across directories is reflected on the server", async () => {
  let root = account.rootDirs.first;
  await root.listContents();
  let sub = root.subDirs.find(d => d.name == "subdir");
  await sub.listContents();
  let file = sub.files.find(f => f.name == "hello.txt");
  expect(file).toBeDefined();

  await root.copyFilesHere(new ArrayColl([file]));

  let rootOnServer = await verify.getDirectoryContents("/") as webdavClient.FileStat[];
  let subOnServer = await verify.getDirectoryContents("/subdir") as webdavClient.FileStat[];
  expect(rootOnServer.map(s => s.basename)).toContain("hello.txt");
  expect(subOnServer.map(s => s.basename)).toContain("hello.txt");
});

test("saveContents overwrites bytes on the server", async () => {
  let root = account.rootDirs.first;
  await root.listContents();
  let file = root.files.find(f => f.name == "hello.txt");
  expect(file).toBeDefined();
  await file.saveContents(new Blob([new TextEncoder().encode("Replaced contents\n")],
                                    { type: "text/plain" }));

  let bytes = await verify.getFileContents("/hello.txt", { format: "binary" }) as ArrayBuffer;
  expect(new TextDecoder().decode(new Uint8Array(bytes))).toBe("Replaced contents\n");
});

test("rename renames the file on the server", async () => {
  let root = account.rootDirs.first;
  let sub = root.subDirs.find(d => d.name == "subdir");
  await sub.listContents();
  let file = sub.files.find(f => f.name == "hello.txt");
  expect(file).toBeDefined();

  await file.rename("renamed.txt");

  let subOnServer = await verify.getDirectoryContents("/subdir") as webdavClient.FileStat[];
  expect(subOnServer.map(s => s.basename)).toContain("renamed.txt");
  expect(subOnServer.map(s => s.basename)).not.toContain("hello.txt");
  expect(file.name).toBe("renamed.txt");
  expect(sub.files.contains(file)).toBe(true);
});

test("deleteIt removes file from the server", async () => {
  let root = account.rootDirs.first;
  await root.listContents();
  let file = root.files.find(f => f.name == "hello.txt");
  expect(file).toBeDefined();
  await file.deleteIt();

  let onServer = await verify.getDirectoryContents("/") as webdavClient.FileStat[];
  expect(onServer.map(s => s.basename)).not.toContain("hello.txt");
});

test("Open in app, after the file changed on the server, opens the new version", async () => {
  let root = account.rootDirs.first;
  await verify.putFileContents("/open.txt", "Version 1\n");
  await root.listContents();
  let file = root.files.find(f => f.name == "open.txt");
  expect(file).toBeDefined();

  await file.openOSApp();
  expect(openedFiles.pop()).toEqual({ path: file.filepathLocal, contents: "Version 1\n" });

  // E.g. edited in the cloud app, or on another device
  await verify.putFileContents("/open.txt", "Version 2, edited elsewhere\n");
  await root.listContents();

  await file.openOSApp();
  let opened = openedFiles.pop();
  expect(opened.path).toBeTruthy();
  expect(opened.path).toBe(file.filepathLocal);
  expect(opened.contents).toBe("Version 2, edited elsewhere\n");
});

test("Open in app checks the new contents of a file changed on the server", async () => {
  let root = account.rootDirs.first;
  await verify.putFileContents("/notes.txt", "Just some notes\n");
  await root.listContents();
  let file = root.files.find(f => f.name == "notes.txt");
  await file.openOSApp();
  expect(openedFiles.pop().contents).toBe("Just some notes\n");

  await verify.putFileContents("/notes.txt", "#!/bin/sh\necho Now I am a script\n");
  await root.listContents();

  await expect(file.openOSApp()).rejects.toThrow(/script/);
  expect(openedFiles.length).toBe(0);
});

test("Refresh doesn't upload a file that was only downloaded", async () => {
  let root = account.rootDirs.first;
  await verify.putFileContents("/downloaded.txt", "From the server\n");
  // Older than the download, as files on a server usually are
  let lastModOnServer = new Date("2025-01-02T03:04:05Z");
  await fs.utimes(path.join(storageDir, "downloaded.txt"), lastModOnServer, lastModOnServer);
  await root.listContents();
  let file = root.files.find(f => f.name == "downloaded.txt");
  await file.download();

  await root.uploadChangedFiles();

  let stat = await verify.stat("/downloaded.txt") as webdavClient.FileStat;
  expect(new Date(stat.lastmod).getTime()).toBe(lastModOnServer.getTime());
});

test("Refresh uploads a downloaded file that was changed on disk", async () => {
  let root = account.rootDirs.first;
  await verify.putFileContents("/edited.txt", "From the server\n");
  let lastModOnServer = new Date("2025-01-02T03:04:05Z");
  await fs.utimes(path.join(storageDir, "edited.txt"), lastModOnServer, lastModOnServer);
  await root.listContents();
  let file = root.files.find(f => f.name == "edited.txt");
  await file.download();

  // E.g. edited in a desktop app
  await fs.writeFile(file.filepathLocal, "Changed on disk\n");
  await root.uploadChangedFiles();

  expect(await verify.getFileContents("/edited.txt", { format: "text" })).toBe("Changed on disk\n");
});

/** A file on the server, downloaded, how the backend tells us that another app changed it, and a restart of our app */
async function downloadedFile(name: string) {
  let root = account.rootDirs.first;
  await verify.putFileContents("/" + name, "From the server\n");
  let lastModOnServer = new Date("2025-01-02T03:04:05Z");
  await fs.utimes(path.join(storageDir, name), lastModOnServer, lastModOnServer);
  await root.listContents();
  let file = root.files.find(f => f.name == name);
  await file.download();
  let dirPath = path.dirname(file.filepathLocal);
  let changedOnDisk = vi.spyOn(file, "changedOnDisk");
  /** The backend saw a change, and the app is done writing */
  async function changed() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await watches.get(dirPath)(name);
      await vi.advanceTimersByTimeAsync(2000);
    } finally {
      vi.useRealTimers();
    }
    await changedOnDisk.mock.results.at(-1).value;
  }
  /** Our app quits and starts again. No folder is listed yet. */
  function restart() {
    Object.assign(file, filesInDB.get(file.path));
  }
  return { file, changed, restart };
}

test("Uploads a file as soon as another app saved it, and shows the new contents", async () => {
  let { file, changed } = await downloadedFile("saved.txt");
  let oldURL = await file.getURL();
  await fs.writeFile(file.filepathLocal, "Saved by another app\n");

  await changed();
  expect(await verify.getFileContents("/saved.txt", { format: "text" })).toBe("Saved by another app\n");
  expect(await file.contents.text()).toBe("Saved by another app\n");
  expect(file.url).toBeTruthy();
  expect(file.url).not.toBe(oldURL);
});

test("An upload doesn't overwrite what somebody else saved on the server in the meantime", async () => {
  let { file, changed } = await downloadedFile("both.txt");
  await verify.putFileContents("/both.txt", "Saved on another device\n");
  await fs.writeFile(file.filepathLocal, "Saved by another app\n");

  await changed().catch(() => null);
  expect(await verify.getFileContents("/both.txt", { format: "text" })).toBe("Saved on another device\n");
});

test("A save that is reported again while its upload runs is uploaded once, and the local copy stays", async () => {
  let { file, changed } = await downloadedFile("twice.txt");
  let puts = 0;
  let reportedAgain: Promise<void>;
  beforePUTWrite = async () => {
    if (puts++) {
      return;
    }
    // 1 s: The times on the server have only seconds. A real timer, set before `changed()` fakes them.
    let slowUpload = new Promise(resolve => setTimeout(resolve, 1000));
    reportedAgain = changed();
    await slowUpload;
  };
  await fs.writeFile(file.filepathLocal, "Saved by another app\n");
  try {
    await changed();
    await reportedAgain;
  } finally {
    beforePUTWrite = async () => {};
  }
  expect(puts).toBe(1);
  expect(await fs.readFile(file.filepathLocal, "utf8")).toBe("Saved by another app\n");
  expect(await verify.getFileContents("/twice.txt", { format: "text" })).toBe("Saved by another app\n");

  await fs.writeFile(file.filepathLocal, "Saved again\n");
  await changed();
  expect(await verify.getFileContents("/twice.txt", { format: "text" })).toBe("Saved again\n");
});

test("After an upload and a restart, the next save uploads, too", async () => {
  let { file, changed, restart } = await downloadedFile("restarted.txt");
  await fs.writeFile(file.filepathLocal, "Saved before the restart\n");
  await changed();
  restart();

  await fs.writeFile(file.filepathLocal, "Saved after the restart\n");
  await changed();
  expect(await verify.getFileContents("/restarted.txt", { format: "text" })).toBe("Saved after the restart\n");
});

test("After an upload, an edit made while our app isn't running stays on disk at the next start, and Refresh uploads it", async () => {
  let root = account.rootDirs.first;
  let { file, changed, restart } = await downloadedFile("offline.txt");
  let filepath = file.filepathLocal;
  await fs.writeFile(filepath, "Saved while our app runs\n");
  await changed();
  await fs.writeFile(filepath, "Saved while our app isn't running\n");
  restart();

  await root.listContents(); // as at startup
  await root.uploadChangedFiles();
  expect(await fs.readFile(filepath, "utf8")).toBe("Saved while our app isn't running\n");
  expect(await verify.getFileContents("/offline.txt", { format: "text" })).toBe("Saved while our app isn't running\n");
});

test("When the user deletes our file on disk, we forget it, and it stays on the server", async () => {
  let { file, changed } = await downloadedFile("deleted.txt");
  await fs.rm(file.filepathLocal);

  await changed();
  expect(file.filepathLocal).toBeNull();
  expect(await verify.getFileContents("/deleted.txt", { format: "text" })).toBe("From the server\n");
});

async function namesOnServer(folder: string): Promise<string[]> {
  return (await verify.getDirectoryContents(folder) as webdavClient.FileStat[]).map(stat => stat.basename);
}

test("Rename a folder on the server, with its contents", async () => {
  let root = account.rootDirs.first;
  let folder = await root.createSubDirectory("Old folder name");
  await verify.putFileContents("/Old folder name/inside.txt", "Inside\n");
  await verify.createDirectory("/Old folder name/Nested");
  await folder.listContents();
  let inside = folder.files.find(f => f.name == "inside.txt");
  let nested = folder.subDirs.find(d => d.name == "Nested");

  await folder.rename("New folder name");

  expect(await namesOnServer("/")).toContain("New folder name");
  expect(await namesOnServer("/")).not.toContain("Old folder name");
  expect(folder.path).toBe("/New folder name/");
  expect(inside.path).toBe("/New folder name/inside.txt");
  expect(nested.path).toBe("/New folder name/Nested/");
  inside.contents = null;
  await inside.download();
  expect(await inside.contents.text()).toBe("Inside\n");
});

test("Move a folder into another folder on the server, with its contents, but don't overwrite", async () => {
  let root = account.rootDirs.first;
  let target = await root.createSubDirectory("Folder target");
  let folder = await root.createSubDirectory("Moving folder");
  await verify.putFileContents("/Moving folder/inside.txt", "Inside\n");
  await folder.listContents();
  let inside = folder.files.find(f => f.name == "inside.txt");

  await target.moveFolderHere(folder);

  expect(await namesOnServer("/")).not.toContain("Moving folder");
  expect(await namesOnServer("/Folder target/Moving folder")).toEqual(["inside.txt"]);
  expect(folder.parent).toBe(target);
  expect(root.subDirs.contains(folder)).toBe(false);
  expect(inside.path).toBe("/Folder target/Moving folder/inside.txt");

  let other = await root.createSubDirectory("Moving folder");
  await expect(target.moveFolderHere(other)).rejects.toThrow();
  expect(await namesOnServer("/Folder target/Moving folder")).toEqual(["inside.txt"]);
});

test("Move, copy and rename a file on the server, but don't overwrite", async () => {
  let root = account.rootDirs.first;
  let target = await root.createSubDirectory("File target");
  await verify.putFileContents("/File target/taken.txt", "Stays\n");
  await verify.putFileContents("/taken.txt", "Moving\n");
  await verify.putFileContents("/other.txt", "Other\n");
  let file = async (name: string) => {
    await root.listContents();
    return root.files.find(f => f.name == name);
  };

  await expect(target.moveFilesHere(new ArrayColl([await file("taken.txt")]))).rejects.toThrow();
  await expect((await file("other.txt")).rename("taken.txt")).rejects.toThrow();
  expect(await verify.getFileContents("/File target/taken.txt", { format: "text" })).toBe("Stays\n");
  expect(await verify.getFileContents("/taken.txt", { format: "text" })).toBe("Moving\n");
  expect(await verify.getFileContents("/other.txt", { format: "text" })).toBe("Other\n");

  // The test server copies over the file also with `Overwrite: F`. Real servers refuse, as RFC 4918 says.
  let overwrite: string;
  server.beforeRequest((ctx: any, next: () => void) => {
    if (ctx.request.method == "COPY") {
      overwrite = ctx.headers.find("overwrite");
    }
    next();
  });
  await target.copyFilesHere(new ArrayColl([await file("taken.txt")])).catch(() => {});
  expect(overwrite).toBe("F");
});

test("Replace the contents of a file, and send the time of the change", async () => {
  let root = account.rootDirs.first;
  await verify.putFileContents("/replaced.txt", "Before\n");
  await root.listContents();
  let file = root.files.find(f => f.name == "replaced.txt");
  let put = vi.spyOn(account.client, "putFileContents");
  let lastMod = new Date("2025-03-04T05:06:07Z");

  await file.saveContents(new Blob(["After\n"]), lastMod);
  let headers = put.mock.calls[0][2].headers;
  put.mockRestore();

  expect(await verify.getFileContents("/replaced.txt", { format: "text" })).toBe("After\n");
  expect(headers["X-OC-MTime"]).toBe(String(lastMod.getTime() / 1000));
});

test("A name from the server goes through sanitize.filename(), and a move keeps the name on the server", async () => {
  let root = account.rootDirs.first;
  let name = "Q&A: plan (2)?.txt";
  await verify.putFileContents("/" + name, "Plan\n");
  await root.listContents();
  let file = root.files.find(f => f.path == "/" + name);
  for (let char of [":", "?"]) {
    expect(file.name).not.toContain(char);
    expect(file.nameWithoutExt).not.toContain(char);
  }
  expect(file.ext).toBe("txt");

  await file.download();
  expect(await file.contents.text()).toBe("Plan\n");
  expect(path.basename(file.filepathLocal)).toBe(file.name);

  let sub = root.subDirs.find(d => d.name == "subdir");
  await sub.moveFilesHere(new ArrayColl([file]));
  expect(await namesOnServer("/subdir")).toContain(name);
});

test("Names from a hostile server can't make a shell command, a path, a device or a URL", async () => {
  let root = account.rootDirs.first;
  let folder = await root.createSubDirectory("Names");
  let accountFolder = path.join(localDir, "files", "cloud", String(account.id)) + path.sep;
  for (let name of ["$(touch x).desktop", "`id`.sh", "a;b|c&d.txt", "<x>.txt", "*?.txt", "x.exe:", "\"q\".txt", "%2e%2e", "#x", "~x",
      "NUL.txt", "COM5", "../../.bashrc", "/etc/x", "../", "..\\", "..", "C:\\Windows", "\\\\server\\share"]) {
    let list = vi.spyOn(account.client, "getDirectoryContents").mockResolvedValue([{
      filename: "/Names/" + name,
      basename: name,
      type: "file",
      size: 1,
      etag: null,
      lastmod: new Date().toUTCString(),
      mime: "text/plain",
    }]);
    await folder.listContents().catch(() => null); // Refusing the whole folder is OK, too
    list.mockRestore();
    for (let file of folder.files) {
      for (let text of [file.name, file.nameWithoutExt, file.ext]) {
        for (let char of ["$", "`", ";", "|", "<", ">", "*", "?", ":", "\"", "%", "#", "~", "/", "\\"]) {
          expect(text, name).not.toContain(char);
        }
      }
      expect([".", "..", "NUL.txt", "COM5"], name).not.toContain(file.name);
      expect(path.resolve(await file.getLocalFilePath()).startsWith(accountFolder), name).toBe(true);
    }
  }
});

test("Rename a folder: Its files keep their own paths on the server, also if their names had to change", async () => {
  let root = account.rootDirs.first;
  let folder = await root.createSubDirectory("Changed names");
  await verify.putFileContents("/Changed names/a\u200Eb.txt", "With direction mark\n");
  await verify.putFileContents("/Changed names/ab.txt", "Other file\n");
  await folder.listContents();
  let marked = folder.files.find(f => f.path.endsWith("/a\u200Eb.txt"));
  expect(marked.name).toBe("ab.txt");

  await folder.rename("Changed names, renamed");

  expect(marked.path).toBe("/Changed names, renamed/a\u200Eb.txt");
  marked.contents = null;
  marked.filepathLocal = null;
  await marked.download();
  expect(await marked.contents.text()).toBe("With direction mark\n");
});

test("The local copy of a file stays in the folder of the account, even if a sanitizer missed something", async () => {
  let { sanitize } = await import("../../../../../lib/util/sanitizeDatatypes");
  let root = account.rootDirs.first;
  let folder = await root.createSubDirectory("Sanitizer bug");
  let accountFolder = path.join(localDir, "files", "cloud", String(account.id)) + path.sep;
  let filename = vi.spyOn(sanitize, "filename").mockImplementation(name => name);
  try {
    for (let [folderName, name] of [["x", "../../x"], ["x", "../"], ["x", ".."], ["x", "/etc/x"], ["../../../escaped", "x"],
        ["..", "../../x"], ["x", "..\\"], ["x", "C:\\x"], ["C:\\x", "x"], ["x", "\\\\server\\x"]]) {
      let dir = folder.newDirectory(folderName);
      let file = dir.newFile("x");
      file.name = name;
      let filePath = await file.getLocalFilePath().catch(() => null);
      expect(filePath == null || path.resolve(filePath).startsWith(accountFolder), folderName + " " + name).toBe(true);
    }
  } finally {
    filename.mockRestore();
  }
  expect(await fs.readdir(localDir)).toEqual(["files"]);
});

test("The local path of a file comes only from the sanitized names, never from the path on the server", async () => {
  let root = account.rootDirs.first;
  let folder = await root.createSubDirectory("Server paths");
  let accountFolder = path.join(localDir, "files", "cloud", String(account.id)) + path.sep;
  let stat = { size: 1, etag: null, lastmod: new Date().toUTCString(), mime: "text/plain" };
  async function localPath(dirPath: string, filePath: string): Promise<string> {
    let list = vi.spyOn(account.client, "getDirectoryContents")
      .mockResolvedValueOnce([{ ...stat, filename: dirPath, basename: "Harmless", type: "directory" }])
      .mockResolvedValueOnce([{ ...stat, filename: filePath, basename: "x.txt", type: "file" }]);
    await folder.listContents();
    let dir = folder.subDirs.find(d => d.name == "Harmless");
    await dir.listContents();
    list.mockRestore();
    return await dir.files.find(f => f.name == "x.txt").getLocalFilePath();
  }
  let harmless = await localPath("/Server paths/Harmless/", "/Server paths/Harmless/x.txt");
  expect(path.resolve(harmless).startsWith(accountFolder)).toBe(true);
  for (let hostile of ["/../../etc/", "/\\\\host\\share/", "C:\\x\\", "/a/../../../b/", "/../", "//host/share/",
      "/a\x00b/\x1B[31m/\n/", "/$(id)/`id`/", "/CON/NUL/", "/" + "x".repeat(300) + "/"]) {
    expect(await localPath(hostile, hostile + "passwd"), hostile).toBe(harmless);
  }
  expect(await fs.readdir(localDir)).toEqual(["files"]);
});

test("A local path from the database stays in the folder of the account, even if a sanitizer missed something", async () => {
  let { SQLFile } = await import("../../../../logic/Files/SQL/SQLFile");
  let { sanitize } = await import("../../../../../lib/util/sanitizeDatatypes");
  let root = account.rootDirs.first;
  let accountFolder = path.join(localDir, "files", "cloud", String(account.id)) + path.sep;
  async function expectInFolder(pathLocal: string) {
    let row = { name: "x.txt", path: "/x.txt", pathLocal, size: 1, mimetype: "text/plain", lastMod: 1, lastModOnServer: 1, syncState: null, serverURL: null, json: "{}" };
    let file = root.newFile("x.txt");
    await SQLFile.readRow(row, file).catch(() => null);
    expect(file.filepathLocal == null || path.resolve(file.filepathLocal).startsWith(accountFolder), pathLocal).toBe(true);
  }
  let hostile = ["../../../escaped", "/../../x", "a/../../../x", "..", "..\\..\\x", "/etc/passwd", "//etc/passwd"];
  for (let pathLocal of hostile) {
    await expectInFolder(pathLocal);
  }
  let dirname = vi.spyOn(sanitize, "dirname").mockImplementation(name => name);
  try {
    for (let pathLocal of hostile) {
      await expectInFolder(pathLocal);
    }
  } finally {
    dirname.mockRestore();
  }
});

test("The check of local paths also works for the paths of Windows", async () => {
  let { appGlobal } = await import("../../../../logic/app");
  let remotePath = appGlobal.remoteApp.path;
  appGlobal.remoteApp.path = path.win32;
  try {
    let folder = "C:\\Users\\u\\files\\cloud\\1";
    for (let filePath of [folder + "/Names/../../x", folder + "/..\\x", folder + "/Names/..\\", folder, "C:\\x", "\\\\server\\share\\x", "D:\\x", "/etc/x"]) {
      await expect(WebDAVDirectoryCls.assertInFolder(filePath, folder), filePath).rejects.toThrow();
    }
    await WebDAVDirectoryCls.assertInFolder(folder + "/Names/x.txt", folder);
  } finally {
    appGlobal.remoteApp.path = remotePath;
  }
});

test("Renaming or moving a file moves its copy on disk along, also with a change that isn't uploaded yet", async () => {
  let root = account.rootDirs.first;
  let folder = await root.createSubDirectory("Copy moves");
  let other = await root.createSubDirectory("Copy moves, other folder");
  await verify.putFileContents("/Copy moves/report.txt", "Report\n");
  let lastModOnServer = new Date("2025-01-02T03:04:05Z");
  await fs.utimes(path.join(storageDir, "Copy moves", "report.txt"), lastModOnServer, lastModOnServer);
  await folder.listContents();
  let file = folder.files.find(f => f.name == "report.txt");
  await file.download();
  let oldCopy = file.filepathLocal;
  await fs.writeFile(oldCopy, "Changed on disk\n");

  await file.rename("report-old.txt");
  expect(path.basename(file.filepathLocal)).toBe("report-old.txt");
  await expect(fs.stat(oldCopy)).rejects.toThrow();
  await verify.putFileContents("/Copy moves/report.txt", "New report\n");
  await folder.listContents();
  let newFile = folder.files.find(f => f.path == "/Copy moves/report.txt");
  await newFile.download();
  expect(newFile.filepathLocal).not.toBe(file.filepathLocal);

  await other.moveFilesHere(new ArrayColl([file]));
  expect(other.files.contains(file)).toBe(true);
  expect(file.filepathLocal).toContain("/Copy moves, other folder/");
  await other.uploadChangedFiles();
  expect(await verify.getFileContents("/Copy moves, other folder/report-old.txt", { format: "text" })).toBe("Changed on disk\n");
});

test("Renaming or moving a folder moves the copies on disk of its files along", async () => {
  let root = account.rootDirs.first;
  let folder = await root.createSubDirectory("Folder with copies");
  let target = await root.createSubDirectory("Folder for folders");
  await verify.createDirectory("/Folder with copies/Nested");
  await verify.putFileContents("/Folder with copies/Nested/inside.txt", "Inside\n");
  await folder.listContents();
  let nested = folder.subDirs.find(d => d.name == "Nested");
  await nested.listContents();
  let file = nested.files.find(f => f.name == "inside.txt");
  await file.download();
  let oldCopy = file.filepathLocal;

  await folder.rename("Folder with copies, renamed");
  expect(file.filepathLocal).toContain("/Folder with copies, renamed/Nested/");
  await target.moveFolderHere(folder);
  expect(file.filepathLocal).toContain("/Folder for folders/Folder with copies, renamed/Nested/");
  expect(await fs.readFile(file.filepathLocal, "utf8")).toBe("Inside\n");
  await expect(fs.stat(oldCopy)).rejects.toThrow();
});

test("After a rename of a file or of its folder, a save in another app uploads to the new path, and the old path isn't watched any more", async () => {
  let root = account.rootDirs.first;
  let folder = await root.createSubDirectory("Watch follows");
  await verify.putFileContents("/Watch follows/watched.txt", "From the server\n");
  let lastModOnServer = new Date("2025-01-02T03:04:05Z");
  await fs.utimes(path.join(storageDir, "Watch follows", "watched.txt"), lastModOnServer, lastModOnServer);
  await folder.listContents();
  let file = folder.files.find(f => f.name == "watched.txt");
  await file.download();
  let changedOnDisk = vi.spyOn(file, "changedOnDisk");
  /** Another app saved `filepath`, and the backend tells us, if we watch its directory */
  async function saved(filepath: string, contents: string) {
    await fs.writeFile(filepath, contents);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await watches.get(path.dirname(filepath))?.(path.basename(filepath));
      await vi.advanceTimersByTimeAsync(2000);
    } finally {
      vi.useRealTimers();
    }
    await changedOnDisk.mock.results.at(-1)?.value;
  }

  let oldCopy = file.filepathLocal;
  await file.rename("renamed.txt");
  await saved(file.filepathLocal, "Saved after the file rename\n");
  expect(await verify.getFileContents("/Watch follows/renamed.txt", { format: "text" })).toBe("Saved after the file rename\n");
  await saved(oldCopy, "Not our file\n");
  expect(changedOnDisk).toHaveBeenCalledTimes(1);

  oldCopy = file.filepathLocal;
  await folder.rename("Watch follows, renamed");
  expect(watches.has(path.dirname(oldCopy))).toBe(false);
  await saved(file.filepathLocal, "Saved after the folder rename\n");
  expect(await verify.getFileContents("/Watch follows, renamed/renamed.txt", { format: "text" })).toBe("Saved after the folder rename\n");
  await saved(oldCopy, "Not our file\n");
  expect(changedOnDisk).toHaveBeenCalledTimes(2);
});
