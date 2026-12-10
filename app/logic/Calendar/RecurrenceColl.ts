import type { CalEvent } from "./Event";
import { mergeColls, ArrayColl } from "svelte-collections";

export function recurrenceColl(events: ArrayColl<CalEvent>) {
  return mergeColls(events.map(event => event.instances));
}
