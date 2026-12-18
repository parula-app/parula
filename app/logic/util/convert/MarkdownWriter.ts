import TurndownService from "turndown";

/**
 * Writes HTML as Markdown with turndown, e.g. for the pages of topics.
 * The Markdown has no HTML, also not for other apps: Elements like `<script>` and `<style>` are removed,
 * links and images only with safe URLs, and `<` in the text is escaped.
 * The width of an image is an attribute, as in Pandoc: `![alt](src){width=200}`
 * @see `convertMarkdownToHTML()` reads it back.
 *
 * Subclasses write other text formats with the same rules, by overriding the markers and functions,
 * e.g. `boldMarker` or `wrap()`.
 */
export class MarkdownWriter {
  protected readonly boldMarker: string = "**";
  protected readonly italicMarker: string = "*";
  /** Markdown has no underline */
  protected readonly underlineMarker: string = "";
  /** A line break within a paragraph */
  protected readonly lineBreak: string = "\\\n";
  /** Elements that become their contents. All others are removed, with their contents,
   * except Office's smart tags like `<st1:City>` around names, places and dates. */
  protected readonly allowedTags: string[] = ["A", "ABBR", "ACRONYM", "ADDRESS", "ARTICLE", "ASIDE", "B", "BDI", "BDO", "BIG",
    "BLOCKQUOTE", "BR", "CAPTION", "CENTER", "CITE", "CODE", "DATA", "DD", "DEL", "DETAILS", "DFN", "DIR", "DIV", "DL", "DT",
    "EM", "FIGCAPTION", "FIGURE", "FONT", "FOOTER", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HGROUP", "HR", "I",
    "IMG", "INS", "KBD", "LI", "MAIN", "MARK", "MENU", "NAV", "NOBR", "O:P", "OL", "P", "PICTURE", "PRE", "Q", "RP", "RT", "RUBY", "S", "SAMP",
    "SECTION", "SMALL", "SPAN", "STRIKE", "STRONG", "SUB", "SUMMARY", "SUP", "TABLE", "TBODY", "TD", "TFOOT", "TH",
    "THEAD", "TIME", "TR", "TT", "U", "UL", "VAR", "WBR"];
  /** Elements that are always removed, with their contents, also if `allowedTags` has them */
  protected readonly removedTags: string[] = ["SCRIPT", "STYLE", "TEMPLATE", "TITLE", "HEAD", "IFRAME", "OBJECT",
    "EMBED", "svg", "math"];
  /** The numbers of the items of `<ol>`s */
  protected readonly itemNumbers = new WeakMap<Element, number>();
  protected readonly turndown = new TurndownService({
    headingStyle: "atx",
    hr: "---",
    bulletListMarker: "*",
    codeBlockStyle: "fenced",
  });

