// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { Person, ContactEntry } from "../../../logic/Abstract/Person";
import { Addressbook } from "../../../logic/Contacts/Addressbook";
import { WebDAVAccount } from "../../../logic/Files/WebDAV/WebDAVAccount";
import { filesMustangApp } from "../../../frontend/Files/FilesMustangApp";
import { TopicAccount } from "../../../logic/Topic/TopicAccount";
import { createRootTopic } from "../../../logic/Topic/TopicAccounts";
import type { Topic } from "../../../logic/Topic/Topic";
import TopicPersons from "../../../frontend/Topic/Link/TopicPersons.svelte";
import TopicFiles from "../../../frontend/Topic/Link/TopicFiles.svelte";
import { contactsMustangApp } from "../../../frontend/Contacts/ContactsMustangApp";
import { ContactsView, selectedContactsView, selectedPerson } from "../../../frontend/Contacts/Person/Selected";
import { selectedFile, selectedLeftTab } from "../../../frontend/Files/selected";
import { FilesView } from "../../../frontend/Files/LeftPane/PaneViewSwitcher.svelte";
import { selectedTopic } from "../../../frontend/Topic/selected";
import { selectedApp } from "../../../frontend/AppsBar/selectedApp";
import { waitFor } from "../../logic/util/waitFor";
import { flushSync, mount } from "svelte";
import { get } from "svelte/store";
import { beforeEach, expect, test } from "vitest";

let project: Topic;

function newPerson(name: string, emailAddress: string): Person {
  let person = new Person();
  person.name = name;
  person.emailAddresses.add(new ContactEntry(emailAddress));
  return person;
}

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
  await project.addLink(newPerson("Anna Project", "anna@example.com"));
  await marketing.addLink(newPerson("Bob Marketing", "bob@example.com"));
});

function mountContacts(): HTMLElement {
  let target = document.createElement("div");
  document.body.append(target);
  mount(TopicPersons, { target, props: { topic: project, app: contactsMustangApp } });
  flushSync();
  return target;
}

function button(target: HTMLElement, label: string): HTMLButtonElement {
  return [...target.querySelectorAll("button")].find(button => button.title.startsWith(label));
}

test("The contacts of the subtopics, with a header per subtopic, or in one list", async () => {
  let target = mountContacts();
  await waitFor(() => target.textContent.includes("Anna Project"));
  expect(target.textContent).not.toContain("Bob Marketing");

  button(target, "Also show the subtopics").click();
  await waitFor(() => target.textContent.includes("Bob Marketing"));
  expect(target.querySelector(".subtopic").textContent).toContain("Marketing");

  button(target, "One list").click();
  await waitFor(() => !target.querySelector(".subtopic"));
  expect(target.textContent).toContain("Anna Project");
  expect(target.textContent).toContain("Bob Marketing");
});

test("Show in People opens the topic view of the People app, with the topic selected", async () => {
  let target = mountContacts();
  await waitFor(() => target.textContent.includes("Anna Project"));
  button(target, "Show in People").click();
  expect(get(selectedApp)).toBe(contactsMustangApp);
  expect(get(selectedContactsView)).toBe(ContactsView.Topic);
  expect(get(selectedTopic)).toBe(project);
  selectedContactsView.set(ContactsView.Addressbooks);
});

test("A click on a contact opens the topic view of the People app, with that contact selected", async () => {
  let target = mountContacts();
  await waitFor(() => target.textContent.includes("Anna Project"));
  target.querySelector<HTMLElement>(".card .name").click();
  expect(get(selectedApp)).toBe(contactsMustangApp);
  expect(get(selectedContactsView)).toBe(ContactsView.Topic);
  expect(get(selectedTopic)).toBe(project);
  expect(get(selectedPerson)).toBe(project.links.first.target);
  selectedContactsView.set(ContactsView.Addressbooks);
});

