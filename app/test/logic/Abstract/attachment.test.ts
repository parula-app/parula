// app first, to resolve the import cycle around Abstract/Account.ts
import "../../../logic/app";
import { Attachment } from "../../../logic/Abstract/Attachment";
import { AudioProps, DocumentProps, ImageProps, VideoProps } from "../../../logic/Abstract/AttachmentProps";
import { UserError } from "../../../logic/util/util";
import { InMemoryFileReader } from "../util/fileReader";
import { beforeAll, expect, test } from "vitest";

const kContent = new Uint8Array([1, 2, 3, 4]);

beforeAll(() => {
  globalThis.FileReader ??= InMemoryFileReader as any;
});

test("Attachment contents as base64", async () => {
  let attachment = newAttachment();
  expect(await attachment.contentAsBase64()).toBe(Buffer.from(kContent).toString("base64"));
});

test("Attachment whose file is gone from disk reports the filename", async () => {
  let attachment = newAttachment();
  attachment.content.arrayBuffer = () => Promise.reject(new Error("File not found"));
  await expect(attachment.contentAsBase64()).rejects.toThrow(UserError);
  await expect(attachment.contentAsBase64()).rejects.toThrow("agenda.pdf");
});

test("Attachment without a name gets the extension of its file type", () => {
  let attachment = new Attachment();
  attachment.fromJSON({ mimeType: "application/vnd.ms-excel" }, 1, null);
  expect(attachment.filename.endsWith(".xls")).toBe(true);
});

test.each([
  ["image/jpeg", ImageProps, { width: 1600, height: 1200, thumbnail: "/9j/4AAQSkZJRg==" }],
  ["video/mp4", VideoProps, { width: 1280, height: 720, thumbnail: "/9j/4AAQSkZJRg==", duration: 12.5, isGIF: true }],
  ["audio/ogg; codecs=opus", AudioProps, { duration: 4.2, isVoiceMessage: true }],
  ["application/pdf", DocumentProps, { pageCount: 3, thumbnail: "/9j/4AAQSkZJRg==" }],
])("The properties of a file of type %s are saved", (mimeType, type, values) => {
  let attachment = new Attachment();
  attachment.mimeType = mimeType;
  attachment.setProps(values);
  let read = new Attachment();
  read.mimeType = mimeType;
  read.fromExtraJSON(JSON.parse(JSON.stringify(attachment.toExtraJSON())));
  expect(read.props).toBeInstanceOf(type);
  expect(read.props).toMatchObject(values);
});

test("Impossible values are ignored, because the sender could break our layout with them", () => {
  let video = new Attachment();
  video.mimeType = "video/mp4";
  let document = newAttachment();
  for (let value of [0, -1000000000, 1e30, NaN, Infinity, "foo", null, undefined]) {
    video.setProps({ width: value, height: value, duration: value });
    expect(video.props).toMatchObject({ width: null, height: null, duration: null });
    document.setProps({ pageCount: value });
    expect(document.props).toMatchObject({ pageCount: null });
  }
});

test("A huge preview is ignored, because it would bloat our DB", () => {
  let attachment = newAttachment();
  attachment.setProps({ pageCount: 3, thumbnail: "A".repeat(10000000) });
  expect(attachment.props).toMatchObject({ pageCount: 3, thumbnail: null });
});

test("Changing the copy of an attachment doesn't change the original", () => {
  let original = newAttachment();
  original.filepathLocal = "/files/agenda.pdf";
  original.setProps({ pageCount: 3 });
  let copy = original.cloneTo({ newAttachment: () => new Attachment() } as any);
  expect(copy.props).toMatchObject({ pageCount: 3 });

  (copy.props as DocumentProps).pageCount = 1;
  copy.filename = "agenda-short.pdf";
  expect(original.props).toMatchObject({ pageCount: 3 });
  expect(original.filename).toBe("agenda.pdf");
  expect(original.filepathLocal).toBe("/files/agenda.pdf");
});

function newAttachment(): Attachment {
  let attachment = new Attachment();
  attachment.filename = "agenda.pdf";
  attachment.mimeType = "application/pdf";
  attachment.content = new File([kContent as BlobPart], "agenda.pdf", { type: "application/pdf" });
  attachment.size = kContent.length;
  return attachment;
}
