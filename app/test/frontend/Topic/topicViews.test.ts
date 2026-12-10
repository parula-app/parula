// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { TopicAccount } from "../../../logic/Topic/TopicAccount";
import { createRootTopic } from "../../../logic/Topic/TopicAccounts";
import type { Topic } from "../../../logic/Topic/Topic";
import { selectedTopic } from "../../../frontend/Topic/selected";
import { MailAccount } from "../../../logic/Mail/MailAccount";
import { Folder, SpecialFolder } from "../../../logic/Mail/Folder";
import { DummyMailStorage } from "../../../logic/Mail/Store/DummyMailStorage";
import { selectedAccount, selectedFolder, selectedMessage, selectedSearchTab } from "../../../frontend/Mail/Selected";
import { SearchView } from "../../../frontend/Mail/LeftPane/SearchSwitcher.svelte";
import MailApp from "../../../frontend/Mail/MailApp.svelte";
import { mailMustangApp } from "../../../frontend/Mail/MailMustangApp";
import TopicEMails from "../../../frontend/Topic/Link/TopicEMails.svelte";
import { WebDAVAccount } from "../../../logic/Files/WebDAV/WebDAVAccount";
import FilesAppD from "../../../frontend/Files/FilesAppD.svelte";
import { filesMustangApp } from "../../../frontend/Files/FilesMustangApp";
import { Person, ContactEntry } from "../../../logic/Abstract/Person";
import { Addressbook } from "../../../logic/Contacts/Addressbook";
import { ContactsView, selectedContactsView } from "../../../frontend/Contacts/Person/Selected";
import ContactsAppD from "../../../frontend/Contacts/ContactsAppD.svelte";
import { contactsMustangApp } from "../../../frontend/Contacts/ContactsMustangApp";
import { ChatAccount } from "../../../logic/Chat/ChatAccount";
import { ChatMessage } from "../../../logic/Chat/ChatMessage";
import { ChatView, selectedChatView, selectedAccount as selectedChatAccount } from "../../../frontend/Chat/selected";
import ChatAppD from "../../../frontend/Chat/ChatAppD.svelte";
import { chatMustangApp } from "../../../frontend/Chat/ChatMustangApp";
import { Calendar } from "../../../logic/Calendar/Calendar";
import { Frequency, RecurrenceRule } from "../../../logic/Calendar/RecurrenceRule";
import { DummyCalendarStorage } from "../../../logic/Calendar/SQL/DummyCalendarStorage";
import { CalendarView, selectedCalendarView, shownCalendars } from "../../../frontend/Calendar/selected";
import CalendarApp from "../../../frontend/Calendar/CalendarApp.svelte";
import { calendarMustangApp } from "../../../frontend/Calendar/CalendarMustangApp";
import { hasTopicApp, topicMustangApp } from "../../../frontend/Topic/TopicMustangApp";
import { mustangApps, selectedApp } from "../../../frontend/AppsBar/selectedApp";
import { waitFor } from "../../logic/util/waitFor";
import { flushSync, mount, unmount, type Component } from "svelte";
import { get } from "svelte/store";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";

let project: Topic;
let marketing: Topic;
let app: Record<string, any> | null = null;

beforeAll(() => {
  // Reports the size once after `observe()`, as browsers do. happy-dom's never reports, so a list that has its items already when it opens would never measure its rows.
  (globalThis as any).ResizeObserver = class {
    constructor(protected callback: (entries: any[]) => void) {}
    observe() { setTimeout(() => this.callback([])); }
    unobserve() {}
    disconnect() {}
  };
  // happy-dom has no layout, and a list of height 0 shows no rows
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    get() { return this.classList.contains("fast-list") ? 500 : 20; },
  });
  appGlobal.remoteApp = {} as any;
  mustangApps.add(topicMustangApp);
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

test("Mail: The topic view shows the emails of the selected topic and its subtopics", async () => {
  let account = new MailAccount();
  account.storage = new DummyMailStorage();
  let inbox = new Folder(account);
  inbox.name = "Inbox";
  inbox.specialFolder = SpecialFolder.Inbox;
  inbox.countTotal = 1000;
  account.rootFolders.add(inbox);
  let sent = new Folder(account);
  sent.name = "Sent";
  sent.countTotal = 234;
  account.rootFolders.add(sent);
  Object.defineProperty(account, "isLoggedIn", { value: true }); // shows the count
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
    selectedSearchTab.set(SearchView.Folder);
    let target = mountApp(MailApp);
    expect(texts(target, ".message-list .subject")).toContain("Newsletter");

    mailMustangApp.showTopic(project);
    await waitFor(() => !texts(target, ".message-list .subject").includes("Newsletter"));
    expect(texts(target, ".message-list .subject")).toContain("Offer");
    expect(texts(target, ".message-list .subject")).toContain("Ad campaign");
    expect(target.querySelector(".msg-count").textContent).toContain("1234"); // of all emails

    selectedTopic.set(null); // Without a topic, no emails
    await waitFor(() => !texts(target, ".message-list .subject").length);

    selectedSearchTab.set(SearchView.Folder);
    await waitFor(() => texts(target, ".message-list .subject").includes("Newsletter"));
  } finally {
    selectedSearchTab.set(SearchView.Folder);
    appGlobal.emailAccounts.remove(account);
    selectedAccount.set(null);
  }
});

