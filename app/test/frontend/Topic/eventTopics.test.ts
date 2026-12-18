// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { Calendar } from "../../../logic/Calendar/Calendar";
import type { CalEvent } from "../../../logic/Calendar/Event";
import { DummyCalendarStorage } from "../../../logic/Calendar/SQL/DummyCalendarStorage";
import { InvitationResponse } from "../../../logic/Calendar/Invitation/InvitationStatus";
import { TopicAccount } from "../../../logic/Topic/TopicAccount";
import { createRootTopic } from "../../../logic/Topic/TopicAccounts";
import type { Topic } from "../../../logic/Topic/Topic";
import { AppWindow } from "../../../frontend/MainWindow/AppWindow";
import ShowEvent from "../../../frontend/Calendar/DisplayEvent/ShowEvent.svelte";
import { waitFor } from "../../logic/util/waitFor";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";

let project: Topic;
let shown: Record<string, any> | null = null;

beforeAll(() => {
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  HTMLElement.prototype.showPopover ??= () => {}; // not in happy-dom; the picker opens in the top layer
});

beforeEach(async () => {
  localStorage.clear();
  appGlobal.remoteApp = {} as any;
  appGlobal.calendars.clear();
  appGlobal.topicAccounts.clear();
  let account = new TopicAccount();
  account.storage = { saveTopic: async () => {}, deleteTopic: async () => {} } as any;
  let root = createRootTopic("Fred");
  root.children.clear();
  root.account = account;
  account.topics.add(root);
  appGlobal.topicAccounts.add(account);
  project = await root.newChild("Project");
});

afterEach(() => {
  if (shown) {
    unmount(shown);
    shown = null;
  }
  document.body.innerHTML = "";
});

function newTestEvent(): CalEvent {
  let calendar = new Calendar();
  calendar.storage = new DummyCalendarStorage();
  appGlobal.calendars.add(calendar);
  let event = calendar.newEvent();
  event.title = "Lunch";
  event.startTime = new Date(2026, 8, 4, 10, 0);
  event.endTime = new Date(2026, 8, 4, 11, 0);
  return event;
}

function show(event: CalEvent) {
  shown = mount(ShowEvent, { target: document.body, props: { event }, context: new Map([["appWindow", AppWindow.main]]) });
  flushSync();
}

function button(label: string): HTMLButtonElement | undefined {
  return [...document.body.querySelectorAll("button")].find(button => button.title.startsWith(label));
}

test("A new event: [+ Topic] in the editor opens the picker, and the event can be added before it's saved", async () => {
  let event = newTestEvent();
  event.startEditing();
  show(event);
  expect(button("Tags")).toBeTruthy();

  button("Topic").click();
  flushSync();
  expect(document.body.querySelector(".topic-picker")).toBeTruthy();
  [...document.body.querySelectorAll<HTMLElement>(".topic-picker .row .name")].find(name => name.textContent.includes("Project")).click();
  flushSync();
  button("Add to Project").click();
  await waitFor(() => project.links.hasItems);
  flushSync();
  expect(project.links.first.targetID).toBe(event.calUID);
  expect(event.calUID).toBeTruthy();
  expect(document.body.querySelector(".topics .linked-topics")?.textContent).toContain("Project");
});

test("A new event: After removing the last topic in the editor, the [+ Topic] expander shows again", async () => {
  let event = newTestEvent();
  event.startEditing();
  show(event);
  button("Topic").click();
  flushSync();
  [...document.body.querySelectorAll<HTMLElement>(".topic-picker .row .name")].find(name => name.textContent.includes("Project")).click();
  flushSync();
  button("Add to Project").click();
  await waitFor(() => !document.body.querySelector(".topic-picker"));
  flushSync();
  expect(document.body.querySelector(".topics")?.textContent).toContain("Project");
  expect(button("Topic")).toBeFalsy();

  button("Remove from topic Project").click();
  await waitFor(() => project.links.isEmpty);
  flushSync();
  expect(button("Topic")).toBeTruthy();
  expect(document.body.querySelector(".topics")).toBeFalsy();
});

test("An invitation: [+ Topic] next to [+ Tags]", () => {
  let event = newTestEvent();
  event.calUID = "invitation@example.com";
  event.myParticipation = InvitationResponse.NoResponseReceived;
  show(event);
  let tags = button("Tags");
  let topic = button("Topic");
  expect(tags).toBeTruthy();
  expect(topic).toBeTruthy();
  expect(tags.closest(".tags")).toBe(topic.closest(".tags"));
});

test("An invitation: Topics above the expanders, with a round [+] after them; without topics, the [+ Topic] expander", async () => {
  let event = newTestEvent();
  event.calUID = "invitation@example.com";
  event.myParticipation = InvitationResponse.NoResponseReceived;
  show(event);
  button("Topic").click();
  flushSync();
  expect(document.body.querySelector(".topic-picker")).toBeTruthy();
  button("Cancel").click();
  await waitFor(() => !document.body.querySelector(".topic-picker"));
  flushSync();
  expect(button("Topic")).toBeTruthy();
  expect(document.body.querySelector(".topics")).toBeFalsy();

  await project.addLink(event);
  flushSync();
  let topics = document.body.querySelector(".topics");
  expect(topics?.textContent).toContain("Project");
  expect(topics.compareDocumentPosition(button("Tags")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(topics.querySelector(".linked-topics + .add-to-topic .button.border")).toBeTruthy();
  expect(button("Topic")).toBeFalsy();
});
