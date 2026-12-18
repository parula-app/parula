// Google Drive against a fake Drive server, through the real ky, like in the app.
// All that the server sends is hostile.
import { vi } from "vitest";
const licenseObservers = vi.hoisted(() => [] as (() => void)[]);
vi.mock("../../../../logic/util/LicenseClient", async () => {
  let { gLicense } = await import("../../../../logic/util/License");
  return { ensureLicensed: async () => {}, isLicensed: async () => !!gLicense.license?.valid, licenseObservers };
});
import { gLicense } from "../../../../logic/util/License";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import { appGlobal } from "../../../../logic/app";
import { GoogleDriveAccount } from "../../../../logic/Files/Google/GoogleDriveAccount";
import { HTTPMethod, RateLimited } from "../../../../logic/Files/Google/GoogleAPI";
import type { GoogleDriveDirectory } from "../../../../logic/Files/Google/GoogleDriveDirectory";
import type { GoogleDriveFile } from "../../../../logic/Files/Google/GoogleDriveFile";
import { File } from "../../../../logic/Files/File";
import { MailAccount } from "../../../../logic/Mail/MailAccount";
import { Person } from "../../../../logic/Abstract/Person";
import { DummyFileStorage } from "../../../../logic/Files/Store/DummyFileStorage";
import { WebMailBackend } from "../../../../logic/WebMail/backend";
import { waitTime } from "../../../../logic/util/util";
import { FakeDriveServer, kAPI, kRootID } from "./fakeDriveServer";
import { mkdtempSync } from "node:fs";
import * as fsPromises from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";

const tempDir = mkdtempSync(path.join(tmpdir(), "mustang-google-drive-"));
appGlobal.me ??= new Person();
let server: FakeDriveServer;
appGlobal.remoteApp = {
  kyCreate: async (options: any) => await new WebMailBackend().kyCreate({ ...options, fetch: (input: any, init: any) => server.fetch(input, init) }),
  getFilesDir: async () => tempDir,
  // Like JPC, which turns the backend's ArrayBuffer into a Uint8Array
  readFile: async (filepath: string) => new Uint8Array(await fsPromises.readFile(filepath)),
  writeFile: async (filepath: string, permissions: number, contents: Uint8Array) => {
    await fsPromises.rm(filepath, { force: true });
    await fsPromises.writeFile(filepath, contents, { mode: permissions });
  },
  deleteFile: async (filepath: string) => await fsPromises.unlink(filepath),
  statFile: async (filepath: string) => {
    let s = await fsPromises.stat(filepath);
    return { size: s.size, lastMod: s.mtime };
  },
  fs: fsPromises,
  path: { dirname: path.dirname, join: path.join },
} as any;

/** Like `OAuth2`: A login gets the access token that the server takes now */
class FakeOAuth2 {
  accessToken: string | undefined;
  logins = 0;
  get isLoggedIn() {
    return !!this.accessToken;
  }
  get authorizationHeader() {
    return "Bearer " + this.accessToken;
  }
  async login(interactive: boolean) {
    this.logins++;
    this.accessToken = server.accessToken;
    return this.accessToken;
  }
  async reset() {
    this.accessToken = undefined;
  }
}

/** Like a Gmail account with OAuth2, whose login gets the access token */
function newGmail(emailAddress = "alice@gmail.com"): MailAccount {
  let mail = new MailAccount();
  mail.hostname = "imap.gmail.com";
  mail.authMethod = AuthMethod.OAuth2;
  mail.emailAddress = mail.username = mail.name = emailAddress;
  let oAuth2 = new FakeOAuth2();
  mail.oAuth2 = oAuth2 as any;
  mail.login = async (interactive: boolean) => {
    await oAuth2.login(interactive);
  };
  return mail;
}

let accountCount = 0;
async function setup() {
  server = new FakeDriveServer();
  let account = new GoogleDriveAccount();
  account.id = "drive" + ++accountCount;
  account.name = "Alice";
  account.username = "alice@gmail.com";
  account.mainAccount = newGmail();
  account.storage = new DummyFileStorage();
  account.save = async () => {};
  account.chunkSize = 256 * 1024;
  let errors: Error[] = [];
  account.errorCallback = ex => errors.push(ex);
  account.dataError = ex => errors.push(ex);
  return { account, errors, oAuth2: account.mainAccount.oAuth2 as any as FakeOAuth2 };
}

/** A server with `Docs/a.txt`, after the first sync */
async function setupWithFile(contents: string | Uint8Array = "original") {
  let { account, errors, oAuth2 } = await setup();
  let docsID = server.addFolder("Docs");
  let fileID = server.addFile("a.txt", contents, docsID);
  await account.sync();
  let docs = account.findDirectory(docsID);
  await docs.listContents();
  let file = account.findNode(fileID) as GoogleDriveFile;
  return { account, errors, oAuth2, docs, docsID, file, fileID };
}

/** Like a restart of the app: new objects, with what the app stored about the file and its account */
async function restart(file: GoogleDriveFile): Promise<GoogleDriveFile> {
  let old = file.account;
  let account = new GoogleDriveAccount();
  account.fromConfigJSON(JSON.parse(JSON.stringify(old.toConfigJSON())));
  account.mainAccount = newGmail();
  account.storage = new DummyFileStorage();
  account.save = async () => {};
  account.chunkSize = old.chunkSize;
  account.errorCallback = old.errorCallback;
  account.dataError = old.dataError;
  await account.sync();
  await account.myDrive.listContents();
  await account.findDirectory(file.parent.fileID).listContents();
  let restarted = account.findNode(file.fileID) as GoogleDriveFile;
  // What the DB has
  restarted.fromExtraJSON(JSON.parse(JSON.stringify(file.toExtraJSON())));
  restarted.revision = file.revision;
  restarted.size = file.size;
  restarted.filepathLocal = file.filepathLocal;
  return restarted;
}

