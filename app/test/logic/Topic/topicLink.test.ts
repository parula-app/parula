// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { Topic } from "../../../logic/Topic/Topic";
import { TopicLinkType, type TopicLink } from "../../../logic/Topic/Link/TopicLink";
import { newTopicLinkForTarget, topicLinksFromJSONLD, topicLinksTo } from "../../../logic/Topic/Link/TopicLinks";
import { TopicAccount } from "../../../logic/Topic/TopicAccount";
import { EMail } from "../../../logic/Mail/EMail";
import { Person, ContactEntry } from "../../../logic/Abstract/Person";
import { Addressbook } from "../../../logic/Contacts/Addressbook";
import { Calendar } from "../../../logic/Calendar/Calendar";
import { CalEvent } from "../../../logic/Calendar/Event";
import { ChatAccount } from "../../../logic/Chat/ChatAccount";
import { ChatRoom } from "../../../logic/Chat/ChatRoom";
import { ChatMessage } from "../../../logic/Chat/ChatMessage";
import { HarddriveFile } from "../../../logic/Files/Harddrive/HarddriveFile";
import { File } from "../../../logic/Files/File";
import { FileLink } from "../../../logic/Topic/Link/FileLink";
import { EventLink } from "../../../logic/Topic/Link/EventLink";
import { HarddriveDirectory } from "../../../logic/Files/Harddrive/HarddriveDirectory";
import { myHarddrive } from "../../../logic/Files/Harddrive/HarddriveAccount";
import { WebDAVAccount } from "../../../logic/Files/WebDAV/WebDAVAccount";
import * as setStorage from "../../../logic/Mail/Store/setStorage";
import { waitFor } from "../util/waitFor";
import * as fs from "node:fs/promises";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, test, vi } from "vitest";

let topic: Topic;
let account: TopicAccount;

beforeEach(() => {
  appGlobal.remoteApp = { fs } as any;
  appGlobal.topicAccounts.clear();
  account = new TopicAccount();
  account.storage = { saveTopic: async () => {} } as any;
  topic = new Topic();
  topic.account = account;
  topic.name = "Project";
  account.topics.add(topic);
  appGlobal.topicAccounts.add(account);
});

function newEMail(): EMail {
  let email = new EMail(null);
  email.messageID = "abc.123@example.com";
  email.subject = "Offer";
  email.sent = new Date("2026-11-03T10:00:00Z");
  return email;
}

function newPerson(addressbook?: Addressbook): Person {
  let person = new Person(addressbook);
  person.name = "Fred Test";
  person.emailAddresses.add(new ContactEntry("Fred@Example.com"));
  return person;
}

function newEvent(calendar?: Calendar): CalEvent {
  let event = new CalEvent(calendar);
  event.calUID = "uid-4711";
  event.title = "Kick-off";
  event.startTime = new Date("2026-11-04T09:00:00Z");
  return event;
}

function newChatMessage(): ChatMessage {
  let chatAccount = new ChatAccount();
  let room = new ChatRoom(chatAccount);
  room.id = "!room/1:example.org";
  let message = new ChatMessage(room);
  message.id = "$event:example.org";
  message.text = "See the offer";
  return message;
}

/** A new link object from the JSON-LD of `link`, without the target */
function readAgain(link: TopicLink): TopicLink {
  return topicLinksFromJSONLD(topic, [link.toJSONLD()])[0];
}

test("A link to each type survives JSON-LD", () => {
  let file = new HarddriveFile();
  file.setFileName("Offer 2.pdf");
  file.path = file.filepathLocal = "/home/fred/Offer 2.pdf";
  let folder = myHarddrive.newDirectory("Projects");
  folder.path = folder.filepathLocal = "/home/fred/Projects/";
  for (let target of [newEMail(), newPerson(), newEvent(), newChatMessage(), file, folder]) {
    let link = newTopicLinkForTarget(topic, target);
    let json = JSON.parse(JSON.stringify(link.toJSONLD()));
    expect(json["@type"]).toBeTruthy();
    let read = readAgain(link);
    expect(read.constructor).toBe(link.constructor);
    expect(read.targetID).toBe(link.targetID);
    expect(read.name).toBe(link.name);
    expect(read.date?.getTime()).toBe(link.date?.getTime());
  }
});

