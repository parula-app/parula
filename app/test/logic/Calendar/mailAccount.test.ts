// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { EWSCalendar } from "../../../logic/Calendar/EWS/EWSCalendar";
import { EWSAccount } from "../../../logic/Mail/EWS/EWSAccount";
import { identityForCalendar } from "../../../logic/Calendar/Invitation/OutgoingInvitation";
import { afterEach, expect, test } from "vitest";

function newAccount(emailAddress: string, mainAccount?: EWSAccount): EWSAccount {
  let account = new EWSAccount();
  if (mainAccount) {
    account.initFromMainAccount(mainAccount);
  }
  account.username = account.emailAddress = emailAddress;
  let identity = account.newIdentity();
  identity.emailAddress = emailAddress;
  account.identities.add(identity);
  appGlobal.emailAccounts.add(account);
  return account;
}

/** As `EWSAccount.createCalendarAccount()` and `addSharedCalendar()` make them: always a dependent account of our main account */
function newCalendar(account: EWSAccount, mailbox: string): EWSCalendar {
  let calendar = new EWSCalendar();
  calendar.initFromMainAccount(account);
  calendar.username = mailbox;
  return calendar;
}

afterEach(() => {
  appGlobal.emailAccounts.clear();
});

test("The calendar of a shared mailbox belongs to the mail account of that mailbox", () => {
  let account = newAccount("user@example.com");
  let sharedMailbox = newAccount("shared@example.com", account);
  let calendar = newCalendar(account, "shared@example.com");

  expect(calendar.mailAccount).toBe(sharedMailbox);
  expect(calendar.identitiesAvailable).toBe(sharedMailbox.identities);
  expect(identityForCalendar(calendar).emailAddress).toBe("shared@example.com");
});

test("Our own calendar belongs to our main account", () => {
  let account = newAccount("user@example.com");
  newAccount("shared@example.com", account);
  let calendar = newCalendar(account, "user@example.com");

  expect(calendar.mailAccount).toBe(account);
  expect(identityForCalendar(calendar).emailAddress).toBe("user@example.com");
});

test("A colleague's calendar, whose mailbox we don't have as mail account, has no mail account, and we invite as ourselves", () => {
  let account = newAccount("user@example.com");
  let calendar = newCalendar(account, "colleague@example.com");

  expect(calendar.mailAccount).toBeNull();
  expect(calendar.identitiesAvailable).toBe(account.identities);
  expect(identityForCalendar(calendar).emailAddress).toBe("user@example.com");
});
