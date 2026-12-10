// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import "../../../logic/app";
import { Calendar } from "../../../logic/Calendar/Calendar";
import { Tag } from "../../../logic/Abstract/Tag";
import TagSelector from "../../../frontend/Shared/Tag/TagSelector.svelte";
import { SetColl } from "svelte-collections";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, expect, test } from "vitest";

let selector: Record<string, any> | null = null;

afterEach(() => {
  if (selector) {
    unmount(selector);
    selector = null;
  }
  document.body.innerHTML = "";
});

function newTags(): SetColl<Tag> {
  let tags = new SetColl<Tag>();
  for (let name of ["Work", "Family", "Travel", "Finance"]) {
    let tag = new Tag();
    tag.name = name;
    tag.color = "#108310";
    tags.add(tag);
  }
  return tags;
}

async function update() {
  await new Promise(resolve => setTimeout(resolve, 0));
  flushSync();
}

function shownTagNames(): string[] {
  return [...document.querySelectorAll(".tag .name")].map(el => el.textContent);
}

async function click(selector: string, text?: string) {
  let element = [...document.querySelectorAll<HTMLElement>(selector)]
    .find(el => !text || el.textContent.includes(text));
  expect(element).toBeTruthy();
  element.click();
  await update();
}

test("Collapsible: Shows the tags of the event, all tags after the chevron, and only the event's tags again after picking one", async () => {
  let tags = newTags();
  let event = new Calendar().newEvent();
  event.tags.add(tags.find(tag => tag.name == "Travel"));
  selector = mount(TagSelector, {
    target: document.body,
    props: { tags, selectedTags: event.tags, object: event, collapsible: true },
  });
  await update();
  expect(shownTagNames()).toEqual(["Travel"]);

  await click('button[title="Expand"]');
  expect(shownTagNames()).toHaveLength(4);

  await click(".tag", "Work");
  expect(event.tags.contents.map(tag => tag.name)).toContain("Work");
  expect(shownTagNames()).toHaveLength(2);
  expect(shownTagNames()).toContain("Work");
  expect(shownTagNames()).toContain("Travel");
});

test("Collapsible: Only the (x) removes a tag of the event, not a click on the tag", async () => {
  let tags = newTags();
  let event = new Calendar().newEvent();
  event.tags.add(tags.find(tag => tag.name == "Travel"));
  event.tags.add(tags.find(tag => tag.name == "Work"));
  selector = mount(TagSelector, {
    target: document.body,
    props: { tags, selectedTags: event.tags, object: event, collapsible: true },
  });
  await update();

  await click(".tag", "Travel");
  expect(event.tags.contents.map(tag => tag.name)).toContain("Travel");

  await click('.tag button[title="Remove"]');
  expect(event.tags.length).toBe(1);
  expect(shownTagNames()).toHaveLength(1);
});

test("Collapsible: Without tags on the event, shows all tags", async () => {
  let tags = newTags();
  let event = new Calendar().newEvent();
  selector = mount(TagSelector, {
    target: document.body,
    props: { tags, selectedTags: event.tags, object: event, collapsible: true },
  });
  await update();
  expect(shownTagNames()).toHaveLength(4);
});

test("Not collapsible: Shows all tags, also after picking one", async () => {
  let tags = newTags();
  let selectedTags = new SetColl<Tag>();
  selector = mount(TagSelector, {
    target: document.body,
    props: { tags, selectedTags },
  });
  await update();
  expect(document.querySelector('button[title="Expand"]')).toBeNull();

  await click(".tag", "Family");
  expect(selectedTags.contents.map(tag => tag.name)).toContain("Family");
  expect(shownTagNames()).toHaveLength(4);
});
