import type { Topic } from "../../logic/Topic/Topic";
import type { TopicAccount } from "../../logic/Topic/TopicAccount";
import type { TopicLinkType } from "../../logic/Topic/Link/TopicLink";
import { AppWindow } from "../MainWindow/AppWindow";
import { writable, type Writable } from "svelte/store";

export let selectedAccount: Writable<TopicAccount> = AppWindow.perWindow(() => writable(null));
export let selectedTopic: Writable<Topic> = AppWindow.perWindow(() => writable(null));
/** The "Also show the subtopics" choice of each section of the topic page, by `TopicLinkType`:
 * with a header per subtopic, or all in one list. The topic view of each app follows it. */
export let showSubtopics: Writable<Partial<Record<TopicLinkType, "" | "grouped" | "combined">>> = AppWindow.perWindow(() => writable({}));