  constructor() {
    this.turndown.remove(node => this.removedTags.includes(node.nodeName) ||
      !this.allowedTags.includes(node.nodeName) && !node.nodeName.startsWith("ST1:"));
    this.turndown.escape = text => this.escape(text);
    this.turndown.addRule("paragraph", {
      filter: "p",
      replacement: (content, paragraph) => "\n\n" + this.wrap(content, paragraph) + "\n\n",
    });
    this.turndown.addRule("lineBreak", {
      filter: "br",
      // Not at the end of a paragraph. A heading has only one line.
      replacement: (content, br) => !br.nextSibling ? "" : br.closest("h1, h2, h3, h4, h5, h6") ? " " : this.lineBreak,
    });
    this.turndown.addRule("strong", {
      filter: ["strong", "b"],
      replacement: content => MarkdownWriter.emphasis(this.boldMarker, content),
    });
    this.turndown.addRule("emphasis", {
      filter: ["em", "i"],
      replacement: content => MarkdownWriter.emphasis(this.italicMarker, content),
    });
    this.turndown.addRule("underline", {
      filter: "u",
      replacement: content => MarkdownWriter.emphasis(this.underlineMarker, content),
    });
    this.turndown.addRule("strikethrough", {
      // A function, because the tag names of TypeScript don't have the deprecated `strike`
      filter: node => ["S", "DEL", "STRIKE"].includes(node.nodeName),
      replacement: content => MarkdownWriter.emphasis("~~", content),
    });
    this.turndown.addRule("listItem", {
      filter: "li",
      replacement: (content, item) => {
        let list = item.parentNode as Element;
        if (list.nodeName == "OL" && !this.itemNumbers.has(item)) {
          // Once per list, not per item, which would take long for a list with many items. At most 9 digits.
          let start = parseInt(list.getAttribute("start"));
          let number = start >= 0 && start < 1e8 ? start : 1;
          for (let child of list.children) {
            this.itemNumbers.set(child, number++);
          }
        }
        let marker = list.nodeName == "OL" ? this.itemNumbers.get(item) + ". " : "* ";
        // Our editor writes `<li><p>`, where `wrap()` wraps the paragraph
        let lines = (item.querySelector("p") ? content : this.wrap(content, item)).trim().split("\n");
        return marker + lines.map((line, i) => i && line ? " ".repeat(marker.length) + line : line).join("\n") +
          (item.nextSibling ? "\n" : "");
      },
    });
    this.turndown.addRule("quote", {
      filter: "blockquote",
      // `>>` for a quote in a quote, as format=flowed needs it.
      // At most 30 levels, because each level adds its `>` to every line of the quote.
      // Keeps the space before a `>` of the text, which `PlaintextEMailWriter` puts there
      replacement: content => "\n\n" + content.replace(/^\n+/, "").trimEnd().split("\n").map(line => {
        if (line.startsWith(">")) {
          return !line.startsWith(">".repeat(30)) ? ">" + line : line;
        }
        return line ? "> " + line : ">";
      }).join("\n") + "\n\n",
    });
    this.turndown.addRule("signature", {
      filter: node => node.nodeName == "FOOTER" && node.classList.contains("signature"),
      replacement: content => "\n\n" + this.signature(content.replace(/^\n+/, "").trimEnd()) + "\n\n",
    });
    this.turndown.addRule("codeBlock", {
      filter: "pre",
      replacement: (content, pre) => {
        let code = pre.textContent.replace(/\n$/, "");
        let language = pre.querySelector("code")?.className.match(/language-([\w+#.-]+)/)?.[1] ?? "";
        // Longer than every run of backticks in the code, so that none ends the code block
        let fence = "```";
        for (let backticks of code.match(/`+/g) ?? []) {
          if (backticks.length >= fence.length) {
            fence = "`".repeat(backticks.length + 1);
          }
        }
        return "\n\n" + fence + language + "\n" + code + "\n" + fence + "\n\n";
      },
    });
    this.turndown.addRule("link", {
      filter: "a",
      replacement: (content, link) => this.link(content, link),
    });
    this.turndown.addRule("image", {
      filter: "img",
      replacement: (content, image) => this.image(image),
    });
  }

  write(html: string): string {
    return this.turndown.turndown(new DOMParser().parseFromString(html, "text/html").body)
      .replace(/\r\n?/g, "\n")
      .replace(/[\x00-\x08\x0B-\x1F\x7F-\x9F]/g, ""); // control characters, e.g. ESC
  }

  /** Markdown makes the lines of a paragraph one paragraph again, so long lines are wrapped into lines of 72,
   * without the quote markers and the indentation, which the rules of the quote and the list add.
   * Only before a letter, so that a line can't start a list, a heading or a quote. */
  protected wrap(content: string, block: HTMLElement): string {
    let width = 72;
    for (let node = block; node && width > 40; node = node.parentElement) {
      if (node.nodeName == "BLOCKQUOTE" || node.nodeName == "LI") {
        width -= 2;
      }
    }
    let lines: string[] = [];
    for (let line of content.split("\n")) {
      while (line.length > width) {
        let space = line.lastIndexOf(" ", width);
        while (space > 0 && !MarkdownWriter.isBreak(line, space)) {
          space = line.lastIndexOf(" ", space - 1);
        }
        if (space <= 0) {
          space = line.indexOf(" ", width); // A long word, e.g. a URL
          while (space > 0 && !MarkdownWriter.isBreak(line, space)) {
            space = line.indexOf(" ", space + 1);
          }
        }
        if (space <= 0) {
          break;
        }
        lines.push(line.substring(0, space));
        line = line.substring(space + 1);
      }
      lines.push(line);
    }
    return lines.join("\n");
  }

  /** Whether `wrap()` can break the line at this space: only before a letter */
  protected static isBreak(line: string, space: number): boolean {
    let next = line[space + 1];
    return space > 0 && next?.toLowerCase() != next?.toUpperCase();
  }

  /** As turndown's `escape()`, in one go with ours, because a second `\` before turndown's would cancel it:
   * `<` for HTML, `{` for the attributes of an image before it, `~` for `~~strikethrough~~` of markdown-it,
   * and `&` of an entity, which markdown-it reads as the character. Only that `&`, so that `Tom & Jerry` stays as it is. */
  protected escape(text: string): string {
    return MarkdownWriter.quote(text, ["\\", "*", "`", "[", "]", "_", "<", "{", "~"])
      .replace(/^[-+=#>]/, "\\$&") // A list, heading or quote at the start
      .replace(/^(\d+)\. /, "$1\\. ")
      .replace(/&(?=#?\w+;)/g, "\\&");
  }

  /** Puts a `\` before each of these strings. `\` itself must be the first. */
  protected static quote(text: string, strings: string[]): string {
    for (let string of strings) {
      text = text.replaceAll(string, "\\" + string);
    }
    return text;
  }

  /** Puts the spaces outside of the markers, because Markdown ignores `** bold**` */
  protected static emphasis(marker: string, content: string): string {
    let text = content.trim();
    if (!text) {
      return content;
    }
    let start = content.indexOf(text);
    return content.substring(0, start) + marker + text + marker + content.substring(start + text.length);
  }

  /** Markdown has no signature, so it's text like the rest */
  protected signature(content: string): string {
    return content;
  }

  /** Only http, https and mailto, so that there's no `javascript:` link */
  protected link(content: string, link: HTMLElement): string {
    let url = MarkdownWriter.url(link.getAttribute("href"), ["https", "http", "mailto"]);
    return url ? "[" + content + "](" + MarkdownWriter.quote(url, ["\\", "(", ")"]) + ")" : content;
  }

  /** With the width that the user gave the image in our editor */
  protected image(image: HTMLElement): string {
    let src = MarkdownWriter.url(image.getAttribute("src"), ["https", "http", "data"]);
    // `data:` only for images that markdown-it reads
    if (!src || /^data:(?!image\/(png|jpeg|gif|webp)[;,])/.test(src)) {
      return "";
    }
    let style = image.ownerDocument.createElement("div").style;
    style.cssText = image.getAttribute("containerstyle") ?? "";
    let attribute = image.getAttribute("width") ?? "";
    let width = /^\d+$/.test(attribute) ? parseInt(attribute) : style.width.endsWith("px") ? parseInt(style.width) : 0;
    let alt = (image.getAttribute("alt") ?? "").replace(/\s+/g, " "); // One line
    return "![" + this.escape(alt) + "](" + MarkdownWriter.quote(src, ["\\", "(", ")"]) + ")" + (width > 0 ? `{width=${width}}` : "");
  }

  /** The URL as the browser reads it, only with one of these schemes.
   * With `%` for the characters that would end it in Markdown and plaintext. */
  protected static url(url: string, schemes: string[]): string | null {
    url = url?.trim() ?? "";
    let parsed = URL.parse(url);
    if (!parsed || !schemes.includes(parsed.protocol.replace(/:$/, ""))) {
      return null;
    }
    // As the author wrote it, if the browser only adds the `/` after the domain
    let href = parsed.href != url + "/" ? parsed.href : url;
    return href.replace(/[ <>]/g, char => "%" + char.charCodeAt(0).toString(16).toUpperCase());
  }
}
