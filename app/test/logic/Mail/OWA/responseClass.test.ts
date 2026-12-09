// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { OWAAccount } from "../../../../logic/Mail/OWA/OWAAccount";
import { owaResolveNamesRequest } from "../../../../logic/Contacts/OWA/Request/OWAPersonRequests";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

/** What the server answers, as JSON */
let response: any;

beforeEach(() => {
  appGlobal.remoteApp = { OWA: {} } as any;
  vi.stubGlobal("fetch", async (url: string) => ({
    ok: true,
    status: 200,
    statusText: "OK",
    url,
    headers: new Headers({ "Content-Type": "application/json; charset=utf-8" }),
    text: async () => JSON.stringify(response),
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

class TestOWAAccount extends OWAAccount {
  hasLoggedIn = true;
}

function newAccount(): TestOWAAccount {
  let account = new TestOWAAccount();
  account.url = "https://mail.example.com/owa/";
  account.emailAddress = "user1@example.com";
  account.authorizationHeader = "Bearer TEST";
  return account;
}

function resolution(name: string, emailAddress: string, mailboxType: string): any {
  return { Mailbox: { Name: name, EmailAddress: emailAddress, RoutingType: "SMTP", MailboxType: mailboxType } };
}

/** As Exchange answers `ResolveNames`, when the person is in the directory and in the user's Contacts folder */
function multipleResults(): any {
  return {
    Header: { ServerVersionInfo: { MajorVersion: 15 } },
    Body: {
      ResponseMessages: {
        Items: [{
          __type: "ResolveNamesResponseMessage:#Exchange",
          MessageText: "Multiple results were found.",
          ResponseCode: "ErrorNameResolutionMultipleResults",
          ResponseClass: "Warning",
          ResolutionSet: {
            TotalItemsInView: 2,
            IncludesLastItemInRange: true,
            Resolutions: [
              resolution("Sally Smith", "sally@example.com", "Mailbox"),
              resolution("Sally Smith", "sally@example.com", "Contact"),
            ],
          },
        }],
      },
    },
  };
}

test("A warning returns the answer", async () => {
  response = multipleResults();
  let result = await newAccount().callOWA(owaResolveNamesRequest("smtp:sally@example.com"));
  expect(result.ResponseClass).toBe("Warning");
  expect(result.ResolutionSet.Resolutions.length).toBe(2);
});

test("An error throws", async () => {
  response = multipleResults();
  let item = response.Body.ResponseMessages.Items[0];
  item.ResponseClass = "Error";
  item.ResponseCode = "ErrorNameResolutionNoResults";
  item.MessageText = "No results were found.";
  delete item.ResolutionSet;
  await expect(newAccount().callOWA(owaResolveNamesRequest("smtp:nobody@example.com"))).rejects.toThrow("No results were found.");
});
