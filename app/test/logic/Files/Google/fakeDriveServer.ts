// An in-memory Google Drive server for the Drive API v3, as `fetch()` for ky.
// Only what `GoogleDriveAccount` uses, and as the docs say: <https://developers.google.com/workspace/drive/api/reference/rest/v3>
import { md5 } from "@noble/hashes/legacy.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const kAPI = "https://www.googleapis.com";
export const kRootID = "root0";
const kFolder = "application/vnd.google-apps.folder";

export interface FakeFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  driveId?: string;
  content?: Uint8Array;
  modifiedTime: string;
  headRevisionId?: string;
  trashed: boolean;
  sharedWithMe?: boolean;
  /** Overrides the JSON that we send, e.g. with hostile values */
  json?: Record<string, any>;
}

interface Upload {
  fileID: string | null;
  metadata: Record<string, any>;
  total: number;
  received: Uint8Array;
  result?: Record<string, any>;
}

export class FakeDriveServer {
  files = new Map<string, FakeFile>();
  drives: { id: string, name: string }[] = [];
  /** The changes. `driveId` null = the changes of the user */
  log: { fileId: string, driveId: string | null, removed?: boolean }[] = [];
  uploads = new Map<string, Upload>();
  requests: { method: string, url: URL, headers: Headers }[] = [];
  /** The valid access token. Change it to revoke the old one. */
  accessToken = "token1";
  emailAddress = "alice@gmail.com";
  /** At most this many items per page */
  maxPageSize = 1000;
  /** Answers instead of the server, if it returns a Response. Throws, to break the connection. */
  intercept: ((request: Request, url: URL) => Promise<Response | null> | Response | null) | null = null;
  /** Where the uploads go, in `Location` */
  uploadOrigin = kAPI;
  protected nextID = 1;

  constructor() {
    this.files.set(kRootID, { id: kRootID, name: "My Drive", mimeType: kFolder, parents: [], modifiedTime: "2026-10-01T10:00:00.000Z", trashed: false });
  }

  addFolder(name: string, parent = kRootID, driveId?: string): string {
    return this.add({ name, mimeType: kFolder, parents: [parent], driveId });
  }

  addFile(name: string, content: string | Uint8Array, parent = kRootID, mimeType = "text/plain"): string {
    return this.add({ name, mimeType, parents: [parent], content: typeof content == "string" ? new TextEncoder().encode(content) : content });
  }

  addDrive(name: string): string {
    let id = "drive" + this.nextID++;
    this.drives.push({ id, name });
    this.files.set(id, { id, name, mimeType: kFolder, parents: [], driveId: id, modifiedTime: new Date().toISOString(), trashed: false });
    return id;
  }

  add(props: Partial<FakeFile>): string {
    let id = props.id ?? "f" + this.nextID++;
    let file: FakeFile = { id, name: "", mimeType: "application/octet-stream", parents: [kRootID], modifiedTime: "2026-10-01T10:00:00.000Z", trashed: false, ...props };
    if (file.content) {
      file.headRevisionId = "rev" + this.nextID++;
    }
    file.driveId ??= this.files.get(file.parents[0])?.driveId;
    this.files.set(id, file);
    this.changed(id);
    return id;
  }

  /** Another client changed the file */
  update(id: string, props: Partial<FakeFile>) {
    let file = this.files.get(id);
    Object.assign(file, props);
    if (props.content) {
      file.headRevisionId = "rev" + this.nextID++;
    }
    file.modifiedTime = props.modifiedTime ?? new Date().toISOString();
    this.changed(id);
  }

  changed(id: string, removed = false) {
    this.log.push({ fileId: id, driveId: this.files.get(id)?.driveId ?? null, removed });
  }

  text(id: string): string {
    return new TextDecoder().decode(this.files.get(id).content);
  }

  childrenOf(parent: string): FakeFile[] {
    return [...this.files.values()].filter(file => file.parents[0] == parent && !file.trashed);
  }

