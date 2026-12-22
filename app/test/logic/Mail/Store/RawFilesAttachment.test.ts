// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { setupTestFolder, newTestEMail, addTestAttachment } from "../SQL/setup";
import type { Folder } from "../../../../logic/Mail/Folder";
import type { EMail } from "../../../../logic/Mail/EMail";
import type { Attachment } from "../../../../logic/Abstract/Attachment";
import { ImageProps, VideoProps, type FileProps } from "../../../../logic/Abstract/FileProps";
import { SQLEMail } from "../../../../logic/Mail/SQL/SQLEMail";
import { SQLMailStorage } from "../../../../logic/Mail/SQL/SQLMailStorage";
import { getDatabase } from "../../../../logic/Mail/SQL/SQLDatabase";
import { RawFilesAttachment } from "../../../../logic/Mail/Store/RawFilesAttachment";
import { RawFilesEventAttachment } from "../../../../logic/Calendar/Store/RawFilesEventAttachment";
import { CalEvent } from "../../../../logic/Calendar/Event";
import { Participant } from "../../../../logic/Calendar/Participant";
import { InvitationResponse } from "../../../../logic/Calendar/Invitation/InvitationStatus";
import { ChatMessage } from "../../../../logic/Chat/ChatMessage";
import { ChatPersonUID } from "../../../../logic/Chat/ChatPersonUID";
import { DummyChatStorage } from "../../../../logic/Chat/SQL/DummyChatStorage";
import { SQLChatMessage } from "../../../../logic/Chat/SQL/SQLChatMessage";
import { findOrCreatePersonUID } from "../../../../logic/Abstract/PersonUID";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import { sanitize } from "../../../../../lib/util/sanitizeDatatypes";
import sql from "../../../../../lib/rs-sqlite";

let folder: Folder;
let filesDir: string;
const kContent = new Uint8Array([1, 2, 3]);

beforeAll(async () => {
  let tempDir: string;
  ({ folder, tempDir } = await setupTestFolder({
    getFilesDir: () => filesDir = path.join(tempDir, "files"),
    // <copied from="desktop/backend/backend.ts">
    async writeFile(filepath: string, permissions: number, contents: Uint8Array): Promise<void> {
      await fsPromises.rm(filepath, { force: true });
      let fileHandle = await fsPromises.open(filepath, "w", permissions);
      await fileHandle.write(contents);
      await fileHandle.close();
    },
    fs: fsPromises,
    path: { join: path.join },
  }));
  folder.account.storage = new SQLMailStorage();
  folder.account.contentStorage.add(new RawFilesAttachment());
});

async function newSavedEMail(msgID: string): Promise<EMail> {
  let email = newTestEMail(folder, msgID);
  email.text = "Hello";
  addTestAttachment(email, "photo.jpg", "<cid1>", kContent);
  await SQLEMail.save(email);
  return email;
}

test("Attachment file is re-written into the read-only dir when the file path was lost", async () => {
  let storage = new RawFilesAttachment();
  let email = await newSavedEMail("msg1@example.com");
  let attachment = email.attachments.first;
  await storage.save(email);
  let filepath = attachment.filepathLocal;
  expect(filepath).toBeTruthy();
  let dirStat = await fsPromises.stat(path.dirname(filepath));
  expect(dirStat.mode & 0o777).toBe(0o500); // dir was made read-only

  // The old bug: file on disk and dir read-only, but the DB lost the file path
  attachment.filepathLocal = null;
  await storage.save(email);
  expect(attachment.filepathLocal).toBe(filepath);
  let written = await fsPromises.readFile(filepath);
  expect(new Uint8Array(written)).toEqual(kContent);
  dirStat = await fsPromises.stat(path.dirname(filepath));
  expect(dirStat.mode & 0o777).toBe(0o500); // read-only again

  // ... and recorded in the DB, so that it stays fixed
  let row = await (await getDatabase()).get(sql`
    SELECT filepathLocal FROM emailAttachment WHERE emailID = ${email.dbID}`) as any;
  expect(row.filepathLocal).toContain("photo");
});

