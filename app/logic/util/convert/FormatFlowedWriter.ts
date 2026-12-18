/** Writes plaintext as format=flowed (RFC 3676), for the text part of emails */
export class FormatFlowedWriter {
  /** The text has a line per paragraph, e.g. from `PlaintextEMailWriter`, the user, or a mail that we received.
   * As RFC 3676 asks: Lines longer than 78 characters wrapped at spaces into lines of 72,
   * with the space at the end. A space before a line that starts with a space, `>` or `From `.
   * No other line ends with a space. An unquoted line that starts with a space and `>` is a `>` that is no quote,
   * as `PlaintextEMailWriter` writes it. */
  static write(text: string): string {
    let lines: string[] = [];
    for (let line of text.split(/\r\n|\r|\n/)) {
      // As RFC 3676 4.5: Only the `>` at the start. `> > text` is the text `> text` in a quote.
      let depth = 0;
      while (line[depth] == ">") {
        depth++;
      }
      let prefix = depth ? ">".repeat(depth) + " " : "";
      let content = line.substring(depth);
      if (depth && content.startsWith(" ")) {
        content = content.substring(1);
      }
      if (!depth && content.startsWith(" >")) {
        content = content.substring(1);
      }
      if (content != "-- ") {
        content = content.trimEnd();
      }
      let parts: string[] = [];
      let maxLength = 72 - prefix.length;
      // Very deep quotes stay one line, so that their long prefix doesn't repeat on many lines
      while (prefix.length + content.length > 78 && maxLength >= 40) {
        let space = content.lastIndexOf(" ", maxLength - 1);
        // A long word, e.g. a URL. Not after `--`, because the line `-- ` would start a signature.
        if (space <= 0 || content.substring(0, space) == "--") {
          space = content.indexOf(" ", maxLength);
        }
        if (space < 0) {
          break;
        }
        parts.push(content.substring(0, space + 1));
        content = content.substring(space + 1);
      }
      parts.push(content);
      for (let part of parts) {
        let isStuffed = !depth && (part.startsWith(" ") || part.startsWith(">") || part.startsWith("From "));
        lines.push(part ? prefix + (isStuffed ? " " : "") + part : prefix.trimEnd());
      }
    }
    return lines.join("\n");
  }
}
