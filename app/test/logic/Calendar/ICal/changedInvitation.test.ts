// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { Calendar } from "../../../../logic/Calendar/Calendar";
import type { CalEvent } from "../../../../logic/Calendar/Event";
import { ICalEMailProcessor } from "../../../../logic/Calendar/ICal/ICalEMailProcessor";
import { getICal } from "../../../../logic/Calendar/ICal/ICalGenerator";
import { InvitationMessage, InvitationResponse } from "../../../../logic/Calendar/Invitation/InvitationStatus";
import { DummyCalendarStorage } from "../../../../logic/Calendar/SQL/DummyCalendarStorage";
import { IMAPAccount } from "../../../../logic/Mail/IMAP/IMAPAccount";
import { allAccountsAccount } from "../../../../logic/Mail/AccountsList/ShowAccounts";
import { Participant } from "../../../../logic/Calendar/Participant";
import { EMail } from "../../../../logic/Mail/EMail";
import { SpecialFolder } from "../../../../logic/Mail/Folder";
import { MailIdentity } from "../../../../logic/Mail/MailIdentity";
import { getTagByName } from "../../../../logic/Abstract/Tag";
import { PersonUID } from "../../../../logic/Abstract/PersonUID";
import { afterEach, beforeAll, expect, test } from "vitest";

/* The organizer changes a meeting that the user already accepted, and sends
 * the changed meeting as a new invitation, with the same UID, RFC 5546 3.2.2.
 * `SEQUENCE` and then `DTSTAMP` say which version is newer, RFC 5546 2.1.5. */

const kMe = "worker@example.com";
const kOrganizer = "chief@example.com";
const kCalUID = "changed-meeting-1234@example.com";
const k1Hour = 60 * 60 * 1000;
/** In the future, because we don't reply to past meetings */
const kStartTime = new Date(Math.ceil((Date.now() + 7 * 24 * k1Hour) / k1Hour) * k1Hour);

function toICalDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
}

interface Version {
  /** `DTSTAMP`, e.g. "20260901T100000Z" */
  stamp: string;
  sequence?: number;
  method?: "REQUEST" | "CANCEL";
  start?: Date;
  title?: string;
  description?: string;
  location?: string;
  conference?: string;
  organizer?: string;
  rrule?: string;
  /** Replaces the `DTSTART` value, e.g. with one that we cannot read */
  startValue?: string;
}

function invitationICal(version: Version): string {
  let start = version.start ?? kStartTime;
  let organizer = version.organizer ?? kOrganizer;
  let lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//Example/ExampleCalendarClient//EN",
    "METHOD:" + (version.method ?? "REQUEST"),
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:" + kCalUID,
    "DTSTAMP:" + version.stamp,
    "SEQUENCE:" + (version.sequence ?? 0),
    "DTSTART:" + (version.startValue ?? toICalDate(start)),
    "DTEND:" + toICalDate(new Date(start.getTime() + k1Hour)),
    "SUMMARY:" + (version.title ?? "Planning"),
    "DESCRIPTION:" + (version.description ?? "What we do next year"),
    "LOCATION:" + (version.location ?? "Room 1"),
    "ORGANIZER;CN=Chief:mailto:" + organizer,
    "ATTENDEE;ROLE=CHAIR;PARTSTAT=ACCEPTED;CN=Chief:mailto:" + organizer,
    "ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=Worker:mailto:" + kMe,
  ];
  if (version.conference) {
    lines.push("CONFERENCE;VALUE=URI:" + version.conference);
  }
  if (version.rrule) {
    lines.push("RRULE:" + version.rrule);
  }
  lines.push("END:VEVENT", "END:VCALENDAR", "");
  return lines.join("\r\n");
}

beforeAll(() => {
  let noServer = () => { throw new Error("The test should not talk to a server"); };
  appGlobal.remoteApp ??= {
    kyCreate: noServer,
    createIMAPFlowConnection: noServer,
  };
});

afterEach(() => {
  appGlobal.calendars.clear();
  appGlobal.emailAccounts.clear();
});

/** An IMAP account, which has no calendar of its own, and the local calendar */
function setup() {
  let account = new IMAPAccount();
  account.emailAddress = kMe;
  account.realname = "Worker";
  account.accountID = "imapAccount";
  let identity = new MailIdentity(account);
  identity.emailAddress = kMe;
  identity.realname = account.realname;
  account.identities.add(identity);
  for (let specialFolder of [SpecialFolder.Inbox, SpecialFolder.Sent]) {
    let folder = account.newFolder();
    folder.specialFolder = specialFolder;
    account.rootFolders.add(folder);
  }
  let sent: EMail[] = [];
  account.send = async (email: EMail) => {
    sent.push(email);
  };
  appGlobal.emailAccounts.add(account);

  let calendar = new Calendar();
  calendar.name = "Local";
  calendar.storage = new DummyCalendarStorage();
  appGlobal.calendars.add(calendar);
  return { account, calendar, sent };
}

