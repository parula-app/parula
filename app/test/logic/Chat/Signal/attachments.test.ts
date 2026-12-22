// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { SignalAccount } from "../../../../logic/Chat/Signal/SignalAccount";
import { Signal1to1ChatRoom } from "../../../../logic/Chat/Signal/Signal1to1ChatRoom";
import type { SignalChatRoom } from "../../../../logic/Chat/Signal/SignalChatRoom";
import type { SignalChatMessage } from "../../../../logic/Chat/Signal/SignalChatMessage";
import type { SignalContact } from "../../../../logic/Chat/Signal/SignalContact";
import { ServiceId } from "../../../../logic/Chat/Signal/ServiceId";
import { MessageBackupImport } from "../../../../logic/Chat/Signal/Connection/MessageBackupImport";
import { encryptAttachment, newAttachmentKey } from "../../../../logic/Chat/Signal/Encryption/AttachmentCipher";
import { concatBytes, randomBytes } from "../../../../logic/Chat/Signal/Crypto/primitives";
import { encode } from "../../../../logic/Chat/Signal/Proto/codec";
import { BackupInfo, Frame } from "../../../../logic/Chat/Signal/Proto/backup";
import type { AttachmentPointer, Content } from "../../../../logic/Chat/Signal/Proto/signalService";
import { SQLChatStorage } from "../../../../logic/Chat/SQL/SQLChatStorage";
import { makeTestDatabase } from "../../../../logic/Chat/SQL/SQLDatabase";
import { SQLAccount } from "../../../../logic/Mail/SQL/Account/SQLAccount";
import { InProcessSQLiteDatabase } from "../../util/inProcessSQLite";
import fsPromises from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const kAlice = ServiceId.aci(randomBytes(16));

/** Receives messages that are already decrypted */
class TestSignalAccount extends SignalAccount {
  async receive(content: Content, sender: ServiceId) {
    this.decryptEnvelope = async () => ({ content, sender, deviceID: 1 });
    await this.handleEnvelope({});
  }
}

let tempDir: string;
let account: TestSignalAccount;
/** Encrypted files on the CDN: cdnKey -> contents */
let cdn = new Map<string, Uint8Array>();
/** The CDN answers only after this */
let cdnReady: Promise<void>;

beforeAll(async () => {
  tempDir = mkdtempSync(path.join(tmpdir(), "signal-attachments-test-"));
  appGlobal.remoteApp = {
    getSQLiteDatabase: (filename: string) => new InProcessSQLiteDatabase(path.join(tempDir, filename)),
    getFilesDir: () => tempDir,
    writeFile: async (filepath: string, permissions: number, contents: Uint8Array) =>
      await fsPromises.writeFile(filepath, contents, { mode: permissions }),
    readFile: async (filepath: string) => new Uint8Array(await fsPromises.readFile(filepath)),
    fs: fsPromises,
    path: { join: path.join },
  };
  await makeTestDatabase();
  SQLAccount.save = async () => undefined; // accounts DB is not part of this test
});

