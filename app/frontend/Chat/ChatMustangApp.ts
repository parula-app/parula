import { MustangApp } from "../AppsBar/MustangApp";
import { ChatView, selectedAccount, selectedChatView, selectedRoom } from "./selected";
import { selectedPerson } from "../Contacts/Person/Selected";
import { AppWindow } from "../MainWindow/AppWindow";
import type { Topic } from "../../logic/Topic/Topic";
import type { ChatMessage } from "../../logic/Chat/ChatMessage";
import chatIcon from '../asset/icon/appBar/chat.svg?raw';
import { gt } from "../../l10n/l10n";

export class ChatMustangApp extends MustangApp {
  id = "chat";
  name = gt`Chat`;
  icon = chatIcon;
  appURL = "/chat";

  /** With the chat of `message` */
  showTopic(topic: Topic, message?: ChatMessage) {
    let appWindow = AppWindow.current().mainWindow;
    appWindow.uiState(selectedChatView).set(ChatView.Topic);
    if (message) {
      appWindow.uiState(selectedRoom).set(message.room);
      appWindow.uiState(selectedAccount).set(message.room.account);
      appWindow.uiState(selectedPerson).set(null); // Else the Chat app opens the chat with the person that another app showed before
    }
    super.showTopic(topic);
  }
}

export const chatMustangApp = new ChatMustangApp();
