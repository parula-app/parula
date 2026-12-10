import { MustangApp } from "../AppsBar/MustangApp";
import { ContactsView, selectedContactsView, selectedPerson } from "./Person/Selected";
import { AppWindow } from "../MainWindow/AppWindow";
import type { Topic } from "../../logic/Topic/Topic";
import type { Person } from "../../logic/Abstract/Person";
import contactsIcon from '../asset/icon/appBar/contacts.svg?raw';
import { gt } from "../../l10n/l10n";

export class ContactsMustangApp extends MustangApp {
  id = "contacts";
  name = gt`People *=> or Persons - Short word, less than 10 characters`;
  icon = contactsIcon;
  appURL = "/contacts";

  showTopic(topic: Topic, person?: Person) {
    let appWindow = AppWindow.current().mainWindow;
    appWindow.uiState(selectedContactsView).set(ContactsView.Topic);
    if (person) {
      appWindow.uiState(selectedPerson).set(person);
    }
    super.showTopic(topic);
  }
}

export const contactsMustangApp = new ContactsMustangApp();
