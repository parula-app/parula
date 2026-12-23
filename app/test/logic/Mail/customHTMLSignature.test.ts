// @vitest-environment happy-dom
import "../../frontend/Util/happyDOMForDOMPurify"; // before DOMPurify
import { customHTMLSource, isCustomHTMLSignature, toCustomHTMLSignature } from "../../../logic/Mail/CustomHTMLSignature";
import { sanitizeHTMLForEditor } from "../../../logic/util/convertHTML";
import { MailBody } from "../../../logic/Mail/MailBody";
import { Footer } from "../../../frontend/Shared/Editor/Footer";
import { HTMLSignature } from "../../../frontend/Shared/Editor/HTMLSignature";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, expect, test } from "vitest";

const kSource = '<table><tbody><tr><td style="color: red;"><strong style="font-size: 18px;">Fred</strong></td></tr></tbody></table>';

let editor: Editor;
afterEach(() => editor?.destroy());

function newEditor(html: string): Editor {
  return editor = new Editor({
    element: document.createElement("div"),
    extensions: [StarterKit, Footer, HTMLSignature],
    content: sanitizeHTMLForEditor(html),
  });
}

test("Wraps the HTML source and gives it back", () => {
  let signature = toCustomHTMLSignature(kSource);
  expect(isCustomHTMLSignature(signature)).toBe(true);
  expect(isCustomHTMLSignature("<p>Fred</p>")).toBe(false);
  expect(customHTMLSource(signature)).toContain('style="color: red;"');
});

test("Removes scripts, event handlers, style blocks and remote images", () => {
  let signature = toCustomHTMLSignature('<style>p { color: red }</style><script>alert(1)</script>' +
    '<p onclick="alert(1)">Fred</p><img src="https://example.com/a.png" onerror="alert(1)">');
  expect(signature).toContain("Fred");
  expect(signature).not.toMatch(/script|onclick|onerror|<style|example\.com/);
});

test("A stray closing tag doesn't break out of the wrapper", () => {
  let signature = toCustomHTMLSignature('<p>a</p></div><p style="color: red">b</p>');
  expect(isCustomHTMLSignature(signature)).toBe(true);
});

test("The editor keeps styles only inside an HTML signature", () => {
  let html = sanitizeHTMLForEditor('<p style="color: red">x</p>' + toCustomHTMLSignature(kSource));
  expect(html).toContain("<p>x</p>");
  expect(html).toContain("font-size: 18px");
});

test("The composer keeps the HTML signature as it is", () => {
  let body = new MailBody("<p>Hi</p>");
  body.setOwnSignature(toCustomHTMLSignature(kSource));
  let html = newEditor(body.html).getHTML();
  expect(html).toContain('style="color: red;"');
  expect(html).toContain('style="font-size: 18px;"');
  expect(new MailBody(html).ownSignature?.querySelector("div[data-html-signature] table")).toBeTruthy();
  expect(new MailBody(html).setOwnSignature(toCustomHTMLSignature(kSource))).toBeDefined();
});

test("The editor sanitizes HTML that reaches it without sanitizer", () => {
  let e = newEditor("<p>Hi</p>");
  e.commands.setContent('<div data-html-signature=""><img src="x:y" onerror="alert(1)"><p>Fred</p></div>');
  expect(e.getHTML()).toContain("Fred");
  expect(e.getHTML()).not.toContain("onerror");
});
