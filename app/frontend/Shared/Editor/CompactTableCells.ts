import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";

/** No margin at the top of the first and at the bottom of the last `<p>` in a table cell.
 * Quirks mode ignores these margins, and our mail has no doctype, but standards mode,
 * e.g. in Gmail, doesn't, so each row would be 3 lines high. */
export const CompactTableCells = Extension.create({
  name: "compactTableCells",

  addGlobalAttributes() {
    return [{
      types: ["paragraph"],
      attributes: {
        cellStart: {
          default: false,
          parseHTML: () => false,
          renderHTML: ({ cellStart }) => cellStart ? { style: "margin-top: 0" } : {},
        },
        cellEnd: {
          default: false,
          parseHTML: () => false,
          renderHTML: ({ cellEnd }) => cellEnd ? { style: "margin-bottom: 0" } : {},
        },
      },
    }];
  },

  addProseMirrorPlugins() {
    return [new Plugin({
      appendTransaction: (transactions, oldState, state) => {
        if (!transactions.some(transaction => transaction.docChanged)) {
          return null;
        }
        let tr = state.tr;
        state.doc.descendants((node, pos, parent, index) => {
          if (node.type.name != "paragraph") {
            return true;
          }
          let inCell = ["cell", "header_cell"].includes(parent.type.spec.tableRole);
          let cellStart = inCell && index == 0;
          let cellEnd = inCell && index == parent.childCount - 1;
          if (node.attrs.cellStart != cellStart || node.attrs.cellEnd != cellEnd) {
            tr.setNodeMarkup(pos, null, { ...node.attrs, cellStart, cellEnd });
          }
          return false;
        });
        return tr.docChanged ? tr : null;
      },
    })];
  },
});
