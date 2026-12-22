import { appGlobal } from "../../../../logic/app";
import { WhatsAppMessage } from "../../../../logic/Chat/WhatsApp/WhatsAppMessage";
import { WhatsAppChatRoom } from "../../../../logic/Chat/WhatsApp/WhatsAppChatRoom";
import { WhatsApp1to1ChatRoom } from "../../../../logic/Chat/WhatsApp/WhatsApp1to1ChatRoom";
import { WhatsAppGroupChatRoom } from "../../../../logic/Chat/WhatsApp/WhatsAppGroupChatRoom";
import { encodeWAMessage, decodeWAMessage, ProtocolMessageType, type WAMessage } from "../../../../logic/Chat/WhatsApp/Proto/schema";
import { MediaType, encryptMedia, decryptMedia } from "../../../../logic/Chat/WhatsApp/Crypto/mediaCrypto";
import { verifyAccountSignature, generateDeviceSignature, verifyDeviceIdentityHMAC }
  from "../../../../logic/Chat/WhatsApp/Crypto/adv";
import { WhatsAppContact } from "../../../../logic/Chat/WhatsApp/WhatsAppContact";
import { DummyChatStorage } from "../../../../logic/Chat/SQL/DummyChatStorage";
import { Attachment } from "../../../../logic/Abstract/Attachment";
import { JID } from "../../../../logic/Chat/WhatsApp/Binary/JID";
import { WANode } from "../../../../logic/Chat/WhatsApp/Binary/WANode";
import { ProtoWriter } from "../../../../logic/Chat/Signal/Proto/ProtobufLite";
import { KeyPair } from "../../../../logic/Chat/Signal/Crypto/KeyPair";
import { xeddsaSign, xeddsaVerify } from "../../../../logic/Chat/Signal/Crypto/curve";
import { randomBytes, hmacSHA256, concatBytes, bytesEqual } from "../../../../logic/Chat/Signal/Crypto/primitives";
import { expect, test } from "vitest";

let peer = JID.parse("412300000000@s.whatsapp.net");
/** Another device of our own account */
let ownPhone = JID.parse("491700000000:0@s.whatsapp.net");

/** A dummy account storage that supports attachments (so `newAttachment()` works)
 * but persists nothing. */
let storageStub = new DummyChatStorage();

/** Parses a payload into a WhatsAppMessage, exercising the protobuf schema
 * (encode→decode, like the wire) and the message's own interpretation. */
function parse(fields: WAMessage): WhatsAppMessage {
  let room = { contact: new WhatsAppContact(peer, "Alice"), account: { storage: storageStub } } as any;
  let message = new WhatsAppMessage(room);
  // The room unwraps before interpreting content; mirror that here.
  message.readContent(WhatsAppMessage.unwrap(decodeWAMessage(encodeWAMessage(fields))));
  return message;
}

test("plain text", () => {
  expect(parse({ conversation: "hello world" }).text).toBe("hello world");
});

test("extended text reply", () => {
  let m = parse({ extendedTextMessage: { text: "a reply", contextInfo: { stanzaID: "ORIG123" } } });
  expect(m.text).toBe("a reply");
  expect(m.inReplyTo).toBe("ORIG123");
});

test("image with caption and attachment", () => {
  let m = parse({ imageMessage: { mimetype: "image/jpeg", caption: "look", fileLength: 4096, width: 1600, height: 1200, jpegThumbnail: new Uint8Array([0xFF, 0xD8, 0xFF]), mediaKey: randomBytes(32) } });
  expect(m.text).toBe("look");
  expect(m.attachments.first.mimeType).toBe("image/jpeg");
  expect(m.attachments.first.size).toBe(4096);
  expect(m.attachments.first.props).toMatchObject({ width: 1600, height: 1200, thumbnail: "/9j/" });
});

test("voice note, gif and sticker are represented for display", () => {
  let voice = parse({ audioMessage: { mimetype: "audio/ogg", PTT: true, seconds: 5, mediaKey: randomBytes(32) } });
  expect(voice.attachments.first.mimeType).toBe("audio/ogg");
  expect(voice.attachments.first.props).toMatchObject({ duration: 5, isVoiceMessage: true });

  let gif = parse({ videoMessage: { mimetype: "video/mp4", gifPlayback: true, seconds: 3, mediaKey: randomBytes(32) } });
  expect(gif.attachments.first.related).toBe(true); // renders inline
  expect(gif.attachments.first.props).toMatchObject({ duration: 3, isGIF: true });

  let sticker = parse({ stickerMessage: { mimetype: "image/webp", isAnimated: true, mediaKey: randomBytes(32) } });
  expect(sticker.attachments.first.related).toBe(true);
});

