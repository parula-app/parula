import { expect, test } from "vitest";
import { appGlobal } from "../../../logic/app.ts"; // defeats circular import
import { ContactEntry, Person } from "../../../logic/Abstract/Person";
import { StreetAddress } from "../../../logic/Contacts/StreetAddress";

test("A new contact is empty until the user enters something", () => {
  let person = new Person();
  person.name = "";
  // The user clicked on the + of Mail, Street address and Notes, without typing
  person.emailAddresses.add(new ContactEntry("", "work"));
  person.streetAddresses.add(new ContactEntry(new StreetAddress().toString(), "work"));
  person.notes = " ";
  expect(person.isEmpty).toBe(true);

  person.emailAddresses.first.value = "joe@example.org";
  expect(person.isEmpty).toBe(false);
});

test("A contact with only a company is not empty", () => {
  let person = new Person();
  person.company = "Example";
  expect(person.isEmpty).toBe(false);
});
