// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { MatrixAccount } from "../../../../logic/Chat/Matrix/MatrixAccount";
import { MatrixChatMessage } from "../../../../logic/Chat/Matrix/MatrixChatMessage";
import { MatrixPerson } from "../../../../logic/Chat/Matrix/MatrixPerson";
import { MatrixRoom } from "../../../../logic/Chat/Matrix/MatrixRoom";
import { SQLChatMessage } from "../../../../logic/Chat/SQL/SQLChatMessage";
import { SQLChatStorage } from "../../../../logic/Chat/SQL/SQLChatStorage";
import { DummyChatStorage } from "../../../../logic/Chat/SQL/DummyChatStorage";
import { randomBytes, sha256 } from "../../../../logic/Chat/Signal/Crypto/primitives";
import { makeTestChatStorage } from "../../util/chatStorage";
import { MatrixEvent } from "matrix-js-sdk";
import { expect, test, vi } from "vitest";

/** Encrypts a file like the sending Matrix client does.
 * @returns the file message, and the ciphertext that the media server has */
async function encryptedFileMessage(plaintext: Uint8Array): Promise<{ content: any, ciphertext: Uint8Array }> {
  let keyBytes = randomBytes(32);
  let iv = new Uint8Array(16);
  iv.set(randomBytes(8)); // the lower 8 bytes are the counter
  let key = await crypto.subtle.importKey("raw", keyBytes as BufferSource, "AES-CTR", false, ["encrypt"]);
  let ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CTR", counter: iv, length: 64 }, key, plaintext as BufferSource));
  let content = {
    msgtype: "m.file",
    body: "offer.txt",
    file: {
      v: "v2",
      url: "mxc://matrix.example/offer",
      key: { kty: "oct", alg: "A256CTR", ext: true, key_ops: ["encrypt", "decrypt"], k: Buffer.from(keyBytes).toString("base64url") },
      iv: Buffer.from(iv).toString("base64").replaceAll("=", ""),
      hashes: { sha256: Buffer.from(sha256(ciphertext)).toString("base64").replaceAll("=", "") },
    },
  };
  return { content, ciphertext };
}

const kClient = {
  mxcUrlToHttp: (mxcURL: string) => "https://matrix.example/_matrix/client/v1/media/download/" + mxcURL.substring(6),
  getAccessToken: () => "token",
} as any;

/** Receives the file message, and the media server returns `served` */
async function receive(content: any, served: Uint8Array): Promise<MatrixChatMessage> {
  appGlobal.remoteApp = {
    kyCreate: async () => ({
      get: async () => served.slice().buffer,
    }),
  };
  let room = {
    account: {
      storage: new DummyChatStorage(),
      client: kClient,
    },
  } as any;
  let msg = new MatrixChatMessage(room);
  await msg.addMedia(content);
  return msg;
}

test("An encrypted attachment is decrypted", async () => {
  let { content, ciphertext } = await encryptedFileMessage(new TextEncoder().encode("We offer 100 €"));
  let msg = await receive(content, ciphertext);
  expect(await msg.attachments.first.content.text()).toBe("We offer 100 €");
});

test("A changed encrypted attachment is rejected", async () => {
  let { content, ciphertext } = await encryptedFileMessage(new TextEncoder().encode("We offer 100 €"));
  // AES-CTR: Flipping a bit of the ciphertext flips the same bit of the plaintext
  let changed = ciphertext.slice();
  changed[9] ^= "1".charCodeAt(0) ^ "9".charCodeAt(0); // 100 € -> 900 €
  await expect(receive(content, changed)).rejects.toThrow();

  // Without hash
  delete content.file.hashes;
  await expect(receive(content, ciphertext)).rejects.toThrow();
});

test("An image has the size that the sender gave", async () => {
  let { content, ciphertext } = await encryptedFileMessage(new Uint8Array([1, 2, 3]));
  let image = { ...content, msgtype: "m.image", body: "photo.jpg", info: { mimetype: "image/jpeg", w: 1600, h: 1200 } };
  let msg = await receive(image, ciphertext);
  expect(msg.attachments.first.props).toMatchObject({ width: 1600, height: 1200 });
});

test("A video has the duration that the sender gave", async () => {
  let { content, ciphertext } = await encryptedFileMessage(new Uint8Array([1, 2, 3]));
  for (let [ms, seconds] of [[12000, 12], [12500, 13], [300, 1]]) {
    let video = { ...content, msgtype: "m.video", body: "cat.mp4", info: { mimetype: "video/mp4", duration: ms } };
    let msg = await receive(video, ciphertext);
    expect(msg.attachments.first.props).toMatchObject({ duration: seconds });
  }
});

test("Impossible values from the sender are ignored, because they could break our layout", async () => {
  let { content, ciphertext } = await encryptedFileMessage(new Uint8Array([1, 2, 3]));
  for (let value of [0, -1000000000, 1e30, "foo", null, undefined]) {
    let video = { ...content, msgtype: "m.video", body: "cat.mp4", info: { mimetype: "video/mp4", w: value, h: value, duration: value } };
    let msg = await receive(video, ciphertext);
    expect(msg.attachments.first.props).toMatchObject({ width: null, height: null, duration: null });
  }
});

test("The caption of a file is the message text", async () => {
  let { content, ciphertext } = await encryptedFileMessage(new Uint8Array([1]));
  let msg = await receive({
    ...content,
    filename: "offer.txt",
    body: "Is this *price* OK?",
    format: "org.matrix.custom.html",
    formatted_body: "Is this <em>price</em> OK?",
  }, ciphertext);
  expect(msg.attachments.first.filename).toBe("offer.txt");
  expect(msg.text).toBe("Is this *price* OK?");
  expect(msg.html).toContain("<em>price</em>");
});

