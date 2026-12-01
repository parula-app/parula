// @vitest-environment happy-dom
import { convertHTMLToMarkdown, convertHTMLToText, convertMarkdownToHTML } from "../../../logic/util/convertHTML";
import { expect, test } from "vitest";

/** HTML as our editor writes it */
const kEditorHTML = [
  "<p>Some <strong>bold</strong>, <em>italic</em>, <s>struck</s>, <u>underlined</u> and <code>code</code> text.</p>",
  "<p>A <a href=\"https://example.com/a_(b)\">link</a><br>and a second line</p>",
  "<ul><li><p>One</p></li><li><p>Two</p><ol><li><p>Two A</p></li></ol></li></ul>",
  "<blockquote><p>Quoted</p></blockquote>",
  "<pre><code class=\"language-js\">let a = 1;\n```\n</code></pre>",
  "<hr>",
  "<p>Not markdown: *star* _under_ [bracket] &lt;tag&gt; ~~tilde~~ {curly} back\\slash</p>",
  "<p># not a heading</p><p>1. not a list</p><p>- not a list</p><p>&gt; not a quote</p>",
].join("");

test("HTML -> Markdown -> HTML keeps the content", () => {
  let markdown = convertHTMLToMarkdown(kEditorHTML);
  let html = convertMarkdownToHTML(markdown);
  expect(convertHTMLToMarkdown(html)).toEqual(markdown);
  let doc = new DOMParser().parseFromString(html, "text/html");
  expect(doc.querySelector("strong").textContent).toBe("bold");
  expect(doc.querySelector("em").textContent).toBe("italic");
  expect(doc.querySelector("s").textContent).toBe("struck");
  expect(doc.body.textContent).toContain("underlined");
  expect(doc.querySelector("p code").textContent).toBe("code");
  expect(doc.querySelector("a").getAttribute("href")).toBe("https://example.com/a_(b)");
  expect(doc.querySelector("br")).not.toBeNull();
  expect(doc.querySelectorAll("ul > li").length).toBe(2);
  expect(doc.querySelector("ul > li ol > li").textContent).toContain("Two A");
  expect(doc.querySelector("blockquote").textContent).toContain("Quoted");
  expect(doc.querySelector("pre code").textContent).toContain("let a = 1;\n```");
  expect(doc.querySelector("pre code").className).toContain("js");
  expect(doc.querySelector("hr")).not.toBeNull();
  expect(html.replaceAll("\n", " ")).toContain("*star* _under_ [bracket] &lt;tag&gt; ~~tilde~~ {curly} back\\slash");
  expect(doc.querySelectorAll("h1, h2, ol + p, blockquote + p").length).toBe(0);
  expect(doc.body.textContent).toContain("# not a heading");
  expect(doc.body.textContent).toContain("1. not a list");
  expect(doc.body.textContent).toContain("- not a list");
  expect(doc.body.textContent).toContain("> not a quote");
});

test("Markdown of HTML is readable, without HTML", () => {
  let markdown = convertHTMLToMarkdown(kEditorHTML);
  expect(markdown).toContain("**bold**");
  expect(markdown).toContain("* One");
  expect(markdown).toContain("> Quoted");
  expect(markdown).not.toContain("<u>");
  expect(markdown).not.toContain("<p>");
});

test("The width of an image is an attribute", () => {
  let markdown = convertHTMLToMarkdown(`<p><img src="data:image/png;base64,AAAA" alt="Logo" containerstyle="width: 100px; height: auto;"> {width=7}</p>`);
  expect(markdown).toContain("![Logo](data:image/png;base64,AAAA){width=100}");
  expect(markdown).not.toContain("containerstyle");
  let html = convertMarkdownToHTML(markdown);
  let doc = new DOMParser().parseFromString(html, "text/html");
  expect(doc.querySelector("img").getAttribute("width")).toBe("100");
  expect(doc.querySelector("img").getAttribute("src")).toContain("AAAA");
  expect(doc.body.textContent).toContain("{width=7}");
});