function partialFileExists(file: GoogleDriveFile): Promise<boolean> {
  return fsPromises.access(`${tempDir}/files/cloud/${file.account.id}/${file.fileID}.partial`).then(() => true, () => false);
}

function uploadRequests(method: string): string[] {
  return server.requests.filter(r => r.method == method && r.url.pathname.startsWith("/upload/")).map(r => r.headers.get("Content-Range"));
}

function randomBytes(length: number): Uint8Array {
  let bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    bytes[i] = (i * 7 + (i >> 8)) % 256;
  }
  return bytes;
}

function rangeStarts(): number[] {
  return server.requests.filter(r => r.url.searchParams.get("alt") == "media")
    .map(r => parseInt(r.headers.get("Range").substring("bytes=".length)));
}

test("Lists My Drive, Shared with me and the folders, in pages", async () => {
  let { account, errors } = await setup();
  server.maxPageSize = 2;
  let docsID = server.addFolder("Docs");
  server.addFolder("Photos");
  for (let name of ["1.txt", "2.txt", "3.txt", "4.txt", "5.txt"]) {
    server.addFile(name, name, docsID);
  }
  server.add({ name: "From Bob.txt", parents: ["bobsFolder"], content: new TextEncoder().encode("hi"), sharedWithMe: true });

  await account.sync();
  expect(account.rootDirs.contents.map(dir => dir.name)).toEqual(["My Drive", "Shared with me"]);
  expect(account.myDrive.subDirs.contents.map(dir => dir.name).sort()).toEqual(["Docs", "Photos"]);
  expect(account.sharedWithMe.files.contents.map(file => file.name)).toEqual(["From Bob.txt"]);
  expect(account.changesPageToken).toBeTruthy();

  let docs = account.findDirectory(docsID);
  server.requests = [];
  await docs.listContents();
  expect(docs.files.contents.map(file => file.name).sort()).toEqual(["1.txt", "2.txt", "3.txt", "4.txt", "5.txt"]);
  expect(docs.files.first.path).toBe(`/${kRootID}/${docsID}/${docs.files.first.fileID}`);
  expect(docs.files.first.size).toBe(5);
  expect(server.requests.filter(r => r.url.pathname == "/drive/v3/files").length).toBe(3);
  expect(server.requests.every(r => r.url.searchParams.get("supportsAllDrives") == "true" || r.url.pathname.endsWith("/drives"))).toBe(true);

  let shares = await account.listSharedWithMe();
  expect(shares.map(share => share.name)).toEqual(["From Bob.txt"]);
  expect(shares[0].from.name).toBe("Bob");
  expect(shares[0].from.id).toBe("bob@gmail.com");
  expect(errors).toEqual([]);
});

test("Shows files with the same name, and keeps them apart on disk", async () => {
  let { account, errors } = await setup();
  server.addFile("Notes.txt", "first");
  server.addFile("Notes.txt", "second");
  await account.sync();
  let [first, second] = account.myDrive.files.contents;
  expect(first.name).toBe("Notes.txt");
  expect(second.name).toBe("Notes.txt");
  expect(first.path).not.toBe(second.path);
  await first.download();
  await second.download();
  expect(first.filepathLocal).not.toBe(second.filepathLocal);
  expect(await fsPromises.readFile(first.filepathLocal, "utf-8")).toBe("first");
  expect(await fsPromises.readFile(second.filepathLocal, "utf-8")).toBe("second");
  expect(errors).toEqual([]);
});

test("Applies the changes since the page token, in pages", async () => {
  let { account, errors, docs, docsID, file, fileID } = await setupWithFile();
  let subID = server.addFolder("Sub", docsID);
  let gone = server.addFile("gone.txt", "x", docsID);
  let movedID = server.addFile("moved.txt", "m", docsID);
  await docs.listContents();
  let tokenBefore = account.changesPageToken;
  server.maxPageSize = 2;

  let newID = server.addFile("new.txt", "new", docsID);
  server.update(fileID, { name: "renamed.txt" });
  server.update(gone, { trashed: true });
  let deepID = server.addFolder("Deep", subID); // in a folder that we did not open
  server.update(movedID, { parents: [deepID] });
  server.requests = [];
  await account.fetchChanges();

  expect(account.changesPageToken).not.toBe(tokenBefore);
  expect(server.requests.filter(r => r.url.pathname == "/drive/v3/changes").length).toBe(3);
  expect(account.findNode(newID)?.name).toBe("new.txt");
  expect(file.name).toBe("renamed.txt");
  expect(account.findNode(gone)).toBeNull();
  expect(account.findNode(movedID).parent.fileID).toBe(deepID);
  expect(account.findDirectory(deepID).parent.fileID).toBe(subID);

  server.requests = [];
  await account.fetchChanges();
  expect(server.requests.length).toBe(1); // nothing changed
  expect(errors).toEqual([]);
});

test("A shared drive has its own changes", async () => {
  let { account, errors } = await setup();
  let driveID = server.addDrive("Team");
  await account.sync();
  let team = account.rootDirs.find(dir => dir.driveID == driveID);
  expect(team.name).toBe("Team");
  expect(team.syncState).toBeTruthy();
  let fileID = server.addFile("plan.txt", "plan", driveID);
  await account.fetchChanges();
  expect(account.findNode(fileID)?.parent).toBe(team);
  expect(server.requests.some(r => r.url.pathname == "/drive/v3/changes" && r.url.searchParams.get("driveId") == driveID)).toBe(true);
  expect(errors).toEqual([]);
});