test("Failure to write an attachment file is reported to the caller", async () => {
  let storage = new RawFilesAttachment();
  let email = await newSavedEMail("msg2@example.com");
  let writeFileOrig = appGlobal.remoteApp.writeFile;
  appGlobal.remoteApp.writeFile = async () => {
    throw new Error("Disk full");
  };
  try {
    // So that `saveCompleteMessage()` does not mark the email as complete
    await expect(storage.save(email)).rejects.toThrow("Disk full");
    expect(email.attachments.first.filepathLocal).toBeFalsy();
  } finally {
    appGlobal.remoteApp.writeFile = writeFileOrig;
  }
});

test("A mail without subject can be deleted", async () => {
  let email = await newSavedEMail("msg3@example.com");
  email.subject = null; // JMAP, IMAP and Graph leave it null
  await new RawFilesAttachment().save(email);

  await email.deleteMessageLocally();
  expect(email.isDeleted).toBe(true);
});

/** The user deletes the mail while its attachments are still being written */
class DeleteWhileSaving extends RawFilesAttachment {
  async saveAttachment(attachment: Attachment) {
    await super.saveAttachment(attachment);
    attachment.message.dbID = null;
  }
}

test("A mail deleted while its attachments are written is not made read-only", async () => {
  let email = await newSavedEMail("msg4@example.com");
  await new DeleteWhileSaving().save(email);
  expect(email.attachments.first.filepathLocal).toBeTruthy();
});

test("Deleting a mail deletes its attachment files", async () => {
  let email = await newSavedEMail("msg5@example.com");
  await new RawFilesAttachment().save(email);
  let dir = path.dirname(email.attachments.first.filepathLocal);
  expect((await fsPromises.readdir(dir)).length).toBe(1);

  await email.deleteMessageLocally();
  await expect(fsPromises.stat(dir)).rejects.toThrow();
});

/** Valid for `sanitize.emailAddress()`. Its first 30 characters name the folder, and `sanitize.filename()` removes the `+`. */
const kDotDotAddress = ".." + "+".repeat(28) + "@example.com";

test("The attachments of a sender whose address could make `..` stay in the folder of email attachments", async () => {
  let email = await newSavedEMail("dotdot@example.com");
  email.from = findOrCreatePersonUID(kDotDotAddress, "Mallory");
  let saved = await new RawFilesAttachment().save(email).then(() => true, () => false);
  let base = path.join(filesDir, "files", "email");
  if (saved) {
    expect(path.resolve(email.attachments.first.filepathLocal).startsWith(base + path.sep)).toBe(true);
  }
  // Nothing next to the folder of email attachments
  expect((await fsPromises.readdir(path.join(filesDir, "files"))).filter(name => !["email", "chat", "calendar", "cloud"].includes(name))).toEqual([]);
});

test("Attachment folders of chats and events stay in their folders, whatever the chat ID or organizer", async () => {
  let base = path.join(filesDir, "files");
  for (let hostile of [kDotDotAddress, "..", "../../../.ssh", "/etc", "..\\..\\x", ". .", "..+@x"]) {
    let message = new ChatMessage(null);
    message.from = new ChatPersonUID("xmpp", hostile);
    message.dbID = 1;
    let event = new CalEvent();
    event.dbID = 1;
    event.title = hostile;
    event.participants.add(new Participant(hostile, "Mallory", InvitationResponse.Organizer));
    for (let [dir, folder] of [
      [await new RawFilesAttachment().getDirPath(message).catch(() => null), "chat"],
      [await new RawFilesEventAttachment().getDirPath(event).catch(() => null), "calendar"],
    ]) {
      if (dir) {
        expect(path.resolve(dir).startsWith(path.join(base, folder) + path.sep), hostile).toBe(true);
      }
    }
  }
  let message = new ChatMessage(null);
  message.from = new ChatPersonUID("xmpp", "alice@example.com");
  message.dbID = 1;
  expect(path.resolve(await new RawFilesAttachment().getDirPath(message)).startsWith(path.join(base, "chat") + path.sep)).toBe(true);
});

