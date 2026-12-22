// app first, to resolve the import cycle around Abstract/Account.ts
import "../../../../logic/app";
import { XMPPMedia, isFileURL } from "../../../../logic/Chat/XMPP/XMPPMedia";
import { XMPPAccount } from "../../../../logic/Chat/XMPP/XMPPAccount";
import type { XMPPChat } from "../../../../logic/Chat/XMPP/XMPPChat";
import { XMPPChatMessage } from "../../../../logic/Chat/XMPP/XMPPChatMessage";
import { XMPPPerson } from "../../../../logic/Chat/XMPP/XMPPPerson";
import { DummyChatStorage } from "../../../../logic/Chat/SQL/DummyChatStorage";
import { SQLChatMessage } from "../../../../logic/Chat/SQL/SQLChatMessage";
import { SQLChatStorage } from "../../../../logic/Chat/SQL/SQLChatStorage";
import { makeTestChatStorage } from "../../util/chatStorage";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/** In-memory HTTP store standing in for the upload server */
let files = new Map<string, Uint8Array>();

function fakeAccount(): any {
  return {
    jid: "me@localhost",
    errorCallback: (ex: Error) => { throw ex; },
    client: {
      getUploadService: async () => ({ jid: "upload.localhost" }),
      getUploadSlot: async (_jid: string, req: any) => ({
        upload: { url: `https://files.localhost/${encodeURIComponent(req.name)}`, headers: [] },
        download: `https://files.localhost/${encodeURIComponent(req.name)}`,
      }),
    },
  };
}