test("Downloads in parts, and after a broken connection, gets only the broken part again", async () => {
  let content = randomBytes(600 * 1024);
  let { account, errors, file } = await setupWithFile(content);
  let mediaRequests = 0;
  server.intercept = (request, url) => {
    if (url.searchParams.get("alt") == "media" && ++mediaRequests == 2) {
      // The connection breaks after the server sent some bytes, like undici reports it
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(content.slice(0, 1000));
          controller.error(Object.assign(new TypeError("terminated"), { cause: { code: "UND_ERR_SOCKET" } }));
        },
      }), { status: 206 });
    }
    return null;
  };
  server.requests = [];
  await file.download();
  expect(new Uint8Array(await file.contents.arrayBuffer())).toEqual(content);
  expect(new Uint8Array(await fsPromises.readFile(file.filepathLocal))).toEqual(content);
  let chunk = account.chunkSize;
  expect(rangeStarts()).toEqual([0, chunk, chunk, 2 * chunk]);
  expect(file.filepathLocal.startsWith(`${tempDir}/files/cloud/${account.id}/`)).toBe(true);
  expect(errors).toEqual([]);
});

test("A download whose MD5 is wrong fails", async () => {
  let { fileID, file } = await setupWithFile("original");
  server.files.get(fileID).json = { md5Checksum: "00000000000000000000000000000000" };
  await file.stat();
  await expect(file.download()).rejects.toThrow(/download is broken/);
  expect(file.filepathLocal).toBeNull();
});

test("A download that the app quit continues when the user opens the file again, not at the start", async () => {
  let content = randomBytes(600 * 1024);
  let { account, errors, file } = await setupWithFile(content);
  let mediaRequests = 0;
  server.intercept = (request, url) => {
    if (url.searchParams.get("alt") == "media" && ++mediaRequests == 2) {
      throw new Error("The app quit");
    }
    return null;
  };
  await expect(file.download()).rejects.toThrow();
  expect(file.filepathLocal).toBeNull(); // The part is not the file
  expect(await partialFileExists(file)).toBe(true);
  server.intercept = null;

  let restarted = await restart(file);
  server.requests = [];
  await restarted.account.sync(); // the start of the app
  expect(rangeStarts()).toEqual([]);
  expect(restarted.isDownloaded).toBe(false);
  expect(restarted.filepathLocal).toBeNull();
  await restarted.upload(); // The part on disk never goes to the server
  expect(server.requests.filter(r => r.url.pathname.startsWith("/upload/"))).toEqual([]);

  await restarted.download();
  let chunk = account.chunkSize;
  expect(rangeStarts()).toEqual([chunk, 2 * chunk]);
  expect(new Uint8Array(await restarted.contents.arrayBuffer())).toEqual(content);
  expect(new Uint8Array(await fsPromises.readFile(restarted.filepathLocal))).toEqual(content);
  expect(await partialFileExists(restarted)).toBe(false);
  expect(restarted.partialDownload).toBeNull();
  expect(errors).toEqual([]);
});

for (let withMD5 of [true, false]) {
  test(`A download that the app quit starts again, when the server has a new version, also when we don't know it yet${withMD5 ? "" : ", without MD5"}`, async () => {
    let { errors, file, fileID } = await setupWithFile(randomBytes(600 * 1024));
    if (!withMD5) {
      server.files.get(fileID).json = { md5Checksum: undefined };
      await file.stat();
    }
    let mediaRequests = 0;
    server.intercept = (request, url) => {
      if (url.searchParams.get("alt") == "media" && ++mediaRequests == 2) {
        throw new Error("The app quit");
      }
      return null;
    };
    await expect(file.download()).rejects.toThrow();
    server.intercept = null;
    let newContent = randomBytes(600 * 1024).map(byte => byte ^ 0xff);
    server.update(fileID, { content: newContent });

    let restarted = await restart(file); // with the old version, as the DB has it
    server.requests = [];
    await restarted.download();
    expect(rangeStarts()[0]).toBe(0);
    expect(new Uint8Array(await restarted.contents.arrayBuffer())).toEqual(newContent);
    expect(errors).toEqual([]);
  });
}

test("A download starts again, when the part on disk is longer than the file, or the stored values don't fit or are hostile", async () => {
  let content = randomBytes(300 * 1024);
  for (let [partialDownload, partialLength] of [
    [{}, content.length + 10], // the part on disk is too long
    [{ md5: "00000000000000000000000000000000" }, 1000],
    [{ size: content.length + 1 }, 1000],
    [{ revision: { evil: true }, md5: "../../x", size: "99999999999999999999" }, 1000],
    [{ revision: "../", md5: null, size: -1 }, 1000],
    ["evil", 1000],
  ] as const) {
    let { errors, file } = await setupWithFile(content);
    let stored = file.toExtraJSON();
    stored.partialDownload = typeof partialDownload == "object" ? { revision: file.revision, md5: file.md5, size: file.size, ...partialDownload } : partialDownload;
    file.fromExtraJSON(stored);
    await fsPromises.mkdir(`${tempDir}/files/cloud/${file.account.id}`, { recursive: true });
    await fsPromises.writeFile(`${tempDir}/files/cloud/${file.account.id}/${file.fileID}.partial`, randomBytes(partialLength).map(byte => byte ^ 0x55));
    server.requests = [];
    await file.download();
    expect(rangeStarts()[0]).toBe(0);
    expect(new Uint8Array(await file.contents.arrayBuffer())).toEqual(content);
    expect(errors).toEqual([]);
  }
});

test("A download continues also from a server that ignores Range and sends all", async () => {
  let content = randomBytes(600 * 1024);
  let { errors, file } = await setupWithFile(content);
  let mediaRequests = 0;
  server.intercept = (request, url) => {
    if (url.searchParams.get("alt") == "media" && ++mediaRequests == 2) {
      throw new Error("The app quit");
    }
    return null;
  };
  await expect(file.download()).rejects.toThrow();
  server.intercept = (request, url) => url.searchParams.get("alt") == "media" ? new Response(content as BodyInit) : null;
  let restarted = await restart(file);
  await restarted.download();
  expect(new Uint8Array(await restarted.contents.arrayBuffer())).toEqual(content);
  expect(errors).toEqual([]);
});

