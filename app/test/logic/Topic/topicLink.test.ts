// @vitest-environment happy-dom
// before DOMPurify loads
import "../../frontend/Util/happyDOMForDOMPurify";
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { Topic, type LinkTarget } from "../../../logic/Topic/Topic";
import { TopicLinkType, type TopicLink } from "../../../logic/Topic/Link/TopicLink";
import { newTopicLinkForTarget, topicLinksFromJSONLD, topicLinksTo } from "../../../logic/Topic/Link/TopicLinks";
import { TopicAccount } from "../../../logic/Topic/TopicAccount";
import { EMail } from "../../../logic/Mail/EMail";
import { Person, ContactEntry } from "../../../logic/Abstract/Person";
import { Addressbook } from "../../../logic/Contacts/Addressbook";
import { Calendar } from "../../../logic/Calendar/Calendar";
import { CalEvent } from "../../../logic/Calendar/Event";
import { Participant } from "../../../logic/Calendar/Participant";
import { InvitationResponse } from "../../../logic/Calendar/Invitation/InvitationStatus";
import { DummyCalendarStorage } from "../../../logic/Calendar/SQL/DummyCalendarStorage";
import { ChatAccount } from "../../../logic/Chat/ChatAccount";
import { ChatRoom } from "../../../logic/Chat/ChatRoom";
import { ChatMessage } from "../../../logic/Chat/ChatMessage";
import { ChatPersonUID } from "../../../logic/Chat/ChatPersonUID";
import { TopicImport } from "../../../logic/Topic/Import/TopicImport";
import { MailAccount } from "../../../logic/Mail/MailAccount";
import { SpecialFolder } from "../../../logic/Mail/Folder";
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
import { beforeAll, beforeEach, expect, test, vi } from "vitest";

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
  let link = topicLinksFromJSONLD(topic, [{ "@type": TopicLinkType.CalEvent, identifier: "not-there", name: "Gone" }])[0];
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

/** My email account. Emails from shared files must not be in its folders. */
beforeAll(() => {
  let mailAccount = new MailAccount();
  let sent = mailAccount.newFolder();
  sent.specialFolder = SpecialFolder.Sent;
  mailAccount.rootFolders.add(sent);
  appGlobal.emailAccounts.add(mailAccount);
});

const kMIME = [
  "From: Fred Test <fred@example.com>",
  "To: Alice <alice@example.com>",
  "Subject: Offer",
  "Message-ID: <abc.123@example.com>",
  "Date: Tue, 03 Nov 2026 10:00:00 +0000",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "Hello Alice",
].join("\r\n");

/** Saves the content of the link to `target`, as for a shared topic.
 * @returns a link from its JSON-LD, without target, as the other user reads it, and the saved file */
async function exportContent(target: LinkTarget): Promise<{ link: TopicLink, file: File }> {
  let folder = newContentFolder();
  let link = newTopicLinkForTarget(topic, target);
  await link.saveContent(folder.dir, "x");
  let file = folder.files[0];
  file.download = async () => {};
  return { link: readAgain(link), file };
}

/** A file in `.links/` of a topic that another user shared */
function receivedFile(contents: string | Blob): File {
  let file = new File();
  file.contents = contents instanceof Blob ? contents : new Blob([contents]);
  file.download = async () => {};
  return file;
}

function linkOfType(type: TopicLinkType, targetID: string): TopicLink {
  return topicLinksFromJSONLD(topic, [{ "@type": type, "@id": targetID, identifier: targetID }])[0];
}

test("Import: The content of each type of link gives the same item again", async () => {
  let email = newEMail();
  email.mime = new TextEncoder().encode(kMIME);
  let exported = await exportContent(email);
  let readEMail = await exported.link.readContent(exported.file) as EMail;
  expect(readEMail).toBeInstanceOf(EMail);
  expect(readEMail.messageID).toBe(email.messageID);
  expect(readEMail.subject).toBe("Offer");
  expect(readEMail.from.emailAddress).toBe("fred@example.com");
  expect(readEMail.sent.getTime()).toBe(email.sent.getTime());
  expect(readEMail.text).toContain("Hello Alice");

  let person = newPerson();
  exported = await exportContent(person);
  let readPerson = await exported.link.readContent(exported.file) as Person;
  expect(readPerson).toBeInstanceOf(Person);
  expect(readPerson.name).toBe(person.name);
  expect(readPerson.emailAddresses.first.value).toBe(person.emailAddresses.first.value);
  expect(readPerson.addressbook).toBeFalsy();

  let event = newEvent();
  event.endTime = new Date("2026-11-04T10:00:00Z");
  exported = await exportContent(event);
  let readEvent = await exported.link.readContent(exported.file) as CalEvent;
  expect(readEvent).toBeInstanceOf(CalEvent);
  expect(readEvent.calUID).toBe(event.calUID);
  expect(readEvent.title).toBe(event.title);
  expect(readEvent.startTime.getTime()).toBe(event.startTime.getTime());
  expect(readEvent.endTime.getTime()).toBe(event.endTime.getTime());
  expect(readEvent.calendar).toBeFalsy();

  let message = newChatMessage();
  message.from = new ChatPersonUID("matrix", "@fred:example.org", "Test, Fred");
  message.sent = new Date("2026-11-05T08:30:00Z");
  exported = await exportContent(message);
  let readMessage = await exported.link.readContent(exported.file) as ChatMessage;
  expect(readMessage).toBeInstanceOf(ChatMessage);
  expect(readMessage.text).toBe(message.text);
  expect(readMessage.from.name).toBe("Test, Fred");
  expect(readMessage.sent.getTime()).toBe(message.sent.getTime());
});

