// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserTabRef } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";

// The print preview of the desktop app's browser: how a page prints, and
// what the preview shows of it. Apart from the browser's own commands, on
// channels of their own, so only the preview, which a window loads the first
// time it prints, carries these schemas.

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
const Pixels = Schema.Finite.check(Schema.isBetween({ minimum: -100_000, maximum: 100_000 }));

/** The paper a page is printed on, as the print preview offers it. */
export const PrintPaper = Schema.Literals(["letter", "legal", "tabloid", "a3", "a4", "a5"]);
export type PrintPaper = typeof PrintPaper.Type;

/** A margin the person sets, in points (1/72 of an inch). */
const MarginPoints = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1000 }));

/**
 * The page's margins: the browser's default, none, the least the printer
 * can print within, or the person's own.
 */
export const PrintMargins = Schema.Union([
  Schema.TaggedStruct("default", {}),
  Schema.TaggedStruct("none", {}),
  Schema.TaggedStruct("minimum", {}),
  Schema.TaggedStruct("custom", {
    top: MarginPoints,
    right: MarginPoints,
    bottom: MarginPoints,
    left: MarginPoints,
  }),
]);
export type PrintMargins = typeof PrintMargins.Type;

/** The pages printed: all, the odd or the even ones, or the ranges typed, as `1-5, 8, 11-13`. */
export const PrintPages = Schema.Union([
  Schema.TaggedStruct("all", {}),
  Schema.TaggedStruct("odd", {}),
  Schema.TaggedStruct("even", {}),
  Schema.TaggedStruct("custom", { ranges: Text(256) }),
]);
export type PrintPages = typeof PrintPages.Type;

/** Where a page is printed: to a PDF the person saves, or to a printer, by its system name. */
export const PrintDestination = Schema.Union([
  Schema.TaggedStruct("pdf", {}),
  Schema.TaggedStruct("printer", { name: Text(512) }),
]);
export type PrintDestination = typeof PrintDestination.Type;

/** The fewest and most percent the page's scale takes. */
export const PRINT_SCALE = { minimum: 10, maximum: 200 } as const;
/** The most copies a printer is asked for. */
export const MAX_PRINT_COPIES = 999;

/**
 * How the person prints a page, as the print preview sets it. A printer
 * alone takes `color`, `copies` and `collate`; a PDF is in color, once.
 */
export const PrintSettings = Schema.Struct({
  destination: PrintDestination,
  pages: PrintPages,
  landscape: Schema.Boolean,
  paper: PrintPaper,
  margins: PrintMargins,
  /** In percent of the page's own size. */
  scale: Schema.Int.check(Schema.isBetween(PRINT_SCALE)),
  /** The date, the title, the address and the page numbers, at the top and bottom of each page. */
  headerFooter: Schema.Boolean,
  /** The page's background colors and images. */
  background: Schema.Boolean,
  color: Schema.Boolean,
  copies: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_PRINT_COPIES })),
  collate: Schema.Boolean,
});
export type PrintSettings = typeof PrintSettings.Type;

/** A printer the system offers: its name, which printing asks for, and the one it shows. */
export const BrowserPrinter = Schema.Struct({ name: Text(512), displayName: Text(512) });
export type BrowserPrinter = typeof BrowserPrinter.Type;

/**
 * `tab`'s page as `settings` print it: shown in the print preview, or
 * printed, to the printer they name or to a PDF saved where the person picks.
 */
export const PrintRequest = Schema.Struct({ tab: BrowserTabRef, settings: PrintSettings });
export type PrintRequest = typeof PrintRequest.Type;

const PageCount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100_000 }));

/**
 * What the preview shows: the pages that print, of the document's `total`;
 * or the ranges typed are not pages of it; or the pages asked for are none,
 * as the even pages of one; or the page could not be printed.
 */
export const PrintPreviewResult = Schema.Union([
  Schema.TaggedStruct("shown", { pages: PageCount, total: PageCount }),
  Schema.TaggedStruct("badRange", { total: PageCount }),
  Schema.TaggedStruct("noPages", { total: PageCount }),
  Schema.TaggedStruct("failed", {}),
]);
export type PrintPreviewResult = typeof PrintPreviewResult.Type;

/**
 * Where the window's page wants the print preview's pages drawn, in its CSS
 * pixels, and of which tab; `null` once the preview is closed.
 */
export const PrintPreviewPlace = Schema.NullOr(
  Schema.Struct({
    tab: BrowserTabRef,
    bounds: Schema.Struct({ x: Pixels, y: Pixels, width: Pixels, height: Pixels }),
  }),
);
export type PrintPreviewPlace = typeof PrintPreviewPlace.Type;
