// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { MatrixAccount } from "../../../../logic/Chat/Matrix/MatrixAccount";
import type { MatrixRoom } from "../../../../logic/Chat/Matrix/MatrixRoom";
import { SQLChatStorage } from "../../../../logic/Chat/SQL/SQLChatStorage";
import { getDatabase } from "../../../../logic/Chat/SQL/SQLDatabase";
import { InProcessSQLiteDatabase } from "../../util/inProcessSQLite";
import sql from "../../../../../lib/rs-sqlite";
import { createClient, RoomMember, type IEvent, type MatrixEvent } from "matrix-js-sdk";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, expect, test } from "vitest";

const kMe = "@me:matrix.example";
const kAlice = "@alice:matrix.example";
const kEve = "@eve:matrix.example";

let accountDBID: number;
let lastID = 0;

beforeAll(async () => {
  let tempDir = mkdtempSync(path.join(tmpdir(), "matrix-edit-test-"));
  appGlobal.remoteApp = {
    getSQLiteDatabase: (filename: string) =>
      new InProcessSQLiteDatabase(path.join(tempDir, filename)),
  };
  let row = await (await getDatabase()).run(sql`
    INSERT INTO chatAccount (idStr, protocol) VALUES (${"matrix1"}, ${"matrix"})`);
  accountDBID = row.lastInsertRowid as number;
});

/** Starts the app, which reads the room from our DB, and then gets the `events` from the server */
async function startApp(roomID: string, members: string[], events: IEvent[] = []): Promise<MatrixRoom> {
  let account = new MatrixAccount();
  account.dbID = accountDBID;
  account.storage = new SQLChatStorage();
  account.errorCallback = ex => { throw ex; };
  return await account.getNewRoom({
    roomId: roomID,
    myUserId: kMe,
    name: "Our room",
    getJoinedMembers: () => members.map(userID => new RoomMember(roomID, userID)),
    getLiveTimeline: () => ({
      getEvents: () => events.map(fromServer),
    }),
  } as any);
}

/** Creates the event object like the SDK does for the events from the server */
function fromServer(event: IEvent): MatrixEvent {
  return createClient({ baseUrl: "https://matrix.example" }).getEventMapper()(event);
}

function message(sender: string, text: string): IEvent {
  return {
    type: "m.room.message",
    event_id: "$" + ++lastID,
    sender,
    origin_server_ts: Date.now(),
    content: { msgtype: "m.text", body: text },
  } as IEvent;
}

function edit(original: IEvent, sender: string, newText: string): IEvent {
  let event = message(sender, "* " + newText);
  event.content["m.new_content"] = { msgtype: "m.text", body: newText };
  event.content["m.relates_to"] = { rel_type: "m.replace", event_id: original.event_id };
  return event;
}

/** Both when the message just arrived, and when we read it from our DB after a restart */
async function expectOnlyAuthorCanEdit(members: string[], author: string, other: string) {
  let roomID = "!" + ++lastID;
  let original = message(author, "I like cake");
  let room = await startApp(roomID, members, [original]);
  await room.getEvent(fromServer(edit(original, other, "I hate cake")));
  expect(room.messages.first.text).toBe("I like cake");
  await room.getEvent(fromServer(edit(original, author, "I like cookies")));
  expect(room.messages.first.text).toBe("I like cookies");

  room = await startApp(roomID, members);
  expect(room.messages.first.text).toBe("I like cookies");
  await room.getEvent(fromServer(edit(original, other, "I hate cookies")));
  expect(room.messages.first.text).toBe("I like cookies");
  await room.getEvent(fromServer(edit(original, author, "I like ice cream")));
  expect(room.messages.first.text).toBe("I like ice cream");
}

test("In a group, only the author can edit a message", async () => {
  await expectOnlyAuthorCanEdit([kMe, kAlice, kEve], kAlice, kEve);
  await expectOnlyAuthorCanEdit([kMe, kAlice, kEve], kMe, kEve);
});

test("In a 1:1 chat, only the author can edit a message", async () => {
  await expectOnlyAuthorCanEdit([kMe, kAlice], kAlice, kMe);
  await expectOnlyAuthorCanEdit([kMe, kAlice], kMe, kAlice);
});

test("An edit that the server merged into the message is applied only when it's from the author", async () => {
  for (let { sender, text } of [{ sender: kAlice, text: "I like cookies" }, { sender: kEve, text: "I like cake" }]) {
    let original = message(kAlice, "I like cake");
    original.unsigned = { "m.relations": { "m.replace": edit(original, sender, "I like cookies") } };
    let room = await startApp("!" + ++lastID, [kMe, kAlice, kEve], [original]);
    expect(room.messages.first.text).toBe(text);
    expect(room.messages.first.contact.name).toContain("alice");
  }
});

test("An edit without new content is ignored", async () => {
  let original = message(kAlice, "I like cake");
  let room = await startApp("!" + ++lastID, [kMe, kAlice], [original]);
  let invalid = edit(original, kAlice, "");
  delete invalid.content["m.new_content"];
  await room.getEvent(fromServer(invalid));
  expect(room.messages.first.text).toBe("I like cake");
});

test("The info that somebody left the room can't be edited", async () => {
  let left = { ...message(kEve, ""), type: "m.room.member", state_key: kEve, content: { membership: "leave" } } as IEvent;
  let room = await startApp("!" + ++lastID, [kMe, kAlice, kEve], [left]);
  await room.getEvent(fromServer(edit(left, kEve, "Alice left the room")));
  expect(room.messages.first.text).not.toContain("Alice");
});