type Setup = ReturnType<typeof setup>;

/** The invitation email arrives in the inbox, and we parse it, like `EMail.parseMIME()` does */
async function receive({ account }: Setup, version: Version, from = version.organizer ?? kOrganizer): Promise<EMail> {
  let email = account.getSpecialFolder(SpecialFolder.Inbox).newEMail();
  email.from = new PersonUID(from);
  let attachment = email.newAttachment();
  attachment.fromFile(new File([invitationICal(version)], "invite.ics", { type: "text/calendar" }));
  email.attachments.add(attachment);
  await new ICalEMailProcessor().process(email);
  return email;
}

/** The user accepted the first invitation */
async function acceptedMeeting(version: Partial<Version> = {}) {
  let setupResult = setup();
  let { calendar, sent } = setupResult;
  let email = await receive(setupResult, { stamp: "20260901T100000Z", ...version });
  expect(email.invitationMessage).toEqual(InvitationMessage.Invitation);
  await calendar.getIncomingInvitationForEMail(email).respondToInvitationFromMail(InvitationResponse.Accept);
  expect(calendar.events.length).toEqual(1);
  let event = calendar.events.first;
  expect(event.myParticipation).toEqual(InvitationResponse.Accept);
  expect(sent.length).toEqual(1);
  return { ...setupResult, event };
}

function myParticipant(event: CalEvent) {
  return event.participants.find(participant => participant.emailAddress == kMe);
}

test("A changed description updates the accepted meeting and keeps my response", async () => {
  let setupResult = await acceptedMeeting();
  let { calendar, event, sent } = setupResult;

  await receive(setupResult, { stamp: "20260902T100000Z", title: "Planning 2027", description: "Bring the numbers" });

  expect(calendar.events.length).toEqual(1);
  expect(calendar.events.first).toBe(event);
  expect(event.title).toEqual("Planning 2027");
  expect(event.descriptionText).toEqual("Bring the numbers");
  expect(event.startTime).toEqual(kStartTime);
  expect(event.myParticipation).toEqual(InvitationResponse.Accept);
  expect(myParticipant(event).response).toEqual(InvitationResponse.Accept);
  expect(event.isMoved).toBe(false);
  // Nothing to tell the organizer
  expect(sent.length).toEqual(1);
});

test("A new time makes the accepted meeting unanswered and moved", async () => {
  let setupResult = await acceptedMeeting();
  let { calendar, event, sent } = setupResult;
  let newStart = new Date(kStartTime.getTime() + 2 * k1Hour);

  let email = await receive(setupResult, { stamp: "20260902T100000Z", sequence: 1, start: newStart });

  // The meeting moved, instead of being in the calendar twice
  expect(calendar.events.length).toEqual(1);
  expect(event.startTime).toEqual(newStart);
  expect(event.endTime).toEqual(new Date(newStart.getTime() + k1Hour));
  expect(event.sequence).toEqual(1);
  expect(event.isMoved).toBe(true);
  expect(event.myParticipation).toEqual(InvitationResponse.NoResponseReceived);
  expect(myParticipant(event).response).not.toEqual(InvitationResponse.Accept);
  expect(event.isIncomingMeeting).toBe(true);
  // The invitation email offers to respond again
  expect(calendar.getIncomingInvitationForEMail(email).myParticipation).toEqual(InvitationResponse.NoResponseReceived);
  expect(sent.length).toEqual(1);
});

test("A new place makes the accepted meeting unanswered and moved", async () => {
  let setupResult = await acceptedMeeting();
  let { event } = setupResult;

  await receive(setupResult, { stamp: "20260902T100000Z", sequence: 1, location: "Room 2" });

  expect(event.location).toEqual("Room 2");
  expect(event.startTime).toEqual(kStartTime);
  expect(event.isMoved).toBe(true);
  expect(event.myParticipation).toEqual(InvitationResponse.NoResponseReceived);
});

test("A new link to the online meeting keeps my response", async () => {
  let setupResult = await acceptedMeeting({ conference: "https://meet.example.com/old" });
  let { event } = setupResult;

  await receive(setupResult, { stamp: "20260902T100000Z", conference: "https://meet.example.com/new" });

  expect(event.onlineMeetingURL).toEqual("https://meet.example.com/new");
  expect(event.isMoved).toBe(false);
  expect(event.myParticipation).toEqual(InvitationResponse.Accept);
});