beforeEach(async () => {
  account = new TestSignalAccount();
  account.storage = new SQLChatStorage();
  account.aci = ServiceId.aci(randomBytes(16));
  await account.save();
  cdnReady = Promise.resolve();
  vi.stubGlobal("fetch", async (url: string) => {
    await cdnReady;
    return new Response(cdn.get(url.split("/").pop()!) as BodyInit);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The sender uploads a file to the CDN */
async function upload(text: string, fileName?: string, contentType = "image/jpeg"): Promise<AttachmentPointer> {
  let key = newAttachmentKey();
  let { data, digest, size } = await encryptAttachment(key, new TextEncoder().encode(text));
  let cdnKey = "file" + cdn.size;
  cdn.set(cdnKey, data);
  return { cdnKey, cdnNumber: 3, key, digest, size, contentType, fileName };
}

function messageIn(room: SignalChatRoom): SignalChatMessage {
  return room.messages.first as any as SignalChatMessage;
}

/** Reads the chat from the DB, like after a restart */
async function messageAfterRestart(): Promise<SignalChatMessage> {
  let room = await account.getOrCreateRoom(kAlice);
  let restarted = new Signal1to1ChatRoom(account);
  restarted.dbID = room.dbID;
  restarted.contact = room.contact as SignalContact;
  await restarted.listMessages();
  return messageIn(restarted);
}

/** Reads the chat from the DB, like after a restart, once its files are saved
 * @returns the texts in the files */
async function filesAfterRestart(): Promise<string[]> {
  let attachments = await vi.waitFor(async () => {
    let { attachments } = await messageAfterRestart();
    expect(attachments.hasItems && attachments.contents.every(a => a.filepathLocal)).toBe(true);
    return attachments;
  });
  let texts: string[] = [];
  for (let attachment of attachments) {
    await attachment.read();
    texts.push(await attachment.content.text());
  }
  return texts;
}

test("A received picture is shown as downloading, and is still there after a restart", async () => {
  let finishDownload!: () => void;
  cdnReady = new Promise(resolve => finishDownload = resolve);
  let picture = await upload("sunset"); // Signal sends most pictures without a file name
  await account.receive({ dataMessage: { timestamp: 1, attachments: [picture] } }, kAlice);
  let attachment = messageIn(await account.getOrCreateRoom(kAlice)).attachments.first;
  expect(attachment.ext).toMatch(/^jpe?g$/);
  expect(attachment.content).toBeFalsy();

  finishDownload();
  expect(await filesAfterRestart()).toEqual(["sunset"]);
});

test("A picture that the user sent from the phone is still there after a restart", async () => {
  let message = { timestamp: 1, attachments: [await upload("my cat")] };
  await account.receive({ syncMessage: { sent: { destinationServiceId: kAlice.toString(), timestamp: 1, message } } }, account.aci!);
  expect(messageIn(await account.getOrCreateRoom(kAlice)).outgoing).toBe(true);
  expect(await filesAfterRestart()).toEqual(["my cat"]);
});

test("A picture is shown when the user opens the chat during the download", async () => {
  let finishDownload!: () => void;
  cdnReady = new Promise(resolve => finishDownload = resolve);
  await account.receive({ dataMessage: { timestamp: 1, attachments: [await upload("sunset")] } }, kAlice);
  let room = await account.getOrCreateRoom(kAlice);
  await room.listMessages();

  finishDownload();
  await vi.waitFor(() => expect(messageIn(room).attachments.first.content).toBeTruthy());
});

test("The zeros that the sender added to hide the size are not part of the file", async () => {
  let padded = await upload("contract" + "\0".repeat(500), "contract.txt", "text/plain");
  await account.receive({ dataMessage: { timestamp: 1, attachments: [{ ...padded, size: "contract".length }] } }, kAlice);
  expect(await filesAfterRestart()).toEqual(["contract"]);
});

test("A file that couldn't be downloaded is downloaded after a restart", async () => {
  let padded = await upload("contract" + "\0".repeat(500), "contract.txt", "text/plain");
  let encrypted = cdn.get(padded.cdnKey!)!;
  cdn.set(padded.cdnKey!, encrypted.map(byte => byte ^ 1));
  account.errorCallback = vi.fn();
  await account.receive({ dataMessage: { timestamp: 1, attachments: [{ ...padded, size: "contract".length }] } }, kAlice);
  await vi.waitFor(() => expect(account.errorCallback).toHaveBeenCalled());

  let attachment = (await messageAfterRestart()).attachments.first;
  await expect(attachment.getContent()).rejects.toThrow();

  cdn.set(padded.cdnKey!, encrypted);
  let download = vi.spyOn(globalThis, "fetch");
  let [content] = await Promise.all([attachment.getContent(), attachment.getContent()]);
  expect(download).toHaveBeenCalledOnce();
  expect(await content.text()).toBe("contract");
  expect(await filesAfterRestart()).toEqual(["contract"]);
  expect((await messageAfterRestart()).attachments.first.downloadInfo).toBeNull();
});

test("A file that has a number instead of a key on the CDN is downloaded", async () => {
  let { cdnKey, ...file } = await upload("sunset");
  let cdnId = 12345678901234567891n;
  cdn.set(cdnId.toString(), cdn.get(cdnKey!)!);
  await account.receive({ dataMessage: { timestamp: 1, attachments: [{ ...file, cdnId, cdnNumber: 0 }] } }, kAlice);
  expect(await filesAfterRestart()).toEqual(["sunset"]);
});

test("2 files with the same name in one message are both saved", async () => {
  let attachments = [await upload("from the bank", "invoice.pdf"), await upload("from the plumber", "invoice.pdf")];
  await account.receive({ dataMessage: { timestamp: 1, attachments } }, kAlice);
  expect((await filesAfterRestart()).sort()).toEqual(["from the bank", "from the plumber"]);
});

test("The file name from the sender can't leave the folder of the chat files", async () => {
  let attachments: AttachmentPointer[] = [];
  for (let hostile of ["../../evil.sh", "/etc/passwd", "..\\..\\evil.bat", "..", "/"]) {
    attachments.push(await upload(hostile, hostile));
  }
  await account.receive({ dataMessage: { timestamp: 1, attachments } }, kAlice);
  expect(await filesAfterRestart()).toHaveLength(attachments.length);
  let chatFolder = path.join(tempDir, "files", "chat") + path.sep;
  for (let attachment of messageIn(await account.getOrCreateRoom(kAlice)).attachments) {
    expect(path.resolve(attachment.filepathLocal).startsWith(chatFolder)).toBe(true);
    expect(attachment.filename).not.toMatch(/[/\\]/);
  }
});

test("The backup import saves the files that it can download", async () => {
  let { cdnKey, key, digest, size } = await upload("holiday");
  let frames = [
    encode(BackupInfo, { version: 1n }),
    encode(Frame, { recipient: { id: 1, contact: { aci: kAlice.uuid } } }),
    encode(Frame, { chat: { id: 1, recipientId: 1 } }),
    encode(Frame, { chatItem: { chatId: 1, authorId: 1, dateSent: 1n, incoming: { dateReceived: 1n }, standardMessage: { attachments: [
      { pointer: { contentType: "image/jpeg", locatorInfo: { transitCdnKey: cdnKey, transitCdnNumber: 3, key, encryptedDigest: digest, size } } },
      { pointer: { contentType: "image/jpeg", locatorInfo: { key, size } } }, // no longer on the CDN
    ] } } }),
  ];
  // Each frame starts with its length, as varint
  let stream = concatBytes(...frames.flatMap(frame => [Uint8Array.of(frame.length & 0x7f | 0x80, frame.length >> 7), frame]));
  await (new MessageBackupImport(account) as any).importFrames(stream);
  expect(await filesAfterRestart()).toEqual(["holiday"]);
});
