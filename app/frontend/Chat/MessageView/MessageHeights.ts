import type { Message } from "../../../logic/Abstract/Message";

/** How tall each message in a chat is, in px.
 * Measured for the messages that were shown already, and estimated for all others. */
export class MessageHeights {
  protected readonly measured = new Map<Message, number>();
  /** Cache for `sizeOf()`, because we need it for all messages of the chat */
  protected readonly sizes = new Map<Message, number>();
  protected heightPerSize = 0.4;

  get(message: Message): number {
    return this.measured.get(message) ?? kMinHeight + this.heightPerSize * this.sizeOf(message);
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
      height += measured - kMinHeight;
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

/** Message with a single line, in px */
const kMinHeight = 40;
