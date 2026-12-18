// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import "../../../../logic/app";
import { Calendar } from "../../../../logic/Calendar/Calendar";
import { Tag, availableTags } from "../../../../logic/Abstract/Tag";
import ShowEvent from "../../../../frontend/Calendar/DisplayEvent/ShowEvent.svelte";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, expect, test } from "vitest";

beforeAll(() => {
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  for (let name of ["Work", "Family"]) {
    let tag = new Tag();
    tag.name = name;
    tag.color = "#108310";
    availableTags.add(tag);
  }
});

let dialog: Record<string, any> | null = null;

afterEach(() => {
  if (dialog) {
    unmount(dialog);
    dialog = null;
  }
  document.body.innerHTML = "";
});

async function click(selector: string, text?: string) {
  let element = [...document.querySelectorAll<HTMLElement>(selector)]
    .find(el => !text || el.textContent.includes(text));
  expect(element).toBeTruthy();
  element.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  flushSync();
}

test("Event editor: Removing the last tag shows the Tags expander again", async () => {
  let event = new Calendar().newEvent();
  event.startTime = new Date(2026, 8, 4, 10, 0);
  event.endTime = new Date(2026, 8, 4, 11, 0);
  event.startEditing();
  dialog = mount(ShowEvent, { target: document.body, props: { event } });
  flushSync();

  await click('button[title="Tags"]');
  expect(document.querySelector('button[title="Tags"]')).toBeNull();
  await click(".tag", "Work");
  expect(event.tags.length).toBe(1);

  await click('.tag button[title="Remove"]');
  expect(event.tags.isEmpty).toBe(true);
  expect(document.querySelector('button[title="Tags"]')).not.toBeNull();
  expect(document.querySelector(".tag")).toBeNull();
});
