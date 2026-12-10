import { TopicLink, TopicLinkType } from "./TopicLink";
import { CalEvent } from "../../Calendar/Event";
import { getICal } from "../../Calendar/ICal/ICalGenerator";
import { appGlobal } from "../../app";

/** The UID of iCalendar. The same for all participants.
 * For a recurring event, it links the whole series. */
export class EventLink extends TopicLink {
  readonly type = TopicLinkType.Event;
  static readonly targetClass = CalEvent;
  protected readonly idProperty = "identifier";
  protected readonly dateProperty = "startDate";
  declare target: CalEvent | null;

  setTarget(event: CalEvent) {
    let master = event.parentEvent ?? event;
    super.setTarget(master);
    this.targetID = master.calUID;
    this.name = master.title;
    this.date = master.startTime;
  }

  /** iCalendar allows any text */
  protected isValidTargetID(targetID: string): boolean {
    return true;
  }

  /** iCalendar, with the series and its exceptions */
  protected async content() {
    let event = this.target ?? await this.findTarget();
    let ics = event ? await getICal(event) : null;
    return ics ? { contents: new Blob([ics]), extension: "ics" } : null;
  }

  async findTarget(): Promise<CalEvent | null> {
    await Promise.all(appGlobal.calendars.contents.map(calendar => calendar.readFromDB()));
    for (let calendar of appGlobal.calendars) {
      let event = calendar.events.find(event => event.calUID == this.targetID && !event.recurrenceStartTime);
      if (event) {
        return this.target = event;
      }
    }
    return this.target = null;
  }
}
