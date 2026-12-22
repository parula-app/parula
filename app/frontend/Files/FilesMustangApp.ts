import { MustangApp } from "../AppsBar/MustangApp";
import { selectedFile, selectedLeftTab } from "./selected";
import { FilesView } from "./LeftPane/PaneViewSwitcher.svelte";
import { AppWindow } from "../MainWindow/AppWindow";
import type { Topic } from "../../logic/Topic/Topic";
import type { FileOrDirectory } from "../../logic/Files/FileOrDirectory";
import fileShareIcon from '../asset/icon/appBar/fileShare.svg?raw';
import { gt } from "../../l10n/l10n";

export class FilesMustangApp extends MustangApp {
  id = "files";
  name = gt`Files`;
  icon = fileShareIcon;
  appURL = "/files";

  /** With `file` selected, so that the right pane shows its preview */
  showTopic(topic: Topic, file?: FileOrDirectory) {
    let appWindow = AppWindow.current().mainWindow;
    appWindow.uiState(selectedLeftTab).set(FilesView.Topic);
    if (file) {
      appWindow.uiState(selectedFile).set(file);
    }
    super.showTopic(topic);
  }
}

export const filesMustangApp = new FilesMustangApp();
