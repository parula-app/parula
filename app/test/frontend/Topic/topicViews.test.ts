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
import { WebDAVAccount } from "../../../logic/Files/WebDAV/WebDAVAccount";
import { selectedLeftTab } from "../../../frontend/Files/selected";
import { FilesView } from "../../../frontend/Files/LeftPane/PaneViewSwitcher.svelte";
import FilesAppD from "../../../frontend/Files/FilesAppD.svelte";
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

test("Files: The topic view shows the files and folders of the selected topic", async () => {
  let account = new WebDAVAccount();
  account.url = "https://cloud.example.com/remote.php/dav/files/fred/";
  let root = account.newDirectory("Files");
  root.path = "/";
  account.rootDirs.add(root);
  let plans = root.newDirectory("Floor plans");
  plans.listContents = async () => {};
  root.subDirs.add(plans);
  for (let name of ["Offer.pdf", "Invoice.pdf", "Campaign.png"]) {
    let file = root.newFile(name);
    file.size = 1000;
    root.files.add(file);
  }
  appGlobal.fileSharingAccounts.add(account);
  appGlobal.remoteApp = { getIconForFileType: async () => null, getIconForLocalFile: async () => null } as any;
  try {
    await project.addLink(plans);
    await project.addLink(root.files.find(file => file.name == "Offer.pdf"));
    await marketing.addLink(root.files.find(file => file.name == "Campaign.png"));
    selectedLeftTab.set(FilesView.Topic);
    selectedTopic.set(project);
    let target = mountApp(FilesAppD);
    await waitFor(() => target.querySelector(".main-pane").textContent.includes("Offer"));
    let list = target.querySelector(".main-pane").textContent;
    expect(list).toContain("Floor plans");
    expect(list).not.toContain("Invoice");
    expect(list).not.toContain("Campaign");

    showSubtopics.set({ [TopicLinkType.File]: "combined" });
    await waitFor(() => target.querySelector(".main-pane").textContent.includes("Campaign"));
  } finally {
    appGlobal.fileSharingAccounts.remove(account);
    appGlobal.remoteApp = {} as any;
  }
});
