// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { TopicAccount } from "../../../logic/Topic/TopicAccount";
import { createRootTopic } from "../../../logic/Topic/TopicAccounts";
import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
import type { Topic } from "../../../logic/Topic/Topic";
import { selectedTopic, showSubtopics } from "../../../frontend/Topic/selected";
import { MailAccount } from "../../../logic/Mail/MailAccount";
import { Folder, SpecialFolder } from "../../../logic/Mail/Folder";
import { DummyMailStorage } from "../../../logic/Mail/Store/DummyMailStorage";
import { selectedAccount, selectedSearchTab } from "../../../frontend/Mail/Selected";
import { SearchView } from "../../../frontend/Mail/LeftPane/SearchSwitcher.svelte";
import MailApp from "../../../frontend/Mail/MailApp.svelte";
import { waitFor } from "../../logic/util/waitFor";
import { flushSync, mount, unmount, type Component } from "svelte";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";

let project: Topic;
let marketing: Topic;
let app: Record<string, any> | null = null;

beforeAll(() => {
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // happy-dom has no layout, and a list of height 0 shows no rows
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    get() { return this.classList.contains("fast-list") ? 500 : 20; },
  });
  appGlobal.remoteApp = {} as any;
});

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
  marketing = await project.newChild("Marketing");
  selectedTopic.set(null);
  showSubtopics.set({});
});

afterEach(() => {
  app && unmount(app);
  app = null;
  document.body.innerHTML = "";
});

function mountApp(component: Component<any>, props: Record<string, any> = {}): HTMLElement {
  let target = document.createElement("div");
  document.body.append(target);
  app = mount(component, { target, props });
  flushSync();
  return target;
}

function texts(target: HTMLElement, selector: string): string[] {
  return [...target.querySelectorAll(selector)].map(element => element.textContent.trim());
}

test("Mail: The topic view shows the emails of the selected topic, and those of the subtopics, if the topic page shows them", async () => {
  let account = new MailAccount();
  account.storage = new DummyMailStorage();
  let inbox = new Folder(account);
  inbox.name = "Inbox";
  inbox.specialFolder = SpecialFolder.Inbox;
  account.rootFolders.add(inbox);
  for (let subject of ["Offer", "Ad campaign", "Newsletter"]) {
    let email = inbox.newEMail();
    email.messageID = subject.replace(" ", ".") + "@example.com";
    email.subject = subject;
    email.sent = email.received = new Date();
    inbox.messages.add(email);
  }
  await project.addLink(inbox.messages.find(email => email.subject == "Offer"));
  await marketing.addLink(inbox.messages.find(email => email.subject == "Ad campaign"));
  appGlobal.emailAccounts.add(account);
  selectedAccount.set(account);
  try {
    selectedSearchTab.set(SearchView.Topic);
    let target = mountApp(MailApp);
    expect(texts(target, ".message-list .subject")).toContain("Newsletter");

    selectedTopic.set(project);
    await waitFor(() => !texts(target, ".message-list .subject").includes("Newsletter"));
    expect(texts(target, ".message-list .subject")).toEqual(["Offer"]);

    showSubtopics.set({ [TopicLinkType.EMail]: "grouped" });
    await waitFor(() => texts(target, ".message-list .subject").includes("Ad campaign"));
    expect(texts(target, ".message-list .subject")).toContain("Offer");
    expect(texts(target, ".message-list .subject")).not.toContain("Newsletter");

    selectedSearchTab.set(SearchView.Folder);
    flushSync();
    expect(texts(target, ".message-list .subject")).toContain("Newsletter");
  } finally {
    appGlobal.emailAccounts.remove(account);
    selectedAccount.set(null);
  }
});