test("Mail: A click on an email on the topic page opens the topic view of Mail with that email selected, also when another folder was selected", async () => {
  let account = new MailAccount();
  account.storage = new DummyMailStorage();
  let inbox = new Folder(account);
  inbox.name = "Inbox";
  inbox.specialFolder = SpecialFolder.Inbox;
  account.rootFolders.add(inbox);
  let sent = new Folder(account);
  sent.name = "Sent";
  account.rootFolders.add(sent);
  for (let [folder, subject] of [[inbox, "Invoice"], [inbox, "Newsletter"], [sent, "Offer"]] as const) {
    let email = folder.newEMail();
    email.messageID = subject + "@example.com";
    email.subject = subject;
    email.sent = email.received = new Date();
    folder.messages.add(email);
  }
  let offer = sent.messages.first;
  await project.addLink(inbox.messages.find(email => email.subject == "Invoice"));
  await project.addLink(offer);
  appGlobal.emailAccounts.add(account);
  selectedAccount.set(account);
  selectedFolder.set(inbox);
  try {
    selectedSearchTab.set(SearchView.Folder);
    let page = mountApp(TopicEMails, { topic: project, app: mailMustangApp });
    await waitFor(() => texts(page, ".message-list .subject").includes("Offer"));
    [...page.querySelectorAll<HTMLElement>(".message-list .subject")].find(subject => subject.textContent.includes("Offer")).click();
    await waitFor(() => get(selectedSearchTab) == SearchView.Topic);
    expect(get(selectedApp)).toBe(mailMustangApp);
    expect(get(selectedTopic)).toBe(project);

    // The Mail app opens
    unmount(app);
    let target = mountApp(MailApp);
    await waitFor(() => texts(target, ".message-list .subject").includes("Invoice"));
    expect(texts(target, ".message-list .subject")).toContain("Offer");
    expect(texts(target, ".message-list .subject")).not.toContain("Newsletter");
    expect(get(selectedMessage)).toBe(offer);
    expect(texts(target, ".message-list .selected .subject")).toEqual(["Offer"]);
  } finally {
    selectedSearchTab.set(SearchView.Folder);
    selectedMessage.set(null);
    selectedFolder.set(null);
    appGlobal.emailAccounts.remove(account);
    selectedAccount.set(null);
  }
});

test("Files: The topic view shows the files and folders of the selected topic and its subtopics", async () => {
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
    filesMustangApp.showTopic(project);
    let target = mountApp(FilesAppD);
    await waitFor(() => target.querySelector(".main-pane").textContent.includes("Offer"));
    let list = target.querySelector(".main-pane").textContent;
    expect(list).toContain("Floor plans");
    expect(list).toContain("Campaign");
    expect(list).not.toContain("Invoice");

    selectedTopic.set(null); // Without a topic, no files
    await waitFor(() => !target.querySelector(".main-pane").textContent.includes("Offer"));
    expect(target.querySelector(".main-pane").textContent).not.toContain("Invoice");
  } finally {
    appGlobal.fileSharingAccounts.remove(account);
    appGlobal.remoteApp = {} as any;
  }
});

test("Contacts: The topic view shows the contacts of the selected topic and its subtopics", async () => {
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

    contactsMustangApp.showTopic(project);
    await waitFor(() => !target.querySelector(".left-pane").textContent.includes("Carla Other"));
    expect(target.querySelector(".left-pane").textContent).toContain("Anna Project");
    expect(target.querySelector(".left-pane").textContent).toContain("Bob Marketing");

    selectedContactsView.set(ContactsView.Addressbooks);
    flushSync();
    expect(target.querySelector(".left-pane").textContent).toContain("Carla Other");
  } finally {
    appGlobal.addressbooks.remove(addressbook);
  }
});

