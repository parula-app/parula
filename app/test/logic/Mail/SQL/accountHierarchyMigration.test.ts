import { accountsDatabaseSchema, moveBelowSharedMailbox } from "../../../../logic/Mail/SQL/Account/createDatabase";
import { InProcessSQLiteDatabase } from "../../util/inProcessSQLite";
import sql from "../../../../../lib/rs-sqlite";
import { expect, test } from "vitest";

test("Migration: Calendar and contacts move below the shared mailbox", async () => {
  let db = new InProcessSQLiteDatabase(":memory:");
  await db.migrate(accountsDatabaseSchema);
  function add(id: string, protocol: string, main: string | null, username: string, json = JSON.stringify({ username })) {
    db.run(sql`INSERT INTO account (idStr, type, protocol, mainAccountIDStr, json) VALUES (${id}, ${1}, ${protocol}, ${main}, ${json})`);
  }
  add("alice", "ews", null, "alice@example.com");
  add("alice-calendar", "calendar-ews", "alice", "alice@example.com");
  add("bob-calendar", "calendar-ews", "alice", "bob@example.com");
  add("bob-contacts", "addressbook-ews", "alice", "bob@example.com");
  add("bob", "ews", "alice", "bob@example.com");
  add("carol-calendar", "calendar-ews", "alice", "carol@example.com"); // shared only the calendar
  add("broken-calendar", "calendar-ews", "alice", null, "{ not JSON");
  add("dave", "owa", null, "dave@example.com"); // also has access to Bob
  add("dave-bob", "owa", "dave", "bob@example.com");
  add("dave-bob-calendar", "calendar-owa", "dave", "bob@example.com");
  add("smtp", "smtp", "alice", "bob@example.com");

  db.execute(moveBelowSharedMailbox);

  let rows = db.all<any>(sql`SELECT idStr, mainAccountIDStr FROM account`);
  expect(Object.fromEntries(rows.map(row => [row.idStr, row.mainAccountIDStr]))).toEqual({
    "alice": null,
    "alice-calendar": "alice",
    "bob-calendar": "bob",
    "bob-contacts": "bob",
    "bob": "alice",
    "carol-calendar": "alice",
    "broken-calendar": "alice",
    "dave": null,
    "dave-bob": "dave",
    "dave-bob-calendar": "dave-bob",
    "smtp": "alice",
  });
  db.close();
});
