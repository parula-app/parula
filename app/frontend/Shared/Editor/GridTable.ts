import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Fragment, Slice, type Node } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";

/** `Table` of `@tiptap/extension-table`, plus what it doesn't do:
 *
 * - The tables of a pasted Markdown text become tables. The rest of the text stays as it is.
 *   `Table` reads Markdown only with `@tiptap/markdown`.
 *
 * - Tables that the user adds get a grid. The editor drops the styles of pasted HTML,
 *   see `sanitizeHTMLForEditor()`, and `Table` drops `border`, so they would have no lines.
 *   `border="1"` shows the grid also in the mail of the recipient. With `bordercolor`,
 *   the lines of the cells are solid and in that color.
 *   Other tables, e.g. the layout tables in a quoted mail, keep their `border`,
 *   so this can't be `Table.configure({ HTMLAttributes })`. */
export const GridTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      border: {
        default: 1, // for new tables
        parseHTML: element => sanitize.integer(element.getAttribute("border"), 0),
        renderHTML: ({ border }) => border > 0 ? { border, bordercolor: "#cccccc", cellpadding: 4, style: "border-collapse: collapse" } : {},
      },
    };
  },

  addExtensions() {
    return [TableRow, TableHeader, TableCell];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          /** A clipboard with only text, e.g. from a text editor or terminal.
           * Not for "Paste as plain text". */
          clipboardTextParser: (text, $context, plain, view) => {
            let blocks = plain ? [] : parseMarkdownTables(text);
            if (blocks.every(block => typeof block == "string")) {
              return null;
            }
            let { schema } = view.state;
            let { paragraph, table, tableRow, tableHeader, tableCell } = schema.nodes;
            // Lines without table become paragraphs, like ProseMirror makes them without us
            let nodes = blocks.filter(block => block.length).map(block => typeof block == "string"
              ? paragraph.create(null, schema.text(block, $context.marks()))
              : table.create(null, block.map((row, i) => tableRow.create(null, row.map(cell =>
                (i == 0 ? tableHeader : tableCell).create(null, paragraph.create(null, cell ? schema.text(cell) : null)))))));
            return new Slice(Fragment.from(nodes), 0, 0);
          },
          transformPasted: slice => new Slice(addBorders(slice.content), slice.openStart, slice.openEnd),
        },
      }),
      ...this.parent?.(),
    ];
  },
});

/** Sets `border` on all tables, also nested ones */
function addBorders(fragment: Fragment): Fragment {
  let nodes: Node[] = [];
  fragment.forEach(node => {
    let attrs = node.type.name == "table" ? { ...node.attrs, border: 1 } : node.attrs;
    nodes.push(node.isText ? node : node.type.create(attrs, addBorders(node.content), node.marks));
  });
  return Fragment.from(nodes);
}

/** @returns the lines of `text`, but each Markdown table as its rows of cell texts. The first row is the header. */
function parseMarkdownTables(text: string): (string | string[][])[] {
  let lines = text.replaceAll("\r\n", "\n").split("\n");
  let blocks: (string | string[][])[] = [];
  let i = 0;
  while (i < lines.length) {
    let header = markdownTableRow(lines[i]);
    let delimiter = markdownTableRow(lines[i + 1] ?? "");
    let isTable = lines[i].includes("|") && lines[i + 1]?.includes("|") && delimiter.length == header.length &&
      delimiter.every(cell => cell.includes("-") && [...cell].every(char => char == "-" || char == ":"));
    if (!isTable) {
      blocks.push(lines[i]);
      i++;
      continue;
    }
    let rows = [header];
    for (i += 2; lines[i]?.includes("|"); i++) {
      rows.push(markdownTableRow(lines[i]));
    }
    blocks.push(rows);
  }
  return blocks;
}

/** `| a | b \| c |` -> `["a", "b | c"]` */
function markdownTableRow(line: string): string[] {
  let row = line.trim().replaceAll("\\|", "\0");
  if (row.startsWith("|")) {
    row = row.slice(1);
  }
  if (row.endsWith("|")) {
    row = row.slice(0, -1);
  }
  return row.split("|").map(cell => cell.replaceAll("\0", "|").trim());
}
