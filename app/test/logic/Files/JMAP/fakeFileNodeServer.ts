// An in-memory JMAP server for FileNode, as per draft-ietf-jmap-filenode-18,
// or -14 like Stalwart v0.16 (`draft14`), with blobs and the push state.
// With `blob`, also `Blob/get` with ranges and digests, and blobs made of ranges of other blobs,
// as per RFC 9404 (`Blob/upload`) or draft-ietf-jmap-blobext-05 (`Blob/set`).
import { JMAPAccount } from "../../../../logic/Mail/JMAP/JMAPAccount";
import type { TJMAPSession } from "../../../../logic/Mail/JMAP/TJMAPGeneric";
import { createHash } from "node:crypto";

export const kAccountID = "u1";
/** The account of another user, who shared some files with us */
export const kSharedAccountID = "a2";

interface Node {
  "@type": "File" | "Directory" | "SymLink";
  id: string;
  parentId: string | null;
  name: string;
  blobId?: string;
  size?: number;
  mediaType?: string;
  modified: string;
  target?: string[];
  myRights?: Record<string, any>;
  shareWith?: Record<string, any> | null;
}

export class FakeFileNodeServer {
  nodes = new Map<string, Node>();
  blobs = new Map<string, Uint8Array>();
  /** Up to draft -14: `nodeType` and `type` instead of `@type` and `mediaType`, and no `supportedNodeTypes` */
  draft14 = false;
  /** Supports draft-ietf-jmap-conditional */
  conditional = true;
  /** Supports `Blob/get` with ranges and digests, and making blobs from ranges of other blobs */
  blob: "rfc9404" | "blobext" | "both" | null = null;
  /** The account capability of `blob` */
  blobCapability: Record<string, any> = { maxSizeBlobSet: null, maxDataSources: 64, supportedTypeNames: [], supportedDigestAlgorithms: ["sha", "sha-256"] };
  /** Contents that the client got: whole blobs, and the data of `Blob/get` */
  downloadedBytes = 0;
  /** Contents that the client sent: whole blobs, and inline data */
  uploadedBytes = 0;
  state = 1;
  /** state -> what changed to reach this state */
  log: { state: number, id: string, change: "created" | "updated" | "destroyed" }[] = [];
  /** All method calls that the client made, with their arguments */
  calls: [string, Record<string, any>][] = [];
  /** Called before each `FileNode/set`, to simulate another client */
  beforeSet: (() => void) | null = null;
  /** Called with the response of each method call, to simulate a buggy or hostile server */
  changeResponse: ((method: string, args: Record<string, any>, response: Record<string, any>) => void) | null = null;
  /** The users and groups on the server, for `Principal/query` and `Principal/get` */
  principals: Record<string, any>[] = [];
  /** Nodes that the user can't see at all, like the parents of shared nodes on Stalwart */
  hidden = new Set<string>();
  protected nextID = 1;
  /** Of the current request: creation ID -> blob ID */
  protected createdBlobIDs = new Map<string, string>();
  /** Of the current request: the data of `Blob/get` */
  protected requestDataBytes = 0;

  session(): TJMAPSession {
    let filenode: Record<string, any> = {
      maxFileNodeDepth: null,
      maxSizeFileNodeName: 255,
      forbiddenNameChars: "/",
      forbiddenNodeNames: [".", ".."],
      fileNodeQuerySortOptions: ["name"],
      mayCreateTopLevelFileNode: true,
      caseInsensitiveNames: false,
      webTrashUrl: null,
      webUrlTemplate: null,
      webWriteUrlTemplate: null,
    };
    if (!this.draft14) {
      filenode.supportedNodeTypes = ["Directory", "File", "SymLink"];
    }
    let capabilities: Record<string, any> = {
      "urn:ietf:params:jmap:core": { maxSizeUpload: 10000000, maxSizeRequest: 600 * 1024, maxCallsInRequest: 4, maxObjectsInGet: 3, maxObjectsInSet: 500, maxConcurrentRequests: 4 },
      "urn:ietf:params:jmap:filenode": {},
    };
    if (this.conditional) {
      capabilities["urn:ietf:params:jmap:conditional"] = {};
    }
    let blobCapabilityNames = {
      rfc9404: ["urn:ietf:params:jmap:blob"],
      blobext: ["urn:ietf:params:jmap:blob2"],
      both: ["urn:ietf:params:jmap:blob", "urn:ietf:params:jmap:blob2"],
    }[this.blob] ?? [];
    let blobCapabilities = Object.fromEntries(blobCapabilityNames.map(name => [name, this.blobCapability]));
    for (let name of blobCapabilityNames) {
      capabilities[name] = {};
    }
    return {
      apiUrl: "http://jmap.example.com/jmap/",
      downloadUrl: "http://jmap.example.com/download/{accountId}/{blobId}/{name}?accept={type}",
      uploadUrl: "http://jmap.example.com/upload/{accountId}/",
      eventSourceUrl: "http://jmap.example.com/events/",
      capabilities,
      accounts: {
        [kAccountID]: {
          name: "alice@example.com",
          isPersonal: true,
          isReadOnly: false,
          accountCapabilities: {
            "urn:ietf:params:jmap:filenode": filenode,
            ...blobCapabilities,
          },
        },
        [kSharedAccountID]: {
          name: "bob@example.com",
          isPersonal: false,
          isReadOnly: false,
          accountCapabilities: { "urn:ietf:params:jmap:filenode": filenode },
        },
      },
      primaryAccounts: { "urn:ietf:params:jmap:filenode": kAccountID, "urn:ietf:params:jmap:principals": kAccountID },
      username: "alice@example.com",
      state: "s1",
    } as TJMAPSession;
  }

