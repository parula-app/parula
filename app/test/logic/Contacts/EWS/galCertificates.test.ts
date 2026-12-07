import { appGlobal } from "../../../../logic/app"; // defeats circular import
import { EWSAccount } from "../../../../logic/Mail/EWS/EWSAccount";
import { EWSGAL } from "../../../../logic/Contacts/EWS/EWSGAL";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import { Person } from "../../../../logic/Abstract/Person";
import { PersonUID } from "../../../../logic/Abstract/PersonUID";
import { SMIMEPublicKey } from "../../../../logic/Mail/Encryption/SMIME/SMIMEPublicKey";
import { kCertificate, kSMIMECertificate, trustTestCAs } from "../testCertificate";
import { addSMIMEIdentities } from "../smimeIdentities";
import { Window } from "happy-dom";
import { expect, test } from "vitest";

// Only the XML classes of happy-dom: Its environment would load the
// CA certificates through Vite, which refuses `*.pem` files to the browser.
const window = new Window();
Object.assign(globalThis, { document: window.document, DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer });

appGlobal.me ??= new Person();
trustTestCAs();

/** Exchange's answer to `ResolveNames` with `ContactDataShape="AllProperties"`
 * for a mailbox in the directory.
 * Exchange prefixes the elements with `m:` and `t:`, but happy-dom's
 * `querySelector()` does not find prefixed elements, unlike Chromium,
 * so this answer uses default namespaces. */
function resolveNamesResponse(emailAddress: string, certificates: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<Envelope xmlns="http://schemas.xmlsoap.org/soap/envelope/">
  <Header>
    <ServerVersionInfo MajorVersion="15" MinorVersion="1" MajorBuildNumber="2507" MinorBuildNumber="6" Version="V2017_07_11" xmlns="http://schemas.microsoft.com/exchange/services/2006/types"/>
  </Header>
  <Body>
    <ResolveNamesResponse xmlns="http://schemas.microsoft.com/exchange/services/2006/messages">
      <ResponseMessages>
        <ResolveNamesResponseMessage ResponseClass="Success">
          <ResponseCode>NoError</ResponseCode>
          <ResolutionSet TotalItemsInView="1" IncludesLastItemInRange="true">
            <Resolution xmlns="http://schemas.microsoft.com/exchange/services/2006/types">
              <Mailbox>
                <Name>Cathy Chen</Name>
                <EmailAddress>${emailAddress}</EmailAddress>
                <RoutingType>SMTP</RoutingType>
                <MailboxType>Mailbox</MailboxType>
              </Mailbox>
              <Contact>
                <DisplayName>Cathy Chen</DisplayName>
                <GivenName>Cathy</GivenName>
                <EmailAddresses>
                  <Entry Key="EmailAddress1">SMTP:${emailAddress}</Entry>
                </EmailAddresses>
                <ContactSource>ActiveDirectory</ContactSource>
                <Surname>Chen</Surname>
                ${certificates}
              </Contact>
            </Resolution>
          </ResolutionSet>
        </ResolveNamesResponseMessage>
      </ResponseMessages>
    </ResolveNamesResponse>
  </Body>
</Envelope>`;
}

/** An Exchange server which has `certificates` in the directory entry of `emailAddress`.
 * Its network connection is down while `server.online` is false, e.g. while the VPN is not yet up. */
function newAccount(emailAddress: string, certificates: string) {
  let account = new EWSAccount();
  account.name = "Alice";
  account.username = "alice@example.com";
  account.emailAddress = account.username;
  account.url = "https://exchange.example.com/EWS/Exchange.asmx";
  account.authMethod = AuthMethod.Unknown; // no credentials needed
  account.storage = { readFolderHierarchy: async () => {} } as any; // no folders saved yet
  addSMIMEIdentities(account, "alice@example.com");
  let errors: Error[] = [];
  account.errorCallback = (ex: Error) => errors.push(ex);
  let server = {
    online: true,
    /** Requests that reached the server */
    requests: [] as Document[],
  };
  globalThis.fetch = (async (_url: string, options: any) => {
    if (!server.online) {
      throw new TypeError("Failed to fetch");
    }
    let request = new DOMParser().parseFromString(options.body, "text/xml");
    server.requests.push(request);
    expect(request.getElementsByTagName("m:ResolveNames").length, "only ResolveNames").toBe(1);
    return { status: 200, text: async () => resolveNamesResponse(emailAddress, certificates) };
  }) as any;
  appGlobal.searchOnlyAddressbooks.clear();
  return { account, server, errors };
}

test("EWS: The certificate in `userCertificate`, from the XML that Exchange sends", async () => {
  let { account, server } = newAccount("cathy@example.com",
    `<MSExchangeCertificate><Base64Binary>${kCertificate}</Base64Binary></MSExchangeCertificate>`);
  appGlobal.searchOnlyAddressbooks.add(new EWSGAL(account));
  let recipient = new PersonUID("cathy@example.com", "Cathy Chen");
  await recipient.fetchEncryptionKeys();

  let request = server.requests[0].getElementsByTagName("m:ResolveNames")[0];
  expect(request.getAttribute("ContactDataShape")).toBe("AllProperties");
  expect(request.getAttribute("ReturnFullContactData")).toBe("true");
  expect(recipient.encryptionPublicKey).toBeInstanceOf(SMIMEPublicKey);
});

test("EWS: The certificate in `userSMIMECertificate`, from the XML that Exchange sends", async () => {
  let { account } = newAccount("ben@example.com",
    `<UserSMIMECertificate><Base64Binary>${kSMIMECertificate}</Base64Binary></UserSMIMECertificate>`);
  appGlobal.searchOnlyAddressbooks.add(new EWSGAL(account));
  let recipient = new PersonUID("ben@example.com", "Ben");
  await recipient.fetchEncryptionKeys();
  expect(recipient.encryptionPublicKey).toBeInstanceOf(SMIMEPublicKey);
});

test("EWS: Certificates from the GAL also after the startup failed, e.g. while the VPN was not yet up", async () => {
  let { account, server } = newAccount("cathy@example.com",
    `<MSExchangeCertificate><Base64Binary>${kCertificate}</Base64Binary></MSExchangeCertificate>`);
  server.online = false;
  // With NTLM or a password, the login itself makes no server call,
  // so the account counts as logged in, and nothing runs the startup again.
  await expect(account.syncOnStartup()).rejects.toThrow("Failed to fetch");
  server.online = true;

  let recipient = new PersonUID("cathy@example.com", "Cathy Chen");
  await recipient.fetchEncryptionKeys();
  expect(recipient.encryptionPublicKey).toBeInstanceOf(SMIMEPublicKey);
});

test("EWS: The GAL asks again after a lookup failed, e.g. while the VPN was down", async () => {
  let { account, server, errors } = newAccount("cathy@example.com",
    `<MSExchangeCertificate><Base64Binary>${kCertificate}</Base64Binary></MSExchangeCertificate>`);
  appGlobal.searchOnlyAddressbooks.add(new EWSGAL(account));
  server.online = false;
  let recipient = new PersonUID("cathy@example.com", "Cathy Chen");
  await recipient.fetchEncryptionKeys();
  expect(recipient.encryptionPublicKey).toBeFalsy();
  expect(errors.map(ex => ex.message)).toContain("Failed to fetch");
  server.online = true;

  await recipient.fetchEncryptionKeys();
  expect(recipient.encryptionPublicKey).toBeInstanceOf(SMIMEPublicKey);
});
