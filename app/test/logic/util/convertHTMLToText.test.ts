// @vitest-environment happy-dom
import "../../frontend/Util/happyDOMForDOMPurify";
import { convertHTMLToText, convertTextToHTML } from "../../../logic/util/convertHTML";
import { FormatFlowedWriter } from "../../../logic/util/convert/FormatFlowedWriter";
import { expect, test } from "vitest";

test("Plaintext has the conventions of plaintext emails", () => {
  let text = convertHTMLToText([
    "<h2>Plan</h2>",
    "<p>Some <strong>bold</strong>, <em>italic</em>, <u>underlined</u> and <s>struck</s> text, and <code>code</code>.</p>",
    "<p>See <a href=\"https://example.com/plan\">the <strong><em>plan</em></strong></a>, <a href=\"https://example.com/\">https://example.com/</a> and <a href=\"mailto:fred@example.com\">fred@example.com</a>.</p>",
    "<ul><li>One</li><li>Two</li></ul><ol start=\"3\"><li>Three</li></ol>",
    "<p>Fred wrote:</p><blockquote type=\"cite\"><p>Hi</p><blockquote type=\"cite\"><p>Hello</p></blockquote></blockquote>",
    "<p>1. *Not* Markdown_escaped [x]</p>",
    "<footer class=\"signature\"><p>Fred Miller</p><p>Example Inc.</p></footer>",
  ].join(""));
  expect(text).toContain("## Plan");
  expect(text).toContain("Some *bold*, /italic/, _underlined_ and ~~struck~~ text, and `code`.");
  expect(text).toContain("See the plan <https://example.com/plan>, https://example.com/ and fred@example.com.");
  expect(text).toContain("* One\n* Two\n\n3. Three");
  expect(text).toContain("Fred wrote:\n\n> Hi\n>\n>> Hello");
  expect(text).toContain("1. *Not* Markdown_escaped [x]");
  expect(text).toMatch(/\n\n-- \nFred Miller\nExample Inc\.$/);
});

test("Plaintext of an HTML mail from elsewhere", () => {
  let text = convertHTMLToText(`<html><head><title>News</title><style>p { color: red; }</style></head>
    <body><style>.x {}</style><script>alert(1)</script>
      <table><tr><td>
        <p>Hello
           World</p>
        <img src="https://example.com/logo.png" alt="Logo">
      </td></tr><tr><td><div>Second&nbsp;row</div></td></tr></table>
      Line<br>break
    </body></html>`);
  expect(text).toBe("Hello World\n\nSecond row\n\nLine\nbreak");
});

const kLong = "This sentence is long enough that a plaintext email has to wrap it, because format=flowed wants at most 78 characters per line.";

test("Plaintext has a line per paragraph, like the plaintext of the mails that we receive", () => {
  expect(convertHTMLToText(`<p>${kLong}</p><p>Second</p>`)).toBe(kLong + "\n\nSecond");
});

test("Plaintext of other apps keeps its lines, also those with a space at the end", () => {
  let doc = new DOMParser().parseFromString(convertTextToHTML("Hello \nall\n\n> Hi \n> there"), "text/html");
  expect(doc.querySelector("p").innerHTML).toMatch(/^Hello\s*<br>\s*all$/);
  expect(doc.querySelector("blockquote").innerHTML).toMatch(/Hi\s*<br>\s*there/);
});

test("format=flowed wraps long lines, with a space at the end", () => {
  let html = `<p>${kLong}</p><blockquote><p>${kLong}</p><blockquote><p>${kLong}</p></blockquote></blockquote>` +
    `<p>From here on</p><p>${"x".repeat(100)} end</p>`;
  let text = FormatFlowedWriter.write(convertHTMLToText(html));
  let lines = text.split("\n");
  for (let line of lines) {
    expect(line.length <= 78 || line.startsWith("x")).toBe(true);
  }
  // A reader joins the lines that end with a space with the next line of the same quote level
  expect(lines.slice(0, lines.indexOf("")).join("")).toBe(kLong);
  expect(lines.filter(line => line.startsWith("> ")).map(line => line.substring(2)).join("")).toBe(kLong);
  expect(lines.filter(line => line.startsWith(">> ")).map(line => line.substring(3)).join("")).toBe(kLong);
  expect(text).toContain("\n From here on\n");
  expect(text).toContain("\n" + "x".repeat(100) + " \nend");
});

