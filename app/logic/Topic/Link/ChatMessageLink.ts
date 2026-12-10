import { TopicLink, TopicLinkType } from "./TopicLink";
import { ChatMessage } from "../../Chat/ChatMessage";
import { ChatPersonUID } from "../../Chat/ChatPersonUID";
import { appGlobal } from "../../app";
import { assert } from "../../util/util";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";

/** The protocol, the ID of the chat room and the ID of the message.
 * The same for all members of the room. */
export class ChatMessageLink extends TopicLink {
  readonly type = TopicLinkType.ChatMessage;
  static readonly targetClass = ChatMessage;
  protected readonly idProperty = "@id";
  protected readonly dateProperty = "dateSent";
  declare target: ChatMessage | null;

  setTarget(message: ChatMessage) {
    super.setTarget(message);
    let room = message.room;
    this.targetID = `chat:${room.account.protocol}/${encodeURIComponent(room.id)}/${encodeURIComponent(message.id)}`;
    this.name = message.text?.substring(0, 200);
    this.date = message.sent;
  }

  protected isValidTargetID(targetID: string): boolean {
    let [protocol, roomID, messageID, ...more] = targetID.startsWith("chat:") ? targetID.substring("chat:".length).split("/") : [];
    try {
      return !!sanitize.alphanumdash(protocol, null) && !!decodeURIComponent(roomID ?? "") && !!decodeURIComponent(messageID ?? "") && !more.length;
    } catch (ex) { // malformed % escapes
      return false;
    }
  }

  /** Text: who sent it, when, and the text of the message */
  protected async content() {
    let message = this.target ?? await this.findTarget();
    return message ? { contents: new Blob([`${message.from?.name ?? message.from?.emailAddress ?? ""}, ${message.sent?.toISOString() ?? ""}\n\n${message.text}\n`]), extension: "txt" } : null;
  }

  /** A chat message that is in none of our rooms */
  protected async fromContent(contents: Blob): Promise<ChatMessage> {
    let text = await contents.text();
    let headerEnd = text.indexOf("\n\n");
    let comma = text.lastIndexOf(", ", headerEnd);
    assert(headerEnd > 0 && comma >= 0, "Not a chat message");
    let message = new ChatMessage(null);
    message.from = new ChatPersonUID(this.targetID.substring("chat:".length).split("/")[0], "", sanitize.label(text.substring(0, comma)));
    message.sent = sanitize.date(text.substring(comma + 2, headerEnd), this.date ?? new Date());
    message.text = text.substring(headerEnd + 2).trimEnd();
    return message;
  }

  async findTarget(): Promise<ChatMessage | null> {
    let [protocol, roomID, messageID] = this.targetID.substring("chat:".length).split("/");
    for (let account of appGlobal.chatAccounts.filterOnce(account => account.protocol == protocol)) {
      await account.readFromDB();
      let room = account.rooms.find(room => room.id == decodeURIComponent(roomID));
      if (!room) {
        continue;
      }
      if (room.messages.isEmpty) {
        await room.listMessages();
      }
      let message = room.messages.find(message => message.id == decodeURIComponent(messageID));
      if (message instanceof ChatMessage) {
        return this.target = message;
      }
    }
    return this.target = null;
  }
}