  /** A JMAP account that talks to this server */
  newAccount(): JMAPAccount {
    let account = new JMAPAccount();
    account.accountID = kAccountID;
    account.session = this.session();
    account.name = "Alice";
    account.save = async () => {};
    account.httpPost = async (url: string, request: any) => this.answer(request);
    account.uploadBlob = async (bytes: any, mimeType: string) => {
      this.uploadedBytes += bytes.length;
      let blobId = this.addBlob(new Uint8Array(bytes));
      return { accountId: kAccountID, blobId, type: mimeType, size: bytes.length };
    };
    account.downloadBlob = async (blobID: string, name: string, mimeType: string) => {
      let bytes = this.blobs.get(blobID);
      if (!bytes) {
        throw new Error("404 blob not found");
      }
      this.downloadedBytes += bytes.length;
      return new Blob([bytes], { type: mimeType });
    };
    return account;
  }

  addBlob(bytes: Uint8Array | string): string {
    let blobId = "B" + this.nextID++;
    this.blobs.set(blobId, typeof bytes == "string" ? new TextEncoder().encode(bytes) : bytes);
    return blobId;
  }

  addDirectory(name: string, parentId: string | null = null): string {
    return this.create({ "@type": "Directory", name, parentId });
  }

  addFile(name: string, contents: string | Uint8Array, parentId: string | null = null, modified = "2026-10-01T10:00:00.000Z"): string {
    return this.create({ "@type": "File", name, parentId, blobId: this.addBlob(contents), mediaType: "text/plain", modified });
  }

  /** Another client changed the contents */
  changeFile(id: string, contents: string | Uint8Array, modified = new Date().toISOString()) {
    let node = this.nodes.get(id);
    node.blobId = this.addBlob(contents);
    node.size = this.blobs.get(node.blobId).length;
    node.modified = modified;
    this.changed(id, "updated");
  }

  update(id: string, patch: Partial<Node>) {
    Object.assign(this.nodes.get(id), patch);
    this.changed(id, "updated");
  }

  destroy(id: string) {
    for (let child of [...this.nodes.values()].filter(node => node.parentId == id)) {
      this.destroy(child.id);
    }
    this.nodes.delete(id);
    this.changed(id, "destroyed");
  }

  contents(id: string): string {
    return new TextDecoder().decode(this.blobs.get(this.nodes.get(id).blobId));
  }

  find(name: string, parentId: string | null = null): Node | undefined {
    return [...this.nodes.values()].find(node => node.name == name && node.parentId == parentId);
  }

  protected create(properties: Omit<Node, "id" | "modified"> & { modified?: string }): string {
    let node = { modified: "2026-10-01T10:00:00.000Z", ...properties, id: "n" + this.nextID++ } as Node;
    if (node.blobId) {
      node.size = this.blobs.get(node.blobId).length;
    }
    this.nodes.set(node.id, node);
    this.changed(node.id, "created");
    return node.id;
  }

  protected changed(id: string, change: "created" | "updated" | "destroyed") {
    this.state++;
    this.log.push({ state: this.state, id, change });
  }