test("HTML in Markdown stays text", () => {
  let html = convertMarkdownToHTML(`<script>alert(1)</script>\n\nText <img src="x" onerror="alert(2)"> [link](javascript:alert(3))`);
  let doc = new DOMParser().parseFromString(html, "text/html");
  expect(doc.querySelector("script, img, [onerror]")).toBeNull();
  expect(doc.querySelector("a")).toBeNull();
  expect(doc.body.textContent).toContain("<script>");
});

test("No empty lines from empty paragraphs and trailing line breaks", () => {
  let markdown = convertHTMLToMarkdown("<p></p><p>Text<br></p><p></p>");
  expect(markdown.trim()).toBe("Text");
});

test("No scripts, styles, HTML or unsafe URLs from the HTML in the Markdown or the plaintext", () => {
  let html = `<style>p { color: red; }</style><script>alert(1)</script>
    <p>&lt;img src=x onerror=alert(2)&gt; <a href="javascript:alert(3)">link</a> <a href="https://example.com/">safe</a></p>
    <p><img src="javascript:alert(4)" alt="bad"><img src="https://example.com/logo.png" alt="Logo"></p>
    <iframe src="https://example.com/frame"></iframe><svg><text>vector</text></svg>
    <form><button>formbutton</button></form><x-custom>customtag</x-custom>`;
  let markdown = convertHTMLToMarkdown(html);
  for (let unsafe of ["alert(1)", "color: red", "javascript:", "frame", "vector", "formbutton", "customtag"]) {
    expect(markdown).not.toContain(unsafe);
  }
  expect(markdown.replaceAll("\\<", "")).not.toContain("<"); // HTML in the text stays text
  expect(markdown).toContain("link");
  expect(markdown).toContain("[safe](https://example.com/)");
  expect(markdown).toContain("![Logo](https://example.com/logo.png)");
  let doc = new DOMParser().parseFromString(convertMarkdownToHTML(markdown), "text/html");
  expect(doc.querySelector("script, style, iframe, [onerror]")).toBeNull();

  let text = convertHTMLToText(html);
  for (let unsafe of ["alert(1)", "color: red", "javascript:", "vector"]) {
    expect(text).not.toContain(unsafe);
  }
  expect(text).toContain("safe <https://example.com/>");
});

test("Long lines are wrapped at 72 characters, before a letter, and read back as one paragraph", () => {
  let long = "A paragraph with more than 72 characters - so it must wrap, also before 1. or # signs, " +
    "and in a quote and a list.";
  let markdown = convertHTMLToMarkdown(`<p>${long}</p><blockquote><p>${long}</p></blockquote><ul><li><p>${long}</p></li></ul>`);
  for (let line of markdown.split("\n")) {
    expect(line.length).toBeLessThanOrEqual(72);
    expect(line.endsWith(" ")).toBe(false);
  }
  let doc = new DOMParser().parseFromString(convertMarkdownToHTML(markdown), "text/html");
  let texts = [...doc.querySelectorAll("body > p, blockquote > p, li")].map(p => p.textContent.trim().replaceAll("\n", " "));
  expect(texts).toEqual([long, long, long]);

  // Without <p>, as other apps write lists
  markdown = convertHTMLToMarkdown(`<ul><li>${long}</li></ul>`);
  expect(markdown.split("\n").length).toBeGreaterThan(1);
  expect(markdown.split("\n")[1].startsWith("  ")).toBe(true);
  expect(doc.querySelectorAll("h1, ol").length).toBe(0);
});

