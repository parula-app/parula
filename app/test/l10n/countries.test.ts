import { countryNames, defaultCountry } from "../../l10n/countries";
import { expect, test } from "vitest";

test("Default country: from the top-level domain of the email address", () => {
  expect(defaultCountry("anna@example.de", "en-US")).toBe("DE");
  expect(defaultCountry("anna@example.co.uk", "de-DE")).toBe("GB");
});

test("Default country: from the app language, if the domain has no country", () => {
  expect(defaultCountry("anna@example.com", "fr-CA")).toBe("CA");
  expect(defaultCountry("anna@example.com", "de")).toBe("DE");
  expect(defaultCountry("", "de-AT")).toBe("AT");
  expect(defaultCountry(null, "ja")).toBe("JP");
  expect(defaultCountry("anna@example.com", "eo")).toBe("");
});

test("Country names: in the language, sorted by name", () => {
  let countries = countryNames("de");
  expect(countries).toContainEqual({ code: "DE", name: "Deutschland" });
  let names = countries.map(country => country.name);
  expect(names.indexOf("Ägypten")).toBeLessThan(names.indexOf("Albanien"));
  expect(names.indexOf("Albanien")).toBeLessThan(names.indexOf("Zypern"));
});