  protected toWire(node: Node): Record<string, any> {
    if (!this.draft14) {
      return { ...node };
    }
    let { "@type": type, mediaType, ...json } = node as any;
    json.nodeType = type.toLowerCase();
    json.type = mediaType ?? null;
    json.blobId ??= null;
    json.size ??= null;
    return json;
  }

  protected fromWire(json: Record<string, any>): Partial<Node> {
    let { nodeType, type, ...node } = json;
    if (this.draft14) {
      if (json["@type"] || json.mediaType) {
        throw new Error("invalidProperties: @type");
      }
      if (nodeType) {
        node["@type"] = nodeType == "file" ? "File" : nodeType == "directory" ? "Directory" : "SymLink";
      }
      if (type) {
        node.mediaType = type;
      }
    } else if (nodeType || type) {
      throw new Error("invalidProperties: nodeType");
    }
    return node;
  }

  answer(request: { using: string[], methodCalls: [string, Record<string, any>, string][] }) {
    let results: Record<string, any> = {};
    let methodResponses: any[] = [];
    this.createdBlobIDs.clear();
    this.requestDataBytes = 0;
    if (request.using.includes("urn:ietf:params:jmap:blob") && request.using.includes("urn:ietf:params:jmap:blob2")) {
      throw new Error("Both blob capabilities in one request"); // draft-ietf-jmap-blobext 2.1
    }
    if (request.methodCalls.length > this.session().capabilities["urn:ietf:params:jmap:core"].maxCallsInRequest) {
      throw new Error("urn:ietf:params:jmap:error:limit maxCallsInRequest");
    }
    for (let [method, args, callID] of request.methodCalls) {
      this.calls.push([method, args]);
      try {
        let result = this.call(method, this.resolveReferences(args, results));
        this.changeResponse?.(method, args, result);
        results[callID] = result;
        methodResponses.push([method, result, callID]);
      } catch (ex) {
        methodResponses.push(["error", { type: ex.message.split(":")[0], description: ex.message }, callID]);
      }
    }
    return { methodResponses, sessionState: "s1" };
  }

  protected resolveReferences(args: Record<string, any>, results: Record<string, any>) {
    let ref = args["#ids"];
    if (!ref) {
      return args;
    }
    let { "#ids": _, ...resolved } = args;
    resolved.ids = results[Object.keys(results).find(callID => callID == ref.resultOf)]?.[ref.path.substring(1)];
    return resolved;
  }

  protected call(method: string, args: Record<string, any>): Record<string, any> {
    if (method == "Principal/query") {
      let text = args.filter?.text ?? "";
      let ids = this.principals
        .filter(principal => [principal.name, principal.description, principal.email].some(value => typeof value == "string" && value.includes(text)))
        .map(principal => principal.id);
      return { accountId: kAccountID, queryState: "p1", position: 0, ids, canCalculateChanges: false };
    }
    if (method == "Principal/get") {
      let ids: string[] = args.ids ?? this.principals.map(principal => principal.id);
      return {
        accountId: kAccountID,
        state: "p1",
        list: this.principals.filter(principal => ids.includes(principal.id)),
        notFound: ids.filter(id => !this.principals.some(principal => principal.id == id)),
      };
    }
    let visible = (id: string) => this.nodes.has(id) && !this.hidden.has(id);
    if (method == "FileNode/get") {
      let ids: string[] = args.ids ?? [...this.nodes.keys()].filter(visible);
      let list = ids.filter(visible).map(id => this.nodes.get(id));
      if (args.fetchParents) {
        for (let node of [...list]) {
          for (let parent = this.nodes.get(node.parentId); parent && visible(parent.id) && !list.includes(parent); parent = this.nodes.get(parent.parentId)) {
            list.push(parent);
          }
        }
      }
      return {
        accountId: kAccountID,
        state: "s" + this.state,
        list: list.map(node => this.toWire(node)),
        notFound: ids.filter(id => !visible(id)),
      };
    }
    if (method == "FileNode/query") {
      let all = [...this.nodes.values()]
        .filter(node => visible(node.id))
        .filter(node => !args.filter || (args.filter.isTopLevel ? node.parentId == null : node.parentId == args.filter.parentId))
        .map(node => node.id);
      let position = args.position ?? 0;
      let ids = all.slice(position, position + (args.limit ?? all.length));
      return { accountId: kAccountID, queryState: "s" + this.state, position, ids, total: args.calculateTotal ? all.length : undefined, canCalculateChanges: true };
    }
    if (method == "FileNode/changes") {
      let since = parseInt(args.sinceState.substring(1));
      if (since < 1) {
        throw new Error("cannotCalculateChanges");
      }
      let entries = this.log.filter(entry => entry.state > since);
      let created = new Set<string>(), updated = new Set<string>(), destroyed = new Set<string>();
      for (let { id, change } of entries) {
        if (change == "created") {
          created.add(id);
        } else if (change == "updated" && !created.has(id)) {
          updated.add(id);
        } else if (change == "destroyed") {
          if (!created.delete(id)) {
            destroyed.add(id);
          }
          updated.delete(id);
        }
      }
      return { accountId: kAccountID, oldState: args.sinceState, newState: "s" + this.state, hasMoreChanges: false, created: [...created], updated: [...updated], destroyed: [...destroyed] };
    }
    if (method == "FileNode/set") {
      return this.set(args);
    }
    let blobMethods = { rfc9404: ["Blob/get", "Blob/upload"], blobext: ["Blob/get", "Blob/set"], both: ["Blob/get", "Blob/upload", "Blob/set"] }[this.blob] ?? [];
    if (method == "Blob/get" && blobMethods.includes(method)) {
      return this.getBlobs(args);
    }
    if ((method == "Blob/upload" || method == "Blob/set") && blobMethods.includes(method)) {
      return this.createBlobs(args);
    }
    throw new Error("unknownMethod");
  }