  toJSON(file: FakeFile): Record<string, any> {
    return {
      id: file.id,
      name: file.name,
      mimeType: file.mimeType,
      parents: file.parents.length ? file.parents : undefined,
      size: file.content ? String(file.content.length) : undefined,
      md5Checksum: file.content ? bytesToHex(md5(file.content)) : undefined,
      headRevisionId: file.headRevisionId,
      modifiedTime: file.modifiedTime,
      trashed: file.trashed,
      driveId: file.driveId,
      sharingUser: file.sharedWithMe ? { displayName: "Bob", emailAddress: "bob@gmail.com" } : undefined,
      capabilities: { canEdit: true, canRename: true, canTrash: true, canAddChildren: true, canDownload: true },
      ...file.json,
    };
  }

  /** `fetch()`, for ky */
  fetch = async (input: Request | URL | string, init?: RequestInit): Promise<Response> => {
    let request = input instanceof Request ? input : new Request(input, init);
    let url = new URL(request.url);
    this.requests.push({ method: request.method, url, headers: request.headers });
    let answer = await this.intercept?.(request, url);
    if (answer) {
      return answer;
    }
    if (request.headers.get("Authorization") != "Bearer " + this.accessToken) {
      return FakeDriveServer.error(401, "authError", "Invalid Credentials");
    }
    try {
      return await this.answer(request, url);
    } catch (ex) {
      return FakeDriveServer.error(ex.status ?? 500, ex.reason ?? "backendError", ex.message);
    }
  };

  protected async answer(request: Request, url: URL): Promise<Response> {
    let method = request.method;
    let path = url.pathname;
    let param = (name: string) => url.searchParams.get(name);
    if (path == "/drive/v3/about") {
      return Response.json({ user: { emailAddress: this.emailAddress } });
    }
    if (path == "/drive/v3/drives") {
      return Response.json({ drives: this.drives });
    }
    if (path == "/drive/v3/changes/startPageToken") {
      return Response.json({ startPageToken: String(this.log.length) });
    }
    if (path == "/drive/v3/changes") {
      let driveID = param("driveId");
      let start = parseInt(param("pageToken"));
      let pageSize = Math.min(parseInt(param("pageSize") ?? "100"), this.maxPageSize);
      let entries = this.log.map((entry, i) => ({ ...entry, i })).slice(start)
        .filter(entry => entry.driveId == driveID);
      let page = entries.slice(0, pageSize);
      let more = entries.length > pageSize;
      return Response.json({
        changes: page.map(entry => ({
          changeType: "file",
          fileId: entry.fileId,
          removed: entry.removed || !this.files.has(entry.fileId),
          file: this.files.has(entry.fileId) && !entry.removed ? this.toJSON(this.files.get(entry.fileId)) : undefined,
        })),
        nextPageToken: more ? String(page.at(-1).i + 1) : undefined,
        newStartPageToken: more ? undefined : String(this.log.length),
      });
    }
    if (path == "/drive/v3/files/generateIds") {
      return Response.json({ ids: ["g" + this.nextID++], space: "drive", kind: "drive#generatedIds" });
    }
    if (path == "/drive/v3/files" && method == "GET") {
      let q = param("q");
      let all = q.startsWith("sharedWithMe")
        ? [...this.files.values()].filter(file => file.sharedWithMe && !file.trashed)
        : this.childrenOf(q.split("'")[1]);
      let start = parseInt(param("pageToken") ?? "0");
      let pageSize = Math.min(parseInt(param("pageSize") ?? "100"), this.maxPageSize);
      return Response.json({
        files: all.slice(start, start + pageSize).map(file => this.toJSON(file)),
        nextPageToken: start + pageSize < all.length ? String(start + pageSize) : undefined,
      });
    }
    if (path == "/drive/v3/files" && method == "POST") {
      let json = await request.json();
      if (json.id && this.files.has(json.id)) {
        throw Object.assign(new Error("A file already exists with the provided ID"), { status: 409, reason: "duplicate" });
      }
      return Response.json(this.toJSON(this.files.get(this.add({ ...json, content: json.mimeType == kFolder ? undefined : new Uint8Array() }))));
    }
    if (path.startsWith("/export/")) {
      let file = this.getFile(path.split("/")[2]);
      return new Response(new TextEncoder().encode(`${file.name} as ${param("mimeType")}`));
    }
    if (path.startsWith("/drive/v3/files/")) {
      let [id, action] = path.substring("/drive/v3/files/".length).split("/");
      let file = this.getFile(id == "root" ? kRootID : id);
      if (action == "copy") {
        let json = await request.json();
        if (json.id && this.files.has(json.id)) {
          throw Object.assign(new Error("A file already exists with the provided ID"), { status: 409, reason: "duplicate" });
        }
        let copyID = this.add({ ...file, id: json.id, name: json.name ?? "Copy of " + file.name, parents: json.parents ?? file.parents, json: undefined });
        return Response.json(this.toJSON(this.files.get(copyID)));
      }
      if (method == "PATCH") {
        let json = await request.json();
        let parents = param("addParents") ? [param("addParents")] : file.parents;
        this.update(file.id, { ...json, parents });
        return Response.json(this.toJSON(file));
      }
      if (param("alt") == "media") {
        return this.media(file, request.headers.get("Range"));
      }
      if (param("fields") == "exportLinks") {
        return Response.json({ exportLinks: file.json?.exportLinks ?? {
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document": `${kAPI}/export/${file.id}?mimeType=docx`,
          "application/pdf": `${kAPI}/export/${file.id}?mimeType=pdf`,
        } });
      }
      return Response.json(this.toJSON(file));
    }
    if (path.startsWith("/upload/drive/v3/files")) {
      if (method == "PUT") {
        return this.uploadChunk(param("upload_id"), request);
      }
      let uploadID = "u" + this.nextID++;
      let fileID = path.split("/")[5] ?? null;
      this.uploads.set(uploadID, {
        fileID,
        metadata: await request.json(),
        total: parseInt(request.headers.get("X-Upload-Content-Length")),
        received: new Uint8Array(),
      });
      return new Response(null, { status: 200, headers: { Location: `${this.uploadOrigin}/upload/drive/v3/files?uploadType=resumable&upload_id=${uploadID}` } });
    }
    throw Object.assign(new Error("Not found: " + path), { status: 404, reason: "notFound" });
  }

