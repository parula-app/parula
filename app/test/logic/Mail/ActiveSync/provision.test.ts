// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import "../../../../logic/app";
import { ActiveSyncAccount } from "../../../../logic/Mail/ActiveSync/ActiveSyncAccount";
import { request2WBXML, WBXML2JSON } from "../../../../logic/Mail/ActiveSync/WBXML";
import { DummyMailStorage } from "../../../../logic/Mail/Store/DummyMailStorage";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import { gLicense } from "../../../../logic/util/License";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const kPolicyKey = "3942919513";

/** A server that accepts other commands only from a provisioned device, as MS-ASPROV specifies */
class TestServer {
  /** The policy key header of each FolderSync request */
  readonly folderSyncPolicyKeys: string[] = [];

  async fetch(url: string, options: any): Promise<Response> {
    let command = new URL(url).searchParams.get("Cmd");
    let request = WBXML2JSON(new Uint8Array(options.body));
    let policyKey = options.headers["X-MS-PolicyKey"];
    let response: any;
    if (command == "Provision") {
      let policy = request.Policies.Policy;
      response = { Status: "1", Policies: { Policy: { PolicyType: policy.PolicyType, Status: "1", PolicyKey: policy.PolicyKey ? kPolicyKey : "1307199584" } } };
    } else if (command == "FolderSync") {
      this.folderSyncPolicyKeys.push(policyKey);
      response = policyKey == kPolicyKey
        ? { Status: "1", SyncKey: "1", Changes: { Count: "1", Add: { ServerId: "1", ParentId: "0", DisplayName: "Inbox", Type: "2" } } }
        : { Status: "142" }; // Device not provisioned
    } else {
      throw new Error("Unexpected command " + command);
    }
    return new Response(await request2WBXML({ [command]: response }));
  }
}

let server: TestServer;

beforeEach(() => {
  localStorage.clear();
  gLicense.license = { valid: true } as any;
  server = new TestServer();
  vi.stubGlobal("fetch", (url: string, options: any) => server.fetch(url, options));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("A new device provisions when the server asks for it, and then syncs", async () => {
  let account = new ActiveSyncAccount();
  account.name = "Test";
  account.url = "https://exchange.example.com/Microsoft-Server-ActiveSync";
  account.username = "test@example.com";
  account.password = "test";
  account.authMethod = AuthMethod.Password;
  account.storage = new DummyMailStorage();
  account.setStorageItem("protocolVersion", "16.1");

  await account.listFolders();

  expect(server.folderSyncPolicyKeys).toEqual([undefined, kPolicyKey]);
  expect(account.getStorageItem("policy_key")).toBe(kPolicyKey);
  expect(account.getAllFolders().contents.map(folder => folder.name)).toEqual(["Inbox"]);
});
