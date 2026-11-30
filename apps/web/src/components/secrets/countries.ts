// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Codes of ISO 3166-1 that name no country: the ones left for users to
 * assign (AA, QM to QZ, XA to XZ, ZZ) and the ones reserved for something
 * else (EU, EZ, UN and UK, which is GB's).
 */
const notCountry = (code: string): boolean =>
  code === "AA" ||
  code === "ZZ" ||
  (code[0] === "Q" && code >= "QM") ||
  code[0] === "X" ||
  code === "EU" ||
  code === "EZ" ||
  code === "UN" ||
  code === "UK";

/**
 * The countries an address can be in, by their region codes, as the browser
 * names them: every two-letter code it has a name for, but the ones that
 * name no country. The same in every language, since the codes are.
 */
export const countryCodes = (): ReadonlyArray<string> => {
  const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  const codes: Array<string> = [];
  for (let first = 65; first <= 90; first += 1) {
    for (let second = 65; second <= 90; second += 1) {
      const code = String.fromCharCode(first, second);
      if (!notCountry(code) && names.of(code) !== undefined) codes.push(code);
    }
  }
  return codes;
};
