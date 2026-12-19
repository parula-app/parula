// @vitest-environment happy-dom
// before DOMPurify loads
import "../../frontend/Util/happyDOMForDOMPurify";
import { sanitizeHTML } from "../../../logic/util/convertHTML";
import { expect, test } from "vitest";

/** The tooltip that a link in a mail gets */
function linkTitle(href: string): string {
  let html = sanitizeHTML(`<p><a href="${href}">link</a></p>`);
  return new DOMParser().parseFromString(html, "text/html").querySelector("a").getAttribute("title");
}

test("The tooltip of a web link shows the domain and the URL", () => {
  let title = linkTitle("https://a.b.d.foo.com/dtghdfhj");
  expect(title).toContain("foo.com");
  expect(title).toContain("https://a.b.d.foo.com/dtghdfhj");
});

test("The tooltip of a mailto: or tel: link shows the address, without \"null\" for the domain", () => {
  let mailTitle = linkTitle("mailto:fred@foo.com");
  expect(mailTitle).not.toContain("null");
  expect(mailTitle).toContain("fred@foo.com");

  let phoneTitle = linkTitle("tel:+491234567");
  expect(phoneTitle).not.toContain("null");
  expect(phoneTitle).toContain("+491234567");
});

/** The `srcset` of an image in a mail */
function srcset(value: string): string {
  let html = sanitizeHTML(`<p><img src="cid:a" srcset="${value}"></p>`);
  return new DOMParser().parseFromString(html, "text/html").querySelector("img").getAttribute("srcset") ?? "";
}

// How the browser splits them: https://html.spec.whatwg.org/multipage/images.html#parse-a-srcset-attribute
test.each([
  "https://evil.example/b",
  "cid:a 1x, https://evil.example/b 2x",
  "cid:a 1x ,https://evil.example/b",
  "cid:a 1x,https://evil.example/b",
  "cid:a 1x-y,https://evil.example/b",
  "cid:a -1x,https://evil.example/b",
  "cid:a 1x+,https://evil.example/b 2x",
  "cid:a (1x),https://evil.example/b",
  "cid:a cid:b,https://evil.example/b",
  "cid:a 1x data:image/png;base64,https://evil.example/b",
  "cid:a (x) ,https://evil.example/b",
  "cid:a 1x(,https://evil.example/b)",
  "cid:a 1x(,cid:b),https://evil.example/b",
  "cid:a 1x(, cid:b),https://evil.example/b",
  "cid:a (,data:image/png),https://evil.example/b",
  "cid:a\t1x-y,\thttps://evil.example/b",
  "cid:a\n1x-y\n,https://evil.example/b",
  "cid:a\f1x-y\f,\fhttps://evil.example/b",
  "cid:a&#13;1x-y&#13;,https://evil.example/b",
  "https://evil.example/a,b 1x",
  "cid:a 1x, https://evil.example/b,",
  "cid:a,, https://evil.example/b",
  "cid:a 1x,,https://evil.example/b",
  ",https://evil.example/b",
  " , https://evil.example/b",
  "cid:a 1x,HTTPS://evil.example/b",
])("srcset %j loads no remote image", value => {
  expect(srcset(value)).not.toContain("evil.example");
});

test.each([
  "cid:a 1x, cid:b 2x",
  "cid:a 1x,cid:b 2x",
  "cid:a 100w, data:image/png;base64,AAAA 200w",
  "cid:a 1x,data:image/png;base64,AAAA 2x",
  "cid:a, cid:b 2x",
  "cid:a 1x,cid:b 2x,",
  "cid:a\t1x,\ncid:b\f2x",
])("srcset %j stays", value => {
  expect(srcset(value)).toBe(value);
});
