<vbox flex class="background">
  <vbox class="scroll" bind:this={boundScrollE}
    on:scroll={() => catchErrors(onScroll)}
    on:mousewheel|passive|stopPropagation>
    <vbox class="messages">
      <div style="height: {spaceAbove}px"></div>
      {#each shown as index (all[index])}
        <vbox use:observeRow={all[index]}>
          <DateSeparator message={all[index]} previousMessage={all[index - 1]} />
          <slot name="message" message={all[index]} previousMessage={all[index - 1]} />
        </vbox>
      {/each}
      <div style="height: {spaceBelow}px"></div>
    </vbox>
  </vbox>
</vbox>

<script lang="ts">
  /**
   * Shows the messages of a chat, with the newest at the bottom.
   *
   * A chat can have many thousands of messages, so only those in or near the visible area are in the DOM.
   * Empty space above and below stands in for the others. @see MessageHeights
   *
   * What the user sees must not move when older messages are loaded, new ones arrive, images load etc.:
   * We remember where the first visible message is (`anchor`). When something above it changed,
   * we take the difference out of the empty space above, before the browser paints.
   * That way, the scroll bar doesn't move either. Setting `scrollTop` would disturb a running scroll.
   * At the end of the chat, the view stays at the end, so that the user sees the new messages.
   *
   * What doesn't work in Chromium:
   * - `flex-direction: column-reverse`, to scroll from the bottom: The view jumps,
   *   when an image above loads in the same moment as the user scrolls.
   * - Scroll anchoring of the browser: After the user jumped far, it sees only the empty space,
   *   takes the wrong element as anchor, and later moves the view.
   */
  import type { Message } from "../../../logic/Abstract/Message";
  import DateSeparator from "./DateSeparator.svelte";
  import { catchErrors } from "../../Util/error";
  import type { Collection } from "svelte-collections";
  import { onMount, tick } from "svelte";

  export let messages: Collection<Message>;

  $: sortedMessages = messages.sortBy(msg => msg.sent.getTime());

  /** All messages of the chat, oldest first */
  let all: Message[] = [];
  /** The messages in the DOM, as index in `all`.
   * Not as objects, because Svelte would re-render all of them on each change. */
  let shown: number[] = [];
  /** Height of the messages that are not in the DOM, in px */
  let spaceAbove = 0;
  let spaceBelow = 0;

  let boundScrollE: HTMLDivElement;
  /** Unlike `boundScrollE`, not null after unmounting, because scroll events and `await`s may still be pending then.
   * It has no height then, like when it's hidden, so we do nothing. */
  let scrollE: HTMLDivElement;
  let width = 0;
  let heights: MessageHeights;
  const rows = new Map<Message, HTMLElement>();
  /** Follow the new messages, until the user scrolls up */
  let isAtEnd = true;
  /** The message that must not move, and its `positionOf()` */
  let anchor: Message | null = null;
  let anchorPosition = 0;

  $: $sortedMessages, catchErrors(onMessagesChanged);
  let previousMessages: Collection<Message>;
  async function onMessagesChanged() {
    if (!scrollE) { // Not mounted yet. Not in `$:`, because each `scrollE.scrollTop = ` would trigger it.
      return;
    }
    let shownMessages = shown.map(index => all[index]);
    let previousNewest = all.at(-1);
    all = sortedMessages.contents;
    shown = shownMessages.map(message => all.indexOf(message)).filter(index => index >= 0);

    let newest = all.at(-1);
    if (messages != previousMessages) {
      previousMessages = messages;
      heights = new MessageHeights();
      isAtEnd = true;
    } else if (newest != previousNewest && newest?.outgoing) {
      isAtEnd = true;
    }
    if (!isAtEnd && !all.includes(anchor)) {
      findAnchor();
    }
    await updateRows();
    await syncSpaceAbove();
  }

  /** Upper edge of the row. Same unit as `scrollTop`, so scrolling doesn't change it. */
  function positionOf(row: HTMLElement): number {
    return row.getBoundingClientRect().top - scrollE.getBoundingClientRect().top + scrollE.scrollTop;
  }

  /** Takes the first message which is entirely visible, or else the one which fills the visible area. */
  function findAnchor() {
    let top = scrollE.scrollTop;
    let bottom = top + scrollE.clientHeight;
    anchor = null;
    for (let index of shown) {
      let row = rows.get(all[index]);
      let position = positionOf(row);
      if (position < bottom && position + row.offsetHeight > top) {
        anchor = all[index];
        anchorPosition = position;
      }
      if (position >= top) {
        break;
      }
    }
    if (!anchor) { // The user jumped far, to messages that are not in the DOM
      let end = 0;
      for (let i = 0; i < all.length && end <= top; i++) {
        anchor = all[i];
        anchorPosition = end;
        end += heights.get(anchor);
      }
    }
  }

  /** Moves the anchor back to where it was */
  async function keepPosition() {
    if (isAtEnd) {
      anchor = null;
      setScrollTop(scrollE.scrollHeight);
      return;
    }
    let row = rows.get(anchor);
    if (!row) {
      return;
    }
    spaceAbove -= positionOf(row) - anchorPosition;
    if (spaceAbove < 0 || shown[0] == 0 && spaceAbove >= 1) { // Not enough space there, or some left over at the start
      await syncSpaceAbove();
    }
  }

  /** Corrects the empty space to the height of the messages there, without moving what the user sees */
  async function syncSpaceAbove() {
    if (isAtEnd || !shown.length || !scrollE.clientHeight) {
      return;
    }
    let change = Math.ceil(heights.sum(all, 0, shown[0]) - spaceAbove); // The browser rounds `scrollTop`
    spaceAbove += change;
    anchorPosition += change;
    await tick();
    setScrollTop(scrollE.scrollTop + change);
  }

  /** To tell our own scroll events from those of the user */
  let ourScrollTop = -1;
  function setScrollTop(scrollTop: number) {
    scrollE.scrollTop = scrollTop;
    ourScrollTop = scrollE.scrollTop;
  }

  async function onScroll() {
    if (scrollE.scrollTop == ourScrollTop) {
      return;
    }
    ourScrollTop = -1;
    isAtEnd = scrollE.scrollHeight - scrollE.clientHeight - scrollE.scrollTop < 2;
    await fillView();
  }

  /** Adds messages to the DOM, if there are not enough around the visible area */
  async function fillView() {
    await keepPosition(); // In case that a height changed at the same time
    await tick();
    if (!scrollE.clientHeight || !all.length) {
      return;
    }
    findAnchor();
    let viewHeight = scrollE.clientHeight;
    let top = scrollE.scrollTop;
    let firstRow = rows.get(all[shown[0]]);
    let lastRow = rows.get(all[shown.at(-1)]);
    let hasEnoughAbove = firstRow && (shown[0] == 0 || positionOf(firstRow) < top - viewHeight / 2);
    let hasEnoughBelow = lastRow && (shown.at(-1) == all.length - 1 || positionOf(lastRow) + lastRow.offsetHeight > top + viewHeight * 1.5);
    if (!hasEnoughAbove || !hasEnoughBelow) {
      await updateRows();
    }
  }

  /** Puts the messages around the anchor into the DOM: The visible ones, plus the height
   * of the visible area in each direction, so that they are ready when the user scrolls. */
  async function updateRows() {
    let viewHeight = scrollE.clientHeight;
    if (!viewHeight) { // Hidden. `onResize()` fills it when it's shown.
      return;
    }
    let anchorTop = anchorPosition - scrollE.scrollTop;
    if (isAtEnd && all.length) {
      anchor = all.at(-1);
      anchorPosition = heights.sum(all, 0, all.length - 1);
      anchorTop = viewHeight - heights.get(anchor);
    }
    let anchorIndex = Math.max(all.indexOf(anchor), 0);
    let first = anchorIndex;
    let end = anchorIndex;
    for (let bottom = anchorTop; end < all.length && bottom < viewHeight * 2; end++) {
      bottom += heights.get(all[end]);
    }
    for (let top = anchorTop; first > 0 && top > -viewHeight;) {
      first--;
      top -= heights.get(all[first]);
    }
    if (hasSelectedText() && Math.abs(first - shown[0]) < 200) { // Keep it, because the user might scroll before copying it
      first = Math.min(first, shown[0]);
      end = Math.max(end, shown.at(-1) + 1);
    }

    spaceAbove = Math.max(anchorPosition - heights.sum(all, first, anchorIndex), 0);
    spaceBelow = heights.sum(all, end, all.length);
    let newShown: number[] = [];
    for (let i = first; i < end; i++) {
      newShown.push(i);
    }
    shown = newShown;
    await tick();
    await onLayout();
    await fillView(); // In case that the messages are less tall than estimated
  }

  function hasSelectedText(): boolean {
    let selection = scrollE.ownerDocument.getSelection();
    return !selection.isCollapsed && scrollE.contains(selection.anchorNode);
  }

  /** The messages in the DOM or their heights changed, and the browser didn't paint them yet */
  async function onLayout() {
    if (!scrollE.clientHeight) {
      return;
    }
    if (width != scrollE.clientWidth) {
      width = scrollE.clientWidth;
      heights.clear();
    }
    for (let [message, row] of rows) {
      heights.set(message, row.offsetHeight);
    }
    if (isAtEnd && heights.learn()) { // Only at the end, because it changes the empty space
      spaceAbove = heights.sum(all, 0, shown[0]);
      await tick();
    }
    await keepPosition();
    await tick();
  }

  const resizeObserver = new ResizeObserver(() => catchErrors(onResize));
  async function onResize() {
    await onLayout();
    setTimeout(() => catchErrors(fillView)); // Adding rows right here causes "ResizeObserver loop" errors
  }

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
    scrollE = boundScrollE;
    resizeObserver.observe(scrollE);
    return () => resizeObserver.disconnect();
  });
  onMount(() => catchErrors(onMessagesChanged));

  /** How tall each message in a chat is, in px.
   * Measured for the messages that were shown already, and estimated for all others. */
  class MessageHeights {
    protected readonly measured = new Map<Message, number>();
    /** Cache for `sizeOf()`, because we need it for all messages of the chat */
    protected readonly sizes = new Map<Message, number>();
    protected heightPerSize = 0.4;
    /** Message with a single line, in px */
    protected readonly minHeight = 40;

    get(message: Message): number {
      return this.measured.get(message) ?? this.minHeight + this.heightPerSize * this.sizeOf(message);
    }

    set(message: Message, height: number) {
      this.measured.set(message, height);
    }

    /** Height of the messages from index `first` (inclusive) to `end` (exclusive) */
    sum(messages: Message[], first: number, end: number): number {
      let sum = 0;
      for (let i = first; i < end; i++) {
        sum += this.get(messages[i]);
      }
      return sum;
    }

    /** Call this when the width changed, because the text wraps differently then */
    clear() {
      this.measured.clear();
    }

    /** Adapts the estimate to the messages measured so far.
     * It considers their size, because a few very long messages would distort a simple average.
     * @returns The estimates changed. After 100 messages, they stay, which also keeps the scroll bar steady. */
    learn(): boolean {
      if (this.measured.size > 100) {
        return false;
      }
      let height = 0;
      let size = 0;
      for (let [message, measured] of this.measured) {
        height += measured - this.minHeight;
        size += this.sizeOf(message);
      }
      if (size) {
        this.heightPerSize = Math.max(height / size, 0);
      }
      return true;
    }

    /** Text length. For attachments, the length of a text that's about as tall. */
    protected sizeOf(message: Message): number {
      let size = this.sizes.get(message);
      if (size === undefined) {
        size = (message.rawText ?? message.rawHTMLDangerous)?.length ?? 0; // `.text` is slow, because it converts the HTML
        for (let attachment of message.attachments) {
          size += attachment.mimeType?.startsWith("image/") ? 500 : 80;
        }
        this.sizes.set(message, size);
      }
      return size;
    }
  }
</script>

<style>
.background {
  box-shadow: 2px 0px 6px 0px rgba(0, 0, 0, 10%) inset;
}
.scroll {
  flex: 1 0 0;
  overflow-x: hidden;
  overflow-y: auto;
  overflow-anchor: none;
  overflow-wrap: anywhere;
}
.messages {
  flex: none;
  padding-block-end: 14px;
}
</style>