test("The IDs are the same for all users", () => {
  expect(newTopicLinkForTarget(topic, newEMail()).targetID).toBe("mid:abc.123@example.com");
  expect(newTopicLinkForTarget(topic, newPerson()).targetID).toBe("mailto:fred@example.com");
  expect(newTopicLinkForTarget(topic, newEvent()).targetID).toBe("uid-4711");
  let chatID = newTopicLinkForTarget(topic, newChatMessage()).targetID;
  expect(chatID).toContain(encodeURIComponent("!room/1:example.org"));
  expect(chatID).toContain(encodeURIComponent("$event:example.org"));
});

test("An unknown type is ignored", () => {
  let json = [{ "@type": "Recipe", "@id": "https://example.com" }, { "@type": "constructor" }, newTopicLinkForTarget(topic, newEMail()).toJSONLD()];
  expect(topicLinksFromJSONLD(topic, json).map(link => link.targetID)).toEqual(["mid:abc.123@example.com"]);
});

test("Add, find from the target, and remove a link", async () => {
  let email = newEMail();
  let links = topicLinksTo(email);
  expect(links.isEmpty).toBe(true);
  await topic.addLink(email);
  await topic.addLink(email);
  expect(topic.links.length).toBe(1);
  expect(links.first?.topic).toBe(topic);
  let sameEMailInOtherFolder = newEMail();
  expect(topicLinksTo(sameEMailInOtherFolder).first?.topic).toBe(topic);

  await topic.removeLink(topic.links.first);
  expect(links.isEmpty).toBe(true);
});

test("A person needs an email address, phone number or chat ID", async () => {
  let person = new Person();
  person.name = "Nobody";
  await expect(topic.addLink(person)).rejects.toThrow();
  expect(topic.links.isEmpty).toBe(true);

  person.chatAccounts.add(new ContactEntry("@Fred:matrix.org", "primary", "matrix"));
  await topic.addLink(person);
  expect(topic.links.first.targetID).toBe("matrix:@fred:matrix.org");
});

test("Find the email by its Message-ID", async () => {
  let email = newEMail();
  let search = vi.spyOn(setStorage, "findMessageByID").mockImplementation(async id => id == email.messageID ? email : undefined);
  try {
    let link = readAgain(newTopicLinkForTarget(topic, email));
    expect(await link.findTarget()).toBe(email);
  } finally {
    search.mockRestore();
  }
});

test("Find the person, event and file", async () => {
  let addressbook = new Addressbook();
  addressbook.readFromDB = async () => {}; // already in memory
  let person = newPerson(addressbook);
  let chatPerson = new Person(addressbook);
  chatPerson.chatAccounts.add(new ContactEntry("fred@jabber.example.org", "primary", "xmpp"));
  addressbook.persons.addAll([person, chatPerson]);
  appGlobal.addressbooks.add(addressbook);
  let calendar = new Calendar();
  calendar.readFromDB = async () => {};
  let event = newEvent(calendar);
  calendar.events.add(event);
  appGlobal.calendars.add(calendar);
  let dir = mkdtempSync(path.join(tmpdir(), "topic-link-test-"));
  let file = new HarddriveFile();
  file.setFileName("Offer.pdf");
  file.path = file.filepathLocal = path.join(dir, "Offer.pdf");
  writeFileSync(file.path, "PDF");
  try {
    for (let target of [person, chatPerson, event, file]) {
      let link = readAgain(newTopicLinkForTarget(topic, target));
      let found = await link.findTarget();
      if (target instanceof HarddriveFile) {
        expect((found as HarddriveFile).filepathLocal).toBe(file.filepathLocal);
      } else {
        expect(found).toBe(target);
      }
    }
    await fs.rm(file.path);
    let link = newTopicLinkForTarget(topic, file);
    expect(await link.findTarget()).toBeNull();
  } finally {
    appGlobal.addressbooks.remove(addressbook);
    appGlobal.calendars.remove(calendar);
  }
});

