import type { Person } from "../../logic/Abstract/Person";
import { newPerson, selectedPerson } from "./Person/Selected";
import { contactsMustangApp } from "./ContactsMustangApp";
import { goTo, openApp } from "../AppsBar/selectedApp";
import { AppWindow } from "../MainWindow/AppWindow";
import { appGlobal } from "../../logic/app";
import { get } from "svelte/store";

export function openPersonFromOtherApp(person: Person) {
  AppWindow.current().mainWindow.uiState(selectedPerson).set(person);
  if (appGlobal.isMobile) {
    goTo(`/contacts/person/${person.id}/edit`, { person });
  } else {
    openApp(contactsMustangApp, {});
  }
}

/** Drops the new contact without saving it */
export function discardNewPerson() {
  if (get(selectedPerson) == get(newPerson)) {
    selectedPerson.set(null);
  }
  newPerson.set(null);
}
