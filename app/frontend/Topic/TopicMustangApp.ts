import { MustangApp } from "../AppsBar/MustangApp";
import { mustangApps } from "../AppsBar/selectedApp";
import topicIcon from '../asset/icon/appBar/topic.svg?raw';
import { gt } from "../../l10n/l10n";
import { derived } from "svelte/store";

export class TopicMustangApp extends MustangApp {
  id = "topic";
  name = gt`Topic`;
  icon = topicIcon;
  appURL = "/topic";
}

export const topicMustangApp = new TopicMustangApp();

/** Without the Topic app, the other apps show no topic view */
export const hasTopicApp = derived(mustangApps, apps => apps.includes(topicMustangApp));