test("a PDF has the page count that the sender gave", () => {
  let m = parse({ documentMessage: { mimetype: "application/pdf", fileName: "report.pdf", pageCount: 12, mediaKey: randomBytes(32) } });
  expect(m.attachments.first.props).toMatchObject({ pageCount: 12 });
});

test("impossible values and a too large preview from the sender are ignored", () => {
  let jpegThumbnail = new Uint8Array(100000);
  let video = parse({ videoMessage: { mimetype: "video/mp4", width: 0, height: 1e9, seconds: 1e9, jpegThumbnail, mediaKey: randomBytes(32) } });
  expect(video.attachments.first.props).toMatchObject({ width: null, height: null, duration: null, thumbnail: null });
  let doc = parse({ documentMessage: { mimetype: "application/pdf", pageCount: 1e9, jpegThumbnail, mediaKey: randomBytes(32) } });
  expect(doc.attachments.first.props).toMatchObject({ pageCount: null, thumbnail: null });
});

test("unwraps device-sent and ephemeral wrappers", () => {
  let m = parse({ deviceSentMessage: { destinationJID: "1@s.whatsapp.net", message: { conversation: "from my other device" } } });
  expect(m.text).toBe("from my other device");
});

/** Parses a payload that has only this field, given by its number in the WhatsApp protocol */
function parseField(id: number, content: Uint8Array): WhatsAppMessage {
  return parse(decodeWAMessage(new ProtoWriter().bytes(id, content).finish()));
}

test("shows the message in every wrapper", () => {
  let wrapped = new ProtoWriter().bytes(1, encodeWAMessage({ conversation: "Hello" })).finish();
  // viewOnce, ephemeral, documentWithCaption, viewOnceV2, viewOnceV2Extension, groupMentioned, lottieSticker, pollCreationV4
  for (let id of [37, 40, 53, 55, 59, 62, 74, 93]) {
    expect(parseField(id, wrapped).text, `field ${id}`).toBe("Hello");
  }
});

test("a document with a caption shows both", () => {
  let m = parse({ documentWithCaptionMessage: { message: { documentMessage: { fileName: "invoice.pdf", mimetype: "application/pdf", caption: "Please pay" } } } });
  expect(m.text).toBe("Please pay");
  expect(m.attachments.first.filename).toBe("invoice.pdf");
});

test("a round video shows as video", () => {
  let video = new ProtoWriter().bytes(2, new TextEncoder().encode("video/mp4")).finish();
  expect(parseField(66, video).attachments.first.mimeType).toBe("video/mp4");
});

test("a shared contact is a vCard file that the user can open", async () => {
  let vcard = "BEGIN:VCARD\nVERSION:3.0\nFN:Bob Example\nEND:VCARD";
  let m = parse({ contactMessage: { displayName: "Bob Example", vcard, contextInfo: { stanzaID: "ORIG123" } } });
  let attachment = m.attachments.first;
  expect(attachment.filename).toBe("Bob Example.vcf");
  expect(attachment.mimeType).toBe("text/vcard");
  expect(await attachment.content.text()).toBe(vcard);
  expect(m.hasVisibleAttachments).toBe(true);
  expect(m.inReplyTo).toBe("ORIG123");
});

test("several shared contacts have different and safe filenames", () => {
  let contacts = ["Bob", "Bob", "Bob-2", "../../Bob", undefined].map(displayName => ({ displayName, vcard: "BEGIN:VCARD" }));
  let filenames = parse({ contactsArrayMessage: { contacts } }).attachments.contents.map(attachment => attachment.filename);
  expect(filenames.length).toBe(contacts.length);
  expect(new Set(filenames).size).toBe(contacts.length);
  expect(filenames.every(filename => filename.endsWith(".vcf") && !filename.includes("/"))).toBe(true);
});

