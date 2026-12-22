<vbox flex class="background">
  <vbox class="scroll" bind:this={scrollE}
    on:scroll={() => catchErrors(onScroll)}
    on:mousewheel|passive|stopPropagation>
    <div class="space" style:height="{spaceAbove}px"></div>
    {#each shown as index (all[index])}
      <vbox class="row" use:observeRow={all[index]}>
        <DateSeparator message={all[index]} previousMessage={all[index - 1]} />
        <slot name="message" message={all[index]} previousMessage={all[index - 1]} />
      </vbox>
    {/each}
    <div class="space" style:height="{spaceBelow}px"></div>
  </vbox>
</vbox>

<script lang="ts">
  /**
   * Shows the messages of a chat, with the newest at the bottom.
   *
   * A chat can have many thousands of messages, so only those in the visible area, and one screen
   * above and below, are in the DOM. Empty space stands in for the others.
   *
   * The visible messages stay in place, whatever happens above them, e.g. older messages or images load:
   * We take the difference out of the empty space above, before the browser paints. We don't set `scrollTop`
   * for that, because that disturbs the user's scrolling. At the end of the chat, we stay at the end.
   */
  import type { Message } from "../../../logic/Abstract/Message";
  import type { Attachment } from "../../../logic/Abstract/Attachment";
  import type { ImageProps } from "../../../logic/Files/FileProps";
  import DateSeparator from "./DateSeparator.svelte";
  import { catchErrors } from "../../Util/error";
  import type { Collection } from "svelte-collections";
  import { onMount, tick } from "svelte";

  export let messages: Collection<Message>;

  $: sortedMessages = messages.sortBy(msg => msg.sent.getTime());

  /** All messages, oldest first */
  let all: Message[] = [];
  /** The messages in the DOM, from index `start` to before `end` in `all` */
  let start = 0;
  let end = 0;
  /** Numbers, not the messages, because Svelte re-renders all rows of an `{#each}` over objects whenever the array changes */
  $: shown = Array.from({ length: end - start }, (_, i) => start + i);
  /** Empty space for the messages before `start`, in px. So, this is where the `start` message is. */
  let spaceAbove = 0;
  /** Empty space for the messages from `end`, in px */
  let spaceBelow = 0;
  /** First message that starts in the visible area. It stays in place, until the user scrolls. */
  let anchor: Message;
  /** Height in px, as measured, or estimated if the message was never shown */
  const heights = new Map<Message, number>();

  let scrollE: HTMLDivElement;
  /** The user sees the newest message, so keep showing the newest */
  let isAtEnd = true;
  /** At the last scroll */
  let previousScrollHeight = 0;

  $: $sortedMessages, catchErrors(onMessagesChanged);
  let previousMessages: Collection<Message>;
  async function onMessagesChanged() {
    if (!scrollE) { // not mounted yet
      return;
    }
    let newAll = sortedMessages.contents;
    let newest = newAll.at(-1);
    if (messages != previousMessages || newest != all.at(-1) && newest?.outgoing) {
      previousMessages = messages;
      isAtEnd = true;
    }
    let first = all.slice(Math.max(all.indexOf(anchor), 0)).find(message => newAll.includes(message)); // The anchor, unless it was deleted
    if (isAtEnd || !first) {
      isAtEnd = true;
      all = newAll;
      start = all.length;
      spaceAbove = heightOfAll(all);
      showRows(spaceAbove - scrollE.clientHeight);
      return;
    }
    anchor = first;
    spaceAbove += heightOfAll(all.slice(start, all.indexOf(anchor)));
    all = newAll;
    start = all.indexOf(anchor);
    showRows(scrollE.scrollTop);
    await correctSpaceAbove();
  }

  async function onScroll() {
    if (!scrollE?.clientHeight) { // unmounted or hidden
      return;
    }
    let scrollHeight = scrollE.scrollHeight;
    let isUser = scrollHeight == previousScrollHeight; // The browser scrolls as well, when the messages get less tall, e.g. while an image loads
    previousScrollHeight = scrollHeight;
    isAtEnd = scrollHeight - scrollE.clientHeight - scrollE.scrollTop < 2 || isAtEnd && !isUser;
    await updateRows();
    if (!scrollE) { // unmounted
      return;
    }
    let position = spaceAbove;
    for (let i = start; i < end; i++) {
      anchor = all[i];
      if (position > scrollE.scrollTop - 1) {
        break;
      }
      position += heightOf(anchor);
    }
  }

  /** Renders more messages, if there are not enough around the visible area */
  async function updateRows() {
    if (!scrollE?.clientHeight) { // unmounted or hidden
      return;
    }
    let rowsBottom = spaceAbove + heightOfAll(all.slice(start, end));
    let top = scrollE.scrollTop;
    let viewHeight = scrollE.clientHeight;
    if (start > 0 && spaceAbove > top - viewHeight / 2 ||
        end < all.length && rowsBottom < top + viewHeight * 1.5) {
      showRows(top);
    }
    if (!isAtEnd && (spaceAbove < 0 || start == 0 && spaceAbove >= 1)) {
      await correctSpaceAbove();
    }
  }

  /** Renders the messages in the visible area, and one screen above and below
   * @param top Upper edge of the visible area. Like `scrollTop` */
  function showRows(top: number) {
    let viewHeight = scrollE.clientHeight;
    if (!viewHeight) { // Hidden. `updateRows()` adds them when it's shown.
      end = start;
      spaceBelow = heightOfAll(all.slice(end));
      return;
    }
    if (top > spaceAbove + heightOfAll(all.slice(start, end)) || top + viewHeight < spaceAbove) {
      // The user jumped far. Put the message that's probably there exactly at the upper edge.
      let position = 0;
      for (start = 0; start < all.length - 1 && position < top; start++) {
        position += heightOf(all[start]);
      }
      spaceAbove = top;
    }
    let keepRows = hasSelectedText();
    while (start < all.length && spaceAbove + heightOf(all[start]) < top - viewHeight && !keepRows) {
      spaceAbove += heightOf(all[start]);
      start++;
    }
    while (start > 0 && spaceAbove > top - viewHeight) {
      start--;
      spaceAbove -= heightOf(all[start]);
    }
    let previousEnd = end;
    let bottom = spaceAbove;
    for (end = start; end < all.length && (bottom < top + viewHeight * 2 || keepRows && end < previousEnd); end++) {
      bottom += heightOf(all[end]);
    }
    spaceBelow = heightOfAll(all.slice(end));
  }

  /** The empty space may get too small, or something may be left at the start of the chat,
   * because we take changes out of it, and only estimate the heights.
   * Corrects it, without moving what the user sees. */
  async function correctSpaceAbove() {
    if (!scrollE.clientHeight) { // hidden
      return;
    }
    let correction = Math.ceil(heightOfAll(all.slice(0, start)) - spaceAbove); // The browser rounds `scrollTop`
    let top = scrollE.scrollTop + correction;
    spaceAbove += correction;
    await tick();
    if (scrollE) {
      scrollE.scrollTop = top;
    }
  }

  /** The user may scroll before copying the text */
  function hasSelectedText(): boolean {
    let selection = scrollE.ownerDocument.getSelection();
    return !selection.isCollapsed && scrollE.contains(selection.anchorNode);
  }

  /** Called after layout, before the browser paints */
  const resizeObserver = new ResizeObserver(() => {
    if (!scrollE?.clientHeight) { // unmounted or hidden
      return;
    }
    let anchorIndex = all.indexOf(anchor);
    let grownAbove = 0;
    for (let i = start; i < end; i++) {
      let height = rows.get(all[i]).getBoundingClientRect().height;
      if (i < anchorIndex) {
        grownAbove += height - heightOf(all[i]);
      }
      heights.set(all[i], height);
    }
    if (isAtEnd) {
      scrollE.scrollTop = scrollE.scrollHeight;
      previousScrollHeight = scrollE.scrollHeight;
    } else {
      spaceAbove -= grownAbove;
    }
    setTimeout(() => catchErrors(updateRows)); // Rendering rows right here causes "ResizeObserver loop" errors
  });
  const rows = new Map<Message, HTMLElement>();
  function observeRow(row: HTMLElement, message: Message) {
    rows.set(message, row);
    resizeObserver.observe(row);
    return {
      destroy() {
        rows.delete(message);
        resizeObserver.unobserve(row);
      },
    };
  }

  onMount(() => {
    resizeObserver.observe(scrollE);
    return () => resizeObserver.disconnect();
  });

  onMount(() => catchErrors(onMessagesChanged));

  /** Whether the messages show a preview of their links. TODO Not implemented yet */
  const isShowingLinkPreview = false;

  /** Height of the message in px, as measured, or estimated if it was never shown */
  function heightOf(message: Message): number {
    let height = heights.get(message);
    if (height) {
      return height;
    }
    let text = message.rawText ?? message.rawHTMLDangerous ?? ""; // `.text` is slow, because it converts the HTML
    let linkPreviews = isShowingLinkPreview ? text.split("://").length - 1 : 0;
    let attachments = message.attachments.contents.reduce((sum, attachment) => sum + heightOfAttachment(attachment), 0);
    height = 40 + text.length * 0.5 + linkPreviews * 80 + attachments;
    heights.set(message, height);
    return height;
  }

  /** As `Attachment.svelte` shows it: An image is at most 280px wide and 320px tall */
  function heightOfAttachment(attachment: Attachment): number {
    if (!attachment.mimeType?.startsWith("image/")) {
      return 40;
    }
    let { width, height } = (attachment.props ?? {}) as ImageProps;
    return width && height ? height * Math.min(280 / width, 320 / height, 1) : 240;
  }

  function heightOfAll(messages: Message[]): number {
    return messages.reduce((sum, message) => sum + heightOf(message), 0);
  }
</script>

<style>
.background {
  box-shadow: 2px 0px 6px 0px rgba(0, 0, 0, 10%) inset;
}
.scroll {
  flex: 1 0 0;
  overflow-y: auto;
  overflow-x: hidden;
  overflow-anchor: none; /* We do that ourselves */
  overflow-wrap: anywhere;
  padding-block-end: 14px;
}
.space {
  flex: none;
}
</style>