test("Broken and malicious links from files are skipped", () => {
  let valid = [
    { "@type": "EmailMessage", "@id": "mid:abc.123@example.com", name: { evil: true }, dateSent: "yesterday" },
    { "@type": "Person", "@id": "mailto:fred@example.com", name: "Fred\nTest\u0000" + "x".repeat(5000) },
    { "@type": "Person", "@id": "tel:+49 30 1234" },
    { "@type": "Person", "@id": "matrix:@fred:matrix.org" },
    { "@type": "Event", "identifier": "uid-4711" },
    { "@type": "Message", "@id": "chat:matrix/%21room%2F1/%24event" },
    { "@type": "DigitalDocument", "@id": "file:///home/fred/Offer%202.pdf" },
    { "@type": "DigitalDocument", "@id": "file://C:%5CUsers%5Cfred%5COffer.pdf" },
    { "@type": "DigitalDocument", "@id": "https://cloud.example.com/remote.php/dav/files/fred/Offer.pdf" },
    { "@type": "Collection", "@id": "file:///home/fred/Projects/" },
    { "@type": "Collection", "@id": "file://C:%5CUsers%5Cfred%5CDocuments/Projects/" },
    { "@type": "Collection", "@id": "https://cloud.example.com/remote.php/dav/files/fred/Projects/" },
  ];
  let invalid = [
    null, "mid:abc@example.com", 42, [], { "@type": "__proto__" },
    { "@type": "EmailMessage" },
    { "@type": "EmailMessage", "@id": { toString: () => "mid:abc@example.com" } },
    { "@type": "EmailMessage", "@id": "mid:" },
    { "@type": "EmailMessage", "@id": "mid:<abc@example.com>" },
    { "@type": "EmailMessage", "@id": "mid:abc def@example.com" },
    { "@type": "EmailMessage", "@id": "mid:abc\n@example.com" },
    { "@type": "EmailMessage", "@id": "mid:" + "a".repeat(5000) + "@example.com" },
    { "@type": "EmailMessage", "@id": "javascript:alert(1)" },
    { "@type": "Person", "@id": "mailto:no email" },
    { "@type": "Person", "@id": "tel:" + "1".repeat(200) },
    { "@type": "Person", "@id": "java script:alert(1)" },
    { "@type": "Person", "@id": ":fred" },
    { "@type": "Person", "@id": "matrix:" },
    { "@type": "Event", "identifier": "" },
    { "@type": "Event", "identifier": "uid\u0000" },
    { "@type": "Message", "@id": "chat:matrix/%E0%A4%A/x" },
    { "@type": "Message", "@id": "chat:matrix/room" },
    { "@type": "Message", "@id": "chat:matrix/a/b/c" },
    { "@type": "Message", "@id": "chat:ma trix/a/b" },
    { "@type": "DigitalDocument", "@id": "file:////server/share/x.exe" },
    { "@type": "DigitalDocument", "@id": "file://%5C%5Cserver%5Cshare%5Cx.exe" },
    { "@type": "DigitalDocument", "@id": "file:///%5Cserver%5Cshare%5Cx.exe" },
    { "@type": "DigitalDocument", "@id": "file:///home/fred/../../etc/passwd" },
    { "@type": "DigitalDocument", "@id": "file:///home/fred/a%00b" },
    { "@type": "DigitalDocument", "@id": "file://relative/path" },
    { "@type": "DigitalDocument", "@id": "file:///home/%E0%A4%A" },
    { "@type": "DigitalDocument", "@id": "javascript:alert(1)" },
    { "@type": "DigitalDocument", "@id": "https://" },
    { "@type": "DigitalDocument", "@id": "file:///home/fred/Projects/" },
    { "@type": "Collection", "@id": "file:///home/fred/Offer.pdf" },
    { "@type": "Collection", "@id": "file:///home/fred/../../etc/" },
    { "@type": "Collection", "@id": "file:////server/share/" },
    { "@type": "Collection", "@id": "javascript:alert(1)//" },
  ];
  let links = topicLinksFromJSONLD(topic, [...invalid, ...valid]);
  expect(links.map(link => link.targetID)).toEqual(valid.map(json => json["@id"] ?? json.identifier));
  expect(links[0].name).toBe("");
  expect(links[0].date).toBeNull();
  expect(links[1].name).not.toContain("\n");
  expect(links[1].name).not.toContain("\u0000");
  expect(links[1].name.length).toBeLessThanOrEqual(1000);
  expect(account.dataErrors.length).toBeGreaterThan(0);
  expect(topicLinksFromJSONLD(topic, { "@type": "Person", "@id": "mailto:fred@example.com" }).length).toBe(1);
  expect(topicLinksFromJSONLD(topic, "Person")).toEqual([]);
});