test("a location shows its name, address and a link to the map", () => {
  let m = parse({ locationMessage: { degreesLatitude: -33.8568, degreesLongitude: 151.2153, name: "Opera House", address: "Bennelong Point, Sydney" } });
  expect(m.text).toContain("Opera House");
  expect(m.text).toContain("Bennelong Point, Sydney");
  expect(m.text).toContain("https://www.openstreetmap.org/?mlat=-33.8568&mlon=151.2153");

  let live = parse({ liveLocationMessage: { degreesLatitude: 0, degreesLongitude: 9.5, caption: "On my way" } });
  expect(live.text).toContain("On my way");
  expect(live.text).toContain("?mlat=0&mlon=9.5");
});

test("an impossible location has no link", () => {
  for (let degreesLatitude of [NaN, Infinity, 91, undefined]) {
    let m = parse({ locationMessage: { degreesLatitude, degreesLongitude: 10, name: "Nowhere" } });
    expect(m.text).toBe("Nowhere");
  }
});

test("a poll shows the question and the options", () => {
  let string = (id: number, text: string) => new ProtoWriter().bytes(id, new TextEncoder().encode(text));
  let poll = string(2, "Where to?").bytes(3, string(1, "Beach").finish()).bytes(3, string(1, "Mountains").finish()).finish();
  for (let id of [49, 60, 64, 111, 119]) { // pollCreationMessage, V2, V3, V5, V6
    let lines = parseField(id, poll).text.split("\n");
    expect(lines.length, `field ${id}`).toBe(3);
    expect(lines[0]).toBe("Where to?");
    expect(lines[1]).toContain("Beach");
    expect(lines[2]).toContain("Mountains");
  }
});

test("names in locations and polls are text, not HTML", () => {
  let name = "<img src=x onerror=alert(1)>";
  let location = parse({ locationMessage: { name, address: name } });
  let poll = parse({ pollCreationMessage: { name, options: [{ optionName: name }] } });
  for (let m of [location, poll]) {
    expect(m.html).toContain("onerror"); // shown as it is
    expect(m.html).not.toContain("<img");
  }
});

/** A room with a stubbed account, for testing the receive/dispatch path. */
function makeRoom(): WhatsAppChatRoom {
  let saved: any[] = [];
  let account = {
    storage: { saveMessage: async (m: any) => saved.push(m) },
    errorCallback: () => undefined,
    isOwnJID: (jid: JID) => jid.user == ownPhone.user,
    getOwnContact: async () => new WhatsAppContact(ownPhone, "Me"),
  } as any;
  let room = new WhatsApp1to1ChatRoom(account);
  room.contact = new WhatsAppContact(peer, "Alice") as any;
  return room;
}

test("a 1:1 room lists its partner as the sole member (ChatRoom.listMembers)", async () => {
  let room = makeRoom();
  await room.listMembers();
  expect(room.members.length).toBe(1);
  expect(room.members.first).toBe(room.contact);
});

function stanza(id: string): WANode {
  return new WANode("message", { id, from: peer.toString(), t: "1700000000" });
}

test("room stores an incoming message", async () => {
  let room = makeRoom();
  await room.receiveMessage(stanza("M1"), { conversation: "hi there" }, peer);
  expect(room.messages.length).toBe(1);
  expect(room.messages.first.text).toBe("hi there");
  expect(room.lastMessage?.id).toBe("M1");
  // duplicate id is ignored
  await room.receiveMessage(stanza("M1"), { conversation: "dup" }, peer);
  expect(room.messages.length).toBe(1);
});

test("room applies a reaction, then removes it", async () => {
  let room = makeRoom();
  await room.receiveMessage(stanza("M1"), { conversation: "hi" }, peer);
  let target = room.messages.first;
  await room.receiveMessage(stanza("R1"), { reactionMessage: { key: { id: "M1" }, text: "❤️" } }, peer);
  expect([...target.reactions.values()]).toContain("❤️");
  await room.receiveMessage(stanza("R2"), { reactionMessage: { key: { id: "M1" }, text: "" } }, peer);
  expect(target.reactions.size).toBe(0);
});

