import type { CalEvent } from "../../logic/Calendar/Event";
import type { Calendar } from "../../logic/Calendar/Calendar";
import type { CalendarViewType } from "./CalendarRange";
import { ShownCalendars } from "./ShownCalendars";
import { ShownWorkHours } from "./ShownWorkHours";
import { AppWindow } from "../MainWindow/AppWindow";
import { appGlobal } from "../../logic/app";
import { mergeColls, type Collection } from "svelte-collections";
import { writable, type Writable } from "svelte/store";

export let selectedCalendar = AppWindow.perWindow(() => writable<Calendar | null>(null));
/** Which event is highlighted right now. */
export let selectedEvent: Writable<CalEvent> = AppWindow.perWindow(() => writable(null));

export let selectedDate = AppWindow.perWindow(() => writable(new Date()));
export let startDate = AppWindow.perWindow(() => writable(new Date()));
export type DateInterval = 0 | 1 | 2 | 5 | 7 | 31 | 28;
/** The view of each `DateInterval`. The list has none, and the mini month shows its start day. */
export const kDateIntervalViews: Record<DateInterval, CalendarViewType> = {
  0: "day", 1: "day", 2: "dual", 5: "workweek", 7: "week", 28: "4weeks", 31: "month",
};

export let shownCalendars = AppWindow.perWindow(appWindow => new ShownCalendars(appGlobal.calendars, appWindow.uiState(selectedCalendar)));
export let shownWorkHours = AppWindow.perWindow(appWindow => new ShownWorkHours(appWindow.uiState(shownCalendars)));
export let shownCalendarEvents: Collection<CalEvent> = AppWindow.perWindow(appWindow =>
  mergeColls(appWindow.uiState(shownCalendars).map(cal => cal.eventsWithRecurrences)).sortBy(ev => ev.startTime.getTime()));
export let isCalendarListOpen = AppWindow.perWindow(() => writable(false));
export enum CalendarView {
  Calendars,
  Topic,
}
export let selectedCalendarView = AppWindow.perWindow(() => writable<CalendarView>(CalendarView.Calendars));