test("Responding to the moved meeting ends the moved state, and the reply names the new version", async () => {
  let setupResult = await acceptedMeeting();
  let { calendar, event, sent } = setupResult;
  let newStart = new Date(kStartTime.getTime() + 2 * k1Hour);
  let email = await receive(setupResult, { stamp: "20260902T100000Z", sequence: 1, start: newStart });

  await calendar.getIncomingInvitationForEMail(email).respondToInvitationFromMail(InvitationResponse.Tentative);

  expect(calendar.events.length).toEqual(1);
  expect(event.isMoved).toBe(false);
  expect(event.myParticipation).toEqual(InvitationResponse.Tentative);
  expect(myParticipant(event).response).toEqual(InvitationResponse.Tentative);
  expect(sent.length).toEqual(2);
  expect(sent[1].iCalMethod).toEqual("REPLY");
  expect(sent[1].event.startTime).toEqual(newStart);
  // RFC 5546 3.2.3: The reply must say which version it answers
  expect(await getICal(sent[1].event, "REPLY")).toMatch(/\r\nSEQUENCE:1\r\n/);
});

test("Responding to the moved meeting in the calendar ends the moved state", async () => {
  let setupResult = await acceptedMeeting();
  let { event, sent } = setupResult;
  await receive(setupResult, { stamp: "20260902T100000Z", sequence: 1, location: "Room 2" });

  await event.respondToInvitation(InvitationResponse.Accept);

  expect(event.isMoved).toBe(false);
  expect(event.myParticipation).toEqual(InvitationResponse.Accept);
  expect(sent.length).toEqual(2);
});

test("The same change arriving again does not reset my new response", async () => {
  let setupResult = await acceptedMeeting();
  let { calendar, event } = setupResult;
  let change: Version = { stamp: "20260902T100000Z", sequence: 1, location: "Room 2" };
  let email = await receive(setupResult, change);
  await calendar.getIncomingInvitationForEMail(email).respondToInvitationFromMail(InvitationResponse.Accept);

  await receive(setupResult, change);

  expect(event.isMoved).toBe(false);
  expect(event.myParticipation).toEqual(InvitationResponse.Accept);
});

test("An older version of the meeting does not overwrite a newer one", async () => {
  let setupResult = await acceptedMeeting();
  let { event } = setupResult;
  await receive(setupResult, { stamp: "20260903T100000Z", sequence: 2, location: "Room 3" });

  // A lower `SEQUENCE` is older, even with a later `DTSTAMP`
  await receive(setupResult, { stamp: "20260904T100000Z", sequence: 1, location: "Room 2" });
  expect(event.location).toEqual("Room 3");
  // With the same `SEQUENCE`, the later `DTSTAMP` wins
  await receive(setupResult, { stamp: "20260902T100000Z", sequence: 2, location: "Room 3", title: "Old title" });
  expect(event.title).toEqual("Planning");
  await receive(setupResult, { stamp: "20260905T100000Z", sequence: 2, location: "Room 3", title: "New title" });
  expect(event.title).toEqual("New title");
});

test("Somebody else than the organizer cannot change the meeting", async () => {
  let setupResult = await acceptedMeeting();
  let { event } = setupResult;

  await receive(setupResult, { stamp: "20260902T100000Z", sequence: 5, location: "Somewhere else", organizer: "stranger@example.net" });

  expect(event.location).toEqual("Room 1");
  expect(event.isMoved).toBe(false);
  expect(event.myParticipation).toEqual(InvitationResponse.Accept);
});

test("The reminder moves together with the meeting", async () => {
  let setupResult = await acceptedMeeting();
  let { event } = setupResult;
  event.alarm = new Date(kStartTime.getTime() - 15 * 60 * 1000);
  let newStart = new Date(kStartTime.getTime() + 24 * k1Hour);

  await receive(setupResult, { stamp: "20260902T100000Z", sequence: 1, start: newStart });

  expect(event.alarm).toEqual(new Date(newStart.getTime() - 15 * 60 * 1000));
});

test("A change of the meeting keeps the tags that I gave it", async () => {
  let setupResult = await acceptedMeeting();
  let { event } = setupResult;
  event.tags.add(getTagByName("Customer"));

  await receive(setupResult, { stamp: "20260902T100000Z", sequence: 1, location: "Room 2" });

  expect(event.location).toEqual("Room 2");
  expect(event.tags.contents.map(tag => tag.name)).toEqual(["Customer"]);
});

