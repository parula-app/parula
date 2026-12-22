/** The encrypted, edited and deleted state, and the server IDs of a message
 * must survive an app restart. */
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { newChatStorage, setupChatTestEnv } from "./setup";
import { XMPPAccount } from "../../../../logic/Chat/XMPP/XMPPAccount";
import type { XMPPChat } from "../../../../logic/Chat/XMPP/XMPPChat";
import type { XMPPChatMessage } from "../../../../logic/Chat/XMPP/XMPPChatMessage";
import { beforeAll, expect, test } from "vitest";

const kAlice = "alice@localhost";
const kRoom = "fans@conference.localhost";

beforeAll(async () => {
  await setupChatTestEnv();
});

/** Starts the app, without connecting to the server
 * @param dbID The account from before the restart */
async function startApp(dbID?: number): Promise<XMPPAccount> {
  let account = new XMPPAccount();
  account.storage = newChatStorage();
  account.jid = "me@localhost";
  account.dbID = dbID;
  appGlobal.chatAccounts.clear();
  appGlobal.chatAccounts.add(account);
  await account.readFromDB();
  return account;
}

/** @returns the same chat after a restart, with the messages from our DB */
async function restart(chat: XMPPChat): Promise<XMPPChat> {
  let account = await startApp(chat.account.dbID);
  let restarted = account.getExistingChat(chat.id)!;
  await restarted.listMessages();
  return restarted;
}

test("After a restart, an unencrypted edit or deletion can't change an encrypted message", async () => {
  let account = await startApp();
  account.omemo.decrypt = async () => new TextEncoder().encode("The code is 1234");
  let before = await account.getNewChat(kAlice);
  await before.addMessage({ from: kAlice, id: "m1", omemo: {} } as any);

  let chat = await restart(before);
  await chat.addMessage({ from: kAlice, id: "m2", body: "The code is 0000", replace: "m1" } as any);
  await chat.addMessage({ from: kAlice, retract: { id: "m1" } } as any);
  let msg = chat.findMessage("m1") as XMPPChatMessage;
  expect(msg.text).toBe("The code is 1234");
  expect(msg.retracted).toBe(false);
});

test("After a restart, edited and deleted messages are still marked", async () => {
  let account = await startApp();
  let before = await account.getNewChat(kAlice);
  let toEdit = await before.addMessage({ from: kAlice, id: "m1", body: "teh cat" } as any);
  let toDelete = await before.addMessage({ from: kAlice, id: "m2", body: "oops" } as any);
  await before.addMessage({ from: kAlice, id: "m3", body: "the cat", replace: "m1" } as any);
  await before.addMessage({ from: kAlice, retract: { id: "m2" } } as any);
  await toEdit!.save(); // `addMessage()` doesn't wait until the edit is saved
  await toDelete!.save();

  let chat = await restart(before);
  let edited = chat.findMessage("m1") as XMPPChatMessage;
  let deleted = chat.findMessage("m2") as XMPPChatMessage;
  expect(edited.edited).toBe(true);
  expect(edited.retracted).toBe(false);
  expect(deleted.retracted).toBe(true);
  expect(deleted.edited).toBe(false);
});

test("After a restart, a reaction and an edit in a group chat find their message", async () => {
  let account = await startApp();
  let before = await account.getNewGroupChat({ jid: kRoom, name: "Fan Club" });
  await before.addMessage({
    type: "groupchat", from: `${kRoom}/alice`, body: "I like cats",
    id: "m1", originId: "alice-1", stanzaIds: [{ id: "room-1", by: kRoom }],
  } as any);

  let chat = await restart(before);
  await chat.addMessage({ type: "groupchat", from: `${kRoom}/bob`, reactions: { id: "room-1", emojis: ["👍"] } } as any);
  await chat.addMessage({ type: "groupchat", from: `${kRoom}/alice`, id: "m2", body: "I love cats", replace: "alice-1" } as any);
  let msg = chat.messages.find(msg => msg.id == "m1") as XMPPChatMessage;
  expect(msg.reactions.contents).toContain("👍");
  expect(msg.text).toBe("I love cats");
});
