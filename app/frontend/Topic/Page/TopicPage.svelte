<!-- Capture, because the inside stops some of them, e.g. `Scroll` the wheel -->
<vbox class="topic-page-container" flex
  on:wheel|capture={onUserInput} on:pointerdown|capture={onUserInput} on:keydown|capture={onUserInput}>
  <hbox class="toolbar">
    {#if !readonly}
      <HTMLEditorToolbar {editor} />
    {/if}
    <hbox class="buttons" bind:this={buttonsE}>
      {#if !readonly}
        <!-- The size of the editor buttons on the left -->
        <RoundButton
          label={$t`Save`}
          icon={SaveIcon}
          onClick={onSave}
          border={false}
          iconSize="16px"
          padding="5px"
          />
        <RoundButton
          label={$t`Share`}
          tooltip={isShared ? $t`Shared with other people` : null}
          icon={ShareIcon}
          selected={isShared}
          disabled={!topic.parent && $t`Please share the sub-topics`}
          onClick={event => { shareAnchor = event.currentTarget as HTMLElement; isShareOpen = !isShareOpen; }}
          border={false}
          iconSize="16px"
          padding="5px"
          />
      {/if}
      <ButtonMenu bind:isMenuOpen={isMenuOpen}>
        <RoundButton
          slot="control"
          tooltip={$t`More actions`}
          icon={MenuIcon}
          onClick={() => isMenuOpen = !isMenuOpen}
          classes="plain"
          border={false}
          iconSize="24px"
          />
        <MenuItem
          label={$t`Export as Markdown text`}
          tooltip={$t`Save this topic as MarkDown file`}
          icon={ExportIcon}
          onClick={() => onExport("text/markdown")} />
        <MenuItem
          label={$t`Export as HTML`}
          tooltip={$t`Save this topic as an HTML file`}
          icon={ExportIcon}
          onClick={() => onExport("text/html")} />
        {#if topic.canMove}
          <MenuItem
            label={$t`Move to another topic…`}
            icon={MoveIcon}
            onClick={() => isMoving = true} />
        {/if}
        {#if imp?.topic == topic}
          <MenuItem
            label={$t`Remove from my topics`}
            tooltip={$t`${imp.share.ownerName} keeps it.`}
            icon={RemoveIcon}
            onClick={onDelete} />
        {:else if !readonly}
          <MenuItem
            classes="danger"
            label={$t`Delete topic`}
            tooltip={$t`Delete topic ${topic.name} including all contents`}
            icon={TrashIcon}
            onClick={onDelete} />
        {/if}
      </ButtonMenu>
    </hbox>
  </hbox>
  <!-- Outside of the toolbar -->
  <Popup bind:popupOpen={isShareOpen} popupAnchor={shareAnchor} placement="bottom-end" boundaryElSel="body" topLayer>
    <SharePopup {topic} on:close={() => isShareOpen = false} />
  </Popup>
  <Popup bind:popupOpen={isMoving} popupAnchor={buttonsE} placement="bottom-end" boundaryElSel="body" topLayer>
    <TopicPicker moving={topic} onChoose={parent => topic.moveTo(parent)} on:close={() => isMoving = false} />
  </Popup>
  <Scroll bind:this={scroll} on:scroll={onScroll}>
    <Paper>
      <vbox class="topic-page" flex bind:offsetHeight={pageHeight}>
        {#if imp?.topic == topic}
          <ReceivedShareBar {imp} bind:selectedTopic={topic} onMove={() => isMoving = true} />
        {/if}
        <hbox class="title">
          <input type="text" bind:value={topic.name} readonly={readonly}
            on:keydown={event => catchErrors(() => onKeyEnter(event, onTitleEnter))}/>
        </hbox>
        <!-- Only for the sections that have items. Not "Notes" alone. -->
        {#if sections.length}
          <TopicSectionButtons {sections} {currentSection} {onSectionButton} bind:expanded bind:sectionButtonsE />
        {/if}
        <vbox class="content" flex bind:this={sectionEs.notes}>
          <HTMLEditor bind:html={pageHTML} bind:editor {extraExtensions}
            on:change={onChange} />
        </vbox>
        <TopicSections {topic} {sections} bind:expanded bind:sectionEs />
        <TopicFooter {topic} />
      </vbox>
    </Paper>
  </Scroll>
</vbox>

<script lang="ts" context="module">
  import type { Topic } from "../../../logic/Topic/Topic";

  /** Where the user was on the page of each topic, to come back there.
   * Only at runtime. */
  const scrollPositions = new WeakMap<Topic, number>();
</script>

<script lang="ts">
  import type { PageContent } from "../../../logic/Topic/PageContent";
  import { toPageBlocks, applyPageBlocks, type PageBlock } from "../../../logic/Topic/PageBlock";
  import { TopicHeadingID } from "./TopicHeadingID";
  import { EmbeddedContent, type EmbeddedRenderer } from "../../Shared/Editor/EmbeddedContent";
  import HTMLEditor from "../../Shared/Editor/HTMLEditor.svelte";
  import HTMLEditorToolbar from "../../Shared/Editor/HTMLEditorToolbar.svelte";
  import ImageEdit from "./ImageEdit.svelte";
  import TopicSections, { kSections } from "./TopicSections.svelte";
  import TopicSectionButtons from "./TopicSectionButtons.svelte";
  import TopicFooter from "./TopicFooter.svelte";
  import Paper from "../../Shared/Paper.svelte";
  import Scroll from "../../Shared/Scroll.svelte";
  import ButtonMenu from "../../Shared/Menu/ButtonMenu.svelte";
  import MenuItem from "../../Shared/Menu/MenuItem.svelte";
  import RoundButton from "../../Shared/RoundButton.svelte";
  import SharePopup from "../Share/SharePopup.svelte";
  import ShareIcon from "../../Shared/ShareIcon.svelte";
  import { publishedBranch } from "../../../logic/Topic/Share/TopicShare";
  import SaveIcon from "lucide-svelte/icons/save";
  import MenuIcon from "lucide-svelte/icons/ellipsis";
  import ExportIcon from "lucide-svelte/icons/file-down";
  import TrashIcon from "lucide-svelte/icons/trash-2";
  import MoveIcon from "lucide-svelte/icons/folder-input";
  import RemoveIcon from "lucide-svelte/icons/circle-minus";
  import TopicPicker from "../Picker/TopicPicker.svelte";
  import Popup from "../../Shared/Popup.svelte";
  import ReceivedShareBar from "../Import/ReceivedShareBar.svelte";
  import { TopicImport } from "../../../logic/Topic/Import/TopicImport";
  import { onKeyEnter, saveBlobAsFile } from "../../Util/util";
  import { catchErrors } from "../../Util/error";
  import { gt, t } from "../../../l10n/l10n";
  import type { Editor } from "@tiptap/core";
  import { DOMSerializer, type Node } from "@tiptap/pm/model";
  import debounce from "lodash/debounce";
  import { mount, onDestroy, tick, unmount } from "svelte";

  export let topic: Topic;
  /** out: The subtopic whose heading is the last one above the top of the view, in the notes or in a section */
  export let scrolledTopic: Topic | null = null;

  let editor: Editor;
  let isMenuOpen = false;
  let isShareOpen = false;
  let shareAnchor: HTMLElement;
  $: publishedBranches = topic.account.publishedBranches;
  /** The topic or one of its parents is shared */
  $: isShared = $publishedBranches && !!publishedBranch(topic);
  let isMoving = false;
  let buttonsE: HTMLElement;

  $: imports = topic.account.imports;
  /** Someone shared this topic, or a topic above it, with the user */
  $: imp = $imports && TopicImport.of(topic);
  $: readonly = $imp?.readonly;
  // Without an update event, which would save the topic
  $: editor?.setEditable(!readonly, false);

  $: links = topic.links;
  /** Those that this topic or its subtopics have items for */
  $: sections = $links && kSections.filter(section =>
    [topic, ...topic.descendants].some(each => each.links.contents.some(link => link.isInSection(section.type))));
  let expanded = Object.fromEntries(kSections.map(section => [section.type, true]));
  /** "notes" or the `TopicLinkType` of the section, for the scroll position */
  let sectionEs: Record<string, HTMLElement> = {};
  let sectionButtonsE: HTMLElement;
  /** The top one in the view */
  let currentSection = "notes";
  /** From the section button, until the user scrolls himself.
   * The last sections often cannot scroll up to the top. */
  let clickedSection: string | null = null;
  let scroll: Scroll;
  let pageHeight: number;
  /** The saved scroll position of the topic, until the user scrolls himself.
   * Applied again while the sections load and the page grows. */
  let restoreScrollTop: number | null = null;
  $: pageHeight, restoreScroll();

  // Maps contentID (stable UUID) → live PageContent object for this editing session
  let contentRegistry = new Map<string, PageContent>();

  let imageRenderer: EmbeddedRenderer = (target, content, deleteNode) => {
    let instance = mount(ImageEdit, {
      target,
      props: { topic: content.topic, image: content, onDelete: deleteNode },
    });
    return { destroy: () => unmount(instance) };
  };

  // Configured once; getContent closes over the stable Map reference so it
  // sees updated entries after topic navigation triggers a registry rebuild.
  let extraExtensions = [
    EmbeddedContent.configure({
      getContent: (id: string) => contentRegistry.get(id) ?? null,
      renderers: { image: imageRenderer },
    }),
    TopicHeadingID,
  ];

  let pageHTML: string;
  $: topic, reload();
  function reload() {
    saveDebounced.flush(); // The last change of the topic before
    scrolledTopic = null;
    restoreScrollTop = scrollPositions.get(topic) ?? 0;
    restoreScroll();
    contentRegistry.clear();
    pageHTML = blocksToHTML(toPageBlocks(topic, (content) => {
      let id = crypto.randomUUID();
      contentRegistry.set(id, content);
      return id;
    }));
  }

  /** Converts neutral PageBlocks to the TipTap-specific HTML the editor parses. */
  function blocksToHTML(blocks: PageBlock[]): string {
    let html = "";
    for (let block of blocks) {
      if (block.kind === "text") {
        html += block.html;
      } else if (block.kind === "embed") {
        html += `<div data-type="embedded-content" data-content-type="${block.contentType}" data-content-id="${block.contentID}"></div>`;
      } else if (block.kind === "heading") {
        let idAttr = block.topicID ? ` data-topic-id="${block.topicID}"` : "";
        html += `<h${block.level}${idAttr}>${escapeHTML(block.text)}</h${block.level}>`;
      }
    }
    return html || "<p></p>";
  }

  function escapeHTML(s: string): string {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  async function onSectionButton(section: string) {
    expanded[section] = true;
    currentSection = clickedSection = section;
    await tick();
    sectionEs[section].scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function restoreScroll() {
    if (restoreScrollTop != null) {
      scroll?.scrollTo(restoreScrollTop);
    }
  }

  function onUserInput() {
    restoreScrollTop = null;
    clickedSection = null;
  }

  function onScroll(event: UIEvent) {
    let scrollE = event.target as HTMLElement;
    if (!scrollE.isConnected) {
      return; // closed right after a scroll, before the browser sent its event
    }
    if (restoreScrollTop == null) {
      scrollPositions.set(topic, scrollE.scrollTop);
    }
    let all = ["notes", ...sections.map(section => section.type)];
    // Under the section buttons, if there are any. Some leeway for the `scroll-margin-block-start` of the sections
    let top = (sections.length ? sectionButtonsE.getBoundingClientRect().bottom : scrollE.getBoundingClientRect().top) + 10;
    /** The section at the top of the view */
    let topSection = all.findLast(section => sectionEs[section]?.getBoundingClientRect().top <= top) ?? "notes";
    let heading = [...sectionEs[topSection].querySelectorAll<HTMLElement>("[data-topic-id]")]
      .findLast(heading => heading.getBoundingClientRect().top <= top);
    let scrolled = topic.descendants.find(each => each.id == heading?.dataset.topicId) ?? null;
    // Svelte counts every assignment of an object as a change, which would restart the graph's animation
    if (scrolled != scrolledTopic) {
      scrolledTopic = scrolled;
    }
    if (!sections.length || clickedSection) {
      return; // no section buttons, or the button decides
    }
    // At the end, the last section, because it often cannot scroll up to the top
    currentSection = scrollE.scrollTop > 0 && scrollE.scrollTop + scrollE.clientHeight >= scrollE.scrollHeight - 1
      ? all.at(-1)
      : topSection;
  }

  async function onExport(mimeType: string) {
    await saveBlobAsFile(topic.toFile(mimeType));
  }

  async function onTitleEnter() {
    editor.commands.focus();
    await topic.save();
  }

  async function onSave() {
    await save(topic, editor.state.doc);
  }

  /** @param doc of the editor, also after it closed or showed another topic */
  async function save(topic: Topic, doc: Node) {
    let blocks = editorToBlocks(doc);
    let embedded = new Map(contentRegistry); // `reload()` clears it, maybe while we wait for a new sub-topic
    await applyPageBlocks(topic, blocks, (id) => embedded.get(id));
    await topic.save();
  }

  // Auto-save, with the topic and document of the change
  const saveDebounced = debounce((topic: Topic, doc: Node) => save(topic, doc), 1000);
  function onChange() {
    saveDebounced(topic, editor.state.doc);
  }
  // The last change. The editor is already gone.
  onDestroy(() => saveDebounced.flush());

  /** Converts the TipTap document to neutral PageBlocks. */
  function editorToBlocks(doc: Node): PageBlock[] {
    let serializer = DOMSerializer.fromSchema(doc.type.schema);
    let blocks: PageBlock[] = [];
    // Consecutive plain nodes (paragraphs etc.) are accumulated into a single text block.
    let htmlAccum = "";

    function flushText() {
      if (htmlAccum) {
        blocks.push({ kind: "text", html: htmlAccum });
        htmlAccum = "";
      }
    }

    doc.forEach((node) => {
      if (node.type.name === "embedded-content") {
        flushText();
        blocks.push({ kind: "embed", contentType: node.attrs.contentType, contentID: node.attrs.contentID });
      } else if (node.type.name === "heading") {
        flushText();
        if (node.textContent) {
          blocks.push({ kind: "heading", level: node.attrs.level as number, text: node.textContent, topicID: node.attrs.topicID ?? null });
        }
      } else {
        // Serialize to HTML and accumulate until interrupted by a heading or embed.
        let fragment = serializer.serializeNode(node);
        let div = document.createElement("div");
        div.appendChild(fragment);
        htmlAccum += div.innerHTML;
      }
    });
    flushText();
    return blocks;
  }

  async function onDelete() {
    if (imp && imp.topic != topic) {
      let ok = confirm(gt`Do you want to delete topic ${topic.name} for everyone who shares it, including the page and all its contents?`);
      if (!ok) {
        return;
      }
    } else if (topic.content.hasItems && !imp) {
      let ok = confirm(gt`Do you want to delete topic ${topic.name}, including the page and all its contents?`);
      if (!ok) {
        return;
      }
    }
    let parent = topic.parent;
    await topic.deleteIt();
    topic = parent;
  }
</script>

<style>
  .topic-page-container {
    margin-block-end: 4px;
    position: relative;
  }
  .toolbar {
    background-color: var(--leftbar-bg);
    color: var(--leftbar-fg);
    padding-block-end: 2px;
    justify-content: end;
  }
  .toolbar .buttons {
    align-items: center;
    justify-content: center;
    margin-inline-start: 24px;
    margin-inline-end: 4px;
  }
  .topic-page {
    margin-inline: 24px 12px;
    margin-block-start: 12px;
  }
  .title input {
    margin-block-start: 0px;
    margin-inline-end: 16px;
    font-size: 48px;
    font-weight: bold;
  }
  /* Grow with the text, so that the sections come after it, and the section buttons stay at the top */
  .content {
    min-height: 10em;
    flex-basis: auto;
  }
  .content :global(.html-editor),
  .content :global(.html-editor .ProseMirror) {
    height: auto;
    min-height: 100%;
  }
  .content {
    scroll-margin-block-start: 40px;
  }

  /* Only the line below the title, like in Parula, not the box of the Lookout inputs */
  :global(.lookout-window) .title input {
    padding: 1px 2px;
    border-width: 0 0 1px;
    border-radius: 0;
    border-color: var(--border);
  }
  :global(.lookout-window) .title input:focus {
    border-color: var(--input-focus);
  }
</style>
