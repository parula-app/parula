import { ChatRoom } from "../ChatRoom";
import type { MatrixAccount } from "./MatrixAccount";
import { MatrixChatMessage } from "./MatrixChatMessage";
import { MatrixRoomEvent } from "./MatrixRoomEvent";
import { MatrixPerson } from "./MatrixPerson";
import type { Group } from "../../Abstract/Group";
import { type RoomMessage, ChatMessage, DeliveryStatus } from "../ChatMessage";
import { ChatRoomEvent, JoinLeave, RoomEventKind } from "../RoomEvent";
import { convertTextToHTML, sanitizeHTML } from "../../util/convertHTML";
import { sanitize } from "../../../../lib/util/sanitizeDatatypes";
import { assert } from "../../util/util";
import { gt } from "../../../l10n/l10n";
import type { ArrayColl } from "svelte-collections";
import type { MatrixEvent } from "matrix-js-sdk";

export class MatrixRoom extends ChatRoom {
  declare account: MatrixAccount;
  declare readonly members: ArrayColl<MatrixPerson>;
  declare contact: MatrixPerson | Group;

  constructor(account: MatrixAccount) {
    super(account);
  }

  async listMembers(): Promise<void> {
    await this.listMembers1to1();
  }
  async listMessages(): Promise<void> {
    let init = await this.account.client.roomInitialSync(this.id, 3000);
  }

  async getEvent(event): Promise<RoomMessage | null> {
    let type = event.getType();
    if (type == "m.room.message") {
      return this.getUserMessage(event);
    } else if (type == "m.room.redaction") {
      await this.redactedMessage(event);
      return null;
    } else if (type == "m.reaction") {
      await this.getReaction(event);
      return null;
    } else if (type == "m.room.encrypted") {
      return await this.getEncryptedUserMessage(event);
    } else if (type == "m.room.member") {
      return this.getJoinLeaveInviteEvent(event);
    } else if (type == "m.room.name") {
      this.name = sanitize.nonemptylabel(event.name);
      await this.save();
      return null;
    } else if (type == "m.room.topic") {
      let textNode = event["@m.topic"]?.["@m.text"];
      console.log("Room topic", event.topic, "node", textNode);
      this.descriptionHTML =
        textNode?.mimetype?.startsWith("text/html")
          ? sanitizeHTML(textNode.body)
          : convertTextToHTML(sanitize.nonemptystring(event.topic));
      await this.save();
      return null;
    } else if (type == "m.room.power_levels") {
      this.updateAdminFromPowerLevels(event);
      return null;
    } else if (
      type == "m.room.encryption" ||
      type == "m.room.avatar" || // TODO Handle `{ url: "mxc://matrix.org/5646" }`
      type == "m.room.join_rules" ||
      type == "m.room.server_acl" ||
      type == "m.room.third_party_invite" ||
      type == "m.room.history_visibility" ||
      type == "m.room.guest_access") {
      return null;
    } else {
      return this.getShowRawEvent(event);
    }
  }
  fillMessage(event, msg: RoomMessage): void {
    msg.id = event.event?.event_id;
    msg.sent = msg.received = new Date(event.getTs());
    let senderUserID = event.getSender();
    msg.from = msg.contact = this.account.getPersonUID(senderUserID);
    msg.outgoing = senderUserID == this.account.globalUserID;
  }

