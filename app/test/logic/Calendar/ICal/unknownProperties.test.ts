// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { CalEvent } from "../../../../logic/Calendar/Event";
import { Participant } from "../../../../logic/Calendar/Participant";
import { InvitationResponse } from "../../../../logic/Calendar/Invitation/InvitationStatus";
import { Frequency, RecurrenceRule } from "../../../../logic/Calendar/RecurrenceRule";
import { convertICalToEvent, convertICalContainerToEvent } from "../../../../logic/Calendar/ICal/ICalToEvent";
import { getICal } from "../../../../logic/Calendar/ICal/ICalGenerator";
import { ICalParser, type ICalContainer } from "../../../../logic/Calendar/ICal/ICalParser";
import { getTagByName } from "../../../../logic/Abstract/Tag";
import { InMemoryFileReader } from "../../util/fileReader";
import { beforeAll, expect, test } from "vitest";

const kAlarmText = "Leave now for the meeting with the customer in the other building, and take the printed agenda with you";

/** As another app saved it on the server */
const kOriginal = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//Example Corp.//Other App//EN",
  "CALSCALE:GREGORIAN",
  "X-WR-CALNAME:Work",
  "BEGIN:VEVENT",
  "UID:1@example.com",
  "DTSTAMP:20260910T080000Z",
  "DTSTART:20260910T100000Z",
  "DTEND:20260910T110000Z",
  "SUMMARY:Meeting",
  "LOCATION:Room 1",
  "PRIORITY:1",
  "CLASS:PRIVATE",
  "X-MOZ-GENERATION:3",
  "ATTACH;FMTTYPE=application/pdf:https://files.example.com/agenda.pdf",
  "BEGIN:VALARM",
  "ACTION:DISPLAY",
  "TRIGGER:-PT15M",
  "DESCRIPTION:" + kAlarmText.slice(0, 60),
  " " + kAlarmText.slice(60),
  "END:VALARM",
  "END:VEVENT",
  "END:VCALENDAR",
  "",
].join("\r\n");

beforeAll(() => {
  globalThis.FileReader ??= InMemoryFileReader as any; // for the iCal attachments
});

function readEvent(ics: string): CalEvent {
  let event = new CalEvent();
  convertICalToEvent(ics, event);
  return event;
}

function parseVCalendar(ics: string): ICalContainer {
  return new ICalParser(ics).containers.vcalendar[0];
}

test("Saving keeps the alarms and the properties that we don't know", async () => {
  let event = readEvent(kOriginal);
  event.title = "Planning";

  let vcalendar = parseVCalendar(await getICal(event, null, kOriginal));
  let vevent = vcalendar.containers.vevent[0];
  expect(vevent.entries.summary[0].value).toBe("Planning");
  expect(vevent.entries.priority[0].value).toBe("1");
  expect(vevent.entries.class[0].value).toBe("PRIVATE");
  expect(vevent.entries.xmozgeneration[0].value).toBe("3");
  expect(vevent.entries.attach[0].value).toBe("https://files.example.com/agenda.pdf");
  let alarm = vevent.containers.valarm[0];
  expect(alarm.entries.trigger[0].value).toBe("-PT15M");
  expect(alarm.entries.description[0].value).toBe(kAlarmText);
  expect(vcalendar.entries.calscale[0].value).toBe("GREGORIAN");
  expect(vcalendar.entries.xwrcalname[0].value).toBe("Work");
});

test("What we know comes from the event, so that the user can change and remove it", async () => {
  let event = readEvent(kOriginal);
  event.title = "Planning";
  event.location = "";

  let vcalendar = parseVCalendar(await getICal(event, null, kOriginal));
  let vevent = vcalendar.containers.vevent[0];
  expect(vevent.entries.summary).toHaveLength(1);
  expect(vevent.entries.location).toBeUndefined();
  expect(vevent.entries.dtstamp).toHaveLength(1);
  expect(vevent.entries.dtstamp[0].value).not.toBe("20260910T080000Z");
  expect(vcalendar.entries.version).toHaveLength(1);
  expect(vcalendar.entries.prodid).toHaveLength(1);
  expect(vcalendar.entries.prodid[0].value).not.toContain("Other App");
});

