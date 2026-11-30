import { appGlobal } from "../../../logic/app";
import { saveBlobAsFile, saveFileExtension } from "../../../frontend/Util/util";
import { beforeEach, expect, test } from "vitest";

/** What the user chooses in the save dialog. null = Cancel */
let chosenPath: string | null;
/** The file name that the save dialog proposed */
let proposedName: string;
/** The file types that the save dialog offered */
let proposedFilters: { name: string, extensions: string[] }[];
/** The files that the backend wrote. Path -> content */
let written: Map<string, string>;

beforeEach(() => {
  written = new Map();
  appGlobal.remoteApp = {
    askWhereToSaveFile: async (filename: string, filters: { name: string, extensions: string[] }[]) => {
      proposedName = filename;
      proposedFilters = filters;
      return chosenPath;
    },
    writeFile: async (path: string, permissions: number, contents: Uint8Array) => {
      written.set(path, new TextDecoder().decode(contents));
    },
  } as any;
});

test("Desktop: Saves the file where the user chose", async () => {
  chosenPath = "/home/user/Documents/invoice.pdf";
  await saveBlobAsFile(new File(["attachment content"], "invoice.pdf"));
  expect(proposedName).toBe("invoice.pdf");
  expect(written.get("/home/user/Documents/invoice.pdf")).toBe("attachment content");
});

test("Desktop: Saves nothing when the user cancels", async () => {
  chosenPath = null;
  await saveBlobAsFile(new File(["attachment content"], "invoice.pdf"));
  expect(written.size).toBe(0);
});

test("Desktop: The save dialog keeps the extension when the user enters a name without one", async () => {
  chosenPath = null;
  await saveBlobAsFile(new File(["attachment content"], "Invoice.pdf"));
  // The first file type is selected, and the dialog appends its extension
  expect(proposedFilters[0].extensions).toContain("pdf");
  // The user can still choose another extension
  expect(proposedFilters.some(filter => filter.extensions.includes("*"))).toBe(true);
});

test("The extension that the save dialog keeps", () => {
  expect(saveFileExtension("Invoice.pdf")).toBe("pdf");
  expect(saveFileExtension("November Invoice.PDF")).toBe("PDF");
  expect(saveFileExtension("archive.tar.gz")).toBe("gz");
  expect(saveFileExtension("notes.c++")).toBe("c++");
  // No extension
  expect(saveFileExtension("README")).toBe("");
  expect(saveFileExtension("v1.2 notes")).toBe("");
  expect(saveFileExtension(".bashrc")).toBe("");
  expect(saveFileExtension("Invoice.")).toBe("");
  expect(saveFileExtension(undefined)).toBe("");
  // `showSaveFilePicker()` would throw
  expect(saveFileExtension("photo.jpg;exe")).toBe("");
  expect(saveFileExtension("Rechnung.übersicht")).toBe("");
  expect(saveFileExtension("data.verylongextension")).toBe("");
});
