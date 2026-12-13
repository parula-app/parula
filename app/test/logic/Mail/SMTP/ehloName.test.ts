// app first, to resolve the import cycle around Abstract/Account.ts
import { appGlobal } from "../../../../logic/app";
import { SMTPAccount } from "../../../../logic/Mail/SMTP/SMTPAccount";
import { AuthMethod } from "../../../../logic/Abstract/Account";
import { TLSSocketType } from "../../../../logic/Abstract/TCPAccount";
import nodemailer from "../../../../../desktop/backend/node_modules/nodemailer/lib/nodemailer.js";
import net from "node:net";
import os from "node:os";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

/** The EHLO lines that the server received */
let ehlos: string[] = [];
let server: net.Server;

beforeAll(async () => {
  server = net.createServer(socket => {
    socket.write("220 smtp.example.com ESMTP\r\n");
    socket.on("data", data => {
      for (let line of data.toString().split("\r\n").filter(line => line)) {
        if (line.startsWith("EHLO ")) {
          ehlos.push(line);
          socket.write("250 smtp.example.com\r\n");
        } else if (line == "QUIT") {
          socket.end("221 Bye\r\n");
        } else {
          socket.write("502 Not implemented\r\n");
        }
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  appGlobal.remoteApp = {
    // <copied from="desktop/backend/backend.ts">
    async verifyServerNodemailer(transport) {
      let transporter = nodemailer.createTransport(transport);
      await transporter.verify();
    },
    // </copied>
  };
});

beforeEach(() => {
  ehlos = [];
});

afterAll(() => {
  server.close();
  vi.restoreAllMocks();
});

test("SMTP sends the domain of the email address instead of the name of the computer", async () => {
  vi.spyOn(os, "hostname").mockReturnValue("bens-laptop.example.com");
  let smtp = newSMTPAccount();
  smtp.emailAddress = "fred@example.net";

  await smtp.verifyLogin();

  expect(ehlos.length).toBeGreaterThan(0);
  for (let ehlo of ehlos) {
    expect(ehlo).toContain("example.net");
    expect(ehlo).not.toContain("bens-laptop");
  }
});

test("SMTP without email address does not send the name of the computer either", async () => {
  vi.spyOn(os, "hostname").mockReturnValue("bens-laptop.example.com");
  let smtp = newSMTPAccount();

  await smtp.verifyLogin();

  expect(ehlos.length).toBeGreaterThan(0);
  for (let ehlo of ehlos) {
    expect(ehlo).not.toContain("bens-laptop");
  }
});

function newSMTPAccount(): SMTPAccount {
  let smtp = new SMTPAccount();
  smtp.hostname = "127.0.0.1";
  smtp.port = (server.address() as net.AddressInfo).port;
  smtp.tls = TLSSocketType.Plain;
  smtp.authMethod = AuthMethod.None;
  return smtp;
}