test("Attachment folders stay in their folder, also when a sanitizer misses a name", async () => {
  let filename = vi.spyOn(sanitize, "filename").mockImplementation(name => name); // lets everything through
  try {
    let email = newTestEMail(folder, "missed@example.com");
    email.dbID = 1;
    email.from = findOrCreatePersonUID("../../../../.ssh", "Mallory");
    let message = new ChatMessage(null);
    message.from = new ChatPersonUID("xmpp", "../../../../.ssh");
    message.dbID = 1;
    let event = new CalEvent();
    event.dbID = 1;
    event.participants.add(new Participant("../../../../.ssh", "Mallory", InvitationResponse.Organizer));
    await expect(new RawFilesAttachment().getDirPath(email)).rejects.toThrow();
    await expect(new RawFilesAttachment().getDirPath(message)).rejects.toThrow();
    await expect(new RawFilesEventAttachment().getDirPath(event)).rejects.toThrow();
  } finally {
    filename.mockRestore();
  }
});

/** Loads images like the browser, which doesn't exist in node.js */
class FakeImage {
  static canDecode = true;
  naturalWidth = 0;
  naturalHeight = 0;
  onload: () => void;
  onerror: (ex: any) => void;
  set src(url: string) {
    setTimeout(() => {
      if (FakeImage.canDecode) {
        this.naturalWidth = 1600;
        this.naturalHeight = 1200;
        this.onload();
      } else {
        this.onerror(new Event("error"));
      }
    }, 0);
  }
}

/** Saves the file of an image in a chat message, whose size the sender didn't give.
 * @returns what we save in the DB about the attachment */
async function saveChatImage(canDecode: boolean, props: FileProps | null, mimeType = "image/jpeg"): Promise<any> {
  let savedJSON: any;
  let save = vi.spyOn(SQLChatMessage, "saveAttachmentFilename")
    .mockImplementation(async (msg, attachment) => { savedJSON = attachment.toExtraJSON(); });
  FakeImage.canDecode = canDecode;
  vi.stubGlobal("Image", FakeImage);
  try {
    let message = new ChatMessage({ account: { storage: new DummyChatStorage() } } as any);
    message.from = new ChatPersonUID("xmpp", "alice@example.com");
    message.dbID = 2;
    let attachment = message.newAttachment();
    attachment.filename = "photo.jpg";
    attachment.mimeType = mimeType;
    attachment.content = new File([kContent as BlobPart], "photo.jpg", { type: mimeType });
    attachment.props = props;
    message.attachments.add(attachment);
    await new RawFilesAttachment().saveAttachment(attachment);
    expect(attachment.filepathLocal).toBeTruthy();
    return savedJSON;
  } finally {
    vi.unstubAllGlobals();
    save.mockRestore();
  }
}

test("An image in a chat gets its size from the file, if the sender didn't give it", async () => {
  let json = await saveChatImage(true, Object.assign(new ImageProps(), { thumbnail: "/9j/4AAQSkZJRg==" }));
  expect(json.props).toMatchObject({ width: 1600, height: 1200, thumbnail: "/9j/4AAQSkZJRg==" });
});

test("An image in a chat gets its size from the file, if the sender gave no properties at all", async () => {
  let json = await saveChatImage(true, null);
  expect(json.props).toMatchObject({ width: 1600, height: 1200 });
});

test("An image in a chat keeps the size that the sender gave", async () => {
  let json = await saveChatImage(true, Object.assign(new ImageProps(), { width: 800, height: 600 }));
  expect(json.props).toMatchObject({ width: 800, height: 600 });
});

test("A video in a chat is not opened as image", async () => {
  let json = await saveChatImage(true, Object.assign(new VideoProps(), { duration: 5 }), "video/mp4");
  expect(json.props.duration).toBe(5);
  expect(json.props.width).toBeUndefined();
});

test("An image in a chat that cannot be decoded is saved nonetheless", async () => {
  let json = await saveChatImage(false, Object.assign(new ImageProps(), { thumbnail: "/9j/4AAQSkZJRg==" }));
  expect(json.props.thumbnail).toBe("/9j/4AAQSkZJRg==");
  expect(json.props.width).toBeUndefined();
});