  /** RFC 9404 4.2, draft-ietf-jmap-blobext-05 3.4 */
  protected getBlobs(args: Record<string, any>): Record<string, any> {
    let algorithms: Record<string, string> = { "sha": "sha1", "sha-256": "sha256" };
    let list: Record<string, any>[] = [];
    let notFound: string[] = [];
    for (let id of args.ids as string[]) {
      let blobID = id.startsWith("#") ? this.createdBlobIDs.get(id.substring(1)) : id;
      let blob = this.blobs.get(blobID);
      if (!blob) {
        notFound.push(id);
        continue;
      }
      let offset = args.offset ?? 0;
      let end = args.length == null ? blob.length : offset + args.length;
      let bytes = blob.subarray(offset, end);
      let json: Record<string, any> = { id: blobID };
      if (end > blob.length) {
        json.isTruncated = true;
      }
      for (let property of args.properties ?? ["data", "size"]) {
        if (property == "size") {
          json.size = blob.length;
        } else if (property == "data:asBase64") {
          this.requestDataBytes += bytes.length;
          if (this.requestDataBytes > this.session().capabilities["urn:ietf:params:jmap:core"].maxSizeRequest) {
            throw new Error("requestTooLarge"); // draft-ietf-jmap-blobext-05 3.4
          }
          json[property] = Buffer.from(bytes).toString("base64");
          this.downloadedBytes += bytes.length;
        } else if (property.startsWith("digest:")) {
          let algorithm = algorithms[property.substring("digest:".length)];
          if (!algorithm || !this.blobCapability.supportedDigestAlgorithms.includes(property.substring("digest:".length))) {
            throw new Error("invalidArguments: " + property);
          }
          json[property] = createHash(algorithm).update(bytes).digest("base64");
        } else {
          throw new Error("invalidArguments: " + property);
        }
      }
      list.push(json);
    }
    return { accountId: kAccountID, list, notFound };
  }

