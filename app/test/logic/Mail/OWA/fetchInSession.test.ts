import { appGlobal } from "../../../../logic/app.ts"; // defeats circular import
import { OWAAccount } from "../../../../logic/Mail/OWA/OWAAccount";
import { fetchInSession } from "../../../../../desktop/backend/owa";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

/** The partitions in whose session a request went out */
const partitions = vi.hoisted(() => [] as string[]);

vi.mock("../../../../../desktop/backend/node_modules/electron", () => ({ // where `owa.ts` finds it
  session: {
    fromPartition: (partition: string) => ({
      fetch: (url: string, options: RequestInit) => {
        partitions.push(partition);
        return fetch(url, options);
      },
    }),
  },
  net: {},
}));

let server: Server;
let baseURL: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url == "/stream") {
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.write("data: 1\r\n\r\n"); // and stays open
      return;
    }
    let body = "";
    request.on("data", chunk => body += chunk);
    request.on("end", () => {
      response.writeHead(request.url == "/expired" ? 440 : 200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ method: request.method, sessionID: request.headers["x-owa-sessionid"], anchorMailbox: request.headers["x-anchormailbox"], body }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

test("OWA: Backend: fetchInSession() makes the request in the account's session and gives back the answer", async () => {
  let response = await fetchInSession("persist:account-1", baseURL + "service.svc", {
    method: "POST",
    headers: { "x-owa-sessionid": "session-1" },
    body: "request-body",
  });

  expect(partitions).toContain("persist:account-1");
  expect(response.ok).toBe(true);
  expect(response.headers["content-type"]).toContain("application/json");
  let json = JSON.parse(await response.text());
  expect(json.method).toBe("POST");
  expect(json.sessionID).toBe("session-1");
  expect(json.body).toBe("request-body");

  let expired = await fetchInSession("persist:account-1", baseURL + "expired", {});
  expect(expired.ok).toBe(false);
  expect(expired.status).toBe(440);
});

test("OWA: Backend: fetchInSession() streams the answer until the caller aborts it", async () => {
  let response = await fetchInSession("persist:account-1", baseURL + "stream", {});
  let chunks = response.textStream()[Symbol.asyncIterator]();

  expect((await chunks.next()).value).toContain("data: 1");
  response.abort();
  await expect(chunks.next()).rejects.toThrow();
});

test("OWA: Office 365: The login check and the calls go out in the account's session", async () => {
  appGlobal.remoteApp = {
    OWA: {
      fetchInSession,
      getAnyScrapedAuth: async () => "Bearer token",
      getScrapedAnchorMailbox: async () => "PUID:1003@tenant-1",
    },
  } as any;
  let account = new OWAAccount();
  account.id = "office365-account";
  account.url = baseURL;
  partitions.length = 0;

  expect(await account.testLoggedIn()).toBe(true);
  (account as any).hasLoggedIn = true;
  let result = await account.callOWA({ action: "GetFolder" });

  expect(result.method).toBe("POST");
  expect(result.sessionID).toBe(account.owaSessionID);
  expect(result.anchorMailbox).toBe("PUID:1003@tenant-1");
  expect(partitions).toEqual([account.partition, account.partition]);
});