  protected getFile(id: string): FakeFile {
    let file = this.files.get(id);
    if (!file) {
      throw Object.assign(new Error("File not found: " + id), { status: 404, reason: "notFound" });
    }
    return file;
  }

  protected media(file: FakeFile, range: string | null): Response {
    let content = file.content;
    if (!range) {
      return new Response(content as BodyInit);
    }
    let [start, end] = range.substring("bytes=".length).split("-").map(n => parseInt(n));
    if (start >= content.length) {
      return new Response(null, { status: 416 });
    }
    let part = content.slice(start, Math.min(end + 1, content.length));
    return new Response(part, { status: 206, headers: { "Content-Range": `bytes ${start}-${start + part.length - 1}/${content.length}` } });
  }

  protected async uploadChunk(uploadID: string, request: Request): Promise<Response> {
    let upload = this.uploads.get(uploadID);
    if (!upload) {
      throw Object.assign(new Error("Upload session not found"), { status: 404, reason: "notFound" });
    }
    let contentRange = request.headers.get("Content-Range").substring("bytes ".length);
    let body = new Uint8Array(await request.arrayBuffer());
    if (!contentRange.startsWith("*") && parseInt(contentRange) == upload.received.length) {
      this.receive(upload, body);
    }
    if (upload.received.length < upload.total) {
      let headers = upload.received.length ? { Range: `bytes=0-${upload.received.length - 1}` } : undefined;
      return new Response(null, { status: 308, headers });
    }
    if (!upload.result) {
      let id = upload.fileID;
      if (id) {
        this.update(id, { ...upload.metadata, content: upload.received });
      } else {
        id = this.add({ ...upload.metadata, content: upload.received });
      }
      upload.result = this.toJSON(this.files.get(id));
    }
    return Response.json(upload.result, { status: upload.fileID ? 200 : 201 });
  }

  /** The server got these bytes of the upload */
  receive(upload: Upload, bytes: Uint8Array) {
    let received = new Uint8Array(upload.received.length + bytes.length);
    received.set(upload.received);
    received.set(bytes, upload.received.length);
    upload.received = received;
  }

  static error(status: number, reason: string, message: string, headers?: Record<string, string>): Response {
    return Response.json({ error: { code: status, message, errors: [{ domain: "global", reason, message }] } }, { status, headers });
  }
}