test("Each modified occurrence keeps what it has, and the event what it has", async () => {
  let ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:2@example.com",
    "DTSTART:20260910T100000Z",
    "DTEND:20260910T110000Z",
    "RRULE:FREQ=WEEKLY",
    "SUMMARY:Weekly",
    "X-SERIES:series",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:2@example.com",
    "RECURRENCE-ID:20260917T100000Z",
    "DTSTART:20260917T120000Z",
    "DTEND:20260917T130000Z",
    "SUMMARY:Weekly\\, later",
    "X-OCCURRENCE:occurrence",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "TRIGGER:-PT5M",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  let event = readEvent(ics);
  let exception = new CalEvent();
  convertICalContainerToEvent(parseVCalendar(ics).containers.vevent[1], exception);
  event.exceptions.add(exception);

  let vevents = parseVCalendar(await getICal(event, null, ics)).containers.vevent;
  let master = vevents.find(vevent => !vevent.entries.recurrenceid);
  let occurrence = vevents.find(vevent => vevent.entries.recurrenceid);
  expect(master.entries.xseries[0].value).toBe("series");
  expect(master.entries.xoccurrence).toBeUndefined();
  expect(master.containers.valarm).toBeUndefined();
  expect(occurrence.entries.xoccurrence[0].value).toBe("occurrence");
  expect(occurrence.entries.xseries).toBeUndefined();
  expect(occurrence.containers.valarm[0].entries.trigger[0].value).toBe("-PT5M");
});

test("The timezones of other apps stay for the properties that we keep", async () => {
  let ics = [
    "BEGIN:VCALENDAR",
    "BEGIN:VTIMEZONE",
    "TZID:Office time",
    "BEGIN:STANDARD",
    "DTSTART:19700101T000000",
    "TZOFFSETFROM:+0100",
    "TZOFFSETTO:+0100",
    "END:STANDARD",
    "END:VTIMEZONE",
    "BEGIN:VEVENT",
    "UID:3@example.com",
    "DTSTART;TZID=Office time:20260910T100000",
    "DTEND;TZID=Office time:20260910T110000",
    "RRULE:FREQ=WEEKLY;COUNT=3",
    "RDATE;TZID=Office time:20260912T100000",
    "SUMMARY:Office hours",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  let event = readEvent(ics);

  let vcalendar = parseVCalendar(await getICal(event, null, ics));
  expect(vcalendar.containers.vevent[0].entries.rdate[0].properties.tzid).toBe("Office time");
  let timezone = vcalendar.containers.vtimezone.find(vtimezone => vtimezone.entries.tzid[0].value == "Office time");
  expect(timezone.containers.standard[0].entries.tzoffsetto[0].value).toBe("+0100");
});

/** A recurring event with all that we write, and a modified occurrence */
function eventWithAll(allDay: boolean): CalEvent {
  let event = new CalEvent();
  event.calUID = "4@example.com";
  event.title = "Planning";
  event.allDay = allDay;
  event.timezone = "Europe/Berlin";
  event.startTime = new Date("2026-09-10T10:00:00Z");
  event.endTime = new Date("2026-09-10T11:00:00Z");
  event.sequence = 2;
  event.location = "Room 1";
  event.isOnline = true;
  event.onlineMeetingURL = "https://meet.example.com/planning";
  event.descriptionHTML = "<p>Agenda</p>";
  event.isCancelled = true;
  event.recurrenceRule = new RecurrenceRule({ masterDuration: event.duration, timezone: event.timezone, seriesStartTime: event.startTime, frequency: Frequency.Weekly });
  event.exclusions.add(new Date("2026-09-24T10:00:00Z"));
  event.participants.add(new Participant("organizer@example.com", "Organizer", InvitationResponse.Organizer));
  event.participants.add(new Participant("attendee@example.com", "Attendee", InvitationResponse.Accept));
  event.tags.add(getTagByName("Customer"));
  let attachment = event.newAttachment();
  attachment.filename = "agenda.pdf";
  attachment.mimeType = "application/pdf";
  attachment.content = new File([new Uint8Array([1, 2, 3])], attachment.filename, { type: attachment.mimeType });
  event.attachments.add(attachment);

  let exception = new CalEvent();
  exception.calUID = event.calUID;
  exception.title = "Planning, later";
  exception.allDay = allDay;
  exception.timezone = event.timezone;
  exception.recurrenceStartTime = new Date("2026-09-17T10:00:00Z");
  exception.startTime = new Date("2026-09-17T12:00:00Z");
  exception.endTime = new Date("2026-09-17T13:00:00Z");
  event.exceptions.add(exception);
  return event;
}

/** The name of each property, and the begin and end of each component */
function lineNames(ics: string): string[] {
  return ics.split("\r\n")
    .filter(line => line && !line.startsWith(" "))
    .map(line => line.startsWith("BEGIN:") || line.startsWith("END:") ? line : line.split(/[;:]/)[0])
    .sort();
}

// Fails when `addVEvent()` writes a property that `kVEventProperties` doesn't list
test.each([false, true])("Saving an event that we wrote doubles nothing, all day: %s", async allDay => {
  let event = eventWithAll(allDay);
  let ics = await getICal(event);

  expect(lineNames(await getICal(event, null, ics))).toEqual(lineNames(ics));
});
