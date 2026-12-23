// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { setupTestFolder, newTestEMail } from "../SQL/setup";
import type { Folder } from "../../../../logic/Mail/Folder";
import type { EMail } from "../../../../logic/Mail/EMail";
import { SQLMailStorage } from "../../../../logic/Mail/SQL/SQLMailStorage";
import { getDatabase } from "../../../../logic/Mail/SQL/SQLDatabase";
import { JSONEMail } from "../../../../logic/Mail/JSON/JSONEMail";
import { setContentStorage } from "../../../../logic/Mail/Store/setStorage";
import { importAutoCryptKeys } from "../../../../logic/Mail/Encryption/PGP/AutoCrypt";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { beforeAll, expect, test } from "vitest";
import sql from "../../../../../lib/rs-sqlite";

let folder: Folder;
/** Called when the first attachment file is about to be written */
let onSavingFiles: (() => Promise<void>) | null = null;
/** The files that `openOSApp()` handed to the OS */
let opened: string[] = [];

beforeAll(async () => {
  let tempDir: string;
  ({ folder, tempDir } = await setupTestFolder({
    getFilesDir: async () => tempDir,
    getConfigDir: async () => tempDir,
    path: path,
    fs: {
      ...fsPromises,
      async mkdir(dir: string, options: any) {
        let callback = dir.includes("/files/email/") ? onSavingFiles : null;
        if (callback) {
          onSavingFiles = null;
          await callback();
        }
        await fsPromises.mkdir(dir, options);
      },
    },
    // <copied from="desktop/backend/backend.ts">
    async writeFile(filepath: string, permissions: number, contents: Uint8Array): Promise<void> {
      await fsPromises.rm(filepath, { force: true });
      await fsPromises.writeFile(filepath, contents, { mode: permissions });
    },
    // </copied>
    readFile: async (filepath: string) => await fsPromises.readFile(filepath),
    openFileInNativeApp: async (filepath: string) => { opened.push(filepath); },
  }));
  folder.account.storage = new SQLMailStorage();
  setContentStorage(folder.account);
  await JSONEMail.init();
});

/** The content of each attachment is "photo 0", "photo 1" etc. The mail has no text, only the photos. */
function photosMIME(msgID: string, filenames: string[]): Uint8Array {
  return new TextEncoder().encode([
    `Message-ID: <${msgID}>`,
    "From: Alice <alice@example.com>",
    "To: User <user@example.com>",
    "Subject: Test",
    `Content-Type: multipart/mixed; boundary="part"`,
    "",
    ...filenames.flatMap((filename, i) => [
      "--part",
      `Content-Type: image/jpeg; name="${filename}"`,
      `Content-Disposition: attachment; filename="${filename}"`,
      "Content-Transfer-Encoding: base64",
      `Content-ID: <f_${i}>`,
      "",
      btoa("photo " + i),
    ]),
    "--part--",
    ""].join("\r\n"));
}

async function download(msgID: string, filenames: string[]): Promise<EMail> {
  let email = newTestEMail(folder, msgID);
  await email.saveMetadataLocally(); // as the listing does
  email.mime = photosMIME(msgID, filenames);
  await email.parseMIME();
  await email.saveCompleteMessage();
  return email;
}

async function readAfterRestart(email: EMail): Promise<EMail> {
  let read = folder.newEMail();
  read.dbID = email.dbID;
  await read.storage.readMessage(read);
  return read;
}

/** Each attachment has a file, with the contents of that attachment */
async function expectFiles(email: EMail, count: number) {
  expect(email.attachments.length).toBe(count);
  for (let attachment of email.attachments) {
    expect(attachment.filepathLocal, attachment.filename).toBeTruthy();
    expect(await fsPromises.readFile(attachment.filepathLocal, "utf8")).toBe("photo " + attachment.contentID.replace(/\D/g, ""));
  }
}

test.each([
  ["different names", ["1.jpg", "2.jpg", "3.jpg"]],
  ["the same name", ["image.jpg", "image.jpg", "image.jpg"]],
  ["the same name, and a name like our numbering", ["image.jpg", "image.jpg", "image-2.jpg"]],
  ["the same name without extension", ["image", "image", "image"]],
])("Attachments with %s keep their files after a restart and a reply", async (description, filenames) => {
  let email = await download(description.replaceAll(" ", "-") + "@example.com", filenames);
  await expectFiles(email, 3);

  let read = await readAfterRestart(email);
  await expectFiles(read, 3);

  await importAutoCryptKeys(read); // `ComposeActions` does that for the original, when replying. Loads and parses the MIME
  await expectFiles(read, 3);
  await expectFiles(await readAfterRestart(email), 3);
});

test("Attachments get their files, when the mail list reads the mail from the database during the download", async () => {
  let email = newTestEMail(folder, "race@example.com");
  onSavingFiles = async () => await email.storage.readMessage(email);
  await email.saveMetadataLocally();
  email.mime = photosMIME("race@example.com", ["1.jpg", "2.jpg"]);
  await email.parseMIME();
  await email.saveCompleteMessage();

  expect(onSavingFiles).toBeNull(); // was called
  await expectFiles(email, 2);
  await expectFiles(await readAfterRestart(email), 2);
});

test("Clicking an attachment whose file was never saved, saves and opens it", async () => {
  let email = await download("never-saved@example.com", ["1.jpg", "2.jpg"]);
  await (await getDatabase()).run(sql`
    UPDATE emailAttachment SET filepathLocal = NULL WHERE emailID = ${email.dbID}`);

  let read = await readAfterRestart(email);
  let attachment = read.attachments.first;
  expect(attachment.filepathLocal).toBeFalsy();
  // as `AttachmentUI.svelte` does
  await attachment.load();
  await attachment.openOSApp();

  await expectFiles(read, 2);
  expect(opened).toEqual([attachment.filepathLocal]);
  await expectFiles(await readAfterRestart(email), 2);
});

test("Attachments with the same name, which were saved over each other, get their own files again", async () => {
  let email = await download("saved-over@example.com", ["image.jpg", "image.jpg", "image.jpg"]);
  let db = await getDatabase();
  let relativePath = email.attachments.get(1).filepathLocal.replace(JSONEMail.filesDir + "/", "");
  await db.run(sql`DELETE FROM emailAttachment WHERE emailID = ${email.dbID} AND filename <> 'image.jpg'`);
  await db.run(sql`UPDATE emailAttachment SET filepathLocal = ${relativePath} WHERE emailID = ${email.dbID}`);

  let read = await readAfterRestart(email);
  expect(read.attachments.length).toBe(1);
  await read.loadMIME();

  await expectFiles(read, 3);
  await expectFiles(await readAfterRestart(email), 3);
});
