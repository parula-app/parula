// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { TopicAccount } from "../../../logic/Topic/TopicAccount";
import { createRootTopic } from "../../../logic/Topic/TopicAccounts";
import type { Topic } from "../../../logic/Topic/Topic";
import TopicGraph from "../../../frontend/Topic/Graph/TopicGraph.svelte";
import TopicGraphOrTOC from "../../../frontend/Topic/Graph/TopicGraphOrTOC.svelte";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

let project: Topic;
let video: Topic;
let component: Record<string, any> | null = null;

beforeEach(async () => {
  appGlobal.topicAccounts.clear();
  let account = new TopicAccount();
  account.storage = { saveTopic: async () => {}, deleteTopic: async () => {} } as any;
  let root = createRootTopic("Fred");
  root.children.clear();
  root.account = account;
  account.topics.add(root);
  appGlobal.topicAccounts.add(account);
  project = await root.newChild("Project");
  let marketing = await project.newChild("Marketing");
  let social = await marketing.newChild("Social");
  let ads = await social.newChild("Ads");
  video = await ads.newChild("Video");
  // happy-dom has no layout
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
});

afterEach(() => {
  unmount(component);
  component = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function mountGraph(highlightTopic: Topic | null): HTMLElement {
  let target = document.createElement("div");
  document.body.append(target);
  component = mount(TopicGraph, { target, props: { selectedTopic: project, highlightTopic } });
  flushSync();
  return target;
}

function node(target: HTMLElement, name: string): SVGGElement {
  return [...target.querySelectorAll<SVGGElement>(".gc-node")]
    .find(node => node.querySelector("title").textContent == name);
}

function position(node: Element): number[] {
  return node.getAttribute("transform").slice("translate(".length, -1).split(",").map(Number);
}

test("The subtopic that the page is scrolled to is highlighted, also when it's deeper than the graph shows, and the page's topic stays in the center", () => {
  let target = mountGraph(null);
  expect(node(target, "Video")).toBeUndefined();
  unmount(component);

  target = mountGraph(video);
  let center = target.querySelector(".gc-center");
  expect(center.querySelector("title").textContent).toBe("Project");
  expect(position(center)).toEqual([150, 150]);
  expect(node(target, "Ads")).toBeDefined();
  let scrolled = node(target, "Video");
  expect(scrolled.classList).toContain("gc-highlighted");
  expect(target.querySelectorAll(".gc-highlighted").length).toBe(1);
  expect([...target.querySelectorAll(".gc-label")].map(label => label.textContent)).toContain("Video");
  // Inside the pane, although it's further out
  let [x, y] = position(scrolled);
  expect(x).toBeGreaterThan(0);
  expect(x).toBeLessThan(300);
  expect(y).toBeGreaterThan(0);
  expect(y).toBeLessThan(300);
});

test("The table of contents highlights the subtopic that the page is scrolled to, and scrolls to it", () => {
  let scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
  let target = document.createElement("div");
  document.body.append(target);
  component = mount(TopicGraphOrTOC, { target, props: { selectedTopic: project, highlightTopic: video } });
  flushSync();
  let highlighted = target.querySelectorAll(".topic.highlighted");
  expect(highlighted.length).toBe(1);
  expect(highlighted[0].querySelector(".name").textContent).toBe("Video");
  expect(scrollIntoView.mock.contexts).toContain(highlighted[0]);
});
