import type { Person, ContactEntry } from "../../../logic/Abstract/Person";
import { AppWindow } from "../../MainWindow/AppWindow";
import { ArrayColl } from "svelte-collections";
import { get, writable } from "svelte/store";

export const selectedPerson = AppWindow.perWindow(() => writable<Person>(null));
export const selectedContactEntry = AppWindow.perWindow(() => writable<ContactEntry>(null));

export const newPerson = AppWindow.perWindow(() => writable<Person>(null));
export const lastPersons = new ArrayColl<Person>();
/*selectedPerson.subscribe(person => {
  lastPersons.remove(person);
  lastPersons.add(person);
});*/

/** Drops the new contact without saving it */
export function discardNewPerson() {
  if (get(selectedPerson) == get(newPerson)) {
    selectedPerson.set(null);
  }
  newPerson.set(null);
}
