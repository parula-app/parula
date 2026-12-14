// @vitest-environment happy-dom
import { appGlobal } from "../../../../logic/app"; // defeats circular import
import { readConfigFromXML } from "../../../../logic/Mail/AutoConfig/readConfig";
import { saveChildService } from "../../../../logic/Mail/AutoConfig/saveConfig";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import type { MailAccount } from "../../../../logic/Mail/MailAccount";
import { IMAPAccount } from "../../../../logic/Mail/IMAP/IMAPAccount";
import { Calendar } from "../../../../logic/Calendar/Calendar";
import { CalDAVCalendar } from "../../../../logic/Calendar/CalDAV/CalDAVCalendar";
import { CardDAVAddressbook } from "../../../../logic/Contacts/CardDAV/CardDAVAddressbook";
import { WebDAVAccount } from "../../../../logic/Files/WebDAV/WebDAVAccount";
import { SQLAccount, AccountType } from "../../../../logic/Mail/SQL/Account/SQLAccount";
import { InProcessSQLiteDatabase } from "../../util/inProcessSQLite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

beforeAll(() => {
  let tempDir = mkdtempSync(path.join(tmpdir(), "autoconfig-child-services-test-"));
  appGlobal.remoteApp = {
    getSQLiteDatabase: (filename: string) =>
      new InProcessSQLiteDatabase(path.join(tempDir, filename)),
    createIMAPFlowConnection: () => null,
    kyCreate: () => null,
  } as any;
});

afterEach(() => {
  vi.restoreAllMocks();
});

const kConfigXML = `<?xml version="1.0"?>
<clientConfig version="1.1">
  <emailProvider id="example.com">
    <domain>example.com</domain>
    <displayName>Example Mail</displayName>
    <incomingServer type="jmap">
      <url>https://jmap.example.com/session</url>
      <authentication>OAuth2</authentication>
      <username>%EMAILADDRESS%</username>
    </incomingServer>
    <incomingServer type="ews">
      <url>https://mail.example.com/EWS/Exchange.asmx</url>
      <authentication>OAuth2</authentication>
      <username>%EMAILADDRESS%</username>
    </incomingServer>
    <incomingServer type="imap">
      <hostname>imap.example.com</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>OAuth2</authentication>
    </incomingServer>
    <outgoingServer type="smtp">
      <hostname>smtp.example.com</hostname>
      <port>465</port>
      <socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>OAuth2</authentication>
    </outgoingServer>
  </emailProvider>
  <calendar type="caldav">
    <url>https://dav.example.com/</url>
    <authentication>OAuth2</authentication>
    <username>%EMAILADDRESS%</username>
  </calendar>
  <addressbook type="carddav">
    <url>https://dav.example.com/</url>
    <authentication system="http">Basic</authentication>
    <username>%EMAILADDRESS%</username>
  </addressbook>
  <fileShare type="webdav">
    <url>https://files.example.com/dav/</url>
    <authentication>OAuth2</authentication>
    <username>%EMAILADDRESS%</username>
  </fileShare>
  <oAuth2>
    <authURL>https://login.example.com/auth</authURL>
    <tokenURL>https://login.example.com/token</tokenURL>
    <scope>IMAP SMTP CalDAV CardDAV WebDAV offline_access</scope>
  </oAuth2>
</clientConfig>`;

/** The IMAP config, after the user logged in with OAuth2 */
function imapConfig(): MailAccount {
  let configs = readConfigFromXML(kConfigXML, "example.com", "ispdb");
  let imap = configs.find(config => config.protocol == "imap");
  imap.username = "fred@example.com";
  imap.password = "mail password";
  imap.oAuth2 = { isLoggedIn: true, accessToken: "token 1" } as any;
  vi.spyOn(imap, "login").mockResolvedValue(undefined); // no IMAP server here
  return imap;
}

test("Calendar and address book come with IMAP, files also with Exchange, but not with JMAP, which has its own", () => {
  let configs = readConfigFromXML(kConfigXML, "example.com", "ispdb");
  let jmap = configs.find(config => config.protocol == "jmap");
  let ews = configs.find(config => config.protocol == "ews");
  let imap = configs.find(config => config.protocol == "imap");

  expect(jmap.setup?.calendar).toBeFalsy();
  expect(jmap.setup?.fileShare).toBeFalsy();
  expect(ews.setup.calendar).toBeFalsy();
  expect(ews.setup.fileShare).toBeInstanceOf(WebDAVAccount);
  expect(imap.setup.calendar).toBeInstanceOf(CalDAVCalendar);
  expect(imap.setup.calendar.url).toBe("https://dav.example.com/");
  expect(imap.setup.calendar.authMethod).toBe(AuthMethod.OAuth2);
  expect(imap.setup.addressbook).toBeInstanceOf(CardDAVAddressbook);
  expect(imap.setup.addressbook.authMethod).toBe(AuthMethod.Password);
  expect(imap.setup.fileShare).toBeInstanceOf(WebDAVAccount);
  expect(imap.setup.fileShare.url).toBe("https://files.example.com/dav/");
});