test("Answering the invitation again in the email keeps the tags that I gave the meeting", async () => {
  let setupResult = await acceptedMeeting();
  let { calendar, event } = setupResult;
  event.tags.add(getTagByName("Customer"));
  let email = await receive(setupResult, { stamp: "20260901T100000Z" });

  await calendar.getIncomingInvitationForEMail(email).respondToInvitationFromMail(InvitationResponse.Tentative);

  expect(event.myParticipation).toEqual(InvitationResponse.Tentative);
  expect(event.tags.contents.map(tag => tag.name)).toEqual(["Customer"]);
});

test("A change of a meeting that I did not answer yet does not add it to the calendar", async () => {
  let setupResult = setup();
  let { calendar } = setupResult;
  await receive(setupResult, { stamp: "20260901T100000Z" });

  await receive(setupResult, { stamp: "20260902T100000Z", sequence: 1, location: "Room 2" });

  expect(calendar.events.length).toEqual(0);
});

test("A moved recurring meeting moves all its occurrences", async () => {
  let setupResult = await acceptedMeeting({ rrule: "FREQ=WEEKLY;COUNT=4" });
  let { event } = setupResult;
  expect(event.instances.length).toEqual(4);
  let newStart = new Date(kStartTime.getTime() + 2 * k1Hour);

  await receive(setupResult, { stamp: "20260902T100000Z", sequence: 1, start: newStart, rrule: "FREQ=WEEKLY;COUNT=4" });

  expect(event.recurrenceRule.seriesStartTime).toEqual(newStart);
  expect(event.instances.length).toEqual(4);
  expect(event.instances.first.startTime).toEqual(newStart);
  for (let occurrence of event.instances) {
    expect(occurrence.isMoved).toBe(true);
    expect(occurrence.myParticipation).toEqual(InvitationResponse.NoResponseReceived);
  }
});

test("A cancellation of an older version is ignored", async () => {
  let setupResult = await acceptedMeeting();
  let { event } = setupResult;
  await receive(setupResult, { stamp: "20260903T100000Z", sequence: 2, location: "Room 3" });

  await receive(setupResult, { stamp: "20260904T100000Z", sequence: 1, method: "CANCEL" });
  expect(event.isCancelled).toBe(false);

  await receive(setupResult, { stamp: "20260904T100000Z", sequence: 3, method: "CANCEL" });
  expect(event.isCancelled).toBe(true);
});

test("The version and the moved state are kept in the database", async () => {
  let setupResult = await acceptedMeeting();
  let { calendar, event } = setupResult;
  await receive(setupResult, { stamp: "20260902T100000Z", sequence: 3, location: "Room 2" });

  let loaded = calendar.newEvent();
  loaded.fromExtraJSON(JSON.parse(JSON.stringify(event.toExtraJSON())));

  expect(loaded.sequence).toEqual(3);
  expect(loaded.isMoved).toBe(true);
});

test("An update without a readable start time leaves the meeting in the calendar as it is", async () => {
  let setupResult = await acceptedMeeting({ rrule: "FREQ=WEEKLY;COUNT=5" });
  let { event } = setupResult;

  await receive(setupResult, { stamp: "20260902T100000Z", sequence: 1, location: "Room 2", rrule: "FREQ=WEEKLY;COUNT=5", startValue: "20261028T1730" });

  expect(event.startTime).toEqual(kStartTime);
  expect(event.recurrenceRule).toBeTruthy();
  expect(event.location).toEqual("Room 1");
  expect(event.myParticipation).toEqual(InvitationResponse.Accept);
});

/* RFC 6047 section 3: Only the organizer may change or cancel the meeting, and only the attendee may reply for himself */

test("Somebody else than the organizer cannot cancel the meeting, even with the organizer in the invitation", async () => {
  let setupResult = await acceptedMeeting();
  let { event } = setupResult;

  await receive(setupResult, { stamp: "20260904T100000Z", sequence: 3, method: "CANCEL" }, "stranger@example.net");

  expect(event.isCancelled).toBe(false);
});

test("Somebody else than the organizer cannot change the meeting, even with the organizer in the invitation", async () => {
  let setupResult = await acceptedMeeting();
  let { event } = setupResult;

  await receive(setupResult, { stamp: "20260902T100000Z", sequence: 5, location: "Somewhere else", title: "Moved" }, "stranger@example.net");

  expect(event.location).toEqual("Room 1");
  expect(event.title).toEqual("Planning");
  expect(event.isMoved).toBe(false);
  expect(event.myParticipation).toEqual(InvitationResponse.Accept);
});

