// @vitest-environment happy-dom
// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../logic/app";
import { newTestEMail, setUpAccount } from "./TestMailAccount";
import { CreateMIME } from "../../../logic/Mail/SMTP/CreateMIME";
import { gLicense } from "../../../logic/util/License";
import PostalMIME from "postal-mime";
import { beforeAll, expect, test } from "vitest";

/* Licensed, so that `send()` adds no Parula footer: that HTML hides the bug. */
beforeAll(() => gLicense.license = { valid: true });

test("A plaintext-only mail keeps its body, e.g. a quick reply from a notification", async () => {
  let account = setUpAccount();
  let mail = newTestEMail(account);
  mail.html = null;
  mail.text = "Sounds good, see you there";

  let sent = mail.compose.send();
  await account.atServer;
  account.serverAccepts();
  await sent;

  expect(mail.text).toBe("Sounds good, see you there");
  let nmMail = await CreateMIME.getNMMail(mail);
  expect((nmMail.text as { raw: string }).raw).toContain("\r\n\r\nSounds good, see you there");
});

test("The plaintext part is 7bit only for ASCII with lines of at most 998 bytes, otherwise base64", async () => {
  let account = setUpAccount();
  let encoding = async (text: string) => {
    let mail = newTestEMail(account);
    mail.text = text;
    let raw = ((await CreateMIME.getNMMail(mail)).text as { raw: string }).raw;
    return raw.match(/Content-Transfer-Encoding: (\S+)/)?.[1];
  };
  expect(await encoding("Sounds good\n" + "x".repeat(998))).toBe("7bit");
  expect(await encoding("Grüße")).toBe("base64");
  expect(await encoding("x".repeat(999))).toBe("base64");
});

test("The plaintext part is format=flowed, and a mail app reads the original lines back, also of a mail from elsewhere", async () => {
  let account = setUpAccount();
  let long = "This sentence is long enough that a plaintext email has to wrap it, because format=flowed wants at most 78 characters per line.";
  let readBack = async (text: string) => {
    let mail = newTestEMail(account);
    mail.text = text;
    let raw = ((await CreateMIME.getNMMail(mail)).text as { raw: string }).raw;
    expect(raw).toContain("format=flowed");
    return (await PostalMIME.parse(raw)).text.trimEnd(); // It adds a line end
  };
  expect(await readBack(`${long}\n\nFrom here on\n indented`)).toBe(`${long}\n\nFrom here on\n indented`);
  // E.g. a received mail without MIME source, copied to another account
  expect(await readBack("Hello \r\nall \r\n\r\nBye")).toBe("Hello\nall\n\nBye");
});

test("A paragraph that starts with `>` is no quote in the plaintext part, and a mail app reads it back as written", async () => {
  let account = setUpAccount();
  let mail = newTestEMail(account);
  mail.html = "<p>&gt; Not a quote</p><blockquote><p>A quote</p></blockquote>";
  let raw = ((await CreateMIME.getNMMail(mail)).text as { raw: string }).raw;
  expect(raw).toContain("\r\n > Not a quote\r\n");
  expect(raw).toContain("\r\n> A quote");
  expect((await PostalMIME.parse(raw)).text.split(/\r?\n/)).toContain("> Not a quote");
});
