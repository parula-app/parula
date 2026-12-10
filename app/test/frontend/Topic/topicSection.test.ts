// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { Person, ContactEntry } from "../../../logic/Abstract/Person";
import { Addressbook } from "../../../logic/Contacts/Addressbook";
import { WebDAVAccount } from "../../../logic/Files/WebDAV/WebDAVAccount";
import { filesMustangApp } from "../../../frontend/Files/FilesMustangApp";
import { selectedFile } from "../../../frontend/Files/selected";
import FilesAppD from "../../../frontend/Files/FilesAppD.svelte";
import { TopicAccount } from "../../../logic/Topic/TopicAccount";
import { createRootTopic } from "../../../logic/Topic/TopicAccounts";
import { TopicLinkType } from "../../../logic/Topic/Link/TopicLink";
import type { Topic } from "../../../logic/Topic/Topic";
import TopicSection from "../../../frontend/Topic/Page/TopicSection.svelte";
import { contactsMustangApp } from "../../../frontend/Contacts/ContactsMustangApp";
import { getParams, history, selectedApp } from "../../../frontend/AppsBar/selectedApp";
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
  mount(TopicSection, { target, props: { topic: project, type: TopicLinkType.Person, app: contactsMustangApp } });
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

test("The People app shows only the contacts of the topic, and those of the subtopics, if shown", async () => {
  let target = mountContacts();
  await waitFor(() => target.textContent.includes("Anna Project"));
  button(target, "Show in People").click();
  expect(get(selectedApp)).toBe(contactsMustangApp);
  let params = getParams(history.location.state);
  expect(params.onlyTopic).toBe(project);
  expect(params.items.contents.map(person => person.name)).toEqual(["Anna Project"]);

  button(target, "Also show the subtopics").click();
  await waitFor(() => target.textContent.includes("Bob Marketing"));
  button(target, "Show in People").click();
  params = getParams(history.location.state);
  expect(params.items.contents.map(person => person.name)).toEqual(["Anna Project", "Bob Marketing"]);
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
  mount(TopicSection, { target, props: { topic: empty, type: TopicLinkType.Person, app: contactsMustangApp, hasItems: false } });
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

test("The Files section has the folders and files of the topic", async () => {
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
    mount(TopicSection, { target, props: { topic: project, type: TopicLinkType.File, app: filesMustangApp } });
    flushSync();
    await waitFor(() => target.textContent.includes("Floor plans"));
    expect(target.textContent).toContain("Offer");
  } finally {
    appGlobal.fileSharingAccounts.remove(account);
  }
});

test("The Files app shows the folders and files of the topic, and keeps a file in such a folder selected", async () => {
  let account = new WebDAVAccount();
  account.url = "https://cloud.example.com/remote.php/dav/files/fred/";
  let root = account.newDirectory("Files");
  root.path = "/";
  account.rootDirs.add(root);
  let plans = root.newDirectory("Floor plans");
  plans.listContents = async () => {};
  root.subDirs.add(plans);
  let groundFloor = plans.newFile("Ground floor.pdf");
  plans.files.add(groundFloor);
  let offer = root.newFile("Offer.pdf");
  let invoice = root.newFile("Invoice.pdf");
  for (let file of [groundFloor, offer, invoice]) {
    file.size = 1000;
  }
  root.files.addAll([offer, invoice]);
  appGlobal.fileSharingAccounts.add(account);
  appGlobal.remoteApp = { getIconForFileType: async () => null, getIconForLocalFile: async () => null } as any;
  try {
    await project.addLink(plans);
    await project.addLink(offer);
    let section = document.createElement("div");
    document.body.append(section);
    mount(TopicSection, { target: section, props: { topic: project, type: TopicLinkType.File, app: filesMustangApp } });
    flushSync();
    await waitFor(() => section.textContent.includes("Floor plans"));
    button(section, "Show in Files").click();

    selectedFile.set(invoice);
    let target = document.createElement("div");
    document.body.append(target);
    mount(FilesAppD, { target, props: { topicFiles: getParams(history.location.state).items } });
    flushSync();
    expect(target.textContent).toContain("Floor plans");
    expect(target.textContent).toContain("Offer");
    expect(target.textContent).not.toContain("Invoice");
    expect(get(selectedFile)).toBeNull();

    selectedFile.set(groundFloor);
    flushSync();
    expect(get(selectedFile)).toBe(groundFloor);
  } finally {
    appGlobal.fileSharingAccounts.remove(account);
  }
});
