import { TopicLink, TopicLinkType } from "./TopicLink";
import { CalEvent } from "../../Calendar/Event";
import { getICal } from "../../Calendar/ICal/ICalGenerator";
import { convertICalToEvent } from "../../Calendar/ICal/ICalToEvent";
import { appGlobal } from "../../app";
import { gt } from "../../../l10n/l10n";

/** The UID of iCalendar. The same for all participants.
 * For a recurring event, it links the whole series. */
export class EventLink extends TopicLink {
  readonly type = TopicLinkType.CalEvent;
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

  /** An event that is in none of our calendars */
  protected async fromContent(contents: Blob): Promise<CalEvent> {
    let event = new CalEvent();
    if (!convertICalToEvent(await contents.text(), event)) {
      throw new Error(gt`No iCal found`);
    }
    return event;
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
