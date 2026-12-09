// @vitest-environment happy-dom
import "../Util/happyDOMForDOMPurify";
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { Person, ContactEntry } from "../../../logic/Abstract/Person";
import { TopicAccount } from "../../../logic/Topic/TopicAccount";
import { createRootTopic } from "../../../logic/Topic/TopicAccounts";
import type { Topic } from "../../../logic/Topic/Topic";
import TopicPage from "../../../frontend/Topic/Page/TopicPage.svelte";
import { waitFor } from "../../logic/util/waitFor";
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
  unmount(component);
  component = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

test("The page finds the subtopic that it is scrolled to, in the notes and in the sections", async () => {
  let scrolledTopic: Topic | null = null;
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
  await waitFor(() => target.textContent.includes("Anna Project"));

  // happy-dom has no layout. Elements not set here are further down.
  let tops = new Map<Element, number>();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    let top = tops.get(this) ?? 1000;
    return { top, bottom: top } as DOMRect;
  });
  function heading(name: string): Element {
    return [...target.querySelectorAll("[data-topic-id]")].find(heading => heading.textContent == name);
  }
  function scroll() {
    target.querySelector(".scroll").dispatchEvent(new Event("scroll"));
    flushSync();
  }
  tops.set(target.querySelector(".section-buttons"), 0);
  tops.set(target.querySelector(".content"), -500);

  scroll();
  expect(scrolledTopic).toBeNull();

  tops.set(heading("Marketing"), -100);
  tops.set(heading("Social"), 5);
  scroll();
  expect(scrolledTopic).toBe(social);

  tops.set(heading("Social"), 200);
  scroll();
  expect(scrolledTopic).toBe(marketing);

  // The People section starts with the contacts of the page's own topic
  let people = target.querySelectorAll(".section")[0];
  tops.set(people, 0);
  scroll();
  expect(scrolledTopic).toBeNull();

  [...people.querySelectorAll("button")].find(button => button.title.startsWith("Also show the subtopics")).click();
  await waitFor(() => !!people.querySelector(".subtopic"));
  tops.set(people.querySelector(".subtopic"), 5);
  scroll();
  expect(scrolledTopic).toBe(marketing);
});
