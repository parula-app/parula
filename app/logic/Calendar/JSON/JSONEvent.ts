import { CalEvent, RecurrenceCase } from "../Event";
import { Participant } from "../Participant";
import { RecurrenceRule } from "../RecurrenceRule";
import { appGlobal } from "../../app";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { assert } from "../../util/util";
import { Collection } from "svelte-collections";

export class JSONEvent {
  static save(event: CalEvent): any {
    let json: any = {};
    json.id = event.id;
    json.title = event.title;
    json.descriptionText = event.rawText;
    json.descriptionHTML = event.rawHTMLDangerous;
    json.startTime = event.startTime.toISOString();
    json.endTime = event.endTime.toISOString();
    json.allDay = event.allDay;
    json.timezone = event.timezone;
    json.isOnline = event.isOnline;
    json.onlineMeetingURL = event.onlineMeetingURL;
    json.calUID = event.calUID;
    json.pID = event.pID;
    json.calendarID = event.calendar?.id;
    json.recurrenceRule = event.recurrenceRule?.getCalString();
    json.recurrenceMasterEventID = event.parentEvent?.pID;
    json.recurrenceStartTime = event.recurrenceStartTime?.toISOString();
    json.recurrenceIsException = +!!event.parentEvent?.pID;

    this.saveExclusions(event, json);
    this.saveParticipants(event, json);
    return json;
  }

  static saveExclusions(event: CalEvent, json: any) {
    json.eventExclusions = [];
    for (let i = 0; i < event.instances.length; i++) {
      if (event.instances.get(i) === null) {
        json.eventExclusions.push(i);
      }
    }
  }

  static saveParticipants(event: CalEvent, json: any) {
    json.participants = [];
    for (let personUID of event.participants) {
      json.participants.push(this.saveParticipant(personUID));
    }
    return json;
  }

  static saveParticipant(participant: Participant): any {
    let json: any = {};
    json.name = participant.name;
    json.emailAddress = participant.emailAddress;
    json.response = participant.response;
    return json;
  }

  static read(event: CalEvent, json: any, events?: Collection<CalEvent>): CalEvent {
    event.id = json.id;
    event.title = sanitize.label(json.title, "Meeting");
    event.rawText = sanitize.label(json.descriptionText, "");
    let html = sanitize.string(json.descriptionHTML, null);
    if (html) {
      event.rawHTMLDangerous = html;
    }
    event.startTime = sanitize.date(json.startTime);
    event.endTime = sanitize.date(json.endTime, event.startTime);
    event.allDay = sanitize.boolean(json.allDay, false);
    event.timezone = sanitize.string(json.timezone, null);
    event.isOnline = sanitize.boolean(json.isOnline, false);
    event.onlineMeetingURL = sanitize.url(json.onlineMeetingURL, null);
    event.calUID = json.calUID;
    event.pID = json.pID;
    if (json.calendarID) {
      let calendarID = sanitize.string(json.calendarID, null);
      if (event.calendar) {
        assert(event.calendar.id == calendarID, "Wrong calendar");
      } else {
        event.calendar = appGlobal.calendars.find(cal => cal.id == calendarID);
      }
    }
    if (json.recurrenceMasterEventID && json.recurrenceStartTime) {
      let masterID = sanitize.string(json.recurrenceMasterEventID);
      let parentEvent = events?.find(event => event.pID == masterID);
      if (parentEvent?.recurrenceRule) {
        event.recurrenceCase = RecurrenceCase.Exception;
        event.parentEvent = parentEvent;
        event.recurrenceStartTime = sanitize.date(json.recurrenceStartTime);
        let occurrences = event.parentEvent.recurrenceRule?.getOccurrencesByDate(event.recurrenceStartTime) as Date[];
        event.parentEvent.instances.set(occurrences.length - 1, event);
      }
    }
    if (json.recurrenceRule) {
      event.recurrenceCase = RecurrenceCase.Master;
      event.recurrenceRule = RecurrenceRule.fromCalString(event.startTime, json.recurrenceRule);
      JSONEvent.readExclusions(event, json);
    }

    JSONEvent.readParticipants(event, json);
    return event;
  }

  static readExclusions(event: CalEvent, json: any) {
    for (let i of json.recurrenceIndex) {
      event.instances.set(i, null);
    }
  }

  static readParticipants(event: CalEvent, json: any) {
    for (let participant of json.participants) {
      event.participants.add(new Participant(participant.emailAddress, participant.name, participant.response));
    }
  }
}
