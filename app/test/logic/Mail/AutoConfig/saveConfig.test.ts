import { appGlobal } from "../../../../logic/app";
import { MailAccount } from "../../../../logic/Mail/MailAccount";
import { saveAndInitConfig, saveConfig } from "../../../../logic/Mail/AutoConfig/saveConfig";
import { GoogleDriveAccount } from "../../../../logic/Files/Google/GoogleDriveAccount";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import { Person } from "../../../../logic/Abstract/Person";
import { gLicense } from "../../../../logic/util/License";
import { expect, test, vi } from "vitest";
vi.mock("../../../../logic/util/LicenseClient", async () => {
  let { gLicense } = await import("../../../../logic/util/License");
  return { ensureLicensed: async () => {}, isLicensed: async () => !!gLicense.license?.valid, licenseObservers: [] };
});

/** A username instead of the email address, as seen in the error log (PARULA-146).
 * The account saved fine and then failed to load on the next start. */
test("Setup refuses a username as email address", async () => {
  let config = new MailAccount();
  let accountsBefore = appGlobal.emailAccounts.length;

  await expect(saveConfig(config, "somebody", "pw")).rejects.toThrow();

  expect(config.emailAddress).toBeFalsy();
  expect(appGlobal.emailAccounts.length).toBe(accountsBefore);
});

test("Setup refuses an empty email address", async () => {
  let config = new MailAccount();

  await expect(saveConfig(config, "", "pw")).rejects.toThrow();
});

test("Setup of a Gmail account adds Google Drive, only with a license, with the login of the mail account", async () => {
  appGlobal.me ??= new Person();
  vi.spyOn(GoogleDriveAccount.prototype, "save").mockResolvedValue();
  for (let [hostname, authMethod, license, wantDrive] of [
    ["imap.gmail.com", AuthMethod.OAuth2, { valid: true }, true],
    ["imap.gmail.com", AuthMethod.OAuth2, null, false], // e.g. Open-Source builds
    ["imap.gmail.com", AuthMethod.OAuth2, { valid: false }, false],
    ["imap.gmail.com", AuthMethod.Password, { valid: true }, false], // Drive needs OAuth2
    ["imap.example.com", AuthMethod.OAuth2, { valid: true }, false],
  ] as const) {
    gLicense.license = license;
    let config = new MailAccount();
    config.hostname = hostname;
    config.authMethod = authMethod;
    await saveAndInitConfig(config, "alice@" + hostname.substring(5), "pw");
    let drives = appGlobal.fileSharingAccounts.contents.filter(account => account.mainAccount == config);
    expect(drives.length).toBe(wantDrive ? 1 : 0);
    if (wantDrive) {
      expect(drives[0]).toBeInstanceOf(GoogleDriveAccount);
      expect(drives[0].oAuth2).toBeNull();
      expect(drives[0].username).toBe(config.username);
    }
    appGlobal.emailAccounts.remove(config);
  }
  gLicense.license = null;
});