test("A new contact, filled in on the page, is in the address book and in the topic", async () => {
  appGlobal.addressbooks.clear();
  let addressbook = new Addressbook();
  addressbook.storage = { savePerson: async () => {} } as any;
  appGlobal.addressbooks.add(addressbook);
  let target = mountContacts();

  button(target, "New contact").click();
  flushSync();
  for (let [input, value] of [[target.querySelector<HTMLInputElement>(".new-person .name"), "Carla New"], [target.querySelector<HTMLInputElement>(".new-person input[type=email]"), "carla@example.com"]] as const) {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  flushSync();
  button(target, "Save").click();
  await waitFor(() => project.links.length == 2);
  expect(addressbook.persons.first.name).toBe("Carla New");
  expect(project.links.contents[1].targetID).toBe("mailto:carla@example.com");
  await waitFor(() => !target.querySelector(".new-person"));
  expect(target.textContent).toContain("Carla New");
});

test("Without contacts, only a button to add contacts, also several at once", async () => {
  appGlobal.addressbooks.clear();
  let addressbook = new Addressbook();
  addressbook.storage = { savePerson: async () => {} } as any;
  appGlobal.addressbooks.add(addressbook);
  let empty = await project.newChild("Empty");
  let target = document.createElement("div");
  document.body.append(target);
  mount(TopicPersons, { target, props: { topic: empty, app: contactsMustangApp, hasItems: false } });
  flushSync();
  expect(target.querySelector(".header")).toBeNull();
  button(target, "People").click();
  flushSync();
  button(target, "People").click();
  flushSync();
  expect(target.querySelectorAll(".new-person").length).toBe(2);
});

test("The trash menu of a contact: remove it from the topic, or delete it from the addressbook", async () => {
  let carl = newPerson("Carl Project", "carl@example.com");
  await project.addLink(carl);
  let anna = project.links.first.target as Person;
  let deleted: string[] = [];
  anna.deleteIt = async () => { deleted.push(anna.name); };
  carl.deleteIt = async () => { deleted.push(carl.name); };
  let target = mountContacts();
  await waitFor(() => target.textContent.includes("Carl Project"));
  let menuItem = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".menuitem")].find(item => item.textContent.includes(label));

  // Anna's card is the first
  button(target, "Remove").click();
  flushSync();
  menuItem("Delete contact from addressbook").click();
  // Also removed from the topic, so that it does not stay as "not found"
  await waitFor(() => !target.textContent.includes("Anna Project"));
  expect(deleted).toEqual(["Anna Project"]);
  expect(project.links.length).toBe(1);
  expect(project.links.first.target).toBe(carl);

  button(target, "Remove").click();
  flushSync();
  menuItem("Remove from topic").click();
  await waitFor(() => project.links.isEmpty);
  expect(deleted).toEqual(["Anna Project"]);
});

test("The Files section has the folders and files of the topic. A click on a file opens the topic view of the Files app, with that file selected.", async () => {
  let account = new WebDAVAccount();
  account.url = "https://cloud.example.com/remote.php/dav/files/fred/";
  let root = account.newDirectory("Files");
  root.path = "/";
  account.rootDirs.add(root);
  let plans = root.newDirectory("Floor plans");
  root.subDirs.add(plans);
  let offer = root.newFile("Offer.pdf");
  offer.size = 1000;
  root.files.add(offer);
  appGlobal.fileSharingAccounts.add(account);
  appGlobal.remoteApp = { getIconForFileType: async () => null, getIconForLocalFile: async () => null } as any;
  try {
    await project.addLink(plans);
    await project.addLink(offer);
    let target = document.createElement("div");
    document.body.append(target);
    mount(TopicFiles, { target, props: { topic: project, app: filesMustangApp } });
    flushSync();
    await waitFor(() => target.textContent.includes("Floor plans"));
    expect(target.textContent).toContain("Offer");

    target.querySelector<HTMLElement>(".file.line .name").click();
    expect(get(selectedApp)).toBe(filesMustangApp);
    expect(get(selectedLeftTab)).toBe(FilesView.Topic);
    expect(get(selectedTopic)).toBe(project);
    expect(get(selectedFile)).toBe(offer);
  } finally {
    appGlobal.fileSharingAccounts.remove(account);
  }
});
