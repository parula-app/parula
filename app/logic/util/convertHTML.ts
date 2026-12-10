import { getBaseDomainFromURL } from "./netUtil";
import type { URLString } from "./util";
import DOMPurify from "dompurify"; // https://github.com/cure53/DOMPurify
import markdownit from "markdown-it";
import { MarkdownWriter } from "./convert/MarkdownWriter";
import { PlaintextEMailWriter } from "./convert/PlaintextEMailWriter";
import { gt } from "../../l10n/l10n";

/** With the conventions of plaintext emails, a line per paragraph @see `PlaintextEMailWriter` */
export function convertHTMLToText(html: string): string {
  return new PlaintextEMailWriter().write(html);
}

let markdownitInstance;
export function convertTextToHTML(plaintext: string): string {
  if (!markdownitInstance) {
    markdownitInstance = markdownit({
      linkify: true,
      breaks: true,
    });
    // A quote ends at the first line without ">". Don't add it to the previous paragraph.
    // As terminator, the blockquote rule calls this with `silent`. After `paragraph`,
    // the normal parsing never reaches it. The table rule calls the terminators of
    // blockquote as well, but its rows don't start with ">" either.
    markdownitInstance.block.ruler.push("quoteEnd", (state, startLine, endLine, silent) => silent && state.parentType == "blockquote", { alt: ["blockquote"] });
    // Like markdown-it's `newline` rule, but keeps the spaces at the start of the next line, e.g. its indentation
    markdownitInstance.inline.ruler.at("newline", (state, silent) => {
      if (state.src.charCodeAt(state.pos) != 0x0A) {
        return false;
      }
      if (!silent) {
        state.pending = state.pending.trimEnd();
        state.push("softbreak", "br", 0);
      }
      state.pos++;
      return true;
    });
    // Without the "\n" after it, which would be a space at the start of the next line, for `preserveWhitespace`
    markdownitInstance.renderer.rules.softbreak = () => "<br>";
  }
  let lines = plaintext.split(/\r?\n/);
  let separator = lines.lastIndexOf("-- ");
  if (separator < 0) {
    return sanitizeHTML(markdownitInstance.render(plaintext));
  }
  let end = lines.findIndex((line, i) => i > separator && isQuoteStart(line, lines[i + 1]));
  if (end < 0) {
    end = lines.length;
  }
  let html = markdownitInstance.render(lines.slice(0, separator).join("\n")) +
    `<footer class="signature">${markdownitInstance.render(lines.slice(separator + 1, end).join("\n"))}</footer>` +
    markdownitInstance.render(lines.slice(end).join("\n"));
  return sanitizeHTML(html);
}

/** The signature ends at a quote: a `>` line, or the separator line of an Outlook quote, followed by its header,
 * e.g. `From: Anna`. Outlook writes `-----Original Message-----` (also in other languages, e.g.
 * `-----Ursprüngliche Nachricht-----`), Outlook 2010 and later and Outlook on the web 32 `_`. */
function isQuoteStart(line: string, next = ""): boolean {
  return line.startsWith(">") ||
    /^(-----[^-]+-----|_{32})\s*$/.test(line) && /^[^\s:][^:]*:\s/.test(next);
}

let markdownFileInstance;
/** For Markdown files, e.g. the pages of topics. Unlike `convertTextToHTML()`, keeps the line breaks and URLs as they are.
 * HTML in the Markdown stays text, so the result has only the elements that markdown-it makes.
 * The width of an image is an attribute, as in Pandoc: `![alt](src){width=200}` */
export function convertMarkdownToHTML(markdown: string): string {
  if (!markdownFileInstance) {
    markdownFileInstance = markdownit();
    // Before `text_join`, so that an escaped `\{` is no attribute
    markdownFileInstance.core.ruler.before("text_join", "image_width", state => {
      for (let block of state.tokens) {
        let tokens = block.children ?? [];
        for (let i = 1; i < tokens.length; i++) {
          let width = tokens[i].content.match(/^\{width=([1-9]\d{0,4})\}/);
          if (tokens[i - 1].type != "image" || tokens[i].type != "text" || !width) {
            continue;
          }
          tokens[i - 1].attrSet("width", width[1]);
          tokens[i].content = tokens[i].content.substring(width[0].length);
        }
      }
    });
  }
  return markdownFileInstance.render(markdown);
}

/** For Markdown files, e.g. the pages of topics @see `MarkdownWriter` */
export function convertHTMLToMarkdown(html: string): string {
  return new MarkdownWriter().write(html);
}

export function fixNewlines(text: string): string {
  return text?.replace(/\r?\n/g, "\r\n");
}

/** Remove dangerous HTML from untrusted content.
 * Intended only as additional security (defense in depth),
 * not as sole protection. Render it in a jailed sandboxed `<iframe>`.
 * @returns HTML snipplet, not whole document */
export function sanitizeHTML(html: string): string {
  if (!html) {
    return "";
  }
  includeExternal = false;
  let sanitized = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["svg", "mathml", "form"],
    WHOLE_DOCUMENT: true,
  });
  return sanitized;
}