test("room edits and deletes a message", async () => {
  let room = makeRoom();
  await room.receiveMessage(stanza("M1"), { conversation: "original" }, peer);
  let target = room.messages.first;
  await room.receiveMessage(stanza("E1"),
    { protocolMessage: { type: ProtocolMessageType.MessageEdit, key: { id: "M1" }, editedMessage: { conversation: "edited" } } }, peer);
  expect(target.text).toBe("edited");
  await room.receiveMessage(stanza("D1"),
    { protocolMessage: { type: ProtocolMessageType.Revoke, key: { id: "M1" } } }, peer);
  expect(target.text).toBe("This message was deleted");
});

test("a document with a caption arrives live and from the history, and can be edited", async () => {
  let document = (caption: string): WAMessage =>
    ({ documentWithCaptionMessage: { message: { documentMessage: { fileName: "invoice.pdf", mimetype: "application/pdf", caption } } } });
  let room = makeRoom();
  room.account.storage = storageStub;
  await room.receiveMessage(stanza("M1"), document("Please pay"), peer);
  await room.addHistoryMessage({ key: { id: "H1" }, message: document("From last year"), messageTimestamp: 1600000000 });
  expect(room.messages.contents.map(m => m.text)).toEqual(["Please pay", "From last year"]);

  await room.receiveMessage(stanza("E1"),
    { protocolMessage: { type: ProtocolMessageType.MessageEdit, key: { id: "M1" }, editedMessage: document("Already paid") } }, peer);
  let edited = room.messages.first;
  expect(edited.text).toBe("Already paid");
  expect(edited.attachments.contents.map(attachment => attachment.filename)).toEqual(["invoice.pdf"]);
});

test("a revoke with no type field (REVOKE is the omitted protobuf default) still deletes", async () => {
  let room = makeRoom();
  await room.receiveMessage(stanza("M1"), { conversation: "secret" }, peer);
  let target = room.messages.first;
  // Real WhatsApp omits the enum value 0 (REVOKE) on the wire, so the decoded
  // protocolMessage has no `type` — we must still treat it as a delete.
  await room.receiveMessage(stanza("D1"), { protocolMessage: { key: { id: "M1" } } }, peer);
  expect(target.text).toBe("This message was deleted");
});

test("in a 1:1, only the author can edit or delete a message", async () => {
  let room = makeRoom();
  await room.receiveMessage(stanza("M1"), { conversation: "ours" }, ownPhone, true);
  let ours = room.messages.first;

  await room.receiveMessage(stanza("E1"),
    { protocolMessage: { type: ProtocolMessageType.MessageEdit, key: { id: "M1" }, editedMessage: { conversation: "changed by Alice" } } }, peer);
  await room.receiveMessage(stanza("D1"),
    { protocolMessage: { type: ProtocolMessageType.Revoke, key: { id: "M1" } } }, peer);
  expect(ours.text).toBe("ours");

  await room.receiveMessage(stanza("E2"),
    { protocolMessage: { type: ProtocolMessageType.MessageEdit, key: { id: "M1" }, editedMessage: { conversation: "edited" } } }, ownPhone, true);
  expect(ours.text).toBe("edited");
});

test("in a group, only the author can edit a message, and only the author or an admin delete it", async () => {
  let admin = JID.parse("111@lid");
  let bob = JID.parse("222:3@lid");
  let carol = JID.parse("333@lid");
  // The participants, as the server reports them when the room fetches its metadata
  let groupNode = new WANode("group", { id: "120363041234567890", subject: "Hikers", addressing_mode: "lid" }, [
    new WANode("participant", { jid: "111@lid", type: "admin" }),
    new WANode("participant", { jid: "222@lid" }),
    new WANode("participant", { jid: "333@lid" }),
  ]);
  let account = {
    storage: storageStub,
    errorCallback: () => undefined,
    isOwnJID: (jid: JID) => jid.user == ownPhone.user,
    getContact: (jid: JID) => new WhatsAppContact(jid),
    connection: { sendIQ: async () => new WANode("iq", { type: "result" }, [groupNode]) },
  } as any;
  let room = new WhatsAppGroupChatRoom(account);
  room.id = "120363041234567890@g.us";
  await room.receiveMessage(stanza("M1"), { conversation: "Bob's" }, bob);
  let message = room.messages.first;

  await room.receiveMessage(stanza("E1"),
    { protocolMessage: { type: ProtocolMessageType.MessageEdit, key: { id: "M1" }, editedMessage: { conversation: "changed by Carol" } } }, carol);
  await room.receiveMessage(stanza("D1"),
    { protocolMessage: { type: ProtocolMessageType.Revoke, key: { id: "M1" } } }, carol);
  await room.receiveMessage(stanza("E2"),
    { protocolMessage: { type: ProtocolMessageType.MessageEdit, key: { id: "M1" }, editedMessage: { conversation: "changed by the admin" } } }, admin);
  expect(message.text).toBe("Bob's");

  await room.receiveMessage(stanza("E3"),
    { protocolMessage: { type: ProtocolMessageType.MessageEdit, key: { id: "M1" }, editedMessage: { conversation: "Bob's, edited" } } }, bob);
  expect(message.text).toBe("Bob's, edited");
  await room.receiveMessage(stanza("D2"),
    { protocolMessage: { type: ProtocolMessageType.Revoke, key: { id: "M1" } } }, admin);
  expect(message.text).toBe("This message was deleted");
});

