import { MustangApp } from "../AppsBar/MustangApp";
import { isTopicView } from "./Person/Selected";
import { AppWindow } from "../MainWindow/AppWindow";
import type { Topic } from "../../logic/Topic/Topic";
import contactsIcon from '../asset/icon/appBar/contacts.svg?raw';
import { gt } from "../../l10n/l10n";

export class ContactsMustangApp extends MustangApp {
  id = "contacts";
  name = gt`People *=> or Persons - Short word, less than 10 characters`;
  icon = contactsIcon;
  appURL = "/contacts";

  showTopic(topic: Topic) {
    AppWindow.current().mainWindow.uiState(isTopicView).set(true);
    super.showTopic(topic);
  }
}

export const contactsMustangApp = new ContactsMustangApp();