/** Similar to `sanitizeHTML()`,
 * but additionally drops `<style>`, which would affect the rest of the document.
 * The `style` attribute stays allowed, because it applies only to the element itself.
 *
 * E.g. to render HTML inline as `{@html san…(html)}` instead of in an `<iframe>`.
 * Warning: Don't use this sanitizer as the only defense.
 * Use this in combination with other defenses, e.g. for
 * MarkDown->HTML without accepting HTML from the source MarkDown.
 * @returns HTML snipplet, not whole document */
export function sanitizeHTMLWithoutStyleTag(html: string): string {
  if (!html) {
    return "";
  }
  includeExternal = false;
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["svg", "mathml", "style", "form"],
  });
}

/** For HTML that the editor loads, or that the user pastes.
 *
 * Most HTML in the editor is the user's own. HTML from others mostly comes as the quote
 * in a reply or forward, which is already the output of `sanitizeHTML()`.
 * Only a draft from the server and pasted HTML
 * come from others without that, so the editor sanitizes all HTML that it gets.
 *
 * Like `sanitizeHTMLWithoutStyleTag()`, with the same hooks below. But the editor saves
 * and sends what it gets, so this keeps what the author wrote, see `forEditor`:
 * - links without our `target`, `source` and `title`
 * - the `blob:` images of a forwarded mail
 * - the size of resized images, in `containerstyle` and `wrapperstyle`
 * And it drops all `style` attributes. The editor has no styles.
 * @returns HTML snipplet, not whole document */
export function sanitizeHTMLForEditor(html: string): string {
  if (!html) {
    return "";
  }
  includeExternal = false;
  forEditor = true;
  try {
    return DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ["svg", "mathml", "style", "form"],
      FORBID_ATTR: ["style"],
      // `tiptap-extension-resize-image` keeps the image size in these
      ADD_ATTR: ["containerstyle", "wrapperstyle"],
      ADD_URI_SAFE_ATTR: ["containerstyle", "wrapperstyle"],
      // DOMPurify's default, plus `blob:`
      ALLOWED_URI_REGEXP: /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix|blob):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
    });
  } finally {
    forEditor = false;
  }
}

/** Allow to load images from Internet */
export function sanitizeHTMLExternal(html: string): string {
  if (!html) {
    return "";
  }
  includeExternal = true;
  let sanitized = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["svg", "mathml", "form"],
    WHOLE_DOCUMENT: true,
  });
  includeExternal = false;
  return sanitized;
}

/** Like `sanitizeHTML()`, but also removes CSS that loads images or fonts.
 * For HTML that the app shows in its own document, e.g. HTML from addons.
 * @returns HTML document */
export function sanitizeHTMLWithoutLoading(html: string): string {
  if (!html) {
    return "";
  }
  includeExternal = false;
  isWithoutLoading = true;
  try {
    return DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ["svg", "mathml", "form"],
      WHOLE_DOCUMENT: true,
    });
  } finally {
    isWithoutLoading = false;
  }
}

/** Removes scripts, event handlers, external references and everything else that is not a plain image.
 * Show the result only as `<img>`, which is the main protection.
 * @returns SVG document, or "" if it is not an SVG image */
export function sanitizeSVG(svg: string): string {
  if (!svg) {
    return "";
  }
  includeExternal = false;
  let fragment = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    RETURN_DOM_FRAGMENT: true,
  });
  let svgE = fragment?.firstElementChild;
  if (svgE?.namespaceURI != "http://www.w3.org/2000/svg" || svgE.localName != "svg") {
    return "";
  }
  return new XMLSerializer().serializeToString(svgE);
}

