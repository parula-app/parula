import { MustangApp } from "../AppsBar/MustangApp";
import { selectedLeftTab } from "./selected";
import { FilesView } from "./LeftPane/PaneViewSwitcher.svelte";
import { AppWindow } from "../MainWindow/AppWindow";
import type { Topic } from "../../logic/Topic/Topic";
import fileShareIcon from '../asset/icon/appBar/fileShare.svg?raw';
import { gt } from "../../l10n/l10n";

export class FilesMustangApp extends MustangApp {
  id = "files";
  name = gt`Files`;
  icon = fileShareIcon;
  appURL = "/files";

  showTopic(topic: Topic) {
    AppWindow.current().mainWindow.uiState(selectedLeftTab).set(FilesView.Topic);
    super.showTopic(topic);
  }
}

export const filesMustangApp = new FilesMustangApp();