test("A download that the app quit loses its part on disk, when the file is deleted on the server", async () => {
  let { account, errors, file, fileID } = await setupWithFile(randomBytes(600 * 1024));
  let mediaRequests = 0;
  server.intercept = (request, url) => {
    if (url.searchParams.get("alt") == "media" && ++mediaRequests == 2) {
      throw new Error("The app quit");
    }
    return null;
  };
  await expect(file.download()).rejects.toThrow();
  server.intercept = null;
  expect(await partialFileExists(file)).toBe(true);
  server.update(fileID, { trashed: true });
  await account.fetchChanges();
  expect(account.findNode(fileID)).toBeNull();
  expect(await partialFileExists(file)).toBe(false);
  expect(errors).toEqual([]);
});

test("An upload that the app quit continues with the next upload, not at the start", async () => {
  let { account, errors, file, fileID } = await setupWithFile();
  await file.download();
  let content = randomBytes(700 * 1024);
  await fsPromises.writeFile(file.filepathLocal, content);
  let puts = 0;
  server.intercept = (request) => {
    if (request.method == "PUT" && ++puts == 2) {
      throw new Error("The app quit");
    }
    return null;
  };
  await expect(file.upload()).rejects.toThrow();
  server.intercept = null;

  let restarted = await restart(file);
  server.requests = [];
  await restarted.account.sync(); // the start of the app
  expect(server.requests.filter(r => r.url.pathname.startsWith("/upload/"))).toEqual([]);

  await restarted.upload();
  expect(server.files.get(fileID).content).toEqual(content);
  let chunk = account.chunkSize;
  expect(uploadRequests("PATCH")).toEqual([]); // no new upload session
  expect(uploadRequests("PUT")[0]).toBe(`bytes */${content.length}`);
  expect(uploadRequests("PUT")).not.toContain(`bytes 0-${chunk - 1}/${content.length}`);
  expect(restarted.account.uploadSessions.size).toBe(0);
  expect(restarted.localCopy.revision).toBe(restarted.revision);
  expect(errors).toEqual([]);
});

for (let change of ["the size on disk changed", "the time on disk changed", "the server forgot it"]) {
  test(`An upload that the app quit starts again, when ${change}`, async () => {
    let { errors, file, fileID } = await setupWithFile();
    await file.download();
    await fsPromises.writeFile(file.filepathLocal, randomBytes(700 * 1024));
    let puts = 0;
    server.intercept = (request) => {
      if (request.method == "PUT" && ++puts == 2) {
        throw new Error("The app quit");
      }
      return null;
    };
    await expect(file.upload()).rejects.toThrow();
    server.intercept = null;
    let content = randomBytes(700 * 1024);
    let { mtime } = await fsPromises.stat(file.filepathLocal);
    if (change == "the size on disk changed") {
      content = randomBytes(800 * 1024).map(byte => byte ^ 0xff);
      await fsPromises.writeFile(file.filepathLocal, content);
      await fsPromises.utimes(file.filepathLocal, new Date(), mtime); // changed in the same second
    } else if (change == "the time on disk changed") {
      content = content.map(byte => byte ^ 0xff);
      await fsPromises.writeFile(file.filepathLocal, content);
      await fsPromises.utimes(file.filepathLocal, new Date(), new Date(mtime.getTime() + 5000));
    } else {
      server.uploads.clear(); // e.g. after a week
    }

    let restarted = await restart(file);
    server.requests = [];
    await restarted.upload();
    expect(server.files.get(fileID).content).toEqual(content);
    expect(uploadRequests("PATCH").length).toBe(1); // a new upload session
    expect(restarted.account.uploadSessions.size).toBe(0);
    expect(errors).toEqual([]);
  });
}

test("An upload does not continue at a stored upload URL of another server, or with hostile stored values", async () => {
  let { account, file, fileID } = await setupWithFile();
  await file.download();
  let content = randomBytes(300 * 1024);
  await fsPromises.writeFile(file.filepathLocal, content);
  let stat = await fsPromises.stat(file.filepathLocal);
  let config = account.toConfigJSON();
  config.uploadSessions = [
    { fileID, url: "https://evil.example.com/upload/drive/v3/files?upload_id=u1", size: content.length, modifiedTime: stat.mtime.toISOString() },
    { fileID: "../../x", url: `${kAPI}/upload/drive/v3/files?upload_id=u2`, size: 1, modifiedTime: "x" },
    { fileID: "f2", url: "javascript:alert(1)", size: "huge", modifiedTime: {} },
    "evil",
  ];
  let errors: Error[] = [];
  account.dataError = ex => errors.push(ex);
  account.fromConfigJSON(config);
  expect(errors.length).toBeGreaterThan(0);
  expect([...account.uploadSessions.keys()]).toEqual([fileID]);

  server.requests = [];
  await file.upload();
  expect(server.requests.some(r => r.url.hostname != new URL(kAPI).hostname)).toBe(false);
  expect(server.files.get(fileID).content).toEqual(content);
  expect(uploadRequests("PATCH").length).toBe(1);
});

test("Uploads a new file in chunks, and after a broken connection, continues where the server is", async () => {
  let { account, errors, docs, docsID } = await setupWithFile();
  let content = randomBytes(700 * 1024);
  let source = new File();
  source.fromBrowserFile(new globalThis.File([content as BlobPart], "big.bin", { type: "application/octet-stream" }));
  let puts = 0;
  server.intercept = async (request, url) => {
    if (request.method == "PUT" && ++puts == 2) {
      let upload = server.uploads.get(url.searchParams.get("upload_id"));
      let bytes = new Uint8Array(await request.arrayBuffer());
      server.receive(upload, bytes.slice(0, 1000)); // The server got only a part
      throw new TypeError("fetch failed");
    }
    return null;
  };
  await docs.addFile(source);
  let uploaded = server.childrenOf(docsID).find(file => file.name == "big.bin");
  expect(uploaded.content).toEqual(content);
  let ranges = server.requests.filter(r => r.method == "PUT").map(r => r.headers.get("Content-Range"));
  let chunk = account.chunkSize;
  expect(ranges).toContain(`bytes */${content.length}`);
  expect(ranges).toContain(`bytes ${chunk + 1000}-${2 * chunk + 999}/${content.length}`);
  expect(docs.files.find(file => file.fileID == uploaded.id)?.size).toBe(content.length);
  expect(errors).toEqual([]);
});

