<vbox class="signature-field">
  {#if isHTML}
    <hbox class="source-header">
      <hbox>{$t`HTML source`}</hbox>
      <hbox flex />
      <slot name="end" />
      <Button
        label={$t`Use the text editor`}
        onClick={toTextEditor}
        />
    </hbox>
    <textarea class="source" value={source} on:input={onInput} spellcheck="false" rows="8" />
    <hbox class="hint">{$t`Use inline styles. Scripts, style blocks and images from the Internet are removed.`}</hbox>
    <div class="preview">
      {@html previewHTML}
    </div>
  {:else}
    <HTMLEditorToolbar {editor}>
      <hbox slot="end">
        <Button
          label={$t`Edit as HTML`}
          icon={CodeIcon}
          iconOnly
          onClick={toSource}
          />
        <slot name="end" />
      </hbox>
    </HTMLEditorToolbar>
    <HTMLEditor bind:html bind:editor on:change={() => dispatch("change", html)} />
  {/if}
</vbox>

<script lang="ts">
  import HTMLEditor from "../../../Shared/Editor/HTMLEditor.svelte";
  import HTMLEditorToolbar from "../../../Shared/Editor/HTMLEditorToolbar.svelte";
  import Button from "../../../Shared/Button.svelte";
  import CodeIcon from "lucide-svelte/icons/file-code";
  import { customHTMLSource, isCustomHTMLSignature, toCustomHTMLSignature } from "../../../../logic/Mail/CustomHTMLSignature";
  import type { Editor } from "@tiptap/core";
  import { t } from "../../../../l10n/l10n";
  import { createEventDispatcher } from "svelte";

  /** in/out */
  export let html: string;
  /** out only. Null, while the user edits the HTML source */
  export let editor: Editor = null;

  const dispatch = createEventDispatcher<{ change: string }>();

  /** What the user types. Not sanitized, else it would change under the cursor. */
  let source: string;
  let lastHTML: string;

  $: isHTML = isCustomHTMLSignature(html);
  $: html != lastHTML && load();
  // SECURITY `html` may come from the server, unsanitized
  $: previewHTML = isHTML ? toCustomHTMLSignature(customHTMLSource(html)) : "";

  function load() {
    lastHTML = html;
    source = customHTMLSource(html);
  }

  function setHTML(newHTML: string) {
    html = lastHTML = newHTML;
    dispatch("change", html);
  }

  function onInput(event: Event) {
    source = (event.target as HTMLTextAreaElement).value;
    setHTML(toCustomHTMLSignature(source));
  }

  function toSource() {
    source = html ?? "";
    setHTML(toCustomHTMLSignature(source));
  }

  function toTextEditor() {
    if (source.trim() && !confirm($t`The text editor removes the styling of your HTML. Continue?`)) {
      return;
    }
    setHTML(customHTMLSource(html)); // sanitized
  }
</script>

<style>
  .source-header {
    align-items: center;
    padding: 4px 8px;
    gap: 8px;
  }
  .source {
    font-family: monospace;
    padding: 8px;
    resize: vertical;
  }
  .hint {
    font-size: small;
    opacity: 70%;
    padding: 4px 8px;
  }
  .preview {
    min-height: 3em;
    padding: 8px;
    contain: paint;
    background-color: white;
    color: black;
  }
  /* A click on a link would leave the app */
  .preview :global(*) {
    pointer-events: none !important;
  }
</style>