test("Find a folder on this computer", async () => {
  let dir = mkdtempSync(path.join(tmpdir(), "topic-link-test-"));
  let folder = myHarddrive.newDirectory(path.basename(dir));
  folder.path = folder.filepathLocal = dir + "/";
  let link = readAgain(newTopicLinkForTarget(topic, folder));
  expect(link.type).toBe(TopicLinkType.Folder);
  expect(link.toJSONLD()["@type"]).toBe("Collection");
  let found = await link.findTarget() as HarddriveDirectory;
  expect(found).toBeInstanceOf(HarddriveDirectory);
  expect(found.filepathLocal).toBe(folder.filepathLocal);
  expect(found.name).toBe(folder.name);

  let file = path.join(dir, "Offer.pdf");
  writeFileSync(file, "PDF");
  let fileAsFolder = topicLinksFromJSONLD(topic, [{ "@type": "Collection", "@id": "file://" + encodeURI(file) + "/" }])[0];
  expect(await fileAsFolder.findTarget()).toBeNull();
  await fs.rm(dir, { recursive: true });
  expect(await link.findTarget()).toBeNull();
});

test("Find a folder and a file on a server, in the folders that we already listed", async () => {
  let account = new WebDAVAccount();
  account.url = "https://cloud.example.com/remote.php/dav/files/fred";
  let root = account.newDirectory("Files");
  root.path = "/";
  account.rootDirs.add(root);
  let projects = root.newDirectory("Projects");
  root.subDirs.add(projects);
  let offer = projects.newFile("Offer.pdf");
  projects.files.add(offer);
  appGlobal.fileSharingAccounts.add(account);
  try {
    let link = readAgain(newTopicLinkForTarget(topic, projects));
    expect(link.targetID).toBe("https://cloud.example.com/remote.php/dav/files/fred/Projects/");
    expect(await link.findTarget()).toBe(projects);
    expect(await readAgain(newTopicLinkForTarget(topic, root)).findTarget()).toBe(root);
    expect(await readAgain(newTopicLinkForTarget(topic, offer)).findTarget()).toBe(offer);
  } finally {
    appGlobal.fileSharingAccounts.remove(account);
  }
});

test("The emails of a topic and its subtopics, each once", async () => {
  let email = newEMail();
  let subtopicEMail = newEMail();
  subtopicEMail.messageID = "def.456@example.com";
  let notFound = newEMail();
  notFound.messageID = "not.found@example.com";
  let subtopic = await topic.newChild("Offers");
  await topic.addLink(email);
  await topic.addLink(newPerson());
  topic.links.add(readAgain(newTopicLinkForTarget(topic, notFound)));
  await subtopic.addLink(email);
  await subtopic.addLink(subtopicEMail);
  let search = vi.spyOn(setStorage, "findMessageByID").mockResolvedValue(undefined);
  try {
    let emails = await topic.linkTargets(TopicLinkType.EMail, true);
    expect(emails.length).toBe(2);
    expect(emails.contains(email)).toBe(true);
    expect(emails.contains(subtopicEMail)).toBe(true);
    let withoutSubtopics = await topic.linkTargets(TopicLinkType.EMail, false);
    expect(withoutSubtopics.contains(email)).toBe(true);
    expect(withoutSubtopics.contains(subtopicEMail)).toBe(false);
  } finally {
    search.mockRestore();
  }
});

test("The observed emails of a topic and its subtopics follow the changes of the links and subtopics", async () => {
  let email = newEMail();
  let subtopicEMail = newEMail();
  subtopicEMail.messageID = "def.456@example.com";
  let notFound = newEMail();
  notFound.messageID = "not.found@example.com";
  let subtopic = await topic.newChild("Offers");
  await topic.addLink(email);
  topic.links.add(readAgain(newTopicLinkForTarget(topic, notFound)));
  await subtopic.addLink(email);
  await subtopic.addLink(subtopicEMail);
  let search = vi.spyOn(setStorage, "findMessageByID").mockResolvedValue(undefined);
  try {
    let emails = topic.linkTargetsObservable(TopicLinkType.EMail);
    expect(topic.linkTargetsObservable(TopicLinkType.EMail)).toBe(emails);
    await waitFor(() => emails.contains(email) && emails.contains(subtopicEMail));
    expect(emails.length).toBe(2);
    expect(search).toHaveBeenCalledTimes(1); // Each link only once

    let later = newEMail();
    later.messageID = "ghi.789@example.com";
    await subtopic.addLink(later);
    await waitFor(() => emails.contains(later));
    await subtopic.removeLink(subtopic.links.find(link => link.target == subtopicEMail));
    await subtopic.removeLink(subtopic.links.find(link => link.target == email));
    await waitFor(() => !emails.contains(subtopicEMail));
    expect(emails.contains(email)).toBe(true); // Still in the topic itself

    let newSubtopic = await topic.newChild("Invoices");
    let invoice = newEMail();
    invoice.messageID = "jkl.012@example.com";
    await newSubtopic.addLink(invoice);
    await waitFor(() => emails.contains(invoice));
    expect(search).toHaveBeenCalledTimes(1);
  } finally {
    search.mockRestore();
  }
});

