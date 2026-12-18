import { Account } from "../Abstract/Account";
import type { AttachmentStorage } from "../Abstract/Attachment";
import type { PersonUID } from "../Abstract/PersonUID";
import { CalEvent } from "./Event";
import { WorkHours } from "./WorkHours";
import type { Participant } from "./Participant";
import type { FreeBusyEvent } from "./FreeBusyEvent";
import type { EMail } from "../Mail/EMail";
import { ICalIncomingInvitation } from "./ICal/ICalIncomingInvitation";
import { SQLEvent } from "./SQL/SQLEvent";
import { ICalEMailProcessor } from "./ICal/ICalEMailProcessor";
import { recurrenceColl } from "./RecurrenceColl";
import type { MailIdentity } from "../Mail/MailIdentity";
import { MailAccount } from "../Mail/MailAccount";
import { MeetAccount } from "../Meet/MeetAccount";
import { appGlobal } from "../app";
import { RunOnce } from "../util/flow/RunOnce";
import { sanitize } from "../../../lib/util/sanitizeDatatypes";
import { gt } from "../../l10n/l10n";
import { ArrayColl, type Collection } from "svelte-collections";
import { notifyChangedObservable, notifyChangedProperty } from "../util/Observable";

export class Calendar extends Account {
  readonly protocol: string = "calendar-local";
  /** Contains
   * - single events
   * - recurring masters
   * - recurring exceptions
   * If you want events to display @see eventWithRecurrences() */
  readonly events = new ArrayColl<CalEvent>();

  /** Can this calendar accept incoming invitations from inboxes in other accounts? */
  readonly canAcceptAnyInvitation: boolean = true;
  /** @see `inviteAs` */
  @notifyChangedProperty
  protected inviteAsIdentityID: string;
  /** @see `meetAccount` */
  @notifyChangedProperty
  protected meetAccountID: string;

  /** When the owner of this calendar works.
   * null, if we don't know, e.g. when the server doesn't tell for the calendar of another person. */
  @notifyChangedObservable
  workHours: WorkHours | null = new WorkHours();

  storage: CalendarStorage | null = null;
  syncState: string | null = null;
  readDBRunOnce = new RunOnce();

  newEvent(parentEvent?: CalEvent): CalEvent {
    return new CalEvent(this, parentEvent);
  }

  get isLoggedIn(): boolean {
    // Please override in subclasses
    return true; // for local calendar
  }

  /** Calculated from `events`. Returns
   * - Single events
   * - Recurring instances generated
   * - Recurring exceptions
   *
   * This is cached. It will observe changes to `events`, but
   * the cache needs to be invalidated when
   * recurring event masters change.
   */
  eventsWithRecurrences: Collection<CalEvent> = recurrenceColl(this.events);

  protected invalidateRecurringCache() {
  }

  getIncomingInvitationForEMail(message: EMail) {
    return new ICalIncomingInvitation(this, message);
  }

  /** Has a corresponding event with the same `calUID` */
  hasMatchingEvent(event: CalEvent) {
    return this.events.some(ev => ev.isSameUID(event));
  }

  async syncOnStartup() {
    await super.syncOnStartup();
    await this.listEvents();
    await this.startupDependentAccounts();
    try {
      await this.readWorkHoursFromServer();
    } catch (ex) {
      this.errorCallback(ex);
    }
  }

  /** Reads the events that we already have,
   * then downloads the events from the server. */
  async listEvents() {
    await this.readEventsFromDB();
    await this.listEventsFromServer();
    await this.downloadAttachmentsOfUpcomingEvents();
  }

  /** Downloads the details of all events from the server.
   * Not the attachment contents, though. */
  protected async listEventsFromServer(): Promise<void> {
  }

  /** Fetches the attachment contents of all future events.
   * Older events are fetched only when the user opens them. */
  async downloadAttachmentsOfUpcomingEvents(): Promise<void> {
    let missing = this.events.filterOnce(event =>
      event.attachments.some(attachment => attachment.pID && !attachment.content && !attachment.filepathLocal) &&
      // `isUpcoming()` is expensive for recurring events, so check the attachments first
      event.isUpcoming());
    for (let event of missing) {
      try {
        await event.loadAttachments();
      } catch (ex) {
        this.errorCallback(ex);
      }
    }
  }

  async readFromDB(): Promise<void> {
    await this.readEventsFromDB();
  }

  async readEventsFromDB() {
    await this.readDBRunOnce.runOnce(async () => {
      if (!this.dbID) {
        await this.save();
      }
      if (this.events.isEmpty) {
        await SQLEvent.readAll(this);
      }
    });
  }

  async arePersonsFree(participants: Participant[], from: Date, to: Date): Promise<{ participant: Participant, availability?: FreeBusyEvent[] }[]> {
    return [];
  }

  /** This calendar belongs to another person, who shares it with the user */
  get isOtherPersonsCalendar(): boolean {
    return false;
  }

  /** Whether the server stores the work hours of this calendar.
   * Otherwise, `saveWorkHours()` saves them only on this computer. */
  get canSaveWorkHoursOnServer(): boolean {
    return false;
  }

  /** Otherwise, the server gets one time range for all work days */
  get canSaveWorkHoursPerDayOnServer(): boolean {
    return this.canSaveWorkHoursOnServer;
  }

  /** Updates `workHours` from the server, if the server has them */
  async readWorkHoursFromServer(): Promise<void> {
  }

