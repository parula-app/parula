import { MustangApp } from "../AppsBar/MustangApp";
import { mustangApps } from "../AppsBar/selectedApp";
import topicIcon from '../asset/icon/appBar/topic.svg?raw';
import { sharedTopics } from "../../logic/Topic/Import/SharedTopics";
import { Notification, NotificationSeverity, ButtonData, notifications } from "../../logic/util/Notification";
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

/** Tells the user about the topics that others shared with him, once */
sharedTopics.onNew = imports => {
  let notification = new Notification(imports.length == 1
    ? gt`${imports[0].share.ownerName} shared the topic ${imports[0].name} with you.`
    : gt`${imports.length} topics were shared with you.`, NotificationSeverity.Info);
  notification.buttons.add(new ButtonData(gt`Show`, async () => {
    notifications.remove(notification);
    topicMustangApp.showTopic(imports[0].topic);
  }));
  notifications.add(notification);
};