test("The file name of a file without caption is not shown as message text", async () => {
  let { content, ciphertext } = await encryptedFileMessage(new Uint8Array([1]));
  for (let filename of [undefined, content.body]) {
    let msg = await receive({ ...content, filename }, ciphertext);
    expect(msg.attachments.first.filename).toBe("offer.txt");
    expect(msg.text).toBe("");
  }
});

test("A dangerous file name is cleaned, with and without caption", async () => {
  let { content, ciphertext } = await encryptedFileMessage(new Uint8Array([1]));
  for (let names of [{ filename: "../../evil.sh", body: "Look" }, { body: "../../evil.sh" }]) {
    let msg = await receive({ ...content, ...names }, ciphertext);
    expect(msg.attachments.first.filename).toContain("evil.sh");
    expect(msg.attachments.first.filename).not.toContain("/");
  }
});

/** An encrypted event, as we get it from the server, and its content after decryption */
async function encryptedEvent(id: string, relation: any, content: any): Promise<MatrixEvent> {
  let event = new MatrixEvent({
    type: "m.room.encrypted",
    event_id: id,
    sender: "@alice:matrix.example",
    origin_server_ts: Date.now(),
    content: { algorithm: "m.megolm.v1.aes-sha2", ciphertext: "...", "m.relates_to": relation },
  });
  await event.attemptDecryption({
    decryptEvent: async () => ({ clearEvent: { type: "m.room.message", content } }),
  } as any);
  return event;
}

function newRoom(): MatrixRoom {
  let account = new MatrixAccount();
  account.storage = new DummyChatStorage();
  account.errorCallback = () => undefined; // There's no media server
  let room = new MatrixRoom(account);
  room.contact = account.getPersonUID("@alice:matrix.example", "Alice");
  return room;
}

test("A reply refers to the original message, also after the reply was edited", async () => {
  let photo = { msgtype: "m.image", url: "mxc://matrix.example/photo", filename: "photo.jpg", body: "This one?" };
  let reply = await encryptedEvent("$reply", { "m.in_reply_to": { event_id: "$question" } }, photo);
  let msg = await newRoom().getEvent(reply) as MatrixChatMessage;
  expect(msg.text).toBe("This one?");
  expect(msg.inReplyTo).toBe("$question");

  let newContent = { ...photo, body: "Or this one?" };
  reply.makeReplaced(await encryptedEvent("$edit", { rel_type: "m.replace", event_id: "$reply" }, {
    ...newContent, "m.new_content": newContent,
  }));
  msg = await newRoom().getEvent(reply) as MatrixChatMessage;
  expect(msg.text).toBe("Or this one?");
  expect(msg.inReplyTo).toBe("$question");
});

test("The sender changes and then removes the caption", async () => {
  let room = newRoom();
  let photo = { msgtype: "m.image", url: "mxc://matrix.example/photo" };
  let msg = await room.getEvent(await encryptedEvent("$photo", undefined, { ...photo, filename: "photo.jpg", body: "My hose" })) as MatrixChatMessage;
  room.messages.add(msg);
  async function edit(newContent: any) {
    await room.getEvent(await encryptedEvent("$edit", { rel_type: "m.replace", event_id: "$photo" }, {
      ...newContent, "m.new_content": newContent,
    }));
  }
  await edit({ ...photo, filename: "photo.jpg", body: "My house" });
  expect(msg.text).toBe("My house");
  await edit({ ...photo, body: "photo.jpg" });
  expect(msg.text).toBe("");
});

/** The chat with Alice, as after an app start, with the messages from the DB */
async function startApp(): Promise<MatrixRoom> {
  let account = new MatrixAccount();
  account.storage = new SQLChatStorage();
  account.client = kClient;
  let room = new MatrixRoom(account);
  room.dbID = 1;
  room.contact = new MatrixPerson("@alice:matrix.example", "Alice");
  await SQLChatMessage.readAll(room);
  return room;
}

test("A file that couldn't be downloaded is downloaded after a restart", async () => {
  let disk = await makeTestChatStorage();
  let { content, ciphertext } = await encryptedFileMessage(new TextEncoder().encode("We offer 100 €"));
  let get = vi.fn(async (): Promise<ArrayBufferLike> => { throw new Error("offline"); });
  appGlobal.remoteApp.kyCreate = async () => ({ get });

  let msg = (await startApp()).newMessage();
  msg.id = "$1";
  msg.contact = msg.to.contact;
  msg.sent = msg.received = new Date();
  await expect(msg.addMedia(content)).rejects.toThrow("offline");
  await msg.save();

  let attachment = (await startApp()).messages.first.attachments.first;
  get.mockResolvedValue(ciphertext.map(byte => byte ^ 1).buffer);
  await expect(attachment.getContent()).rejects.toThrow("changed");

  get.mockClear();
  get.mockResolvedValue(ciphertext.slice().buffer);
  let [file] = await Promise.all([attachment.getContent(), attachment.getContent()]);
  expect(get).toHaveBeenCalledOnce();
  expect(await file.text()).toBe("We offer 100 €");
  expect(new TextDecoder().decode(disk.get(attachment.filepathLocal))).toBe("We offer 100 €");

  // From now on, it's on disk
  attachment = (await startApp()).messages.first.attachments.first;
  expect(attachment.downloadInfo).toBeNull();
  expect(await (await attachment.getContent()).text()).toBe("We offer 100 €");
  expect(get).toHaveBeenCalledOnce();
});