// <copied from="https://github.com/cure53/DOMPurify/blob/main/demos/hooks-proxy-demo.html" modified="true" license="Apache 2.0">
const proxy = 'http://localhost:5454/proxy?url=';
const cssURLRegex = /url\((?!["']?data:)["']?/gim;
const urlAttributes = ['action', 'background', 'href', 'poster', 'src', 'srcset'];

function urlAttribute(url: URLString, includeExternal = false) {
  if (!url) {
    return "";
  }
  if (url.startsWith("data:image/") || url.startsWith("cid:") ||
    forEditor && url.startsWith("blob:") || // the images of a forwarded mail, see `sanitizeHTMLForEditor()`
    includeExternal && (url.startsWith("https://") || url.startsWith("http://"))) {
    return url; // or `${proxy}${escape(url)}`;
  }
  return "";
}

/** Keeps `srcset` only if every image in it passes `urlAttribute()` */
function srcsetAttribute(srcset: URLString): string {
  for (let word of srcset.split(/\s+/)) {
    let url = word.replace(/^,+|,+$/g, ""); // remove , at start or end
    let isDescriptor = "wxh".includes(url.slice(-1).toLowerCase()) && !isNaN(Number(url.slice(0, -1))); // number and letter, e.g. "1.5x"
    if (url && !isDescriptor && !urlAttribute(url)) {
      return "";
    }
  }
  return srcset;
}

function addStyles(output: string[], styles: CSSStyleDeclaration) {
  if (styles) {
    output.push(styleDeclarations(styles));
  }
};

/** The declarations of `styles` as CSS text, with external URLs redirected to our proxy.
 * `cssText` keeps the declaration order and the `!important` flags. Mails need
 * `!important` in their `@media` rules to override their inline styles. */
function styleDeclarations(styles: CSSStyleDeclaration): string {
  if (isWithoutLoading) {
    const kLoadingFunction = /(url|image|image-set|cross-fade|src)\s*\(/i;
    for (let i = styles.length - 1; i >= 0; i--) {
      let name = styles.item(i);
      if (kLoadingFunction.test(styles.getPropertyValue(name))) {
        styles.removeProperty(name);
      }
    }
    return styles.cssText;
  }
  return styles.cssText.replace(cssURLRegex, `$&${proxy}`);
};

function addCSSRules(output: string[], cssRules = []) {
  for (let rule of cssRules) {
    switch (rule.type) {
      case CSSRule.STYLE_RULE:
        output.push(`${rule.selectorText} {`);
        addStyles(output, rule.style);
        output.push('}\n');
        break;
      case CSSRule.MEDIA_RULE:
        output.push(`@media ${rule.media.mediaText} {`);
        addCSSRules(output, rule?.cssRules);
        output.push('}\n');
        break;
      case CSSRule.FONT_FACE_RULE:
        output.push('@font-face {');
        addStyles(output, rule.style);
        output.push('}\n');
        break;
      case CSSRule.KEYFRAMES_RULE:
        output.push(`@keyframes ${rule.name} {`);
        for (let frame of rule.cssRules) {
          if (frame.type === CSSRule.KEYFRAME_RULE && frame.keyText) {
            output.push(`${frame.keyText} {`);
            addStyles(output, frame.style);
            output.push('}\n');
          }
        }
        output.push('}\n');
        break;
      default:
        break;
    }
  }
};

if (!DOMPurify.addHook) { // for unit tests only. TODO Load it in vitests as well
  DOMPurify.addHook = () => null;
  DOMPurify.sanitize = (html: string) => html;
  console.log("Warning: DOMPurify not loaded. Normal in unit tests, otherwise dangerous.");
}

DOMPurify.addHook('uponSanitizeElement', (node, data) => {
  if (data.tagName === 'style') {
    const output: string[] = [];
    addCSSRules(output, (node as HTMLStyleElement)?.sheet?.cssRules);
    node.textContent = output.join("\n");
  }
});

let includeExternal = false;
let isWithoutLoading = false;
/** The exceptions of `sanitizeHTMLForEditor()` */
let forEditor = false;
DOMPurify.addHook('afterSanitizeAttributes', node => {
  for (let attribute of urlAttributes) {
    if (node.hasAttribute(attribute)) {
      if (node.tagName.toLowerCase() == "a" && attribute == "href") {
        if (forEditor) {
          continue; // The editor would save and send what we add here
        }
        try {
          // New window requests are caught by e2 index.ts setWindowOpenHandler()
          node.setAttribute("target", "_blank");
          node.setAttribute("source", "convert-html");
          let url = node.getAttribute(attribute);
          if (!url) {
            continue;
          }
          let domain = getBaseDomainFromURL(url) ?? ""; // null for `mailto:`, `tel:` etc.
          node.setAttribute("title", domain + "\n\n" + url.substring(0, 120));
        } catch (ex) {
          node.setAttribute(attribute, "");
          node.setAttribute("title", gt`Broken URL`);
        }
      } else if ((node.tagName.toLocaleLowerCase() == "img" && attribute == "src") ||
          (node.tagName.toLocaleLowerCase() == "link" && node.getAttribute("rel") == "stylesheet" && attribute == "href")) {
        let orgURL = node.getAttribute(attribute);
        let newURL = urlAttribute(orgURL, includeExternal);
        if (newURL) {
          node.setAttribute(attribute, newURL);
        } else {
          node.removeAttribute(attribute); // Else, the editor shows an empty image
        }
      } else if (attribute == "srcset") {
        node.setAttribute(attribute, srcsetAttribute(node.getAttribute(attribute)));
      } else {
        let orgURL = node.getAttribute(attribute);
        let newURL = urlAttribute(orgURL);
        node.setAttribute(attribute, newURL);
      }
    }
  }

  // Only `sanitizeHTMLForEditor()` allows these. No `url()` or other functions, and no escapes.
  // `tiptap-extension-resize-image` also allows only some properties and values in them.
  for (let attribute of ["containerstyle", "wrapperstyle"]) {
    if (["(", "\\"].some(char => node.getAttribute(attribute)?.includes(char))) {
      node.removeAttribute(attribute);
    }
  }

  if (node.hasAttribute('style')) {
    let styles = styleDeclarations((node as HTMLElement).style);
    if (styles) {
      node.setAttribute('style', styles);
    } else {
      node.removeAttribute('style');
    }
  }
});
// </copied>