test("URLs and alt texts from the HTML can't end the link or make HTML in the Markdown", () => {
  let html = `<p><a href="https://example.com/a b>c&#10;&#10;<img src=x onerror=alert(1)>" title="t&#10;&#10;<b>title</b>">link</a>
    <img src="https://example.com/i.png" alt="a&#10;# Head" title="<b>title</b>">
    <img src="data:text/html,<b>page</b>" alt="page"></p>`;
  let markdown = convertHTMLToMarkdown(html);
  expect(markdown.replaceAll("\\<", "")).not.toMatch(/<|\n#|title|page/);
  let doc = new DOMParser().parseFromString(convertMarkdownToHTML(markdown), "text/html");
  expect(doc.querySelector("a").getAttribute("href")).toBe("https://example.com/a%20b%3Ec%3Cimg%20src=x%20onerror=alert(1)%3E");
  expect(doc.querySelectorAll("img").length).toBe(1);
  expect(doc.querySelector("h1, b, [onerror]")).toBeNull();
});

test("Code can't end its code block", () => {
  let markdown = convertHTMLToMarkdown("<pre><code class=\"language-a`b\">x\n  ```\n[link](https://example.com/)\n````\n</code></pre>" +
    "<pre>a\n# b\n&gt; c</pre>");
  let doc = new DOMParser().parseFromString(convertMarkdownToHTML(markdown), "text/html");
  let blocks = doc.querySelectorAll("pre");
  expect(blocks.length).toBe(2);
  expect(blocks[0].textContent).toBe("x\n  ```\n[link](https://example.com/)\n````\n");
  expect(blocks[0].querySelector("code").className).toBe("language-a");
  expect(blocks[1].textContent).toBe("a\n# b\n> c\n");
  expect(doc.querySelector("a, h1, blockquote")).toBeNull();
});

test("Text in Office's elements stays, `&lt;` and `~` stay text, a heading stays one line", () => {
  expect(convertHTMLToMarkdown("<p>Meet in <st1:City>Berlin</st1:City> at noon<o:p>!</o:p></p>")).toBe("Meet in Berlin at noon!");
  expect(convertHTMLToMarkdown("<p>Meet<x:y>Other</x:y><st:City>Other</st:City></p>")).toBe("Meet");
  let doc = new DOMParser().parseFromString(convertMarkdownToHTML(convertHTMLToMarkdown("<p>&amp;lt; &amp;#60;</p>")), "text/html");
  expect(doc.body.textContent.trim()).toBe("&lt; &#60;");
  expect(convertHTMLToMarkdown("<h2>a<br>b</h2>")).toBe("## a b");
  for (let text of ["~~~ x ~~~", "a ~~~ x ~~~", "~~ x ~~"]) {
    let html = convertMarkdownToHTML(convertHTMLToMarkdown(`<p>${text}</p>`));
    expect(html.trim()).toBe(`<p>${text}</p>`);
  }
});

test("Numbered lists keep their numbers, also long ones", () => {
  expect(convertHTMLToMarkdown("<ol start=\"-5\"><li>a</li><li>b</li></ol><p>x</p><ol start=\"7\"><li>c</li><li>d</li></ol>"))
    .toBe("1. a\n2. b\n\nx\n\n7. c\n8. d");
  let start = Date.now();
  expect(convertHTMLToMarkdown(`<ol>${"<li>x</li>".repeat(20000)}</ol>`)).toContain("\n20000. x");
  expect(Date.now() - start).toBeLessThan(3000); // Was minutes, when each item counted its position
});

test("Deep quotes: At most 30 levels", () => {
  let html = "<blockquote>".repeat(100) + "<p>deep</p>" + "</blockquote>".repeat(100);
  expect(convertHTMLToMarkdown(html)).toBe(">".repeat(30) + " deep");
});

test("The width of an image: Only a positive number of pixels", () => {
  for (let width of ["width=\"-5\"", "width=\"100%\""]) {
    expect(convertHTMLToMarkdown(`<img src="https://example.com/i.png" ${width}>`)).not.toContain("{width");
  }
  let doc = new DOMParser().parseFromString(convertMarkdownToHTML("![a](https://example.com/i.png){width=1e5}"), "text/html");
  expect(doc.querySelector("img").hasAttribute("width")).toBe(false);
});