  async getUserMessage(event): Promise<ChatMessage | null> {
    let relation = event.getRelation();
    if (relation?.rel_type == "m.replace") {
      // <https://github.com/matrix-org/matrix-spec-proposals/blob/main/proposals/2676-message-editing.md>
      let orgID = sanitize.nonemptystring(relation.event_id);
      let orgMessage = this.messages.find(m => m.id == orgID);
      let content = event.getOriginalContent()["m.new_content"];
      // In case we're live and received the original. The server passes on edits from everybody.
      if (content && orgMessage instanceof ChatMessage && orgMessage.from?.chatID == event.getSender()) {
        let hasText = !MatrixChatMessage.isMedia(content) || MatrixChatMessage.hasCaption(content);
        orgMessage.text = hasText ? content.body : null;
        orgMessage.rawHTMLDangerous = content.formatted_body;
        await orgMessage.save();
      }
      return null;
    }
    let msg = this.newMessage();
    msg.inReplyTo = sanitize.nonemptystring(event.replyEventId, null); // Only the original event has it, not the replacement
    let content = event.getOriginalContent();
    let replacedBy = event.replacingEvent(); // In case we're restoring history from server, which merges the replacement in
    let newContent = replacedBy?.getOriginalContent()["m.new_content"];
    if (newContent && replacedBy.getSender() == event.getSender()) { // The SDK doesn't check the sender of what the server merged in
      event = replacedBy;
      content = newContent;
    }
    this.fillMessage(event, msg);
    msg.deliveryStatus = msg.outgoing ? DeliveryStatus.User : DeliveryStatus.Server;
    if (MatrixChatMessage.isMedia(content)) {
      // `m.image`/`m.file`/… — turn it into an attachment, download and store it.
      // This runs in the fetch loop, so download in the background.
      msg.addMedia(content)
        .catch(ex => this.account.errorCallback);
    } else {
      msg.text = content.body;
      msg.rawHTMLDangerous = content.formatted_body;
    }
    return msg;
  }

  async getEncryptedUserMessage(event: MatrixEvent): Promise<ChatMessage | null> {
    try {
      await this.account.client.decryptEventIfNeeded(event);
    } catch (ex) {
      console.log("decryption failed with error code", ex.code, ex);
      if (ex.code == "MEGOLM_UNKNOWN_INBOUND_SESSION_ID") {
        // decryptEventIfNeeded() automatically requests the key, but doesn't wait for it
        console.log("Room key missing, waiting for it");
        await this.account.waitForEventMatching("crypto.room_key_received", (keyEvent: MatrixEvent) =>
          keyEvent.getRoomId() == event.getRoomId());
        console.log("Room key received, decrypting now");
        await this.account.client.decryptEventIfNeeded(event);
      } else {
        throw ex;
      }
    }
    return this.getUserMessage(event);
  }

  /** Someone redacted (deleted for everyone) a message. Show the target as
   * deleted, the receive side of {@link MatrixChatMessage.sendRetractionToOthers}. */
  async redactedMessage(event): Promise<void> {
    // The SDK normalizes the redaction target (top-level `redacts`, or `content.redacts`
    // in room v11) to `getAssociatedId()`, so we don't read either wire location ourselves.
    let targetID = sanitize.nonemptystring(event.getAssociatedId(), null);
    let target = this.messages.find(m => m.id == targetID);
    if (target instanceof ChatMessage) {
      target.text = gt`This message was deleted`;
      await target.save();
    }
  }

  /** Tracks whether our user may redact other people's messages: our power level
   * meets the room's `redact` threshold (`m.room.power_levels`). */
  protected updateAdminFromPowerLevels(event): void {
    let content = event.getContent();
    let myLevel = content.users?.[this.account.globalUserID] ?? content.users_default ?? 0;
    let needed = content.redact ?? content.state_default ?? 50;
    this.isAdmin = myLevel >= needed;
  }

  async getReaction(event): Promise<void> {
    let orgID = event.event.TODO;
    this.messages.find(m => m.id == orgID);
    let senderUserID = event.getSender();
    let person = this.account.getPersonUID(senderUserID);
    assert(person, "Reaction: Sender not found: " + senderUserID);
    let data = event.event?.content["m.relates_to"];
    assert(data?.rel_type == "m.annotation", "Unknown reaction type " + data?.rel_type);
    let emoji = data.key;
    let reactTo = this.messages.find(msg => msg.id == data.event_id);
    if (!reactTo) {
      // might be reacting to an older message which is not in our history
      return;
    }
    assert(reactTo instanceof ChatMessage, "Reacting to something that is not a message");
    reactTo.reactions.set(person, emoji);
    await reactTo.save();
  }