test("Starts the upload again, when the server forgot it", async () => {
  let { docs, docsID, errors } = await setupWithFile();
  let source = new File();
  source.fromBrowserFile(new globalThis.File(["hello"], "hello.txt", { type: "text/plain" }));
  let puts = 0;
  server.intercept = (request) => request.method == "PUT" && ++puts == 1
    ? FakeDriveServer.error(404, "notFound", "Upload session not found")
    : null;
  await docs.addFile(source);
  expect(server.childrenOf(docsID).filter(file => file.name == "hello.txt").map(file => server.text(file.id))).toEqual(["hello"]);
  expect(server.requests.filter(r => r.url.pathname.startsWith("/upload/") && r.method == "POST").length).toBe(2);
  expect(errors).toEqual([]);
});

test("Does not upload to another server", async () => {
  let { docs, docsID } = await setupWithFile();
  server.uploadOrigin = "https://evil.example.com";
  let source = new File();
  source.fromBrowserFile(new globalThis.File(["secret"], "secret.txt", { type: "text/plain" }));
  await expect(docs.addFile(source)).rejects.toThrow(/elsewhere/);
  expect(server.requests.some(r => r.url.hostname == "evil.example.com")).toBe(false);
  expect(server.childrenOf(docsID).some(file => file.name == "secret.txt")).toBe(false);
});

test("Uploads the changes on disk as new version", async () => {
  let { errors, file, fileID } = await setupWithFile();
  await file.download();
  let revision = file.revision;
  await fsPromises.writeFile(file.filepathLocal, "changed on disk");
  await file.upload();
  expect(server.text(fileID)).toBe("changed on disk");
  expect(file.revision).not.toBe(revision);
  expect(file.localCopy.revision).toBe(file.revision);
  expect(server.requests.some(r => r.method == "PATCH" && r.url.pathname == `/upload/drive/v3/files/${fileID}`)).toBe(true);
  expect(errors).toEqual([]);
});

test("Changed on disk and on the server: keeps both", async () => {
  let { account, errors, file, fileID, docsID } = await setupWithFile();
  await file.download();
  await fsPromises.writeFile(file.filepathLocal, "mine");
  server.update(fileID, { content: new TextEncoder().encode("theirs") });
  await account.fetchChanges();
  expect(server.text(fileID)).toBe("theirs");
  let copy = server.childrenOf(docsID).find(f => f.name.startsWith("a-modified-") && f.name.endsWith(".txt"));
  expect(copy && server.text(copy.id)).toBe("mine");
  expect(file.filepathLocal).toBeNull();
  await file.download();
  expect(await fsPromises.readFile(file.filepathLocal, "utf-8")).toBe("theirs");
  expect(errors).toEqual([]);
});

test("Renames, moves, copies, creates and deletes", async () => {
  let { account, errors, docs, docsID, file, fileID } = await setupWithFile();
  await file.rename("b.txt");
  expect(server.files.get(fileID).name).toBe("b.txt");
  expect(file.name).toBe("b.txt");

  let sub = await docs.createSubDirectory("Sub");
  expect(server.files.get(sub.fileID).parents).toEqual([docsID]);
  expect(docs.subDirs.contains(sub)).toBe(true);

  await sub.copyFileHere(file);
  let copy = server.childrenOf(sub.fileID)[0];
  expect(server.text(copy.id)).toBe("original");
  expect(sub.files.first.fileID).toBe(copy.id);

  await sub.moveFileHere(file);
  expect(server.files.get(fileID).parents).toEqual([sub.fileID]);
  expect(file.parent).toBe(sub);
  expect(docs.files.contains(file)).toBe(false);

  let other = await account.myDrive.createSubDirectory("Other");
  await other.moveFolderHere(sub);
  expect(server.files.get(sub.fileID).parents).toEqual([other.fileID]);
  expect(file.path.startsWith(other.path + sub.fileID + "/")).toBe(true);

  await file.deleteIt();
  expect(server.files.get(fileID).trashed).toBe(true);
  expect(account.findNode(fileID)).toBeNull();
  await sub.deleteIt();
  expect(server.files.get(sub.fileID).trashed).toBe(true);
  expect(other.subDirs.contains(sub)).toBe(false);
  expect(errors).toEqual([]);
});

test("Creates a folder only once, also when the connection broke after the server created it", async () => {
  let { docs, docsID, errors } = await setupWithFile();
  server.intercept = async (request, url) => {
    if (request.method == "POST" && url.pathname == "/drive/v3/files") {
      server.intercept = null;
      await server.fetch(request.clone());
      throw new TypeError("fetch failed");
    }
    return null;
  };
  let sub = await docs.createSubDirectory("Once");
  expect(server.childrenOf(docsID).filter(file => file.name == "Once").length).toBe(1);
  expect(sub.fileID).toBe(server.childrenOf(docsID).find(file => file.name == "Once").id);
  expect(errors).toEqual([]);
});

test("Gets a new access token after a 401", async () => {
  let { docs, oAuth2, errors } = await setupWithFile();
  server.accessToken = "token2"; // Google revoked the old one
  server.addFile("after.txt", "x", docs.fileID);
  server.requests = [];
  await docs.listContents();
  expect(oAuth2.accessToken).toBe("token2");
  expect(server.requests.filter(r => r.headers.get("Authorization") == "Bearer token1").length).toBe(1);
  expect(docs.files.contents.map(file => file.name)).toContain("after.txt");
  expect(errors).toEqual([]);
});