test("The files of a topic include its folders", async () => {
  let file = new HarddriveFile();
  file.setFileName("Offer.pdf");
  file.path = file.filepathLocal = "/home/fred/Offer.pdf";
  let folder = myHarddrive.newDirectory("Projects");
  folder.path = folder.filepathLocal = "/home/fred/Projects/";
  await topic.addLink(file);
  await topic.addLink(folder);
  await topic.addLink(newEMail());
  let files = await topic.linkTargets(TopicLinkType.File, true);
  expect(files.length).toBe(2);
  expect(files.contains(file)).toBe(true);
  expect(files.contains(folder)).toBe(true);
});

/** Like `.links/` of a shared topic: keeps the files that `saveContent()` writes */
function newContentFolder(): { dir: any, files: File[] } {
  let files: File[] = [];
  let dir = {
    newFile: (name: string) => {
      let file = new File();
      file.setFileName(name);
      return file;
    },
    addFile: async (file: File) => {
      files.push(file);
    },
  };
  return { dir, files };
}

test("The content of a link has a hash of the target ID as name, also for hostile IDs", async () => {
  let hostile = ["../../etc/passwd", "/etc/passwd", "..\\..\\x", "C:\\Windows", "\\\\server\\share", "CON", "$(id)", "`id`", "a\x01b", "x".repeat(5000)];
  let names = new Set<string>();
  for (let targetID of hostile) {
    let link = new EventLink(topic);
    link.targetID = targetID;
    let name = await link.contentName();
    expect(name).toHaveLength(16);
    expect(Array.from(name).every(char => "0123456789abcdef".includes(char))).toBe(true);
    names.add(name);
  }
  expect(names.size).toBe(hostile.length);
});

test("The content of links: vCard, iCalendar, text, MIME source, the file, and nothing for a target that is not found", async () => {
  let person = newContentFolder();
  await newTopicLinkForTarget(topic, newPerson()).saveContent(person.dir, "a");
  expect(person.files[0].name).toBe("a.vcf");
  expect(await person.files[0].contents.text()).toContain("BEGIN:VCARD");

  let event = newContentFolder();
  let calEvent = newEvent();
  calEvent.endTime = new Date("2026-11-04T10:00:00Z");
  await newTopicLinkForTarget(topic, calEvent).saveContent(event.dir, "b");
  expect(event.files[0].name).toBe("b.ics");
  expect(await event.files[0].contents.text()).toContain("uid-4711");

  let chat = newContentFolder();
  await newTopicLinkForTarget(topic, newChatMessage()).saveContent(chat.dir, "c");
  expect(chat.files[0].name).toBe("c.txt");
  expect(await chat.files[0].contents.text()).toContain("See the offer");

  let mail = newContentFolder();
  let email = newEMail();
  email.mime = new TextEncoder().encode("Subject: Offer\r\n\r\nHello");
  await newTopicLinkForTarget(topic, email).saveContent(mail.dir, "d");
  expect(mail.files[0].name).toBe("d.eml");
  expect(await mail.files[0].contents.text()).toContain("Hello");

  let missing = newContentFolder();
  let link = topicLinksFromJSONLD(topic, [{ "@type": TopicLinkType.Event, identifier: "not-there", name: "Gone" }])[0];
  await link.saveContent(missing.dir, "e");
  expect(missing.files).toEqual([]);
});

test("The content of a linked file keeps its extension only with letters and digits", async () => {
  for (let [name, extension] of [["Offer.PDF", "pdf"], ["x.$(id)", "bin"], ["x.a/b", "bin"], ["noext", "bin"], ["x.verylongext1", "bin"], ["x.", "bin"], ["x.tar.gz", "gz"]]) {
    let file = new File();
    file.setFileName(name);
    file.contents = new Blob(["content"]);
    file.download = async () => {};
    let link = new FileLink(topic);
    link.targetID = "file:///tmp/x";
    link.target = file;
    let folder = newContentFolder();
    await link.saveContent(folder.dir, "f");
    expect(folder.files[0].name).toBe("f." + extension);
  }
});