  getJoinLeaveInviteEvent(event): ChatRoomEvent {
    let data = event.event.content;
    let senderUserID = event.getSender();
    let person = this.account.getPersonUID(senderUserID);
    if (!person) {
      person = new MatrixPerson(senderUserID, event.displayname);
      person.picture = event.avatar_url; // may be null
    }

    if (data.membership == "join" || data.membership == "leave") {
      let msg = this.newRoomEvent(RoomEventKind.JoinLeave) as JoinLeave;
      msg.join = data.membership == "join";
      if (msg.join) {
        if (!this.members.includes(person)) {
          this.members.add(person);
        }
      } else {
        this.members.remove(person);
      }
      this.fillMessage(event, msg);
      msg.text = (msg.join ? "%person% joined" : "%person% left the room")
        .replace("%person%", person.name);
      msg.html = `<span class="joinleave">` +
        (msg.join ? "%person% joined" : "%person% left the room")
          .replace("%person%", `<span class="person">${person.name}</span>`) +
        `</span>`;
      return msg;
    } else if (data.membership == "invite") {
      let msg = this.newRoomEvent(RoomEventKind.Invite);
      this.fillMessage(event, msg);
      msg.text = "%person% is invited to this room"
        .replace("%person%", person.name);
      msg.html = `<span class="invite">` +
        "%person% is invited to this room"
          .replace("%person%", `<span class="person">${person.name}</span>`) +
        `</span>`;
      return msg;
    } else {
      return this.getShowRawEvent(event);
    }
  }

  getShowRawEvent(event): ChatRoomEvent {
    let msg = this.newRoomEvent();
    this.fillMessage(event, msg);
    let json = JSON.stringify(event.event?.content ?? event, null, 2);
    msg.text = json.substring(2, json.length - 2);
    msg.html =
      `<div>
        <h4>${event.getType()}</h4>
        <pre>${msg.text}</pre>
      </div>`;
    return msg;
  }

  /** Our user wants to send this message out.
   * Data like recipient etc. is in the message object. */
  async sendMessage(message: MatrixChatMessage) {
    if (message.isEdit) {
      await message.sendEdit();
      return;
    }
    message.deliveryStatus = DeliveryStatus.Sending;
    assert(!message.attachments.some(att => !att.content), gt`Attachment is empty`);
    this.messages.add(message);
    // Upload each attachment by its `content` blob (never by filename) to the
    // media repo, then send it as its own message event (m.image/m.file/...).
    for (let attachment of message.attachments) {
      let upload = await this.account.client.uploadContent(attachment.content, {
        name: attachment.filename,
        type: attachment.mimeType,
      });
      await this.account.client.sendMessage(this.id, {
        msgtype: mediaMsgType(attachment.mimeType),
        body: attachment.filename,
        url: upload.content_uri,
        info: {
          mimetype: attachment.mimeType,
          size: attachment.size,
        },
      } as any); // any, because SDK content type is a strict XOR union, but our msgtype is dynamic
    }
    if (message.text) {
      let response = await this.account.client.sendHtmlMessage(this.id, message.text, message.html);
      message.id = response.event_id;
    }
    // By the time send() returns async, the server already sent us the message to the room
    this.messages.remove(message);
  }

  newMessage(): MatrixChatMessage {
    return new MatrixChatMessage(this);
  }

  newRoomEvent(kind?: RoomEventKind): ChatRoomEvent {
    if (kind && kind != RoomEventKind.Generic) {
      return super.newRoomEvent(kind);
    }
    return new MatrixRoomEvent(this);
  }
}

/** The `m.room.message` msgtype for a file, based on its MIME type. */
function mediaMsgType(mimeType: string): string {
  if (mimeType?.startsWith("image/")) {
    return "m.image";
  } else if (mimeType?.startsWith("video/")) {
    return "m.video";
  } else if (mimeType?.startsWith("audio/")) {
    return "m.audio";
  }
  return "m.file";
}