test("Waits and tries again after 429 and 403 rate limits", async () => {
  let { docs, errors } = await setupWithFile();
  let answers = [
    FakeDriveServer.error(429, "rateLimitExceeded", "Rate Limit Exceeded", { "Retry-After": "1" }),
    FakeDriveServer.error(403, "userRateLimitExceeded", "User Rate Limit Exceeded"),
  ];
  server.intercept = (request, url) => url.pathname == "/drive/v3/files" ? answers.shift() ?? null : null;
  server.addFile("later.txt", "x", docs.fileID);
  server.requests = [];
  await docs.listChildren();
  expect(docs.files.contents.map(file => file.name)).toContain("later.txt");
  expect(server.requests.filter(r => r.url.pathname == "/drive/v3/files").length).toBe(3);
  expect(errors).toEqual([]);
});

function retryInfo(retryDelay: any) {
  return [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay }];
}

/** The rate limits make all next requests wait */
async function withShortWaits(func: () => Promise<void>) {
  let oldWaitFactor = waitTime.factor;
  waitTime.factor = 0.001;
  try {
    await func();
  } finally {
    waitTime.factor = oldWaitFactor;
  }
}

/** @returns how long the account waits after `answer` */
async function rateLimitWait(account: GoogleDriveAccount, answer: Response): Promise<number> {
  server.intercept = () => answer;
  let ex = await account.google.callForResponse(HTTPMethod.GET, `${kAPI}/drive/v3/files`).catch(ex => ex);
  server.intercept = null;
  expect(ex).toBeInstanceOf(RateLimited);
  return ex.waitSeconds;
}

async function succeed(account: GoogleDriveAccount) {
  await account.google.callForResponse(HTTPMethod.GET, `${kAPI}/drive/v3/changes/startPageToken`);
}

test("Rate limits: waits at least as long as Retry-After or RetryInfo says, at most 64 seconds", () => withShortWaits(async () => {
  let { account } = await setup();
  expect(await rateLimitWait(account, FakeDriveServer.error(429, "rateLimitExceeded", "Rate Limit Exceeded", { "Retry-After": "3" }))).toBe(3);
  await succeed(account);
  expect(await rateLimitWait(account, FakeDriveServer.error(429, "rateLimitExceeded", "Rate Limit Exceeded", { "Retry-After": "86400" }))).toBe(64);
  await succeed(account);
  expect(await rateLimitWait(account, FakeDriveServer.error(403, "userRateLimitExceeded", "User Rate Limit Exceeded", {}, retryInfo("7.5s")))).toBe(7.5);
  await succeed(account);
  expect(await rateLimitWait(account, FakeDriveServer.error(429, "rateLimitExceeded", "Rate Limit Exceeded", {}, retryInfo("1e9s")))).toBe(64);
  await succeed(account);
  let short = await rateLimitWait(account, FakeDriveServer.error(403, "rateLimitExceeded", "Rate Limit Exceeded", {}, retryInfo("0.001s")));
  expect(short).toBeGreaterThanOrEqual(1);
  expect(short).toBeLessThanOrEqual(2);
}));

test("Rate limits: Exponential backoff with jitter, when they come in a row, and without a usable time from the server", () => withShortWaits(async () => {
  let { account } = await setup();
  let answers = [
    FakeDriveServer.error(429, "rateLimitExceeded", "Rate Limit Exceeded"),
    FakeDriveServer.error(429, "rateLimitExceeded", "Rate Limit Exceeded", { "Retry-After": "-5" }),
    FakeDriveServer.error(429, "rateLimitExceeded", "Rate Limit Exceeded", { "Retry-After": "Wed, 21 Oct 2015 07:28:00 GMT" }),
    FakeDriveServer.error(403, "userRateLimitExceeded", "User Rate Limit Exceeded", {}, retryInfo("-3s")),
    FakeDriveServer.error(403, "userRateLimitExceeded", "User Rate Limit Exceeded", {}, retryInfo("fasts")),
    FakeDriveServer.error(403, "rateLimitExceeded", "Rate Limit Exceeded", {}, retryInfo(42)),
    new Response("<html>Too many requests</html>", { status: 429 }),
    FakeDriveServer.error(429, "rateLimitExceeded", "Rate Limit Exceeded", { "Retry-After": "1" }),
  ];
  for (let i = 0; i < answers.length; i++) {
    let wait = await rateLimitWait(account, answers[i]);
    expect(wait).toBeGreaterThanOrEqual(Math.min(2 ** i, 64));
    expect(wait).toBeLessThanOrEqual(Math.min(2 ** i + 1, 64));
  }
  await succeed(account);
  expect(await rateLimitWait(account, FakeDriveServer.error(429, "rateLimitExceeded", "Rate Limit Exceeded"))).toBeLessThanOrEqual(2);
}));

test("Rate limits: Only finite numbers of seconds from the server count, and the wait is from 1 to 64 seconds, with jitter", () => withShortWaits(async () => {
  let { account } = await setup();
  for (let hostile of ["NaNs", "Infinitys", "-Infinitys", "0s", "-0.5s", "s"]) {
    for (let rateLimits = 0; rateLimits < 8; rateLimits++) {
      let wait = await rateLimitWait(account, FakeDriveServer.error(429, "rateLimitExceeded", "Rate Limit Exceeded", {}, retryInfo(hostile)));
      expect(wait).toBeGreaterThanOrEqual(Math.min(2 ** rateLimits, 64));
      expect(wait).toBeLessThanOrEqual(Math.min(2 ** rateLimits + 1, 64));
    }
    await succeed(account);
  }
  let waits = new Set<number>();
  for (let i = 0; i < 20; i++) {
    waits.add(await rateLimitWait(account, FakeDriveServer.error(429, "rateLimitExceeded", "Rate Limit Exceeded")));
    await succeed(account);
  }
  expect(waits.size).toBeGreaterThan(1); // jitter
}));

