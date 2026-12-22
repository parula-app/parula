// @vitest-environment happy-dom
import "../Util/happyDOMForDOMPurify";
import MessageList from "../../../frontend/Chat/MessageView/MessageList.svelte";
import { Message } from "../../../logic/Abstract/Message";
import { sleep } from "../../../logic/util/util";
import { ArrayColl } from "svelte-collections";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, expect, test } from "vitest";

const kViewHeight = 500;
const kRowHeight = 50;
/** Rows that are not `kRowHeight` tall */
const rowHeights = new Map<Element, number>();
let resizeObserver: { observe(target: HTMLElement): void };

/** happy-dom has no layout. This stacks the messages below each other,
 * and tells the list how tall they are, like a browser: all new ones together. */
beforeAll(() => {
  (globalThis as any).ResizeObserver = class {
    protected targets: HTMLElement[] = [];
    constructor(protected callback: (entries: any[]) => void) {
      resizeObserver = this;
    }
    observe(target: HTMLElement) {
      if (!this.targets.length) {
        setTimeout(() => this.report());
      }
      this.targets.push(target);
    }
    protected report() {
      let entries = this.targets.map(target => ({ target, borderBoxSize: [{ blockSize: heightOf([target]) }] }));
      this.targets = [];
      this.callback(entries);
    }
    unobserve() {}
    disconnect() {}
  };
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    get() { return this.classList.contains("scroll") ? kViewHeight : 0; },
  });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    get() { return heightOf([...this.children]); },
  });
  Object.defineProperty(HTMLElement.prototype, "scrollTop", {
    get() {
      this.scrollTop = this.currentScrollTop ?? 0; // The browser scrolls when the content gets less tall
      return this.currentScrollTop;
    },
    set(y: number) {
      this.currentScrollTop = Math.max(0, Math.min(y, this.scrollHeight - this.clientHeight));
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    get() { return heightOf([this]); },
  });
  HTMLElement.prototype.getBoundingClientRect = function() {
    if (!this.parentElement?.classList.contains("scroll")) {
      return { top: 0 } as DOMRect;
    }
    let siblings = [...this.parentElement.children];
    return { top: heightOf(siblings.slice(0, siblings.indexOf(this))) - scrollE().scrollTop, height: heightOf([this]) } as DOMRect;
  };
});

function heightOf(elements: Element[]): number {
  return elements.reduce((sum, el) => sum + (parseFloat((el as HTMLElement).style.height) || (isSpace(el) ? 0 : rowHeights.get(el) ?? kRowHeight)), 0);
}

/** The empty space above and below the messages */
function isSpace(element: Element): boolean {
  return (element as HTMLElement).style.height != "";
}

let app: any;
let target: HTMLElement;

afterEach(() => {
  unmount(app);
  target.remove();
  rowHeights.clear();
});

/** One message per day, so that each row shows its date */
function newMessage(day: number): Message {
  let message = new Message();
  message.id = "message " + day;
  message.sent = new Date(2000, 0, 1 + day);
  return message;
}

