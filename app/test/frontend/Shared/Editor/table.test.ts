// @vitest-environment happy-dom
import "../../Util/happyDOMForDOMPurify";
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import HTMLEditor from "../../../../frontend/Shared/Editor/HTMLEditor.svelte";
import type { Editor } from "@tiptap/core";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, expect, test } from "vitest";

beforeAll(() => {
  appGlobal.remoteApp = {} as any;
});

let component: Record<string, any> | null = null;
/** What the editor gives out to `bind:html` */
let outputHTML = "";

afterEach(() => {
  if (component) {
    unmount(component);
    component = null;
  }
  document.body.innerHTML = "";
});

function showEditor(html = "<p></p>"): Editor {
  let target = document.createElement("div");
  document.body.append(target);
  component = mount(HTMLEditor, { target, props: { html }, events: { change: (event: CustomEvent<string>) => outputHTML = event.detail } });
  flushSync();
  return (document.querySelector(".ProseMirror") as any).editor; // set by TipTap
}

/** Like the user pasting with Ctrl+V */
function paste(editor: Editor, clipboard: Record<string, string>) {
  let clipboardData = new DataTransfer();
  for (let [type, data] of Object.entries(clipboard)) {
    clipboardData.setData(type, data);
  }
  editor.view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
}

/** The table in the HTML that we save and send */
function getTable(editor: Editor): HTMLTableElement {
  return new DOMParser().parseFromString(editor.getHTML(), "text/html").querySelector("table");
}

test("A pasted HTML table becomes a table", () => {
  let editor = showEditor();
  paste(editor, {
    "text/html": `<table style="border: 3px dotted red"><tr><th>Name</th><th>Age</th></tr><tr><td>Anna</td><td style="color: red">42</td></tr></table>`,
    "text/plain": "Name\tAge\nAnna\t42",
  });

  let table = getTable(editor);
  expect(table.querySelectorAll("tr").length).toBe(2);
  expect(table.querySelectorAll("th").length).toBe(2);
  expect(table.querySelectorAll("td")[0].textContent).toBe("Anna");
  expect(table.querySelectorAll("td")[1].textContent).toBe("42");
});

test("A table in the loaded mail stays a table", () => {
  let editor = showEditor(`<blockquote><table><tr><td>Logo</td><td>Signature</td></tr></table></blockquote>`);

  expect(getTable(editor).querySelectorAll("td").length).toBe(2);
});

test("Add table", () => {
  let editor = showEditor();
  editor.commands.insertTable();

  expect(getTable(editor).querySelectorAll("tr").length).toBe(3);
});

test("A table cell has no margin above its first and below its last paragraph", () => {
  let editor = showEditor();
  editor.commands.insertTable();
  editor.commands.insertContent("<p>Anna</p><p>Bob</p>");

  let doc = new DOMParser().parseFromString(outputHTML, "text/html");
  let paragraphs = doc.querySelector("th").querySelectorAll("p");
  expect(paragraphs[0].style.marginTop).toBe("0px");
  expect(paragraphs[0].style.marginBottom).toBe("");
  expect(paragraphs[1].style.marginTop).toBe("");
  expect(paragraphs[1].style.marginBottom).toBe("0px");
  expect(doc.querySelector("body > p")?.getAttribute("style")).toBe(null);
});

test("Tab goes to the next cell", () => {
  let editor = showEditor(`<table><tr><td><p>A</p></td><td><p>B</p></td></tr></table>`);
  editor.commands.setTextSelection(5); // after "A"

  editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
  editor.commands.insertContent("X");

  let cells = getTable(editor).querySelectorAll("td");
  expect(cells[0].textContent).toBe("A");
  expect(cells[1].textContent).toContain("X");
});
