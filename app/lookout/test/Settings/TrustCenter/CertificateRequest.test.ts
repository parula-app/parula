// @vitest-environment happy-dom
import { CertificateRequest } from "../../../Settings/TrustCenter/CertificateRequest";
import { expect, test } from "vitest";

test("Certificate request: subject from the identity, empty fields left out", () => {
  let request = CertificateRequest.forIdentity({ realname: "Anna Smith", emailAddress: "anna@example.com" } as any);
  request.organization = " ACME ";
  request.country = "DE";
  expect(request.subject).toEqual({ E: "anna@example.com", CN: "Anna Smith", O: "ACME", C: "DE" });
  expect(() => request.validate()).not.toThrow();
});

test("Certificate request: name required", () => {
  let request = CertificateRequest.forIdentity({ realname: "", emailAddress: "anna@example.com" } as any);
  expect(() => request.validate()).toThrow();
  request.name = "Anna";
  expect(() => request.validate()).not.toThrow();
});
