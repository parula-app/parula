import { getUILocale } from "./l10n";

/** ISO 3166-1 alpha-2 codes of all countries and regions */
const kCountryCodes = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ " +
  "BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ " +
  "DE DJ DK DM DO DZ " +
  "EC EE EG EH ER ES ET " +
  "FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY " +
  "HK HM HN HR HT HU " +
  "ID IE IL IM IN IO IQ IR IS IT " +
  "JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ " +
  "LA LB LC LI LK LR LS LT LU LV LY " +
  "MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ " +
  "NA NC NE NF NG NI NL NO NP NR NU NZ " +
  "OM " +
  "PA PE PF PG PH PK PL PM PN PR PS PT PW PY " +
  "QA " +
  "RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ " +
  "TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ " +
  "UA UG UM US UY UZ " +
  "VA VC VE VG VI VN VU " +
  "WF WS " +
  "YE YT " +
  "ZA ZM ZW"
).split(" ");

/** All countries, sorted by their name in `locale` */
export function countryNames(locale = getUILocale()): { code: string, name: string }[] {
  let displayNames = new Intl.DisplayNames([locale], { type: "region" });
  let collator = new Intl.Collator(locale);
  return kCountryCodes
    .map(code => ({ code, name: displayNames.of(code) }))
    .sort((a, b) => collator.compare(a.name, b.name));
}

/** The ISO code of `country`, e.g. "DE" for "de" and "GB" for "uk",
 * e.g. the TLD of the email address,
 * otherwise the country of `locale`, e.g. "DE" for "de" */
export function countryCode(country: string, locale = getUILocale()): string {
  country = country?.toUpperCase();
  if (country && country.length == 2 && kCountryCodes.includes(country)) {
    return country;
  }
  if (country == "UK") {
    return "GB";
  }
  let region = new Intl.Locale(locale).maximize().region; // e.g. "US" for "en-US"
  return kCountryCodes.includes(region) ? region : ""; // not "419" for es-419
}
