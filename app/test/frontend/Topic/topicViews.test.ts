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
import { Person, ContactEntry } from "../../../logic/Abstract/Person";
import { Addressbook } from "../../../logic/Contacts/Addressbook";
import { isTopicView as isContactsTopicView } from "../../../frontend/Contacts/Person/Selected";
import ContactsAppD from "../../../frontend/Contacts/ContactsAppD.svelte";
import { ChatAccount } from "../../../logic/Chat/ChatAccount";
import { ChatMessage } from "../../../logic/Chat/ChatMessage";
import { isTopicView as isChatTopicView, selectedAccount as selectedChatAccount } from "../../../frontend/Chat/selected";
import ChatAppD from "../../../frontend/Chat/ChatAppD.svelte";
import { Calendar } from "../../../logic/Calendar/Calendar";
import { Frequency, RecurrenceRule } from "../../../logic/Calendar/RecurrenceRule";
import { DummyCalendarStorage } from "../../../logic/Calendar/SQL/DummyCalendarStorage";
import { CalendarView, selectedCalendarView } from "../../../frontend/Calendar/selected";
import CalendarApp from "../../../frontend/Calendar/CalendarApp.svelte";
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

test("Contacts: The topic view shows the contacts of the selected topic", async () => {
  let addressbook = new Addressbook();
  appGlobal.addressbooks.add(addressbook);
  for (let name of ["Anna Project", "Bob Marketing", "Carla Other"]) {
    let person = addressbook.newPerson();
    person.name = name;
    person.emailAddresses.add(new ContactEntry(name.split(" ")[0].toLowerCase() + "@example.com"));
    addressbook.persons.add(person);
  }
  try {
    await project.addLink(addressbook.persons.find(person => person.name == "Anna Project"));
    await marketing.addLink(addressbook.persons.find(person => person.name == "Bob Marketing"));
    let target = mountApp(ContactsAppD);
    expect(target.querySelector(".left-pane").textContent).toContain("Carla Other");

    isContactsTopicView.set(true);
    selectedTopic.set(project);
    await waitFor(() => !target.querySelector(".left-pane").textContent.includes("Carla Other"));
    expect(target.querySelector(".left-pane").textContent).toContain("Anna Project");
    expect(target.querySelector(".left-pane").textContent).not.toContain("Bob Marketing");

    showSubtopics.set({ [TopicLinkType.Person]: "grouped" });
    await waitFor(() => target.querySelector(".left-pane").textContent.includes("Bob Marketing"));

    isContactsTopicView.set(false);
    flushSync();
    expect(target.querySelector(".left-pane").textContent).toContain("Carla Other");
  } finally {
    appGlobal.addressbooks.remove(addressbook);
  }
});

test("Chat: The topic view lists the chats with messages of the selected topic", async () => {
  let account = new ChatAccount();
  account.name = "Test chat";
  for (let name of ["Anna", "Bob", "Carla"]) {
    let room = account.newRoom();
    room.id = name + "-room";
    room.name = name;
    room.contact = account.getPersonUID(name.toLowerCase() + "@chat.example.com", name);
    let message = new ChatMessage(room);
    message.id = name + "-message";
    message.contact = room.contact;
    message.text = "Hello, " + name;
    message.sent = new Date();
    room.messages.add(message);
    room.lastMessage = message;
    account.rooms.set(room.contact, room);
  }
  appGlobal.chatAccounts.add(account);
  let messageIn = (name: string) => account.rooms.contents.find(room => room.name == name).messages.first as ChatMessage;
  try {
    await project.addLink(messageIn("Anna"));
    await marketing.addLink(messageIn("Bob"));
    let target = mountApp(ChatAppD);
    expect(target.querySelector(".left-pane").textContent).toContain("Carla");

    isChatTopicView.set(true);
    selectedTopic.set(project);
    await waitFor(() => !target.querySelector(".left-pane").textContent.includes("Carla"));
    expect(target.querySelector(".left-pane").textContent).toContain("Anna");
    expect(target.querySelector(".left-pane").textContent).not.toContain("Bob");

    showSubtopics.set({ [TopicLinkType.ChatMessage]: "combined" });
    await waitFor(() => target.querySelector(".left-pane").textContent.includes("Bob"));
  } finally {
    appGlobal.chatAccounts.remove(account);
    isChatTopicView.set(false);
    selectedChatAccount.set(null); // The chat `Header` selects an account, which outlives the test
  }
});

test("Calendar: The topic view lists the coming events of the selected topic, with the occurrences of a series", async () => {
  let calendar = new Calendar();
  calendar.name = "Test calendar";
  calendar.storage = new DummyCalendarStorage();
  for (let [i, title] of ["Kick-off", "Ad shooting", "Dentist", "Weekly status"].entries()) {
    let event = calendar.newEvent();
    event.calUID = "uid-" + i;
    event.title = title;
    event.startTime = new Date(Date.now() + (i + 1) * 24 * 3600 * 1000);
    event.endTime = new Date(event.startTime.getTime() + 3600 * 1000);
    calendar.events.add(event);
  }
  appGlobal.calendars.add(calendar);
  try {
    await project.addLink(calendar.events.find(event => event.title == "Kick-off"));
    let series = calendar.events.find(event => event.title == "Weekly status");
    series.recurrenceRule = new RecurrenceRule({ masterDuration: 3600, seriesStartTime: series.startTime, frequency: Frequency.Weekly, count: 3 });
    await project.addLink(series);
    await marketing.addLink(calendar.events.find(event => event.title == "Ad shooting"));
    selectedCalendarView.set(CalendarView.Topic);
    selectedTopic.set(project);
    let target = mountApp(CalendarApp);
    await waitFor(() => target.querySelector(".list-view")?.textContent.includes("Kick-off"));
    expect(texts(target, ".list-view .title").filter(title => title == "Weekly status").length).toBe(3);
    expect(target.querySelector(".list-view").textContent).not.toContain("Ad shooting");
    expect(target.querySelector(".list-view").textContent).not.toContain("Dentist");

    showSubtopics.set({ [TopicLinkType.Event]: "grouped" });
    await waitFor(() => target.querySelector(".list-view").textContent.includes("Ad shooting"));
    expect(target.querySelector(".list-view").textContent).not.toContain("Dentist");
  } finally {
    appGlobal.calendars.remove(calendar);
    selectedCalendarView.set(CalendarView.Calendars);
  }
});
