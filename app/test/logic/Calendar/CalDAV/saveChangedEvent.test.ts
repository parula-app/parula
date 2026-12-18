// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { CalDAVCalendar } from "../../../../logic/Calendar/CalDAV/CalDAVCalendar";
import type { CalDAVEvent } from "../../../../logic/Calendar/CalDAV/CalDAVEvent";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import { SQLCalendar } from "../../../../logic/Calendar/SQL/SQLCalendar";
import { SQLCalendarStorage } from "../../../../logic/Calendar/SQL/SQLCalendarStorage";
import { ICalParser } from "../../../../logic/Calendar/ICal/ICalParser";
import { InProcessSQLiteDatabase } from "../../util/inProcessSQLite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, expect, test } from "vitest";

const kCalendarURL = "https://dav.example.com/calendars/test/";
let calendar: CalDAVCalendar;
/** What the app sent to the server */
let sentICals: string[] = [];

beforeAll(async () => {
  let tempDir = mkdtempSync(path.join(tmpdir(), "caldav-calendar-test-"));
  appGlobal.remoteApp = {
    getSQLiteDatabase: (filename: string) =>
      new InProcessSQLiteDatabase(path.join(tempDir, filename)),
  } as any;

  calendar = new CalDAVCalendar();
  calendar.name = "Test";
  calendar.calendarURL = kCalendarURL;
  calendar.authMethod = AuthMethod.Password;
  calendar.password = "test";
  // `login()` returns early when we already have a client
  calendar.client = {
    updateCalendarObject: async ({ calendarObject }) => {
      sentICals.push(calendarObject.data);
      return { ok: true };
    },
  } as any;
  calendar.storage = new SQLCalendarStorage();
  await SQLCalendar.save(calendar);
  appGlobal.calendars.add(calendar);
});

test("Saving a changed event keeps the alarm that another app set, also when saved again", async () => {
  let event = calendar.newEvent() as CalDAVEvent;
  event.fromDAVObject({
    url: kCalendarURL + "planning.ics",
    etag: `"1"`,
    data: [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Example Corp.//Other App//EN",
      "BEGIN:VEVENT",
      "UID:planning@example.com",
      "DTSTAMP:20260714T080000Z",
      "DTSTART:20260714T100000Z",
      "DTEND:20260714T110000Z",
      "SUMMARY:Planning",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-PT15M",
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"),
  });
  calendar.events.add(event);
  await event.saveLocally();

  for (let title of ["Planning Q3", "Planning Q4"]) {
    event.title = title;
    await event.save();

    let vevent = new ICalParser(sentICals.at(-1)).containers.vcalendar[0].containers.vevent[0];
    expect(vevent.entries.summary).toHaveLength(1);
    expect(vevent.entries.summary[0].value).toBe(title);
    expect(vevent.containers.valarm[0].entries.trigger[0].value).toBe("-PT15M");
  }
});
