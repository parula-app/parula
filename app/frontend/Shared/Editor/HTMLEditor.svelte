<!-- TODO Jail content into an iframe -->

<div bind:this={rootEl} class="html-editor" />

<script lang="ts">
  import { Editor, createNodeFromContent } from '@tiptap/core';
  import { Fragment, Slice } from '@tiptap/pm/model';
  import StarterKit from '@tiptap/starter-kit';
  import LinkFeature from '@tiptap/extension-link';
  import CodeWordFeature from '@tiptap/extension-code';
  import ImageResize from 'tiptap-extension-resize-image';
  import { SplitBlockquote } from './SplitBlockquote';
  import { Footer } from './Footer';
  import { HTMLSignature } from './HTMLSignature';
  import { BoldStar, ItalicSlash, StrikeDoubleTidle } from './StdConventions';
  import { ParagraphNewLine } from './ParagraphNewLine';
  import { TabIndent } from './TabIndent';
  import { TableKit } from '@tiptap/extension-table';
  import { convertTextToHTML, sanitizeHTMLForEditor } from '../../../logic/util/convertHTML';
  // import CodeBlockLowlightFeature from '@tiptap/extension-code-block-lowlight';
  // import { common as lowlightCommon, createLowlight } from 'lowlight'
  import { onMount, onDestroy } from 'svelte';
  import { createEventDispatcher } from 'svelte';
  const dispatchEvent = createEventDispatcher<{ change: string }>();

  /** in/out */
  export let html: string;
  /** out only */
  export let editor: Editor;
  export let tabindex = null;
  /** Additional TipTap extensions to include alongside the defaults */
  export let extraExtensions: any[] = [];

  let rootEl: HTMLDivElement;
  let lastHTML: string = null;

  onMount(onLoad);

  function onLoad() {
    editorElementCreatedMutationObserver.observe(rootEl, {childList: true});
    createEditor();
  }

  function createEditor() {
    editor = new Editor({
      element: rootEl,
      extensions: [
        // Disable some extensions because you cannot override the default
        // input/mark rules
        StarterKit.configure({
          bold: false,
          italic: false,
          strike: false,
          link: false,
        }),
        LinkFeature.configure({
          // Not part of the document. `sanitizeHTML()` adds them when rendering.
          HTMLAttributes: { target: null, rel: null },
        }),
        CodeWordFeature,
        SplitBlockquote,
        Footer,
        HTMLSignature,
        ImageResize.configure({
          allowBase64: true,
          inline: false,
          HTMLAttributes: {
            style: "max-width: 90%; height: auto; margin: 10px;"
          },
        }),
        BoldStar,
        ItalicSlash,
        StrikeDoubleTidle,
        ParagraphNewLine,
        TabIndent,
        TableKit, // after `TabIndent`, so that Tab goes to the next cell
        // CodeBlockLowlightFeature.configure({
        //  lowlight: createLowlight(lowlightCommon),
        // }),
        ...extraExtensions,
      ],
      // Only when we load the content, not on every change of the user
      content: sanitizeHTMLForEditor(html),
      onTransaction: () => {
        // force re-render so `editor.isActive` works as expected
        editor = editor;
      },
      onUpdate: ({ editor }) => {
        html = lastHTML = editor.getHTML();
        dispatchEvent("change", html);
      },
      editorProps: {
        // Runs before the `transformPastedHTML()` of the extensions
        transformPastedHTML: html => sanitizeHTMLForEditor(html),
        // A clipboard with only text, e.g. Markdown from a text editor. Not for "Paste as plain text".
        clipboardTextParser: (text, $context, plain, view) => plain ? null : new Slice(createNodeFromContent(
          sanitizeHTMLForEditor(convertTextToHTML(text)), view.state.schema, { parseOptions: { context: $context, preserveWhitespace: true } }) as Fragment, 0, 0),
      },
    });
    lastHTML = html;
  }

  export function forceReload() {
    if (editor) {
      editor.destroy();
    }
    createEditor();
  }

  // html changed by caller, not editor
  $: html != lastHTML && forceReload();

  onDestroy(() => {
    if (editor) {
      editor.destroy();
    }
    // Else `bind:editor` keeps the destroyed editor in the parent, and when
    // an `{#if}` shows us again, the new toolbar gets it before our new editor
    editor = null;
    editorElementCreatedMutationObserver.disconnect();
  });

  const editorElementCreatedMutationObserver = new MutationObserver((mutationList, observer) => {
    for (let mutation of mutationList) {
      for (let element of mutation.addedNodes) {
        onEditorElementCreated(element as HTMLDivElement);
      }
    }
  });
  function onEditorElementCreated(el: HTMLDivElement) {
    if (tabindex) {
      el.tabIndex = tabindex;
    }
  }
</script>

<style>
  /* Its `style` attributes must not draw over the app, e.g. with `position: fixed` */
  .html-editor :global(div[data-html-signature]) {
    contain: paint;
  }
  /* A click on a link would leave the app */
  .html-editor :global(div[data-html-signature] *) {
    pointer-events: none !important;
  }
  /** Fix app.css, see .value */
  .html-editor :global(*) {
    user-select: text;
  }
  .html-editor {
    height: 100%;
  }
  .html-editor :global(.ProseMirror) {
    height: 100%;
  }
  .html-editor :global(.ProseMirror:focus-visible) {
    outline: none;
  }


  /* Content styles
     TODO @import url(../Message/content.css); into iframe */

  .html-editor :global(blockquote) {
    border-left: 3px solid #20AE9E;
    padding-inline-start: 20px;
    margin-inline-start: 0px;
  }
  .html-editor :global(img) {
    max-width: 100%;
  }
  .html-editor :global(.tableWrapper) {
    overflow-x: auto;
  }
  /* Like in the recipient's mail: It has no doctype, so it's in quirks mode,
     which ignores these margins in table cells */
  .html-editor :global(:is(td, th) > :first-child) {
    margin-top: 0;
  }
  .html-editor :global(:is(td, th) > :last-child) {
    margin-bottom: 0;
  }
  .html-editor :global(.selectedCell) {
    background-color: color-mix(in srgb, var(--selected-bg) 25%, transparent);
  }
  /* With selected cells, TipTap hides the text selection, but app.css still makes its text white */
  .html-editor :global(.ProseMirror-hideselection *::selection) {
    color: currentColor;
  }

  /** Undo the default margin of first/last <p> */
  .html-editor :global(.tiptap) {
    margin-top: -1em;
    margin-bottom: -1em;
  }
</style>