  /** Saves `workHours` locally, and on the server, if possible */
  async saveWorkHours(): Promise<void> {
    await this.save();
    await this.saveWorkHoursToServer();
  }

  protected async saveWorkHoursToServer(): Promise<void> {
  }

  /** Takes the work hours that the server has.
   * Saves locally, if they changed. */
  protected async setWorkHoursFromServer(workHours: WorkHours | null): Promise<void> {
    if (!workHours || !this.workHours) {
      if (workHours == this.workHours) {
        return;
      }
      this.workHours = workHours;
    } else if (this.workHours.equals(workHours)) {
      return;
    } else {
      this.workHours.copyFrom(workHours);
    }
    await this.save();
  }

  /** When organizing an event, send invitations to participants using this email address and account */
  get inviteAs(): MailIdentity | null {
    let identities = appGlobal.emailAccounts.contents.map(acc => acc.identities.contents).flat();
    let identity = identities.find(identity => identity.id == this.inviteAsIdentityID);
    if (!identity) {
      this.inviteAs = identity = this.identitiesAvailable.first;
    }
    return identity;
  }
  set inviteAs(identity: MailIdentity | null) {
    this.inviteAsIdentityID = identity?.id;
    this.save()
      .catch(this.errorCallback);
  }
  get identitiesAvailable(): Collection<MailIdentity> {
    if (this.mainAccount instanceof MailAccount) {
      return this.mainAccount.identities;
    }
    return appGlobal.emailAccounts.filter(acc => acc.canSendOutgoingInvitations).flatMap(acc => acc.identities);
  }
  /** When organizing an event, create online meetings using this meet account, by default.
   * The user can still change it in the dropdown. */
  get meetAccount(): MeetAccount | null {
    let meet = appGlobal.meetAccounts.find(cal => cal.id == this.meetAccountID);
    if (!meet) {
      this.meetAccount = meet = this.meetAccountsAvailable.first;
    }
    return meet;

  }
  set meetAccount(meet: MeetAccount | null) {
    this.meetAccountID = meet?.id;
    this.save()
      .catch(this.errorCallback);
  }
  get meetAccountsAvailable(): Collection<MeetAccount> {
    let dependentMeetAccounts = this.mainAccount?.dependentAccounts().filterObservable(acc =>
      acc instanceof MeetAccount && acc.canCreateURL) as ArrayColl<MeetAccount>;
    return dependentMeetAccounts?.hasItems
      ? dependentMeetAccounts
      : appGlobal.meetAccounts.filterObservable(acc => acc.canCreateURL);
  }

  async save(): Promise<void> {
    await super.save();
    await this.storage?.saveCalendar(this);
  }

  async deleteIt(): Promise<void> {
    await super.deleteIt();
    await this.storage?.deleteCalendar(this);
    appGlobal.calendars.remove(this);
  }

  /** The access levels that this server can grant to other users.
   * Ordered from least to most permission. Used by @see `addSharedPerson()` */
  get sharePermissionLevels(): CalendarShareCombinedPermissions[] {
    return [];
  }

  async getSharedPersons(): Promise<ArrayColl<PersonUID>> {
    return new ArrayColl<PersonUID>();
  }

  async deleteSharedPerson(Person: PersonUID) {
  }

  async addSharedPerson(person: PersonUID, access: CalendarShareCombinedPermissions) {
  }

  fromConfigJSON(json: any) {
    super.fromConfigJSON(json);
    this.syncState = json.syncState;
    if (json.workHours === null) {
      this.workHours = null;
    } else if (json.workHours) {
      this.workHours ??= new WorkHours();
      this.workHours.fromJSON(json.workHours);
    }

    // On startup, the meet account might not be read yet, so we store the ID and resolve in the getter.
    this.meetAccountID = sanitize.alphanumdash(json.meetAccountID, null);
    this.inviteAsIdentityID = sanitize.alphanumdash(json.inviteAsIdentityID, null);
  }
  toConfigJSON(): any {
    let json = super.toConfigJSON();
    json.syncState = this.syncState;
    json.workHours = this.workHours?.toJSON() ?? null;
    return json;
  }
}

export interface CalendarStorage extends AttachmentStorage {
  saveEvent(event: CalEvent): Promise<void>;
  deleteEvent(event: CalEvent): Promise<void>;
  saveCalendar(calendar: Calendar): Promise<void>;
  deleteCalendar(calendar: Calendar): Promise<void>;
}

ICalEMailProcessor.hookup();

export enum CalendarShareCombinedPermissions {
  /** Can see whether the user is busy or not, but not the title nor details of the meeting */
  ReadAvailability = "read-busy",
  /** Can see the times and titles of the meeting, but nothing else */
  ReadTitle = "read-title",
  /** Can see all details of all meetings */
  ReadAll = "read-all",
  /** Full access: Modify meeting details, and add and delete meetings */
  Modify = "modify",
}
export const calendarShareCombinedPermissionsLabels: Record<string, string> = {
  [CalendarShareCombinedPermissions.ReadAvailability]: gt`See availability only`,
  [CalendarShareCombinedPermissions.ReadTitle]: gt`See titles only`,
  [CalendarShareCombinedPermissions.ReadAll]: gt`See all meetings with details`,
  [CalendarShareCombinedPermissions.Modify]: gt`Modify, add and delete meetings`,
};
