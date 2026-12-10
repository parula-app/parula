// @vitest-environment happy-dom
import "../Util/happyDOMForDOMPurify";
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { Person, ContactEntry } from "../../../logic/Abstract/Person";
import { TopicAccount } from "../../../logic/Topic/TopicAccount";
import { createRootTopic } from "../../../logic/Topic/TopicAccounts";
import type { Topic } from "../../../logic/Topic/Topic";
import type { Paragraph } from "../../../logic/Topic/PageContent";
import TopicPage from "../../../frontend/Topic/Page/TopicPage.svelte";
import { waitFor } from "../../logic/util/waitFor";
import type { Editor } from "@tiptap/core";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

let project: Topic;
let marketing: Topic;
let social: Topic;
let component: Record<string, any> | null = null;

function newPerson(name: string, emailAddress: string): Person {
  let person = new Person();
  person.name = name;
  person.emailAddresses.add(new ContactEntry(emailAddress));
  return person;
}

beforeEach(async () => {
  appGlobal.remoteApp = {} as any;
  appGlobal.topicAccounts.clear();
  let account = new TopicAccount();
  account.storage = { saveTopic: async () => {}, deleteTopic: async () => {} } as any;
  let root = createRootTopic("Fred");
  root.children.clear();
  root.account = account;
  account.topics.add(root);
  appGlobal.topicAccounts.add(account);
  project = await root.newChild("Project");
  marketing = await project.newChild("Marketing");
  social = await marketing.newChild("Social");
  await project.addLink(newPerson("Anna Project", "anna@example.com"));
  await marketing.addLink(newPerson("Bob Marketing", "bob@example.com"));
});

afterEach(() => {
  if (component) {
    unmount(component);
  }
  component = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

let scrolledTopic: Topic | null;
/** happy-dom has no layout. The top of each element in the view. Elements not set here are further down. */
let tops: Map<Element, number>;

async function mountPage(): Promise<HTMLElement> {
  scrolledTopic = null;
  let target = document.createElement("div");
  document.body.append(target);
  component = mount(TopicPage, {
    target,
    props: {
      topic: project,
      get scrolledTopic() { return scrolledTopic; },
      set scrolledTopic(value: Topic | null) { scrolledTopic = value; },
    },
  });
  flushSync();
  await waitFor(() => !!target.querySelector("[data-topic-id]"));
  tops = new Map();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    let top = tops.get(this) ?? 1000;
    return { top, bottom: top } as DOMRect;
  });
  return target;
}

function heading(target: HTMLElement, name: string): Element {
  return [...target.querySelectorAll("[data-topic-id]")].find(heading => heading.textContent == name);
}

function scroll(target: HTMLElement) {
  target.querySelector(".scroll").dispatchEvent(new Event("scroll"));
  flushSync();
}

test("The page finds the subtopic that it is scrolled to, in the notes and in the sections", async () => {
  let target = await mountPage();
  await waitFor(() => target.textContent.includes("Anna Project"));
  tops.set(target.querySelector(".section-buttons"), 0);
  tops.set(target.querySelector(".content"), -500);

  scroll(target);
  expect(scrolledTopic).toBeNull();

  tops.set(heading(target, "Marketing"), -100);
  tops.set(heading(target, "Social"), 5);
  scroll(target);
  expect(scrolledTopic).toBe(social);

  tops.set(heading(target, "Social"), 200);
  scroll(target);
  expect(scrolledTopic).toBe(marketing);

  // The People section starts with the contacts of the page's own topic
  let people = target.querySelectorAll(".section")[0];
  tops.set(people, 0);
  scroll(target);
  expect(scrolledTopic).toBeNull();

  [...people.querySelectorAll("button")].find(button => button.title.startsWith("Also show the subtopics")).click();
  await waitFor(() => !!people.querySelector(".subtopic"));
  tops.set(people.querySelector(".subtopic"), 5);
  scroll(target);
  expect(scrolledTopic).toBe(marketing);
});

test("Without items, and so without section buttons, the page finds the subtopic in the notes", async () => {
  project.links.clear();
  marketing.links.clear();
  let target = await mountPage();
  expect(target.querySelector(".section-buttons")).toBeNull();
  tops.set(target.querySelector(".scroll"), 0);
  tops.set(target.querySelector(".content"), -500);
  tops.set(heading(target, "Marketing"), -100);
  tops.set(heading(target, "Social"), 5);
  scroll(target);
  expect(scrolledTopic).toBe(social);
});

test("After a click on a section button, the page still finds the subtopic", async () => {
  let target = await mountPage();
  await waitFor(() => target.textContent.includes("Anna Project"));
  tops.set(target.querySelector(".section-buttons"), 0);
  tops.set(target.querySelector(".content"), -500);
  [...target.querySelectorAll<HTMLButtonElement>(".section-buttons button")].find(button => button.textContent.includes("People")).click();
  await waitFor(() => !!target.querySelector(".section-buttons .selected"));
  tops.set(heading(target, "Marketing"), -100);
  tops.set(heading(target, "Social"), 5);
  scroll(target);
  expect(scrolledTopic).toBe(social);
});

test("A scroll event that comes after the page closed is ignored", async () => {
  let target = await mountPage();
  await waitFor(() => !!target.querySelector(".section-buttons"));
  let scrollE = target.querySelector(".scroll");
  unmount(component);
  component = null;
  // A scroll right before the page closed: the browser sends its event only after the close
  expect(() => scrollE.dispatchEvent(new Event("scroll"))).not.toThrow();
});

/** The editor of the page, as the user would change it */
function pageEditor(target: HTMLElement): Editor {
  return (target.querySelector(".ProseMirror") as any).editor;
}

test("Opening the page doesn't save the topic", async () => {
  let saveTopic = vi.spyOn(project.account.storage, "saveTopic");
  await mountPage();
  // after the auto-save would run
  await new Promise(resolve => setTimeout(resolve, 1100));
  expect(saveTopic).not.toHaveBeenCalled();
});

test("An edit right before the page closes is saved", async () => {
  let target = await mountPage();
  pageEditor(target).commands.insertContentAt(0, "<p>Last words</p>");
  unmount(component);
  component = null;
  await waitFor(() => project.content.contents.some(content => (content as Paragraph).rawHTMLDangerous?.includes("Last words")), 3);
  expect(project.children.contents.map(topic => topic.name)).toEqual(["Marketing"]);
});