test("Import: In a topic that another user shared, the links that we don't have show their shared copy", async () => {
  let email = newEMail();
  email.mime = new TextEncoder().encode(kMIME);
  let exported = await exportContent(email);
  let mine = newEMail();
  mine.messageID = "mine@example.com";
  topic.links.add(exported.link);
  topic.links.add(readAgain(newTopicLinkForTarget(topic, mine)));
  let notShared = readAgain(newTopicLinkForTarget(topic, newEMail()));
  notShared.targetID = "not.shared@example.com";
  topic.links.add(notShared);
  account.imports.add({ topic, linkContent: async (link: TopicLink) => link == exported.link ? exported.file : null, linkTarget: TopicImport.prototype.linkTarget } as any);
  let search = vi.spyOn(setStorage, "findMessageByID").mockImplementation(async id => id == mine.messageID ? mine : undefined);
  try {
    let emails = await topic.linkTargets(TopicLinkType.EMail, false);
    expect(emails.length).toBe(2);
    expect(emails.contains(mine)).toBe(true);
    expect((exported.link.target as EMail).subject).toBe("Offer");
    expect(notShared.target).toBeNull();
  } finally {
    search.mockRestore();
  }
});

test("Import: Too large content is not read", async () => {
  let { link, file } = await exportContent(newPerson());
  file.size = 100 * 1024 * 1024;
  expect(await link.readContent(file)).toBeNull();

  let chat = linkOfType(TopicLinkType.ChatMessage, "chat:matrix/room/message");
  let large = receivedFile(new Blob(["Fred, 2026-11-05T08:30:00Z\n\n", "x".repeat(33 * 1024 * 1024)]));
  expect(await chat.readContent(large)).toBeNull();
});

test("Import: Broken content is not shared, without error", async () => {
  let email = linkOfType(TopicLinkType.EMail, "mid:abc.123@example.com");
  let person = linkOfType(TopicLinkType.Person, "mailto:fred@example.com");
  let event = linkOfType(TopicLinkType.CalEvent, "uid-4711");
  let chat = linkOfType(TopicLinkType.ChatMessage, "chat:matrix/room/message");
  let broken: [TopicLink, string][] = [
    [email, ""],
    [person, "Hello"],
    [person, "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"],
    [event, "Hello"],
    [event, "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"],
    [event, "BEGIN:VCARD\r\nFN:Fred\r\nEND:VCARD\r\n"],
    [chat, "Hello"],
    [chat, ""],
  ];
  for (let [link, contents] of broken) {
    expect(await link.readContent(receivedFile(contents))).toBeNull();
  }
  expect(account.dataErrors.length).toBe(broken.length);
  // Garbage is still an email for the MIME parser, with all as body. The viewer shows it like any received email.
  expect(await email.readContent(receivedFile(new Blob([new Uint8Array([0, 255, 13, 10, 45, 45, 13, 10, 1, 2, 3])])))).toBeInstanceOf(EMail);
});

test("Import: HTML of a shared email or event is sanitized", async () => {
  let evil = `<p>Hello</p><script>alert(1)</script><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">x</a>`;
  let mime = kMIME.replace("text/plain", "text/html").replace("Hello Alice", evil);
  let email = await linkOfType(TopicLinkType.EMail, "mid:abc.123@example.com").readContent(receivedFile(mime)) as EMail;
  expect(email.html).toContain("Hello");
  expect(email.html).not.toContain("<script");
  expect(email.html).not.toContain("onerror");
  expect(email.html).not.toContain("javascript:");
  let ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:uid-4711", "DTSTART:20261104T090000Z", "DTEND:20261104T100000Z", "SUMMARY:Kick-off",
    "STYLED-DESCRIPTION;VALUE=TEXT;FMTTYPE=text/html:" + evil, "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
  let event = await linkOfType(TopicLinkType.CalEvent, "uid-4711").readContent(receivedFile(ics)) as CalEvent;
  expect(event.descriptionHTML).toContain("Hello");
  expect(event.descriptionHTML).not.toContain("<script");
  expect(event.descriptionHTML).not.toContain("onerror");
  expect(event.descriptionHTML).not.toContain("javascript:");
});

