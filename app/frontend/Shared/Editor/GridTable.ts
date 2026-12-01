import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { DOMParser, Fragment, Slice, type Node } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { convertTextToHTML } from "../../../logic/util/convertHTML";

/** `Table` of `@tiptap/extension-table`, plus what it doesn't do:
 *
 * - A pasted Markdown table becomes a table. `Table` reads Markdown only with `@tiptap/markdown`.
 *
 * - A pasted table gets a grid. The editor drops the styles of pasted HTML,
 *   see `sanitizeHTMLForEditor()`, and `Table` drops `border`, so it would have no lines.
 *   `border="1"` shows the grid also in the mail of the recipient. With `bordercolor`,
 *   the lines of the cells are solid and in that color.
 *   Other tables, e.g. the layout tables in a quoted mail, keep their `border`,
 *   so this can't be `Table.configure({ HTMLAttributes })`. */
export const GridTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      border: {
        default: null,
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
            let html = plain ? "" : convertTextToHTML(text);
            if (!html.includes("<table")) {
              return null;
            }
            // Not `innerHTML` of an element in our document, which would load the images
            let body = new window.DOMParser().parseFromString(html, "text/html").body;
            return DOMParser.fromSchema(view.state.schema).parseSlice(body, { context: $context });
          },
          /** VS Code and other code editors copy the text also as HTML, one `<div>` per line */
          handlePaste: (view, event) => {
            let html = event.clipboardData?.getData("text/html");
            if (!html || /<table/i.test(html) || view.state.selection.$from.parent.type.spec.code) {
              return false;
            }
            let markdownHTML = convertTextToHTML(event.clipboardData.getData("text/plain"));
            return markdownHTML.includes("<table") && view.pasteHTML(markdownHTML);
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