test("The organizer's address in another case still cancels the meeting", async () => {
  let setupResult = await acceptedMeeting();
  let { event } = setupResult;

  await receive(setupResult, { stamp: "20260904T100000Z", sequence: 3, method: "CANCEL" }, "Chief@Example.COM");

  expect(event.isCancelled).toBe(true);
});

/** A meeting that I organized, with 2 guests */
function myMeeting() {
  let setupResult = setup();
  let { calendar } = setupResult;
  let event = calendar.newEvent();
  event.calUID = kCalUID;
  event.title = "Planning";
  event.startTime = kStartTime;
  event.endTime = new Date(kStartTime.getTime() + k1Hour);
  event.participants.add(new Participant(kMe, "Worker", InvitationResponse.Organizer));
  event.participants.add(new Participant("guest@example.com", "Guest", InvitationResponse.NoResponseReceived));
  event.participants.add(new Participant("other@example.com", "Other", InvitationResponse.NoResponseReceived));
  event.myParticipation = InvitationResponse.Organizer;
  calendar.events.add(event);
  let guest = event.participants.find(participant => participant.emailAddress == "guest@example.com");
  let other = event.participants.find(participant => participant.emailAddress == "other@example.com");
  return { ...setupResult, event, guest, other };
}

/** A reply to my meeting arrives in the inbox */
async function receiveReply({ account }: Setup, from: string, stamp: string, attendees = ["ATTENDEE;PARTSTAT=DECLINED:mailto:guest@example.com"]) {
  let email = account.getSpecialFolder(SpecialFolder.Inbox).newEMail();
  email.from = new PersonUID(from);
  let ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:REPLY", "BEGIN:VEVENT", "UID:" + kCalUID, "DTSTAMP:" + stamp,
    "DTSTART:" + toICalDate(kStartTime), "ORGANIZER:mailto:" + kMe, ...attendees,
    "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
  let attachment = email.newAttachment();
  attachment.fromFile(new File([ics], "reply.ics", { type: "text/calendar" }));
  email.attachments.add(attachment);
  await new ICalEMailProcessor().process(email);
  expect(email.invitationMessage).toEqual(InvitationMessage.ParticipantReply);
}

test("Only the attendee can reply for himself", async () => {
  let setupResult = myMeeting();
  let { guest } = setupResult;

  await receiveReply(setupResult, "stranger@example.net", "20260902T100000Z");
  expect(guest.response).toEqual(InvitationResponse.NoResponseReceived);

  await receiveReply(setupResult, "Guest@Example.com", "20260903T100000Z");
  expect(guest.response).toEqual(InvitationResponse.Decline);
});

test("A reply with several attendees changes only the attendee who sent it", async () => {
  let setupResult = myMeeting();
  let { guest, other } = setupResult;
  let attendees = ["ATTENDEE;PARTSTAT=ACCEPTED:mailto:other@example.com", "ATTENDEE;PARTSTAT=DECLINED:mailto:guest@example.com"];

  await receiveReply(setupResult, "guest@example.com", "20260902T100000Z", attendees);
  expect(guest.response).toEqual(InvitationResponse.Decline);
  expect(other.response).toEqual(InvitationResponse.NoResponseReceived);

  await receiveReply(setupResult, "other@example.com", "20260903T100000Z", attendees);
  expect(other.response).toEqual(InvitationResponse.Accept);
  expect(guest.response).toEqual(InvitationResponse.Decline);
});

test("A reply cannot make the attendee an organizer", async () => {
  let setupResult = myMeeting();
  let { guest } = setupResult;

  await receiveReply(setupResult, "guest@example.com", "20260902T100000Z", ["ATTENDEE;ROLE=CHAIR;PARTSTAT=ACCEPTED:mailto:guest@example.com"]);

  expect(guest.response).toEqual(InvitationResponse.NoResponseReceived);
});

test("An opened email file changes nothing in the calendar, even from the organizer", async () => {
  let setupResult = await acceptedMeeting();
  let { event } = setupResult;
  // As `openFileInternally()` does
  let email = new EMail(allAccountsAccount.inbox);
  email.mime = new TextEncoder().encode([
    "From: Chief <" + kOrganizer + ">", "To: Worker <" + kMe + ">", "Subject: Planning", "Message-ID: <cancel.1234@example.com>",
    "MIME-Version: 1.0", "Content-Type: text/calendar; method=CANCEL; charset=utf-8", "",
    invitationICal({ stamp: "20260904T100000Z", sequence: 3, method: "CANCEL" }),
  ].join("\r\n"));

  await email.parseMIME();

  expect(email.invitationMessage).toEqual(InvitationMessage.CancelledEvent);
  expect(event.isCancelled).toBe(false);
});
