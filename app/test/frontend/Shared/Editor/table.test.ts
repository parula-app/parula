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
  component = mount(HTMLEditor, { target, props: { html } });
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

const kMarkdownTable = "| Name | Age |\n|------|----:|\n| **Anna** | 42 |\n| Bob \\| Rob | 7 |";

test("A pasted HTML table becomes a table with a grid", () => {
  let editor = showEditor();
  paste(editor, {
    "text/html": `<table style="border: 3px dotted red"><tr><th>Name</th><th>Age</th></tr><tr><td>Anna</td><td style="color: red">42</td></tr></table>`,
    "text/plain": "Name\tAge\nAnna\t42",
  });

  let table = getTable(editor);
  expect(table.getAttribute("border")).toBe("1");
  expect(table.querySelectorAll("tr").length).toBe(2);
  expect(table.querySelectorAll("th").length).toBe(2);
  expect(table.querySelectorAll("td")[0].textContent).toBe("Anna");
  expect(table.querySelectorAll("td")[1].textContent).toBe("42");
});

test("A pasted Markdown table becomes a table with a grid", () => {
  let editor = showEditor();
  paste(editor, { "text/plain": kMarkdownTable });

  let table = getTable(editor);
  expect(table.getAttribute("border")).toBe("1");
  expect(table.querySelectorAll("tr").length).toBe(3);
  expect(table.querySelectorAll("th")[1].textContent).toBe("Age");
  expect(table.querySelectorAll("td")[0].textContent).toBe("**Anna**");
  expect(table.querySelectorAll("td")[2].textContent).toBe("Bob | Rob");
  expect(table.querySelectorAll("td")[3].textContent).toBe("7");
});

test("Only the table of a pasted Markdown text becomes a table", () => {
  let editor = showEditor();
  paste(editor, { "text/plain": `# Team\n${kMarkdownTable}\n\n- Carl | Ops` });

  let doc = new DOMParser().parseFromString(editor.getHTML(), "text/html");
  expect(doc.querySelectorAll("table tr").length).toBe(3);
  expect(doc.querySelector("h1, ul")).toBe(null);
  expect(editor.getText()).toContain("# Team");
  expect(editor.getText()).toContain("- Carl | Ops");
});

test("A Markdown table pasted into a code block stays text", () => {
  let editor = showEditor("<pre><code>x</code></pre>");
  editor.commands.setTextSelection(2); // after "x"
  paste(editor, { "text/plain": kMarkdownTable });

  expect(getTable(editor)).toBe(null);
  expect(editor.getText()).toContain("| **Anna** | 42 |");
});

test("Paste as plain text keeps the Markdown table as text", () => {
  let editor = showEditor();
  editor.view.pasteText(kMarkdownTable); // like Ctrl+Shift+V

  expect(getTable(editor)).toBe(null);
  expect(editor.getText()).toContain("| **Anna** | 42 |");
});

test("Pasted text without a table stays text", () => {
  let editor = showEditor();
  paste(editor, { "text/plain": "cat mail.txt | grep **Anna**\n---\nDone" });

  expect(getTable(editor)).toBe(null);
  expect(editor.getText()).toContain("cat mail.txt | grep **Anna**");
});

test("A table in the loaded mail keeps its border", () => {
  let editor = showEditor(`<blockquote><table><tr><td>Logo</td><td>Signature</td></tr></table><table border="1"><tr><td>Data</td></tr></table><table border="x"><tr><td>Bad</td></tr></table></blockquote>`);

  let tables = new DOMParser().parseFromString(editor.getHTML(), "text/html").querySelectorAll("table");
  expect(tables.length).toBe(3);
  expect(tables[0].hasAttribute("border")).toBe(false);
  expect(tables[0].querySelectorAll("td").length).toBe(2);
  expect(tables[1].getAttribute("border")).toBe("1");
  expect(tables[2].hasAttribute("border")).toBe(false);
});

test("An added table has a grid", () => {
  let editor = showEditor();
  editor.commands.insertTable();

  expect(getTable(editor).getAttribute("border")).toBe("1");
});

test("Tab goes to the next cell", () => {
  let editor = showEditor(`<table border="1"><tr><td><p>A</p></td><td><p>B</p></td></tr></table>`);
  editor.commands.setTextSelection(5); // after "A"

  editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
  editor.commands.insertContent("X");

  let cells = getTable(editor).querySelectorAll("td");
  expect(cells[0].textContent).toBe("A");
  expect(cells[1].textContent).toContain("X");
});
