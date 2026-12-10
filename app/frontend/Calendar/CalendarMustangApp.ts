import { MustangApp } from "../AppsBar/MustangApp";
import { openApp } from "../AppsBar/selectedApp";
import type { CalEvent } from "../../logic/Calendar/Event";
import type { Topic } from "../../logic/Topic/Topic";
import { CalendarView, selectedCalendarView, selectedEvent } from "./selected";
import { AppWindow } from "../MainWindow/AppWindow";
import EventWindow from "./DisplayEvent/EventWindow.svelte";
import CalendarIcon from "../Calendar/CalendarIcon.svelte";
import EditIcon from "lucide-svelte/icons/pencil";
import { derived } from "svelte/store";
import { gt } from "../../l10n/l10n";

export class CalendarMustangApp extends MustangApp {
  id = "calendar";
  name = gt`Calendar`;
  icon = CalendarIcon;
  appURL = "/calendar";

  showEvent(event: CalEvent) {
    let edit = calendarMustangApp.subApps.find(app => app.windowParams?.event == event);
    if (!edit) {
      edit = new CalendarEventMustangApp();
      edit.title = derived(event, event => event.title ?? edit.name);
      edit.windowParams = { event: event };
      calendarMustangApp.subApps.add(edit);
    }
    openApp(edit, edit.windowParams);
  }

  showTopic(topic: Topic, event?: CalEvent) {
    let appWindow = AppWindow.current().mainWindow;
    appWindow.uiState(selectedCalendarView).set(CalendarView.Topic);
    if (event) {
      appWindow.uiState(selectedEvent).set(event);
    }
    super.showTopic(topic);
  }

  async showEventInNewWindow(event: CalEvent) {
    await AppWindow.current().open(EventWindow, { event }, 1000);
  }

  /** Closes the full window that `showEvent()` opened, if any */
  closeEvent(event: CalEvent) {
    let window = this.subApps.find(app => app instanceof CalendarEventMustangApp && app.windowParams.event == event);
    this.subApps.remove(window);
  }
}

export class CalendarEventMustangApp extends MustangApp {
  id = "calendar-event-show";
  name = gt`Event`;
  icon = EditIcon;
  appURL = "/calendar/event";
}

export const calendarMustangApp = new CalendarMustangApp();