test("room sends files as media, with the text as the first file's caption", async () => {
  let sentMedia: Array<{ caption: string | undefined, filename: string }> = [];
  let account = {
    getOwnContact: async () => new WhatsAppContact(peer, "Me"),
    sender: {
      sendMedia: async (_chat: JID, attachment: any, caption?: string) => {
        sentMedia.push({ caption, filename: attachment.filename });
        return "MID" + sentMedia.length;
      },
      sendText: async () => { throw new Error("must not send a text message when there are attachments"); },
    },
    storage: storageStub,
  } as any;
  let room = new WhatsApp1to1ChatRoom(account);
  room.id = peer.toString();
  room.contact = new WhatsAppContact(peer, "Alice") as any;

  let message = room.newMessage();
  message.text = "here you go";
  for (let name of ["a.pdf", "b.png"]) {
    let attachment = message.newAttachment();
    attachment.filename = name;
    attachment.mimeType = name.endsWith(".png") ? "image/png" : "application/pdf";
    attachment.content = new File([new Uint8Array([1, 2, 3])], name);
    message.attachments.add(attachment);
  }
  await room.sendMessage(message);

  expect(sentMedia.map(m => m.filename)).toEqual(["a.pdf", "b.png"]);
  expect(sentMedia[0].caption).toBe("here you go"); // caption rides on the first file
  expect(sentMedia[1].caption).toBeUndefined(); // and is not repeated on the rest
  expect(message.id).toBe("MID2");
});

test("media encrypt/decrypt round-trips and detects tampering", async () => {
  let plaintext = randomBytes(5000);
  let mediaKey = randomBytes(32);
  let enc = await encryptMedia(plaintext, mediaKey, MediaType.Image);
  expect(bytesEqual(await decryptMedia(enc.enc, mediaKey, MediaType.Image, enc.fileEncSHA256), plaintext)).toBe(true);
  await expect(decryptMedia(enc.enc, randomBytes(32), MediaType.Image)).rejects.toThrow();
});

test("ADV pairing: account-signature verify and device-signature generation", () => {
  let primaryIdentity = KeyPair.generate();
  let companionIdentity = KeyPair.generate();
  let details = randomBytes(40);

  let accountSig = xeddsaSign(primaryIdentity.privateKey,
    concatBytes(new Uint8Array([6, 0]), details, companionIdentity.publicKey));
  expect(verifyAccountSignature(primaryIdentity.publicKey, details, companionIdentity.publicKey, accountSig)).toBe(true);
  expect(verifyAccountSignature(KeyPair.generate().publicKey, details, companionIdentity.publicKey, accountSig)).toBe(false);

  let deviceSig = generateDeviceSignature(companionIdentity.privateKey, details, companionIdentity.publicKey, primaryIdentity.publicKey);
  let expected = concatBytes(new Uint8Array([6, 1]), details, companionIdentity.publicKey, primaryIdentity.publicKey);
  expect(xeddsaVerify(companionIdentity.publicKey, expected, deviceSig)).toBe(true);

  let advSecret = randomBytes(32);
  let hmac = hmacSHA256(advSecret, details).subarray(0, 32);
  expect(verifyDeviceIdentityHMAC(advSecret, details, hmac)).toBe(true);
  expect(verifyDeviceIdentityHMAC(randomBytes(32), details, hmac)).toBe(false);
});
