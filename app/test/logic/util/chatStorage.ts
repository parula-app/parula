// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { makeTestDatabase } from "../../../logic/Chat/SQL/SQLDatabase";
import { InProcessSQLiteDatabase } from "./inProcessSQLite";
import path from "node:path";
import sql from "../../../../lib/rs-sqlite";

/** An empty chat DB, which has the account and the chat room with `dbID` = 1,
 * and an empty disk for the files.
 * @returns the files on the disk: path -> contents */
export async function makeTestChatStorage(): Promise<Map<string, Uint8Array>> {
  let disk = new Map<string, Uint8Array>();
  appGlobal.remoteApp = {
    getSQLiteDatabase: () => new InProcessSQLiteDatabase(":memory:"),
    getFilesDir: async () => "/tmp/mustang",
    writeFile: async (filepath: string, _mode: number, contents: Uint8Array) => { disk.set(filepath, contents); },
    readFile: async (filepath: string) => disk.get(filepath),
    fs: { mkdir: async () => undefined },
    path: { join: path.join },
  };
  let database = await makeTestDatabase();
  await database.run(sql`INSERT INTO chatAccount (id, idStr, protocol) VALUES (1, 'account', 'test')`);
  await database.run(sql`INSERT INTO chatRoom (id, idStr, accountID, name) VALUES (1, 'room', 1, 'Alice')`);
  return disk;
}