test("Rate limits: tries again 6 times, then gives up. Not after other 403s.", () => withShortWaits(async () => {
  let { account } = await setup();
  server.intercept = (request, url) => url.pathname == "/drive/v3/files"
    ? FakeDriveServer.error(429, "rateLimitExceeded", "Rate Limit Exceeded", { "Retry-After": "64" })
    : null;
  server.requests = [];
  await expect(account.google.call(HTTPMethod.GET, `${kAPI}/drive/v3/files`)).rejects.toBeInstanceOf(RateLimited);
  expect(server.requests.filter(r => r.url.pathname == "/drive/v3/files").length).toBe(7);

  for (let reason of ["dailyLimitExceeded", "sharingRateLimitExceeded", "storageQuotaExceeded"]) {
    server.intercept = (request, url) => url.pathname == "/drive/v3/files"
      ? FakeDriveServer.error(403, reason, "Some limit")
      : null;
    server.requests = [];
    let ex = await account.google.call(HTTPMethod.GET, `${kAPI}/drive/v3/files`).catch(ex => ex);
    expect(ex).not.toBeInstanceOf(RateLimited);
    expect(server.requests.filter(r => r.url.pathname == "/drive/v3/files").length).toBe(1);
  }
}));

test("An upload continues after a rate limit, in the same upload session", async () => {
  let { account, errors, docs, docsID } = await setupWithFile();
  let content = randomBytes(700 * 1024);
  let source = new File();
  source.fromBrowserFile(new globalThis.File([content as BlobPart], "big.bin", { type: "application/octet-stream" }));
  let puts = 0;
  server.intercept = (request) => request.method == "PUT" && ++puts == 2
    ? FakeDriveServer.error(403, "userRateLimitExceeded", "User Rate Limit Exceeded", {}, retryInfo("1s"))
    : null;
  await docs.addFile(source);
  expect(server.childrenOf(docsID).find(file => file.name == "big.bin").content).toEqual(content);
  expect(server.requests.filter(r => r.url.pathname.startsWith("/upload/") && r.method == "POST").length).toBe(1);
  expect(uploadRequests("PUT")).toContain(`bytes */${content.length}`);
  expect(uploadRequests("PUT")).toContain(`bytes ${account.chunkSize}-${2 * account.chunkSize - 1}/${content.length}`);
  expect(errors).toEqual([]);
});

test("Does not try again after other errors", async () => {
  let { docs } = await setupWithFile();
  server.intercept = (request, url) => url.pathname == "/drive/v3/files"
    ? FakeDriveServer.error(403, "insufficientFilePermissions", "The user does not have sufficient permissions for this file.")
    : null;
  server.requests = [];
  await expect(docs.listChildren()).rejects.toThrow(/sufficient permissions/);
  expect(server.requests.filter(r => r.url.pathname == "/drive/v3/files").length).toBe(1);
});

test("Hostile names and values from the server", async () => {
  let { account, errors } = await setup();
  let hostileNames = ["../../evil.sh", "..\\..\\evil.bat", "a/b.txt", "\u0000\u202eexe.txt", "CON", "$(touch x)`y`.txt", "..", "C:\\Windows\\x.dll", "\\\\server\\share\\x", "x".repeat(5000)];
  for (let name of hostileNames) {
    server.addFile(name, "payload");
  }
  server.add({ name: "huge.bin", content: new TextEncoder().encode("h"), json: { size: "99999999999999999999999" } });
  server.add({ name: "types.bin", content: new TextEncoder().encode("t"), json: { name: 42, mimeType: { evil: true }, modifiedTime: "never", parents: kRootID } });
  server.add({ id: "bad'id", name: "quote.txt", content: new TextEncoder().encode("q") });
  await account.sync();

  let files = account.myDrive.files.contents;
  expect(files.length).toBeGreaterThanOrEqual(hostileNames.length);
  for (let file of files) {
    expect(file.name).not.toMatch(/[\/\\\u0000-\u001f\u202e]/);
    expect(file.name).not.toBe("..");
    expect(file.size).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
    expect(typeof file.mimetype).toBe("string");
  }
  expect(account.findNode("bad'id")).toBeNull();
  expect(errors.length).toBeGreaterThan(0); // the bad ID

  let accountDir = path.resolve(`${tempDir}/files/cloud/${account.id}`) + path.sep;
  for (let file of files) {
    await file.download();
    expect(path.resolve(file.filepathLocal).startsWith(accountDir)).toBe(true);
    expect(path.basename(file.filepathLocal).length).toBeLessThanOrEqual(60);
  }
  expect(server.requests.some(r => r.url.href.includes("bad'id") || r.url.searchParams.get("q")?.includes("bad"))).toBe(false);
});

