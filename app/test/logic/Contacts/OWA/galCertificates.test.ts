import { appGlobal } from "../../../../logic/app"; // defeats circular import
import { OWAAccount } from "../../../../logic/Mail/OWA/OWAAccount";
import { Person } from "../../../../logic/Abstract/Person";
import { PersonUID } from "../../../../logic/Abstract/PersonUID";
import { SMIMEPublicKey } from "../../../../logic/Mail/Encryption/SMIME/SMIMEPublicKey";
import { kCertificate, trustTestCAs } from "../testCertificate";
import { addSMIMEIdentities } from "../smimeIdentities";
import { expect, test } from "vitest";

appGlobal.me ??= new Person();
trustTestCAs();

test("OWA: Certificates from the GAL also after the startup failed, e.g. while the VPN was not yet up", async () => {
  let online = false;
  // On-premises, the backend sends the requests with the cookies of the OWA login
  appGlobal.remoteApp.OWA = {
    async fetchJSON(_partition: string, url: string, options: any) {
      if (!online) {
        throw new TypeError("Failed to fetch");
      }
      expect(options.headers.Action).toBe("ResolveNames");
      return {
        ok: true,
        status: 200,
        url,
        contentType: "application/json; charset=utf-8",
        json: { Body: { ResponseMessages: { Items: [{
          ResponseClass: "Success",
          ResponseCode: "NoError",
          ResolutionSet: {
            TotalItemsInView: 1,
            IncludesLastItemInRange: true,
            Resolutions: [{
              Mailbox: { Name: "Cathy Chen", EmailAddress: "cathy@example.com", RoutingType: "SMTP", MailboxType: "Mailbox" },
              Contact: { DisplayName: "Cathy Chen", ContactSource: "ActiveDirectory", MSExchangeCertificate: [kCertificate] },
            }],
          },
        }] } } },
      };
    },
  };
  let account = new OWAAccount();
  account.name = "Alice";
  account.username = "alice@example.com";
  account.emailAddress = account.username;
  account.url = "https://exchange.example.com/owa/";
  (account as any).hasLoggedIn = true; // the login worked, before the network went down
  account.storage = { readFolderHierarchy: async () => {} } as any; // no folders saved yet
  addSMIMEIdentities(account, "alice@example.com");
  appGlobal.searchOnlyAddressbooks.clear();
  await expect(account.syncOnStartup()).rejects.toThrow("Failed to fetch");
  online = true;

  let recipient = new PersonUID("cathy@example.com", "Cathy Chen");
  await recipient.fetchEncryptionKeys();
  expect(recipient.encryptionPublicKey).toBeInstanceOf(SMIMEPublicKey);
});