test("Import: No local paths from the shared content", async () => {
  let mime = kMIME.replace("Content-Type: text/plain; charset=utf-8\r\n\r\nHello Alice", [
    `Content-Type: multipart/mixed; boundary="b"`, "", "--b", "Content-Type: text/plain", "", "Hello", "--b",
    `Content-Type: application/octet-stream`, `Content-Disposition: attachment; filename="../../../.bashrc"`, "", "evil", "--b",
    `Content-Type: application/octet-stream`, `Content-Disposition: attachment; filename="C:\\Windows\\evil.exe"`, "", "evil", "--b--", "",
  ].join("\r\n"));
  let email = await linkOfType(TopicLinkType.EMail, "mid:abc.123@example.com").readContent(receivedFile(mime)) as EMail;
  expect(email.attachments.length).toBe(2);
  for (let attachment of email.attachments) {
    expect(attachment.filename).not.toContain("/");
    expect(attachment.filename).not.toContain("\\");
    expect(attachment.filename.length).toBeGreaterThan(0);
  }

  let vcard = [
    "BEGIN:VCARD", "VERSION:4.0", "FN:Fred Test", "EMAIL:fred@example.com",
    "PHOTO:file:///home/fred/.ssh/id_rsa", "URL:file:///etc/passwd", "URL:https://example.com", "END:VCARD", "",
  ].join("\r\n");
  let person = await linkOfType(TopicLinkType.Person, "mailto:fred@example.com").readContent(receivedFile(vcard)) as Person;
  expect(person.name).toBe("Fred Test");
  expect(person.picture).toBeNull();
  expect(person.urls.contents.map(entry => entry.value)).toEqual(["https://example.com"]);

  let ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:uid-4711", "DTSTART:20261104T090000Z", "SUMMARY:Kick-off",
    "ATTACH;VALUE=BINARY;ENCODING=BASE64;FMTTYPE=text/plain;FILENAME=../../../.bashrc:ZXZpbA==", "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
  let event = await linkOfType(TopicLinkType.CalEvent, "uid-4711").readContent(receivedFile(ics)) as CalEvent;
  expect(event.attachments.first.filename).not.toContain("/");
});

test.each(["CANCEL", "REQUEST"])("Import: A shared email with an invitation %s for my meeting does not change my calendar", async method => {
  let calendar = new Calendar();
  calendar.storage = new DummyCalendarStorage();
  let event = calendar.newEvent();
  event.calUID = "planning-4711@example.com";
  event.title = "Planning";
  event.startTime = new Date("2027-01-04T09:00:00Z");
  event.endTime = new Date("2027-01-04T10:00:00Z");
  event.participants.add(new Participant("chief@example.com", "Chief", InvitationResponse.Organizer));
  event.participants.add(new Participant("alice@example.com", "Alice", InvitationResponse.Accept));
  event.myParticipation = InvitationResponse.Accept;
  calendar.events.add(event);
  appGlobal.calendars.add(calendar);
  // From the organizer, and newer, so that it would change the meeting, if it came in by mail
  let mime = [
    "From: Chief <chief@example.com>", "To: Alice <alice@example.com>", "Subject: Planning", "Message-ID: <hostile.4711@example.com>",
    "Date: Tue, 05 Jan 2027 10:00:00 +0000", "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="b"`, "",
    "--b", "Content-Type: text/plain", "", "Moved", "--b", `Content-Type: text/calendar; method=${method}; charset=utf-8`, "",
    "BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:" + method, "BEGIN:VEVENT", "UID:planning-4711@example.com", "SEQUENCE:5",
    "DTSTAMP:20270105T100000Z", "DTSTART:20270104T150000Z", "DTEND:20270104T160000Z", "SUMMARY:Planning in the attacker's room",
    "ORGANIZER;CN=Chief:mailto:chief@example.com", "ATTENDEE;PARTSTAT=NEEDS-ACTION;CN=Alice:mailto:alice@example.com",
    "END:VEVENT", "END:VCALENDAR", "--b--", "",
  ].join("\r\n");
  let link = linkOfType(TopicLinkType.EMail, "mid:hostile.4711@example.com");
  topic.links.add(link);
  account.imports.add({ topic, linkContent: async () => receivedFile(mime), linkTarget: TopicImport.prototype.linkTarget } as any);
  let search = vi.spyOn(setStorage, "findMessageByID").mockImplementation(async () => undefined);
  try {
    let emails = await topic.linkTargets(TopicLinkType.EMail, false);
    expect(emails.contains(link.target as EMail)).toBe(true);
    expect((link.target as EMail).event.calUID).toBe(event.calUID);
    expect(event.isCancelled).toBe(false);
    expect(event.title).toBe("Planning");
    expect(event.startTime.getTime()).toBe(new Date("2027-01-04T09:00:00Z").getTime());
    expect(event.myParticipation).toBe(InvitationResponse.Accept);
  } finally {
    search.mockRestore();
    appGlobal.calendars.remove(calendar);
  }
});