test("Chat: The topic view lists the chats with messages of the selected topic and its subtopics", async () => {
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

    chatMustangApp.showTopic(project);
    await waitFor(() => !target.querySelector(".left-pane").textContent.includes("Carla"));
    expect(target.querySelector(".left-pane").textContent).toContain("Anna");
    expect(target.querySelector(".left-pane").textContent).toContain("Bob");
  } finally {
    appGlobal.chatAccounts.remove(account);
    selectedChatView.set(ChatView.Accounts);
    selectedChatAccount.set(null); // The chat `Header` selects an account, which outlives the test
  }
});

test("Calendar: The topic view lists all, upcoming or past events of the selected topic and its subtopics, with the occurrences of a series, also of switched off calendars", async () => {
  let calendar = new Calendar();
  calendar.name = "Test calendar";
  calendar.storage = new DummyCalendarStorage();
  for (let [i, title] of ["Retro", "Kick-off", "Ad shooting", "Dentist", "Weekly status"].entries()) {
    let event = calendar.newEvent();
    event.calUID = "uid-" + i;
    event.title = title;
    event.startTime = new Date(Date.now() + i * 24 * 3600 * 1000 - 12 * 3600 * 1000); // "Retro" 12 hours ago
    event.endTime = new Date(event.startTime.getTime() + 3600 * 1000);
    calendar.events.add(event);
  }
  appGlobal.calendars.add(calendar);
  shownCalendars.show(calendar, false);
  try {
    await project.addLink(calendar.events.find(event => event.title == "Kick-off"));
    await project.addLink(calendar.events.find(event => event.title == "Retro"));
    let series = calendar.events.find(event => event.title == "Weekly status");
    series.recurrenceRule = new RecurrenceRule({ masterDuration: 3600, seriesStartTime: series.startTime, frequency: Frequency.Weekly, count: 3 });
    await project.addLink(series);
    await marketing.addLink(calendar.events.find(event => event.title == "Ad shooting"));
    calendarMustangApp.showTopic(project);
    let target = mountApp(CalendarApp);
    await waitFor(() => texts(target, ".list-view .title").filter(title => title == "Weekly status").length == 3); // after the list measured its rows
    expect(target.querySelector(".list-view").textContent).toContain("Kick-off");
    expect(target.querySelector(".list-view").textContent).toContain("Ad shooting");
    expect(target.querySelector(".list-view").textContent).toContain("Retro");
    expect(target.querySelector(".list-view").textContent).not.toContain("Dentist");

    let filterButton = (label: string) => [...target.querySelectorAll<HTMLButtonElement>(".topic-pane .event-filter-switcher button")].find(button => button.textContent.trim() == label);
    filterButton("Upcoming").click();
    flushSync();
    expect(target.querySelector(".list-view").textContent).toContain("Kick-off");
    expect(target.querySelector(".list-view").textContent).not.toContain("Retro");
    filterButton("Past").click();
    flushSync();
    expect(texts(target, ".list-view .title")).toEqual(["Retro"]);

    target.querySelector<HTMLButtonElement>('.topic-pane button[title="Topic"]').click();
    flushSync();
    expect(get(selectedCalendarView)).toBe(CalendarView.Calendars);
    expect(target.querySelector(".topic-pane")).toBeNull();
  } finally {
    shownCalendars.show(calendar, true);
    appGlobal.calendars.remove(calendar);
    selectedCalendarView.set(CalendarView.Calendars);
  }
});

test("Without the Topic app, the apps show no topic switch and leave the topic view", async () => {
  expect(get(hasTopicApp)).toBe(true);
  mustangApps.remove(topicMustangApp);
  try {
    expect(get(hasTopicApp)).toBe(false);
    selectedContactsView.set(ContactsView.Topic);
    let target = mountApp(ContactsAppD);
    expect(get(selectedContactsView)).toBe(ContactsView.Addressbooks);
    expect(target.querySelector(".persons-toolbar .island")).toBeNull();
    unmount(app);

    selectedSearchTab.set(SearchView.Topic);
    target = mountApp(MailApp);
    expect(get(selectedSearchTab)).toBe(SearchView.Folder);
    expect(target.querySelector('.folder-pane .island button[title="Topic"]')).toBeNull();
    expect(target.querySelector('.folder-pane .island button[title="Persons"]')).not.toBeNull();
    unmount(app);

    selectedCalendarView.set(CalendarView.Topic);
    target = mountApp(CalendarApp);
    expect(get(selectedCalendarView)).toBe(CalendarView.Calendars);
    expect(target.querySelector(".topic-pane")).toBeNull();
  } finally {
    mustangApps.add(topicMustangApp);
    selectedContactsView.set(ContactsView.Addressbooks);
    selectedSearchTab.set(SearchView.Folder);
    selectedCalendarView.set(CalendarView.Calendars);
  }
});
