import { MarkdownWriter } from "./MarkdownWriter";

/**
 * Writes HTML as plaintext for emails: Markdown with the conventions of plaintext emails:
 * `*bold*`, `/italic/`, `_underline_`, `-- ` before the signature, and links as `text <URL>`. Without images.
 * A line per paragraph, like the plaintext of the mails that we receive.
 * Without escaping, because people read it.
 */
export class PlaintextEMailWriter extends MarkdownWriter {
  protected readonly boldMarker = "*";
  protected readonly italicMarker = "/";
  protected readonly underlineMarker = "_";
  protected readonly lineBreak = "\n";

  protected escape(text: string): string {
    return text;
  }

  /** A line per paragraph. For emails, `FormatFlowedWriter` wraps them. A space before a `>` at the start of a line,
   * so that it's no quote, as the space-stuffing of RFC 3676. Not in lists, where the marker or indentation comes first. */
  protected wrap(content: string, block: HTMLElement): string {
    if (block.closest("li")) {
      return content;
    }
    return content.split("\n").map(line => line.startsWith(">") ? " " + line : line).join("\n");
  }

  /** A line per paragraph: Our editor writes each line of a signature, e.g. the name and the phone number,
   * as a paragraph, and in plaintext a signature has no empty lines */
  protected signature(content: string): string {
    return "-- \n" + content.replaceAll("\n\n", "\n");
  }

  /** Without `*bold*` etc., because the URL follows. Only http, https and mailto URLs. */
  protected link(content: string, link: HTMLElement): string {
    let text = link.textContent;
    let trimmed = text.trim();
    let href = link.getAttribute("href")?.trim();
    let url = MarkdownWriter.url(href, ["https", "http", "mailto"]);
    if (!trimmed || !url || trimmed == href || "mailto:" + trimmed == href) {
      return text;
    }
    return text.replace(trimmed, () => trimmed + " <" + url + ">"); // A function, because a string would replace `$&` etc.
  }

  protected image(image: HTMLElement): string {
    return "";
  }
}
