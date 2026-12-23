import { Node } from "@tiptap/core";
import { kCustomHTMLSignatureSelector, toCustomHTMLSignature } from "../../../logic/Mail/CustomHTMLSignature";

/** A signature that the user wrote as HTML. The TipTap schema would drop most of it,
 * so this keeps it as one block, which the user can't edit in the editor. */
export const HTMLSignature = Node.create({
  name: 'htmlSignature',

  group: 'block',

  atom: true,

  addAttributes() {
    return {
      source: {
        default: "",
        parseHTML: el => el.innerHTML,
        rendered: false,
      },
    }
  },

  parseHTML() {
    return [
      { tag: kCustomHTMLSignatureSelector, priority: 100 },
    ]
  },

  renderHTML({ node }) {
    // SECURITY `setContent()` doesn't sanitize, and this goes into the app's document.
    // Parse in a `<template>`, which runs and loads nothing.
    let template = document.createElement("template");
    template.innerHTML = toCustomHTMLSignature(node.attrs.source);
    return template.content.firstElementChild as HTMLElement;
  },
});
