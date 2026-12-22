<vbox flex class="background">
  <vbox class="scroll" bind:this={scrollE}
    on:scroll={() => catchErrors(fillView)}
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
   * - Changes above: `flex-direction: column-reverse` makes the browser count the scroll position
   *   from the bottom, so they don't move anything. `scrollTop` is 0 at the end, and negative above it.
   * - Changes below: `keepPosition()` adapts `scrollTop`, before the browser paints.
   *   At the end, the view stays at the end, so that the user sees the new messages.
   *
   * The scroll anchoring of the browser doesn't work here: After the user jumped far, it sees only
   * the empty space, takes the wrong element as anchor, and later moves the view.
   */
  import type { Message } from "../../../logic/Abstract/Message";
  import { MessageHeights } from "./MessageHeights";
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

  let scrollE: HTMLDivElement;
  let width = 0;
  let heights = new MessageHeights();
  const rows = new Map<Message, HTMLElement>();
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
      scrollE.scrollTop = 0;
    } else if (newest != previousNewest && newest?.outgoing) {
      scrollE.scrollTop = 0;
    }
    if (isAtEnd() || !all.includes(anchor)) {
      findAnchor();
    }
    await updateRows();
  }

  function isAtEnd(): boolean {
    return scrollE.scrollTop > -1;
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
    if (!isAtEnd()) {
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
    }
    if (!anchor) { // At the end, or the user jumped far, to messages that are not in the DOM
      anchorPosition = scrollE.clientHeight;
      for (let i = all.length - 1; i >= 0 && anchorPosition > top; i--) {
        anchor = all[i];
        anchorPosition -= heights.get(anchor);
      }
    }
  }

  /** Moves the anchor back to where it was */
  function keepPosition() {
    let row = rows.get(anchor);
    if (!row || isAtEnd()) {
      return;
    }
    let position = positionOf(row);
    if (position != anchorPosition) {
      scrollE.scrollTop += position - anchorPosition;
      anchorPosition = position;
    }
  }

  /** Adds messages to the DOM, if there are not enough around the visible area */
  async function fillView() {
    if (!scrollE?.clientHeight || !all.length) {
      return;
    }
    keepPosition(); // In case that a height changed at the same time
    findAnchor();
    let viewHeight = scrollE.clientHeight;
    let top = scrollE.scrollTop;
    let firstRow = rows.get(all[shown[0]]);
    let lastRow = rows.get(all[shown.at(-1)]);
    let hasEnoughAbove = firstRow && (shown[0] == 0 || positionOf(firstRow) < top - viewHeight / 2);
    let hasEnoughBelow = lastRow && (shown.at(-1) == all.length - 1 || positionOf(lastRow) + lastRow.offsetHeight > top + viewHeight * 1.5);
    if (hasEnoughAbove && hasEnoughBelow) {
      return;
    }
    let isAtStart = scrollE.scrollHeight - viewHeight + top < 1;
    await updateRows();
    if (isAtStart && scrollE) { // The messages there may be less tall than estimated
      scrollE.scrollTop = -scrollE.scrollHeight;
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
    let first = Math.max(all.indexOf(anchor), 0);
    let end = first;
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

    spaceAbove = heights.sum(all, 0, first);
    spaceBelow = heights.sum(all, end, all.length);
    let newShown: number[] = [];
    for (let i = first; i < end; i++) {
      newShown.push(i);
    }
    shown = newShown;
    await tick();
    onLayout();
    await tick();
    await fillView(); // In case that the messages are less tall than estimated
  }

  function hasSelectedText(): boolean {
    let selection = scrollE.ownerDocument.getSelection();
    return !selection.isCollapsed && scrollE.contains(selection.anchorNode);
  }

  /** The messages in the DOM or their heights changed, and the browser didn't paint them yet */
  function onLayout() {
    if (!scrollE?.clientHeight) {
      return;
    }
    if (width != scrollE.clientWidth) {
      width = scrollE.clientWidth;
      heights.clear();
    }
    for (let [message, row] of rows) {
      heights.set(message, row.offsetHeight);
    }
    if (isAtEnd() && heights.learn()) { // Only at the end, because it changes the empty space
      spaceAbove = heights.sum(all, 0, shown[0]);
    }
    keepPosition();
  }

  const resizeObserver = new ResizeObserver(() => catchErrors(onResize));
  function onResize() {
    onLayout();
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

  onMount(() => catchErrors(onMessagesChanged));
  onMount(() => {
    resizeObserver.observe(scrollE);
    return () => resizeObserver.disconnect();
  });
</script>

<style>
.background {
  box-shadow: 2px 0px 6px 0px rgba(0, 0, 0, 10%) inset;
}
.scroll {
  flex-direction: column-reverse;
  flex: 1 0 0;
  overflow-x: hidden;
  overflow-y: auto;
  overflow-anchor: none;
  overflow-wrap: anywhere;
}
.messages {
  flex: none;
  margin-block-end: auto; /* A few messages: Start at the top */
  padding-block-end: 14px;
}
</style>