beforeEach(() => {
  files.clear();
  vi.stubGlobal("fetch", async (url: string, options?: any) => {
    let key = url.split("#")[0];
    if (options?.method == "PUT") {
      files.set(key, new Uint8Array(options.body));
      return { ok: true } as any;
    }
    let data = files.get(key);
    return { ok: !!data, arrayBuffer: async () => data!.buffer.slice(data!.byteOffset, data!.byteOffset + data!.byteLength) } as any;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const text = (s: string) => new TextEncoder().encode(s);
const str = (b: Uint8Array) => new TextDecoder().decode(b);

describe("XMPP media (XEP-0363 + OMEMO aesgcm)", () => {
  test("a plain file uploads and downloads unchanged", async () => {
    let media = new XMPPMedia(fakeAccount());
    let url = await media.upload("notes.txt", text("hello file"), "text/plain");
    expect(url).toBe("https://files.localhost/notes.txt");
    expect(str(await media.download(url))).toBe("hello file");
  });

  test("an encrypted file round-trips via an aesgcm:// URL", async () => {
    let media = new XMPPMedia(fakeAccount());
    let url = await media.uploadEncrypted("photo.jpg", text("secret photo bytes"), "image/jpeg");
    expect(url.startsWith("aesgcm://files.localhost/photo.jpg#")).toBe(true);
    // fragment = hex(12-byte iv) + hex(32-byte key) = 24 + 64 = 88 hex chars
    expect(url.split("#")[1].length).toBe(88);
    // the stored blob is the ciphertext, not the plaintext
    let stored = files.get("https://files.localhost/photo.jpg")!;
    expect(str(stored)).not.toContain("secret");
    expect(str(await media.download(url))).toBe("secret photo bytes");
  });

  test("isFileURL recognizes shared-file URLs only", () => {
    expect(isFileURL("https://files.localhost/a.jpg")).toBe(true);
    expect(isFileURL("aesgcm://files.localhost/a.jpg#abcd")).toBe(true);
    expect(isFileURL("  https://x/y.png  ")).toBe(true);
    expect(isFileURL("look at https://x/y.png")).toBe(false);
    expect(isFileURL("hello world")).toBe(false);
  });

  test("a shared calendar, contact or key file shows in the chat", () => {
    let account = { storage: { supportsAttachments: true }, media: { download: () => new Promise(() => {}) } };
    let message = new XMPPChatMessage({ account } as any);
    for (let filename of ["meeting.ics", "bob.vcf", "PublicKey.asc"]) {
      message.addMediaFromURL("https://files.localhost/" + filename);
    }
    expect(message.attachments.contents.every(attachment => !attachment.hidden)).toBe(true);
  });

  /** The chat with Alice, as after an app start, with the messages from the DB */
  async function startApp(): Promise<XMPPChat> {
    let account = new XMPPAccount();
    account.storage = new SQLChatStorage();
    account.errorCallback = vi.fn();
    let room = account.newRoom() as XMPPChat;
    room.dbID = 1;
    room.contact = new XMPPPerson("alice@localhost", "Alice");
    await SQLChatMessage.readAll(room);
    return room;
  }

  async function receiveFile(room: XMPPChat, url: string) {
    let message = room.newMessage() as XMPPChatMessage;
    message.id = "1";
    message.contact = room.contact;
    message.sent = message.received = new Date();
    message.addMediaFromURL(url);
    room.messages.add(message);
    await message.save();
  }

  test("a file that couldn't be downloaded is downloaded after a restart", async () => {
    let disk = await makeTestChatStorage();
    let url = await new XMPPMedia(fakeAccount()).uploadEncrypted("report.pdf", text("secret report"), "application/pdf");
    let [[fileURL, ciphertext]] = files;
    files.clear(); // server is down

    let room = await startApp();
    await receiveFile(room, url);
    await vi.waitFor(() => expect(room.account.errorCallback).toHaveBeenCalled());

    files.set(fileURL, ciphertext);
    let download = vi.spyOn(XMPPMedia.prototype, "download");
    let attachment = (await startApp()).messages.first.attachments.first;
    let [content] = await Promise.all([attachment.getContent(), attachment.getContent()]);
    expect(download).toHaveBeenCalledOnce();
    expect(await content.text()).toBe("secret report");
    expect(str(disk.get(attachment.filepathLocal)!)).toBe("secret report");

    // From now on, it's on disk
    attachment = (await startApp()).messages.first.attachments.first;
    expect(attachment.downloadInfo).toBeNull();
    expect(attachment.size).toBe("secret report".length);
    expect(await (await attachment.getContent()).text()).toBe("secret report");
    expect(download).toHaveBeenCalledOnce();
  });

  test("a download continues when the user opens the chat", async () => {
    await makeTestChatStorage();
    let room = await startApp();
    let finishDownload: (data: Uint8Array) => void;
    let download = vi.spyOn(XMPPMedia.prototype, "download")
      .mockReturnValue(new Promise(resolve => finishDownload = resolve));
    await receiveFile(room, "https://files.localhost/notes.txt");
    await SQLChatMessage.readAll(room); // opens the chat

    let loading = room.messages.first.attachments.first.getContent();
    finishDownload!(text("hello file"));
    expect(await (await loading).text()).toBe("hello file");
    expect(download).toHaveBeenCalledOnce();
  });

  test("a file that is gone doesn't stop the other files of the message", async () => {
    let account = { ...fakeAccount(), storage: new DummyChatStorage(), errorCallback: () => undefined };
    account.media = new XMPPMedia(account);
    let message = new XMPPChatMessage({ account } as any);
    message.addMediaFromURL("https://files.localhost/gone.txt");
    message.addMediaFromURL("https://files.localhost/notes.txt");
    let [gone, notes] = message.attachments.contents;
    await vi.waitFor(() => expect(notes.downloadRunOnce.running).toBeNull());

    files.set("https://files.localhost/notes.txt", text("hello file"));
    expect(await (await notes.getContent()).text()).toBe("hello file");
    await expect(gone.getContent()).rejects.toThrow();
  });

  test("a link to a local file is refused, without the link in the error", async () => {
    let account = { ...fakeAccount(), storage: new DummyChatStorage(), errorCallback: vi.fn() };
    account.media = new XMPPMedia(account);
    let download = vi.spyOn(account.media, "download");
    let message = new XMPPChatMessage({ account } as any);
    message.addMediaFromURL("file:///home/me/passwords.txt#key");
    let error = await message.attachments.first.getContent().catch(ex => ex);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).not.toContain("key");
    expect(download).not.toHaveBeenCalled();
  });
});
