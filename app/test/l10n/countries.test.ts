import { countryNames, countryCode } from "../../l10n/countries";
import { expect, test } from "vitest";

test("Country code: from a top-level domain", () => {
  expect(countryCode("de", "en-US")).toBe("DE");
  expect(countryCode("uk", "de-DE")).toBe("GB");
});

test("Country code: from the app language, if not a country", () => {
  expect(countryCode("com", "fr-CA")).toBe("CA");
  expect(countryCode("com", "de")).toBe("DE");
  expect(countryCode("", "de-AT")).toBe("AT");
  expect(countryCode(null, "ja")).toBe("JP");
  expect(countryCode("com", "en-US")).toBe("US");
  expect(countryCode("com", "es-419")).toBe("");
});

test("Country names: in the language, sorted by name", () => {
  let countries = countryNames("de");
  expect(countries).toContainEqual({ code: "DE", name: "Deutschland" });
  let names = countries.map(country => country.name);
  expect(names.indexOf("Ägypten")).toBeLessThan(names.indexOf("Albanien"));
  expect(names.indexOf("Albanien")).toBeLessThan(names.indexOf("Zypern"));
});