test("All calendars on the CalDAV server become calendars of the mail account, with its OAuth2 login", async () => {
  let imap = imapConfig();
  let tokens: string[] = [];
  appGlobal.remoteApp.createTSDAVClient = async (options: any) => {
    tokens.push(options.credentials.accessToken);
    return {
      login: async () => undefined,
      fetchCalendars: async () => [
        { url: "https://dav.example.com/calendars/fred/home/", displayName: "Home" },
        { url: "https://dav.example.com/calendars/fred/work/", displayName: "Work" },
      ],
    };
  };

  await saveChildService(imap.setup.calendar, imap);

  expect(tokens.length).toBeGreaterThan(0);
  expect(tokens.every(token => token == "token 1")).toBe(true);
  let calendars = appGlobal.calendars.contents.filter(cal => cal.mainAccount == imap) as CalDAVCalendar[];
  expect(calendars.map(cal => cal.calendarURL).sort()).toEqual([
    "https://dav.example.com/calendars/fred/home/",
    "https://dav.example.com/calendars/fred/work/",
  ]);
  expect(calendars.every(cal => !cal.oAuth2 && cal.authMethod == AuthMethod.OAuth2)).toBe(true);
  expect(appGlobal.calendars.contains(imap.setup.calendar)).toBe(false);

  // For the next app start
  let saved = (await SQLAccount.readAll(AccountType.Calendar)).filter(row => row.mainAccountIDStr == imap.id);
  expect(saved.length).toBe(2);
  expect(saved.every(row => !JSON.parse(row.json).oAuth2 && !!JSON.parse(row.json).calendarURL)).toBe(true);
});

test("All address books on the CardDAV server become address books of the mail account, with its password", async () => {
  let imap = imapConfig();
  let passwords: string[] = [];
  appGlobal.remoteApp.createTSDAVClient = async (options: any) => {
    passwords.push(options.credentials.password);
    return {
      login: async () => undefined,
      fetchAddressBooks: async () => [
        { url: "https://dav.example.com/addressbooks/fred/contacts/", displayName: "Contacts" },
      ],
    };
  };

  await saveChildService(imap.setup.addressbook, imap);

  expect(passwords.every(password => password == "mail password")).toBe(true);
  let addressbooks = appGlobal.addressbooks.contents.filter(ab => ab.mainAccount == imap) as CardDAVAddressbook[];
  expect(addressbooks.map(ab => ab.addressbookURL)).toEqual(["https://dav.example.com/addressbooks/fred/contacts/"]);
});

test("Files log in with the OAuth2 login of the mail account, and again after it got a new access token", async () => {
  let imap = imapConfig();
  let tokens: string[] = [];
  appGlobal.remoteApp.createWebDAVClient = async (url: string, options: any) => {
    tokens.push(options.token.access_token);
    return {
      getDAVCompliance: async () => ({ compliance: ["1", "2"] }),
      getDirectoryContents: async () => [],
    };
  };

  await saveChildService(imap.setup.fileShare, imap);
  let files = appGlobal.fileSharingAccounts.find(acc => acc.mainAccount == imap) as WebDAVAccount;
  expect(files.oAuth2).toBeFalsy();
  await files.login(false);
  expect(tokens).toEqual(["token 1"]);

  imap.oAuth2.accessToken = "token 2";
  await files.login(false);
  expect(tokens).toEqual(["token 1", "token 2"]);
});

test("IMAP starts its calendars, even when the mail part failed", async () => {
  let imap = new IMAPAccount();
  vi.spyOn(imap, "getNamespaces").mockRejectedValue(new Error("Server unreachable"));
  let calendar = new Calendar();
  calendar.mainAccount = imap;
  appGlobal.calendars.add(calendar);
  let calendarStartup = vi.spyOn(calendar, "syncOnStartup").mockResolvedValue(undefined);

  await expect(imap.syncOnStartup()).rejects.toThrow("Server unreachable");

  expect(calendarStartup).toHaveBeenCalled();
});
