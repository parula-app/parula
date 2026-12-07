import { Event } from "../Event";
import type { ExchangeMailAccount } from "../../Mail/EWS/ExchangeMailAccount";
import { appGlobal } from "../../app";

export class ExchangeEvent extends Event {
  /** The time zone in which the server sent the times of this all-day event.
   * `setAllDayTimeToLocalMidnight()` clears `timezone`, but occurrence dates
   * that the server sends still need the same conversion as the event times. */
  allDayTimezone: string | null = null;

  // Except for ActiveSync 16.x, whose all-day events are special-cased in
  // fromCompact(), Exchange provides a time zone and the time in UTC that
  // would be midnight in that time zone, but we need them to use local time.
  protected setAllDayTimeToLocalMidnight() {
    if (!this.allDay) {
      this.allDayTimezone = null;
      return;
    }
    if (this.timezone) {
      this.allDayTimezone = this.timezone;
      this.timezone = null;
    }
    this.startTime = this.toLocalMidnight(this.startTime);
    this.endTime = this.toLocalMidnight(this.endTime);
    // Must match the start time, otherwise it no longer matches the
    // recurrence that we generate from the start time.
    if (this.recurrenceStartTime) {
      this.recurrenceStartTime = this.toLocalMidnight(this.recurrenceStartTime);
    }
  }

  /** Converts a time that the server sent for an all-day event - the UTC time
   * that would be midnight in `allDayTimezone` - to local midnight.
   * Times of other events are already correct and stay unchanged.
   * Use this for all occurrence dates that the server sends, e.g. the
   * recurrence ID of a modified occurrence and deleted occurrences. */
  toLocalMidnight(date: Date): Date {
    if (!this.allDayTimezone) {
      return date;
    }
    return new Date(date.toLocaleDateString('lt', { timeZone: this.allDayTimezone }) + "T00:00:00");
  }

  /** Outlook shows a tag without its color, until the tag is in the category list of the mailbox.
   * @see ExchangeEMail.addTagOnServer() */
  async prepareSaveToServer(): Promise<void> {
    await super.prepareSaveToServer();
    let mainAccount = this.calendar.mainAccount as ExchangeMailAccount;
    // The calendar of a shared mailbox belongs to the main account, but its tags to the shared mailbox, if we have it
    let account = appGlobal.emailAccounts.find(acc =>
      acc.mainAccount == mainAccount && acc.username == this.calendar.username) as ExchangeMailAccount ?? mainAccount;
    for (let tag of this.tags) {
      account.tags.add(tag)
        .catch(account.errorCallback);
    }
  }

  /** ActiveSync sends the exceptions of an all-day event without the time zone
   * of the master, so pass it on to the instances. */
  protected copyFromRecurrenceMaster(original: ExchangeEvent) {
    super.copyFromRecurrenceMaster(original);
    this.allDayTimezone = original.allDayTimezone;
  }
}
