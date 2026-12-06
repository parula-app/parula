import { newPerson, selectedPerson } from "./Selected";
import { get } from "svelte/store";

/** Drops the new contact without saving it */
export function discardNewPerson() {
  if (get(selectedPerson) == get(newPerson)) {
    selectedPerson.set(null);
  }
  newPerson.set(null);
}
