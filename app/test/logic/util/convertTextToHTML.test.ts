// @vitest-environment happy-dom
// before DOMPurify loads
import "../../frontend/Util/happyDOMForDOMPurify";
import { convertTextToHTML } from "../../../logic/util/convertHTML";
import { expect, test } from "vitest";

function parse(plaintext: string): Document {
  return new DOMParser().parseFromString(convertTextToHTML(plaintext), "text/html");
}

test("Text right after a quote is not part of the quote", () => {
  let doc = parse("Fred wrote:\n> Can you come tomorrow?\nYes, I can.");
  let quote = doc.querySelector("blockquote");
  expect(quote.textContent).toContain("Can you come tomorrow?");
  expect(quote.textContent).not.toContain("Yes, I can.");
  expect(doc.body.textContent).toContain("Yes, I can.");
});

test("Text right after a nested quote is not part of the nested quote", () => {
  let doc = parse("> Yes, I can.\n>> Can you come tomorrow?\n> When?\nAt 10.");
  let outer = doc.querySelector("blockquote");
  let inner = outer.querySelector("blockquote");
  expect(inner.textContent).toContain("Can you come tomorrow?");
  expect(inner.textContent).not.toContain("When?");
  expect(outer.textContent).toContain("When?");
  expect(outer.textContent).not.toContain("At 10.");
  expect(doc.body.textContent).toContain("At 10.");
});

test("Quoted lines stay one paragraph", () => {
  let doc = parse("> Can you come\n> tomorrow?\n\nYes.");
  let paragraph = doc.querySelector("blockquote p");
  expect(paragraph.textContent).toContain("Can you come");
  expect(paragraph.textContent).toContain("tomorrow?");
});

test("A table has all its rows", () => {
  let doc = parse("| Name | Age |\n|------|-----|\n| Anna | 42 |\n| Bob | 7 |\n\nBye");
  let rows = doc.querySelectorAll("table tr");
  expect(rows.length).toBe(3);
  expect(rows[2].textContent).toContain("Bob");
  expect(doc.querySelector("table").textContent).not.toContain("Bye");
});

test("A table in a quote ends the quote at the first line without \">\"", () => {
  let doc = parse("> | Name | Age |\n> |------|-----|\n> | Anna | 42 |\nThanks");
  let quote = doc.querySelector("blockquote");
  expect(quote.querySelectorAll("table tr").length).toBe(2);
  expect(quote.textContent).not.toContain("Thanks");
  expect(doc.body.textContent).toContain("Thanks");
});