  /** RFC 9404 4.1 `Blob/upload`, draft-ietf-jmap-blobext-05 3.3 `Blob/set` */
  protected createBlobs(args: Record<string, any>): Record<string, any> {
    let response: Record<string, any> = { accountId: kAccountID, oldState: null, newState: null };
    for (let [creationID, create] of Object.entries(args.create ?? {}) as [string, Record<string, any>][]) {
      let parts: Uint8Array[] = [];
      let error: string | null = null;
      if (create.data.length > this.blobCapability.maxDataSources) {
        error = "tooLarge";
      }
      for (let source of create.data) {
        if (source["data:asText"] != null) {
          parts.push(new TextEncoder().encode(source["data:asText"]));
          this.uploadedBytes += parts[parts.length - 1].length;
        } else if (source["data:asBase64"] != null) {
          parts.push(new Uint8Array(Buffer.from(source["data:asBase64"], "base64")));
          this.uploadedBytes += parts[parts.length - 1].length;
        } else {
          let blob = this.blobs.get(source.blobId?.startsWith("#") ? this.createdBlobIDs.get(source.blobId.substring(1)) : source.blobId);
          let offset = source.offset ?? 0;
          let length = source.length ?? (blob?.length ?? 0) - offset;
          if (!blob) {
            error = "blobNotFound";
          } else if (offset + length > blob.length) {
            error = "invalidProperties"; // RFC 9404: The range must be in the blob
          } else {
            parts.push(blob.subarray(offset, offset + length));
          }
        }
      }
      let size = parts.reduce((sum, part) => sum + part.length, 0);
      if (this.blobCapability.maxSizeBlobSet != null && size > this.blobCapability.maxSizeBlobSet) {
        error = "tooLarge";
      }
      if (error) {
        (response.notCreated ??= {})[creationID] = { type: error, properties: ["data"] };
        continue;
      }
      let bytes = new Uint8Array(size);
      let position = 0;
      for (let part of parts) {
        bytes.set(part, position);
        position += part.length;
      }
      let id = this.addBlob(bytes);
      this.createdBlobIDs.set(creationID, id);
      (response.created ??= {})[creationID] = { id, type: create.type ?? null, size };
    }
    return response;
  }

  protected set(args: Record<string, any>): Record<string, any> {
    this.beforeSet?.();
    if (args.ifInState && args.ifInState != "s" + this.state) {
      throw new Error("stateMismatch");
    }
    if (args.ifUnchangedBy) {
      if (!this.conditional) {
        throw new Error("The client sent ifUnchangedBy to a server without draft-ietf-jmap-conditional");
      }
      for (let [id, patch] of Object.entries(args.ifUnchangedBy)) {
        let node = this.nodes.get(id);
        if (!node || Object.entries(patch).some(([key, value]) => (node as any)[key] != value)) {
          throw new Error("stateMismatch");
        }
      }
    }
    let oldState = "s" + this.state;
    let response: Record<string, any> = { accountId: kAccountID, oldState };
    for (let [creationID, json] of Object.entries(args.create ?? {})) {
      let properties = this.fromWire(json);
      let name = properties.name;
      if (this.find(name, properties.parentId ?? null)) {
        if (args.onExists != "rename") {
          (response.notCreated ??= {})[creationID] = { type: "alreadyExists", existingId: this.find(name, properties.parentId ?? null).id };
          continue;
        }
        let dot = name.lastIndexOf(".");
        for (let i = 2; this.find(name, properties.parentId ?? null); i++) {
          name = dot > 0 ? `${properties.name.substring(0, dot)} (${i})${properties.name.substring(dot)}` : `${properties.name} (${i})`;
        }
      }
      let id = this.create({ ...properties, name } as any);
      (response.created ??= {})[creationID] = name == properties.name ? { id } : { id, name };
    }
    for (let [id, json] of Object.entries(args.update ?? {})) {
      if (!this.nodes.has(id)) {
        (response.notUpdated ??= {})[id] = { type: "notFound" };
        continue;
      }
      let patch = this.fromWire(json);
      for (let [path, value] of Object.entries(patch).filter(([path]) => path.includes("/"))) { // RFC 8620 patch, one level
        let [property, key, ...rest] = path.split("/");
        if (rest.length) {
          throw new Error("invalidPatch: " + path);
        }
        let map = { ...(this.nodes.get(id) as any)[property] };
        if (value == null) {
          delete map[key];
        } else {
          map[key] = value;
        }
        delete (patch as any)[path];
        (patch as any)[property] = map;
      }
      let node = { ...this.nodes.get(id), ...patch };
      let existing = this.find(node.name, node.parentId);
      if (existing && existing.id != id) {
        (response.notUpdated ??= {})[id] = { type: "alreadyExists", existingId: existing.id };
        continue;
      }
      if (patch.blobId) {
        patch.size = this.blobs.get(patch.blobId).length;
      }
      this.update(id, patch);
      (response.updated ??= {})[id] = null;
    }
    for (let id of args.destroy ?? []) {
      if (!this.nodes.has(id)) {
        (response.notDestroyed ??= {})[id] = { type: "notFound" };
        continue;
      }
      if (!args.onDestroyRemoveChildren && [...this.nodes.values()].some(node => node.parentId == id)) {
        (response.notDestroyed ??= {})[id] = { type: "nodeHasChildren" };
        continue;
      }
      this.destroy(id);
      (response.destroyed ??= []).push(id);
    }
    response.newState = "s" + this.state;
    return response;
  }
}