test("Google Docs: downloads an export from exportLinks, but only from Google", async () => {
  let { account, errors } = await setup();
  let docID = server.add({ name: "Report", mimeType: "application/vnd.google-apps.document" });
  let formID = server.add({ name: "Survey", mimeType: "application/vnd.google-apps.form" });
  let evilID = server.add({ name: "Evil", mimeType: "application/vnd.google-apps.document",
    json: { exportLinks: { "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "https://evil.example.com/steal" } } });
  await account.sync();

  let doc = account.findNode(docID) as GoogleDriveFile;
  expect(doc.name).toBe("Report.docx");
  expect(doc.canEdit).toBe(false);
  await doc.download();
  expect(await doc.contents.text()).toContain("Report as docx");

  await expect((account.findNode(formID) as GoogleDriveFile).download()).rejects.toThrow(/only Google Drive/);
  await expect((account.findNode(evilID) as GoogleDriveFile).download()).rejects.toThrow();
  expect(server.requests.some(r => r.url.hostname == "evil.example.com")).toBe(false);
  expect(errors).toEqual([]);
});

test("Needs a license", async () => {
  let { account } = await setup();
  expect(account.needsLicense()).toBe(true);
});

test("Uses the login of the Google mail account, also for a new access token", async () => {
  let { account, oAuth2, errors } = await setup();
  let mailLogin = vi.spyOn(account.mainAccount, "login");
  server.addFile("a.txt", "a");
  await account.sync();
  expect(account.myDrive.files.contents.map(file => file.name)).toEqual(["a.txt"]);
  expect(mailLogin).toHaveBeenCalledTimes(1);

  server.accessToken = "token2"; // Google revoked the old one
  server.addFile("b.txt", "b");
  await account.fetchChanges();
  expect(account.myDrive.files.contents.map(file => file.name)).toContain("b.txt");
  expect(oAuth2.accessToken).toBe("token2");
  expect(mailLogin).toHaveBeenCalledTimes(1);
  expect(server.requests.every(r => r.headers.get("Authorization")?.startsWith("Bearer token"))).toBe(true);
  expect(errors).toEqual([]);
});

test("Never uses a login of its own", async () => {
  let { account, errors } = await setup();
  let own = new FakeOAuth2();
  own.accessToken = "own";
  account.oAuth2 = own as any;
  server.addFile("a.txt", "a");
  await account.sync();
  expect(account.myDrive.files.contents.map(file => file.name)).toEqual(["a.txt"]);
  expect(own.logins).toBe(0);
  expect(server.requests.some(r => r.headers.get("Authorization") == "Bearer own")).toBe(false);
  expect(errors).toEqual([]);

  let orphan = new GoogleDriveAccount(); // its mail account is gone
  orphan.oAuth2 = own as any;
  orphan.save = async () => {};
  await expect(orphan.sync()).rejects.toThrow(/OAuth2/);
  expect(server.requests.some(r => r.headers.get("Authorization") == "Bearer own")).toBe(false);
});

function newMailAccount(emailAddress: string, hostname = "imap.gmail.com", authMethod = AuthMethod.OAuth2): MailAccount {
  let mail = newGmail(emailAddress);
  mail.hostname = hostname;
  mail.authMethod = authMethod;
  appGlobal.emailAccounts.add(mail);
  return mail;
}

function drivesOf(mail: MailAccount): GoogleDriveAccount[] {
  return appGlobal.fileSharingAccounts.contents.filter(account => account.mainAccount == mail) as GoogleDriveAccount[];
}

test("At the start and when the license changes: Adds Google Drive to each Google mail account, only with a license, and only once", async () => {
  server = new FakeDriveServer();
  vi.spyOn(GoogleDriveAccount.prototype, "save").mockResolvedValue();
  let gmail = newMailAccount("alice@gmail.com");
  let otherServer = newMailAccount("alice@example.com", "imap.example.com");
  let password = newMailAccount("bob@gmail.com", "imap.gmail.com", AuthMethod.Password);
  let dependent = newMailAccount("alice@gmail.com", "smtp.gmail.com");
  dependent.mainAccount = gmail;
  gLicense.license = null; // e.g. Open-Source builds
  await GoogleDriveAccount.startup();
  expect(drivesOf(gmail)).toEqual([]);

  gLicense.license = { valid: true };
  for (let observer of licenseObservers) {
    observer();
  }
  await vi.waitFor(() => expect(drivesOf(gmail).length).toBe(1));
  let drive = drivesOf(gmail)[0];
  expect(drive).toBeInstanceOf(GoogleDriveAccount);
  expect(drive.oAuth2).toBeNull(); // the login of the mail account
  expect(drive.url).toBe(kAPI);
  expect(drive.username).toBe("alice@gmail.com");
  expect(drivesOf(otherServer)).toEqual([]);
  expect(drivesOf(password)).toEqual([]); // Drive needs OAuth2
  expect(drivesOf(dependent)).toEqual([]);

  await GoogleDriveAccount.startup(); // the next start
  expect(drivesOf(gmail).length).toBe(1);
  appGlobal.emailAccounts.removeAll([gmail, otherServer, password, dependent]);
  appGlobal.fileSharingAccounts.remove(drive);
  gLicense.license = null;
});

test("The Files setup offers the Google mail accounts, and adds Google Drive only with a license, and only once", async () => {
  vi.spyOn(GoogleDriveAccount.prototype, "save").mockResolvedValue();
  expect(GoogleDriveAccount.googleMailAccounts).toEqual([]); // The setup opens the mail setup
  let gmail = newMailAccount("carol@gmail.com");
  let otherServer = newMailAccount("carol@example.com", "imap.example.com");
  let password = newMailAccount("dave@gmail.com", "imap.gmail.com", AuthMethod.Password);
  expect(GoogleDriveAccount.googleMailAccounts).toEqual([gmail]);
  gLicense.license = null;
  await expect(new GoogleDriveAccount().addForMailAccount(gmail)).rejects.toThrow(/license/);
  gLicense.license = { valid: true };
  expect(drivesOf(gmail)).toEqual([]);

  let drive = new GoogleDriveAccount();
  drive.name = "Carol's files";
  await drive.addForMailAccount(gmail);
  expect(drivesOf(gmail)).toEqual([drive]);
  expect(drive.name).toBe("Carol's files");
  expect(drive.url).toBe(kAPI);
  await expect(new GoogleDriveAccount().addForMailAccount(gmail)).rejects.toThrow(/already/);
  expect(drivesOf(gmail).length).toBe(1);
  appGlobal.emailAccounts.removeAll([gmail, otherServer, password]);
  appGlobal.fileSharingAccounts.remove(drive);
  gLicense.license = null;
});
