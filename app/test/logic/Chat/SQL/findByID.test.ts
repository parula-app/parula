// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { getDatabase } from "../../../../logic/Chat/SQL/SQLDatabase";
import { InProcessSQLiteDatabase } from "../../util/inProcessSQLite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import sql from "../../../../../lib/rs-sqlite";

/** Every new message is looked up this way before saving it.
 * Reading all messages of all chats each time made it slow to sync the history of a chat. */
test("Finding a message by its ID does not read the whole chat", async () => {
  let tempDir = mkdtempSync(path.join(tmpdir(), "chat-test-"));
  appGlobal.remoteApp = {
    getSQLiteDatabase: (filename: string) =>
      new InProcessSQLiteDatabase(path.join(tempDir, filename)),
  };
  let db = await getDatabase();
  // The lookup in `SQLChatMessage.save()`
  let plan = await db.all(sql`
    EXPLAIN QUERY PLAN
    SELECT
      id
    FROM message
    WHERE
      idStr = ${"message1"} AND
      chatID = ${1}
    `) as any[];
  expect(plan.map(row => row.detail).join("\n")).toContain("idStr=?");
});
