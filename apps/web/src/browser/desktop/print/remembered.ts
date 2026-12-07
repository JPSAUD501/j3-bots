// SPDX-License-Identifier: AGPL-3.0-or-later
import { type PrintPaper, PrintSettings } from "@j3-bots/desktop-bridge/print";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// How the person last printed, kept on this computer as Chrome keeps it: the
// destination and the layout carry over to the next page printed; which
// pages and how many copies do not.

const KEY = "j3:browser-print";
const Stored = Schema.fromJsonString(PrintSettings);
const decode = Schema.decodeUnknownOption(Stored);
const encode = Schema.encodeSync(Stored);

/**
 * The regions whose paper is Letter rather than A4, and whose lengths are
 * inches rather than millimetres, as the system's region says (ICU's
 * `ulocdata_getPaperSize` and `getMeasurementSystem`, which Chromium reads).
 */
const LETTER = new Set([
  "US",
  "CA",
  "PR",
  "BZ",
  "CL",
  "CO",
  "CR",
  "GT",
  "MX",
  "NI",
  "PA",
  "PH",
  "SV",
  "VE",
]);
const INCHES = new Set(["US", "LR", "MM"]);

const region = (): string | null => {
  try {
    return new Intl.Locale(navigator.language).maximize().region ?? null;
  } catch {
    return null;
  }
};

/** The paper a page prints on until the person picks one: the region's. */
const regionPaper = (): PrintPaper => (LETTER.has(region() ?? "") ? "letter" : "a4");

/** Whether margins are typed in inches here, else in millimetres. */
export const marginsInInches = (): boolean => INCHES.has(region() ?? "");

/** How a page prints the first time: as a PDF, all of it, upright, with the page's own margins. */
const firstSettings = (): PrintSettings => ({
  destination: { _tag: "pdf" },
  pages: { _tag: "all" },
  landscape: false,
  paper: regionPaper(),
  margins: { _tag: "default" },
  scale: 100,
  headerFooter: true,
  background: false,
  color: true,
  copies: 1,
  collate: true,
});

/** How the person printed last, for every page of it again, or the first settings. */
export const rememberedSettings = (): PrintSettings => {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(KEY);
  } catch {
    // Storage can be unavailable: the first settings, as for someone who never printed.
  }
  const last = stored === null ? Option.none() : decode(stored);
  return Option.match(last, {
    onNone: firstSettings,
    onSome: (settings) => ({ ...settings, pages: { _tag: "all" }, copies: 1 }),
  });
};

/** Keeps `settings` as how the person prints. */
export const rememberSettings = (settings: PrintSettings): void => {
  try {
    localStorage.setItem(KEY, encode(settings));
  } catch {
    // It is just not remembered: the next print starts from the first settings.
  }
};
