// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { Person, ContactEntry } from "../../../logic/Abstract/Person";
import { TopicAccount } from "../../../logic/Topic/TopicAccount";
import { createRootTopic } from "../../../logic/Topic/TopicAccounts";
import { notifications } from "../../../logic/util/Notification";
import type { Topic } from "../../../logic/Topic/Topic";
import TopicPicker from "../../../frontend/Topic/Picker/TopicPicker.svelte";
import LinkedTopics from "../../../frontend/Topic/Picker/LinkedTopics.svelte";
import { waitFor } from "../../logic/util/waitFor";
import { flushSync, mount } from "svelte";
import { beforeEach, expect, test } from "vitest";

let root: Topic;
let project: Topic;
let marketing: Topic;
let person: Person;

beforeEach(async () => {
  localStorage.clear();
  notifications.clear();
  appGlobal.topicAccounts.clear();
  let account = new TopicAccount();
  account.storage = { saveTopic: async () => {}, deleteTopic: async () => {} } as any;
  root = createRootTopic("Fred");
  root.children.clear();
  root.account = account;
  account.topics.add(root);
  appGlobal.topicAccounts.add(account);
  project = await root.newChild("Project");
  marketing = await project.newChild("Marketing");
  person = new Person();
  person.name = "Fred Test";
  person.emailAddresses.add(new ContactEntry("fred@example.com"));
});

function mountPicker(): { target: HTMLElement, closed: () => boolean } {
  let target = document.createElement("div");
  document.body.append(target);
  let isClosed = false;
  mount(TopicPicker, { target, props: { target: person }, events: { close: () => { isClosed = true; } } });
  flushSync();
  return { target, closed: () => isClosed };
}

function row(target: HTMLElement, name: string): HTMLElement {
  return [...target.querySelectorAll<HTMLElement>(".row")]
    .find(row => row.querySelector(".name")?.textContent.trim().endsWith(name));
}

function button(target: HTMLElement, label: string): HTMLButtonElement {
  return [...target.querySelectorAll("button")].find(button => button.title.startsWith(label));
}

function type(input: HTMLInputElement, text: string) {
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
}

function press(input: HTMLElement, key: string) {
  input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  flushSync();
}

test("Add on the row adds the contact to the topic, Remove removes it, with Undo", async () => {
  let { target, closed } = mountPicker();
  type(target.querySelector("input[type=search]"), "mark");
  expect(row(target, "Marketing").textContent).toContain("Project ›");
  expect(row(target, "Project")).toBeUndefined();

  button(row(target, "Marketing"), "Add").click();
  expect(closed()).toBe(true);
  await waitFor(() => marketing.links.hasItems && JSON.parse(localStorage["topic.picker.recent"] ?? "[]").length > 0);
  expect(marketing.links.first.targetID).toBe("mailto:fred@example.com");
  expect(notifications.isEmpty).toBe(true);

  ({ target } = mountPicker());
  button(target, "Show all topics").click();
  flushSync();
  button(row(target, "Project"), "Show the subtopics").click();
  flushSync();
  button(row(target, "Marketing"), "Remove").click();
  await waitFor(() => {
    flushSync();
    return !!button(target, "Undo");
  });
  expect(marketing.links.isEmpty).toBe(true);
  button(target, "Undo").click();
  await waitFor(() => marketing.links.hasItems);
});

test("Search, Enter selects the topic, and the button adds to it", async () => {
  let { target } = mountPicker();
  let search = target.querySelector<HTMLInputElement>("input[type=search]");
  expect(button(target, "Choose a topic").disabled).toBe(true);
  type(search, "mark");
  press(search, "Enter");
  expect(row(target, "Marketing").classList).toContain("selected");
  button(target, "Add to Marketing").click();
  await waitFor(() => marketing.links.hasItems && JSON.parse(localStorage["topic.picker.recent"] ?? "[]").length > 0);

  ({ target } = mountPicker());
  expect(target.querySelector(".section-label").textContent).toContain("Recent");
  expect(row(target, "Marketing")).toBeTruthy();
});

test("A new sub-topic, named in the list. No new topics at the top.", async () => {
  let { target } = mountPicker();
  expect(button(target, "New")).toBeUndefined();
  let projectRow = row(target, "Project");
  projectRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  flushSync();
  expect(document.body.textContent).not.toContain("New topic below");
  [...document.querySelectorAll<HTMLButtonElement>(".menuitem")].find(item => item.textContent.includes("New subtopic")).click();
  flushSync();
  let input = target.querySelector<HTMLInputElement>(".new-topic input");
  type(input, "Release 45");
  press(input, "Enter");
  await waitFor(() => {
    flushSync();
    return row(target, "Release 45")?.classList.contains("selected");
  });
  expect(project.children.find(topic => topic.name == "Release 45")).toBeTruthy();
});

test("Rename with a double-click", async () => {
  let { target } = mountPicker();
  row(target, "Project").querySelector(".clickable").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  flushSync();
  let input = target.querySelector<HTMLInputElement>(".row input");
  type(input, "Projects");
  press(input, "Enter");
  await waitFor(() => project.name == "Projects");
});

test("Pinned topics are at the top", () => {
  let { target } = mountPicker();
  button(row(target, "Project"), "Pin to the top").click();
  flushSync();
  expect(target.querySelector(".section-label").textContent).toContain("Pinned");
  expect(target.querySelectorAll(".row")[0].textContent).toContain("Project");
});

test("Keys in the search field don't reach the shortcuts of the app", () => {
  let { target } = mountPicker();
  let keys: string[] = [];
  target.addEventListener("keydown", event => keys.push(event.key));
  let input = target.querySelector<HTMLInputElement>("input[type=search]");
  for (let key of ["Backspace", "Delete", "s", "j"]) {
    input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  }
  expect(keys).toEqual([]);
});

test("The x on the bubble of a topic removes the item from the topic", async () => {
  await marketing.addLink(person);
  let target = document.createElement("div");
  document.body.append(target);
  mount(LinkedTopics, { target, props: { target: person } });
  flushSync();
  expect(target.textContent).toContain("Marketing");
  button(target, "Remove from topic Marketing").click();
  await waitFor(() => marketing.links.isEmpty);
  flushSync();
  expect(target.textContent).not.toContain("Marketing");
});