test("format=flowed: Only wrapped lines end with a space, also in the text of other apps", () => {
  expect(FormatFlowedWriter.write("Hi \r\n-- \rFred \nMiller")).toBe("Hi\n-- \nFred\nMiller");
});

test("format=flowed: `> > text` is the text `> text` in a quote, as RFC 3676 4.5 says", () => {
  let lines = FormatFlowedWriter.write(`> > ${kLong}`).split("\n");
  expect(lines.length).toBeGreaterThan(1);
  expect(lines.every(line => line.startsWith("> "))).toBe(true);
  expect(lines.map(line => line.substring(2)).join("")).toBe("> " + kLong);
});

test("format=flowed: A paragraph that starts with `>` is space-stuffed, so it's no quote, also in a quote or the signature", () => {
  let html = "<p>&gt; Not a quote</p><p>Line<br>&gt; not a quote</p><ul><li>&gt; Item</li></ul>" +
    "<blockquote><p>&gt; First in a quote</p><p>A quote</p><p>&gt; In a quote</p><blockquote><p>A quote in a quote</p></blockquote></blockquote>" +
    "<footer class=\"signature\"><p>&gt; Fred</p></footer>";
  let lines = FormatFlowedWriter.write(convertHTMLToText(html)).split("\n");
  expect(lines).toContain(" > Not a quote");
  expect(lines).toContain(" > not a quote");
  expect(lines).toContain("* > Item");
  expect(lines).toContain(">  > First in a quote");
  expect(lines).toContain("> A quote");
  expect(lines).toContain(">  > In a quote");
  expect(lines).toContain(">> A quote in a quote");
  expect(lines).toContain(" > Fred");
});

test("format=flowed: Lines that start with a space, `>` or `From ` are space-stuffed, and quoted lines keep their text", () => {
  let text = `  Indented\nFrom here\n${"x".repeat(70)} >${"y".repeat(10)}\n> A quote\n>> > In a quote\n>  > Space in a quote`;
  let lines = FormatFlowedWriter.write(text).split("\n");
  expect(lines).toContain("   Indented");
  expect(lines).toContain(" From here");
  expect(lines).toContain(" >" + "y".repeat(10));
  expect(lines).toContain("> A quote");
  expect(lines).toContain(">> > In a quote");
  expect(lines).toContain(">  > Space in a quote");
});

test("format=flowed: Very deep quotes stay one line", () => {
  let line = ">".repeat(1000) + " " + "word ".repeat(1000).trim();
  expect(FormatFlowedWriter.write(line)).toBe(line);
});

test("Plaintext: The URL of a link can't add lines, and texts with `$` stay as they are", () => {
  let text = convertHTMLToText(`<p><a href="https://a.example/&#10;&#10;-- &#10;Fake">Pay $' now $$</a> and <a href="https://a.example/$&amp;">x</a></p>`);
  expect(text).toBe("Pay $' now $$ <https://a.example/--%20Fake> and x <https://a.example/$&>");
});

test("Plaintext has no control characters", () => {
  expect(convertHTMLToText("<pre>a&#27;[31mb&#11;c&#13;d</pre>")).toBe("```\na[31mbc\nd\n```");
});

test("format=flowed: Wrapping makes no line `-- `, which would start a signature", () => {
  expect(FormatFlowedWriter.write("y".repeat(70) + " -- " + "x".repeat(90)).split("\n")).not.toContain("-- ");
});
