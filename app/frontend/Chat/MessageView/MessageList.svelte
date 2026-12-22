<vbox flex class="background">
  <div class="scroll" bind:this={scrollE} on:scroll={onScroll}>
    <div bind:this={topSpaceE}></div>
    {#each shown as index (all[index])}
      <vbox class="row" use:observeRow={all[index]}>
        <DateSeparator message={all[index]} previousMessage={all[index - 1]} />
        <slot name="message" message={all[index]} previousMessage={all[index - 1]} />
      </vbox>
    {/each}
    <div bind:this={bottomSpaceE}></div>
  </div>
</vbox>

<script lang="ts">
  /**
   * Shows the messages of a chat, newest at the bottom.
   *
   * A chat can have tens of thousands of messages, so only the rows on screen
   * and one screen above and below are in the DOM. Empty space stands in for
   * the other messages: their measured height, or the average height for
   * messages that were never shown.
   *
   * What the user sees must not move, not even by 1px, when rows are added or
   * removed above it, or when a row above changes height (an image or email
   * body loads). So after each change, the first row on screen (the anchor)
   * goes back to where it was. We take the difference out of the empty space
   * above, not the scroll position, so that the scroll bar doesn't move either.
   * Only when there is no space left above, we change the scroll position.
   *
   * Row positions are computed from the row heights that the `ResizeObserver`
   * reported, i.e. what was last painted. It reports before the browser paints,
   * so the corrections never appear on screen. Rows must only be added outside
   * of it, i.e. in scroll events or in an animation frame, otherwise the
   * browser paints them before it reports their height.
   */
  import type { Message } from "../../../logic/Abstract/Message";
  import DateSeparator from "./DateSeparator.svelte";
  import type { Collection } from "svelte-collections";
  import { onMount } from "svelte";

  export let messages: Collection<Message>;

  $: sortedMessages = messages.sortBy(msg => msg.sent.getTime());
  $: $sortedMessages, onMessagesChanged();

  /** All messages, sorted. A copy, so that we see where the rows went after a change. */
  let all: Message[] = [];
  /** The `sortedMessages` that `all` is from */
  let allFrom: Collection<Message>;
  /** Index range in `all` of the messages that have a row in the DOM */
  let start = 0;
  let end = 0;
  /** Numbers, not the messages, because Svelte re-renders all rows of an `{#each}` over objects whenever the array changes */
  $: shown = Array.from({ length: end - start }, (_, i) => start + i);

  let scrollE: HTMLDivElement;
  let topSpaceE: HTMLDivElement;
  let bottomSpaceE: HTMLDivElement;
  /** Height in px of the empty space for the messages before `start` and after `end`.
   * Set on the DOM directly, because it must change together with `scrollTop`. */
  let topSpace = 0;
  let bottomSpace = 0;
  /** Measured row height in px of all messages that were shown */
  const heights = new Map<Message, number>();
  let heightSum = 0;
  /** The user scrolled to the newest message, so keep showing it */
  let atBottom = true;
  /** The message of the first row that starts on screen, and its position in px from the top of the scroll content */
  let anchor: Message;
  let anchorPos = 0;
  /** `scrollTop` that we set, to tell our scroll events from the user's */
  let ourScrollTop = -1;
  /** `scrollHeight` at the last scroll */
  let previousScrollHeight = 0;

  function onMessagesChanged() {
    if (!scrollE) { // not yet mounted, see `onMount()`
      return;
    }
    let newAll = sortedMessages.contents;
    if (allFrom != sortedMessages || start == end) { // another chat or search, or the first messages arrived
      allFrom = sortedMessages;
      heights.clear();
      heightSum = 0;
      atBottom = true;
      start = end = newAll.length;
      setSpace(heightOfAll(newAll), 0);
    } else {
      if (newAll.at(-1) != all.at(-1) && newAll.at(-1)?.outgoing) { // We sent it, so show it
        atBottom = true;
      }
      let index = new Map(newAll.map((msg, i) => [msg, i]));
      let kept = all.slice(start, end).map(msg => index.get(msg)).filter(i => i != null);
      let newStart = kept.length ? Math.min(...kept) : Math.min(start, newAll.length);
      let newEnd = end == all.length ? newAll.length // show new messages at the bottom
        : kept.length ? Math.max(...kept) + 1 : newStart;
      // Messages added or removed outside the rows only change the space for them.
      // Same for `scrollTop`, so that the rows don't move.
      let addedAbove = newStart == start ? 0 : Math.round(heightOfAll(newAll.slice(0, newStart)) - heightOfAll(all.slice(0, start))); // whole px, because the browser rounds `scrollTop`
      setSpace(topSpace + addedAbove, bottomSpace + heightOfAll(newAll.slice(newEnd)) - heightOfAll(all.slice(end)));
      if (addedAbove && !atBottom) {
        setScrollTop(scrollE.scrollTop + addedAbove);
      }
      anchorPos += addedAbove;
      start = newStart;
      end = newEnd;
    }
    all = newAll;
    keepAnchor();
    updateRows();
  }

  function onScroll() {
    if (!scrollE || scrollE.scrollTop == ourScrollTop) {
      return;
    }
    ourScrollTop = -1; // The user may come back to the same place
    let scrollHeight = scrollE.scrollHeight;
    let isUser = scrollHeight == previousScrollHeight; // The browser scrolls as well, when the messages get less tall, e.g. while an image loads
    previousScrollHeight = scrollHeight;
    atBottom = scrollHeight - scrollE.clientHeight - scrollE.scrollTop < 2 || atBottom && !isUser;
    setAnchor();
    updateRows();
  }

  /** Adds the rows that are on screen or up to one screen away. Removes rows further away. */
  function updateRows() {
    if (!scrollE?.clientHeight) { // destroyed or hidden
      return;
    }
    let viewTop = scrollE.scrollTop;
    let viewHeight = scrollE.clientHeight;
    let viewBottom = viewTop + viewHeight;
    let rowsTop = topSpace;
    let rowsBottom = rowsTop;
    for (let i = start; i < end; i++) {
      rowsBottom += heightOf(all[i]);
    }
    if ((viewBottom < rowsTop && start > 0) || (viewTop > rowsBottom && end < all.length)) {
      jumpTo(viewTop, viewHeight, rowsTop, rowsBottom);
      return;
    }
    let newStart = start;
    let newEnd = end;
    let newTopSpace = topSpace;
    let newBottomSpace = bottomSpace;
    if (rowsTop > viewTop - viewHeight) {
      // The `ResizeObserver` takes the space for these rows from `topSpace`
      newStart = Math.max(0, start - Math.ceil((rowsTop - viewTop + viewHeight) / averageHeight()));
    } else if (!hasSelectedText()) {
      for (let msg = all[newStart]; heights.has(msg) && rowsTop + heights.get(msg) < viewTop - 2 * viewHeight; msg = all[newStart]) {
        rowsTop += heights.get(msg);
        newTopSpace += heights.get(msg);
        newStart++;
      }
    }
    if (rowsBottom < viewBottom + viewHeight) {
      newEnd = Math.min(all.length, end + Math.ceil((viewBottom + viewHeight - rowsBottom) / averageHeight()));
      for (let i = end; i < newEnd; i++) {
        newBottomSpace -= heightOf(all[i]);
      }
    } else if (!hasSelectedText()) {
      for (let msg = all[newEnd - 1]; heights.has(msg) && rowsBottom - heights.get(msg) > viewBottom + 2 * viewHeight; msg = all[newEnd - 1]) {
        rowsBottom -= heights.get(msg);
        newBottomSpace += heights.get(msg);
        newEnd--;
      }
    }
    start = newStart;
    end = newEnd;
    setSpace(newTopSpace, newEnd == all.length ? 0 : Math.max(0, newBottomSpace));
  }

  /** Keep the rows while text is selected, because the user may scroll before copying it */
  function hasSelectedText(): boolean {
    let selection = scrollE.ownerDocument.getSelection();
    return !selection.isCollapsed && scrollE.contains(selection.anchorNode);
  }

  /** The user dragged the scroll bar far away from the rows. Shows the messages that are there in the same proportion. */
  function jumpTo(viewTop: number, viewHeight: number, rowsTop: number, rowsBottom: number) {
    let scrollHeight = rowsBottom + bottomSpace;
    let index = viewTop < rowsTop
      ? Math.floor(start * viewTop / rowsTop)
      : end + Math.floor((all.length - end) * (viewTop - rowsBottom) / bottomSpace);
    start = Math.min(index, all.length - 1);
    end = Math.min(all.length, start + Math.ceil(2 * viewHeight / averageHeight()));
    let space = start > 0 ? viewTop : 0;
    setSpace(space, end == all.length ? 0 : Math.max(0, scrollHeight - space - heightOfAll(all.slice(start, end))));
    anchor = all[start];
    anchorPos = space;
  }

  const resizeObserver = new ResizeObserver(entries => {
    if (!scrollE?.clientHeight) { // hidden
      return;
    }
    for (let entry of entries) {
      let msg = rowMessages.get(entry.target);
      if (msg) {
        let height = entry.borderBoxSize[0].blockSize;
        heightSum += height - (heights.get(msg) ?? 0);
        heights.set(msg, height);
      }
    }
    keepAnchor();
    requestAnimationFrame(updateRows);
  });
  /** row element -> its message */
  const rowMessages = new WeakMap<Element, Message>();

  function observeRow(rowE: HTMLElement, message: Message) {
    rowMessages.set(rowE, message);
    resizeObserver.observe(rowE);
    return {
      destroy: () => resizeObserver.unobserve(rowE),
    };
  }

  onMount(() => {
    scrollE.addEventListener("mousewheel", event => event.stopPropagation(), { passive: true }); // Only one component should use the scroll wheel at a time, like `Scroll`
    resizeObserver.observe(scrollE);
    onMessagesChanged();
    return () => resizeObserver.disconnect();
  });

  /** Puts the anchor row back to where the user saw it */
  function keepAnchor() {
    if (atBottom) {
      setSpace(heightOfAll(all.slice(0, start)), bottomSpace);
      setScrollTop(scrollE.scrollHeight);
      return;
    }
    let delta = positionOf(anchor) - anchorPos;
    if (!delta) {
      return;
    }
    // Whole px for `scrollTop`, because the browser rounds it. The fraction goes into `topSpace`.
    let scroll = start > 0 && topSpace >= delta ? 0 : Math.ceil(delta - topSpace);
    setSpace(topSpace - delta + scroll, bottomSpace);
    setScrollTop(scrollE.scrollTop + scroll);
    anchorPos += scroll;
  }

  function setAnchor() {
    let viewTop = scrollE.scrollTop;
    let pos = topSpace;
    for (let i = start; i < end; i++) {
      let msg = all[i];
      anchor = msg;
      anchorPos = pos;
      if (pos >= viewTop) {
        return;
      }
      pos += heights.get(msg) ?? 0;
    }
  }

  /** Position in px from the top of the scroll content, as last painted */
  function positionOf(message: Message): number {
    let pos = topSpace;
    for (let i = start; i < end; i++) {
      let msg = all[i];
      if (msg == message) {
        return pos;
      }
      pos += heights.get(msg) ?? 0;
    }
    return anchorPos;
  }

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
    let images = message.attachments.contents.filter(att => att.mimeType?.startsWith("image/")).length;
    let files = message.attachments.length - images;
    return 40 + text.length * 0.5 + linkPreviews * 80 + images * 240 + files * 40;
  }

  function heightOfAll(messages: Message[]): number {
    return messages.reduce((sum, message) => sum + heightOf(message), 0);
  }

  function averageHeight(): number {
    return heights.size ? heightSum / heights.size : 80;
  }

  function setSpace(top: number, bottom: number) {
    topSpace = top;
    bottomSpace = bottom;
    topSpaceE.style.height = top + "px";
    bottomSpaceE.style.height = bottom + "px";
  }

  function setScrollTop(scrollTop: number) {
    scrollE.scrollTop = scrollTop;
    ourScrollTop = scrollE.scrollTop;
    previousScrollHeight = scrollE.scrollHeight;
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
  overflow-wrap: anywhere;
  overflow-anchor: none; /* We keep the rows in place ourselves, see above */
  padding-block-end: 14px;
}
</style>
