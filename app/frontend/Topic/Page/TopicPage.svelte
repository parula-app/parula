<!-- Capture, because the inside stops some of them, e.g. `Scroll` the wheel -->
<vbox class="topic-page-container" flex
  on:wheel|capture={onUserInput} on:pointerdown|capture={onUserInput} on:keydown|capture={onUserInput}>
  <hbox class="toolbar">
    <HTMLEditorToolbar {editor} />
    <hbox class="buttons">
      <RoundButton
        label={$t`Save`}
        icon={SaveIcon}
        onClick={onSave}
        border={false}
        iconSize="24px"
        />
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
        <MenuItem
          classes="danger"
          label={$t`Delete topic`}
          tooltip={$t`Delete topic ${topic.name} including all contents`}
          icon={TrashIcon}
          onClick={onDelete} />
      </ButtonMenu>
    </hbox>
  </hbox>
  <Scroll bind:this={scroll} on:scroll={onScroll}>
    <Paper>
      <vbox class="topic-page" flex bind:offsetHeight={pageHeight}>
        <hbox class="title">
          <input type="text" bind:value={topic.name}
            on:keydown={event => catchErrors(() => onKeyEnter(event, onTitleEnter))}/>
        </hbox>
        <!-- Only for the sections that have items. Not "Notes" alone. -->
        {#if sections.length}
          <hbox class="section-buttons" bind:this={sectionButtonsE}>
            <Button
              label={$t`Notes`}
              icon={NotesIcon}
              iconSize="14px"
              selected={currentSection == "notes"}
              onClick={() => onSectionButton("notes")}
              />
            {#each sections as section (section.type)}
              <Button
                label={section.app.name}
                icon={section.app.icon}
                iconSize="14px"
                selected={currentSection == section.type}
                onClick={() => onSectionButton(section.type)}
                />
            {/each}
            <Button
              label={allExpanded ? $t`Collapse all` : $t`Expand all`}
              icon={allExpanded ? CollapseAllIcon : ExpandAllIcon}
              iconSize="14px"
              iconOnly
              classes="expand-all"
              onClick={onExpandAll}
              />
          </hbox>
        {/if}
        <vbox class="content" flex bind:this={sectionEs.notes}>
          <HTMLEditor bind:html={pageHTML} bind:editor {extraExtensions}
            on:change={onChange} />
        </vbox>
        <!-- Contacts also without items, for the button to add the first -->
        {#each kSections.filter(section => sections.includes(section) || section.type == TopicLinkType.Person) as section (section.type)}
          <vbox class="section" bind:this={sectionEs[section.type]}>
            <TopicSection {topic} type={section.type} app={section.app} hasItems={sections.includes(section)}
              bind:expanded={expanded[section.type]} />
          </vbox>
        {/each}
        <hbox class="footer font-smallest value">
          {#if $topic.lastMod}
            <hbox>{$topic.lastModBy ? $t`Changed ${getDateTimeString($topic.lastMod)} by ${$topic.lastModBy}` : $t`Changed ${getDateTimeString($topic.lastMod)}`}</hbox>
          {/if}
          {#if $topic.created}
            <hbox>{$topic.createdBy ? $t`Created ${getDateTimeString($topic.created)} by ${$topic.createdBy}` : $t`Created ${getDateTimeString($topic.created)}`}</hbox>
          {/if}
        </hbox>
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
  import TopicSection from "./TopicSection.svelte";
  import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
  import { contactsMustangApp } from "../../Contacts/ContactsMustangApp";
  import { calendarMustangApp } from "../../Calendar/CalendarMustangApp";
  import { filesMustangApp } from "../../Files/FilesMustangApp";
  import { mailMustangApp } from "../../Mail/MailMustangApp";
  import { chatMustangApp } from "../../Chat/ChatMustangApp";
  import Paper from "../../Shared/Paper.svelte";
  import Scroll from "../../Shared/Scroll.svelte";
  import ButtonMenu from "../../Shared/Menu/ButtonMenu.svelte";
  import MenuItem from "../../Shared/Menu/MenuItem.svelte";
  import RoundButton from "../../Shared/RoundButton.svelte";
  import Button from "../../Shared/Button.svelte";
  import NotesIcon from "lucide-svelte/icons/notebook-text";
  import ExpandAllIcon from "lucide-svelte/icons/chevron-down";
  import CollapseAllIcon from "lucide-svelte/icons/chevron-up";
  import SaveIcon from "lucide-svelte/icons/save";
  import MenuIcon from "lucide-svelte/icons/ellipsis";
  import ExportIcon from "lucide-svelte/icons/file-down";
  import TrashIcon from "lucide-svelte/icons/trash-2";
  import { onKeyEnter, saveBlobAsFile } from "../../Util/util";
  import { getDateTimeString } from "../../../logic/util/date";
  import { catchErrors } from "../../Util/error";
  import { gt, t } from "../../../l10n/l10n";
  import type { Editor } from "@tiptap/core";
  import { DOMSerializer } from "@tiptap/pm/model";
  import debounce from "lodash/debounce";
  import { mount, tick, unmount } from "svelte";

  export let topic: Topic;
  /** out: The subtopic whose heading is the last one above the top of the view, in the notes or in a section */
  export let scrolledTopic: Topic | null = null;

  let editor: Editor;
  let isMenuOpen = false;

  /** In the order of the page */
  const kSections = [
    { type: TopicLinkType.Person, app: contactsMustangApp },
    { type: TopicLinkType.Event, app: calendarMustangApp },
    { type: TopicLinkType.File, app: filesMustangApp },
    { type: TopicLinkType.EMail, app: mailMustangApp },
    { type: TopicLinkType.ChatMessage, app: chatMustangApp },
  ];
  $: links = topic.links;
  /** Those that this topic or its subtopics have items for */
  $: sections = $links && kSections.filter(section =>
    [topic, ...topic.descendants].some(each => each.links.contents.some(link => link.isInSection(section.type))));
  let expanded = Object.fromEntries(kSections.map(section => [section.type, true]));
  $: allExpanded = sections.every(section => expanded[section.type]);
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

  function onExpandAll() {
    expanded = Object.fromEntries(kSections.map(section => [section.type, !allExpanded]));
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
    let blocks = editorToBlocks();
    await applyPageBlocks(topic, blocks, (id) => contentRegistry.get(id));
    await topic.save();
  }

  const saveDebounced = debounce(() => onSave(), 1000);
  // Auto-save
  function onChange() {
    saveDebounced();
  }

  /** Converts the current TipTap document to neutral PageBlocks. */
  function editorToBlocks(): PageBlock[] {
    let serializer = DOMSerializer.fromSchema(editor.schema);
    let blocks: PageBlock[] = [];
    // Consecutive plain nodes (paragraphs etc.) are accumulated into a single text block.
    let htmlAccum = "";

    function flushText() {
      if (htmlAccum) {
        blocks.push({ kind: "text", html: htmlAccum });
        htmlAccum = "";
      }
    }

    editor.state.doc.forEach((node) => {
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
    if (topic.content.hasItems) {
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
    margin-block-end: 8px;
    margin-inline-end: 16px;
    font-size: 48px;
    font-weight: bold;
  }
  .section-buttons {
    position: sticky;
    top: 0;
    z-index: 1;
    gap: 6px;
    padding: 8px 4px;
    overflow-x: auto;
    scrollbar-width: none;
    background-color: var(--main-bg);
    border-block-end: 1px solid var(--border);
  }
  .section-buttons :global(button) {
    flex: none;
    font-size: 12px;
    padding: 2px 10px;
    border: none;
    box-shadow: 0px 1px 3px rgba(var(--shadow-color), 20%);
  }
  .section-buttons :global(.expand-all) {
    padding: 3px;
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
  .section {
    margin-block-start: 24px;
  }
  .content, .section {
    scroll-margin-block-start: 40px;
  }
  .footer {
    gap: 16px;
    margin-block: 40px 12px;
    padding-block-start: 12px;
    border-block-start: 1px solid var(--border);
    opacity: 70%;
  }
</style>
