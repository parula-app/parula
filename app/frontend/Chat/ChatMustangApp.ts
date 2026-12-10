import { MustangApp } from "../AppsBar/MustangApp";
import { ChatView, selectedChatView } from "./selected";
import { AppWindow } from "../MainWindow/AppWindow";
import type { Topic } from "../../logic/Topic/Topic";
import chatIcon from '../asset/icon/appBar/chat.svg?raw';
import { gt } from "../../l10n/l10n";

export class ChatMustangApp extends MustangApp {
  id = "chat";
  name = gt`Chat`;
  icon = chatIcon;
  appURL = "/chat";

  showTopic(topic: Topic) {
    AppWindow.current().mainWindow.uiState(selectedChatView).set(ChatView.Topic);
    super.showTopic(topic);
  }
}

export const chatMustangApp = new ChatMustangApp();