function messageOf(row: HTMLElement, messages: ArrayColl<Message>): Message {
  return messages.find(message => row.textContent.includes(message.sent.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric", weekday: "long" })));
}

function newMessages(first: number, count: number): Message[] {
  let messages: Message[] = [];
  for (let i = first; i < first + count; i++) {
    messages.push(newMessage(i));
  }
  return messages;
}

async function mountList(messages: ArrayColl<Message>) {
  target = document.createElement("div");
  document.body.append(target);
  app = mount(MessageList, { target, props: { messages } });
  await settle();
}

async function settle() {
  flushSync();
  await sleep(0.05);
}

function scrollE(): HTMLElement {
  return target.querySelector(".scroll");
}

function rowElements(): HTMLElement[] {
  return [...scrollE().children].filter(el => !isSpace(el)) as HTMLElement[];
}

/** A browser fires `scroll` when `scrollTop` changes. happy-dom doesn't. */
async function scrollBy(y: number) {
  scrollE().scrollTop += y;
  scrollE().dispatchEvent(new Event("scroll"));
  await settle();
}

function expectAtEnd() {
  expect(Math.abs(rowElements().at(-1).getBoundingClientRect().top - (kViewHeight - kRowHeight))).toBeLessThan(1);
}

test("Only the messages near the visible area are in the DOM", async () => {
  await mountList(new ArrayColl(newMessages(0, 5000)));
  let visible = kViewHeight / kRowHeight;
  expect(rowElements().length).toBeGreaterThanOrEqual(visible);
  expect(rowElements().length).toBeLessThan(visible * 5);

  await scrollBy(-100000);
  expect(rowElements().length).toBeGreaterThanOrEqual(visible);
  expect(rowElements().length).toBeLessThan(visible * 5);
  let tops = rowElements().map(row => row.getBoundingClientRect().top);
  expect(tops[0]).toBeLessThanOrEqual(0); // They cover the visible area
  expect(tops.at(-1)).toBeGreaterThanOrEqual(kViewHeight - kRowHeight);
});

test("What the user reads doesn't move when messages are added or removed", async () => {
  let messages = new ArrayColl(newMessages(1000, 1000));
  await mountList(messages);
  await scrollBy(-5000);
  let row = rowElements().find(row => row.getBoundingClientRect().top >= 0);
  let top = row.getBoundingClientRect().top;
  async function expectSamePlace() {
    await settle();
    expect(row.isConnected).toBe(true);
    expect(Math.abs(row.getBoundingClientRect().top - top)).toBeLessThan(1);
  }

  messages.addAll(newMessages(0, 1000)); // older
  await expectSamePlace();
  messages.addAll(newMessages(2000, 100)); // newer
  await expectSamePlace();
  messages.remove(messages.find(message => message.id == "message 1995"));
  await expectSamePlace();

  // A message just above the visible ones. After scrolling in both directions, no other messages need to be rendered for that.
  await scrollBy(300);
  await scrollBy(-100);
  row = rowElements().find(row => row.getBoundingClientRect().top >= 0);
  top = row.getBoundingClientRect().top;
  let rowAbove = rowElements()[rowElements().indexOf(row) - 2];
  messages.remove(messageOf(rowAbove, messages));
  await expectSamePlace();
});

test("At the end, new messages appear", async () => {
  let messages = new ArrayColl(newMessages(0, 1000));
  await mountList(messages);
  expectAtEnd();
  let lastRow = rowElements().at(-1);
  messages.add(newMessage(1000));
  await settle();
  expect(rowElements().at(-1)).not.toBe(lastRow);
  expectAtEnd();

  // Also after the user scrolled up and back to the end. Only a little, so that no other messages get rendered.
  await scrollBy(-20);
  await scrollBy(20);
  messages.add(newMessage(1001));
  await settle();
  expectAtEnd();
});

test("At the end, the newest message stays visible while its image loads", async () => {
  await mountList(new ArrayColl(newMessages(0, 1000)));
  let row = rowElements().at(-1);
  rowHeights.set(row, 10); // The placeholder disappears, so the browser scrolls
  expect(scrollE().scrollTop).toBe(scrollE().scrollHeight - kViewHeight);
  rowHeights.set(row, 300); // The image appears, before the browser tells us
  scrollE().dispatchEvent(new Event("scroll"));
  resizeObserver.observe(row);
  await settle();
  expect(row.getBoundingClientRect().top).toBeCloseTo(kViewHeight - 300, 0);
});

test("Our own message scrolls to the end", async () => {
  let messages = new ArrayColl(newMessages(0, 1000));
  await mountList(messages);
  await scrollBy(-5000);
  let message = newMessage(1000);
  message.outgoing = true;
  messages.add(message);
  await settle();
  expectAtEnd();
});
