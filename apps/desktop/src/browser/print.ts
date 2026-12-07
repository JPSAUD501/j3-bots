// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PrintPages, PrintPaper, PrintSettings } from "@j3-bots/desktop-bridge/print";
import type { PrintToPDFOptions, WebContentsPrintOptions } from "electron";

// Printing a page as the print preview sets it: the options Chromium takes
// for a PDF (`printToPDF`) and for a printer (`print`), the pages picked, and
// how many pages a PDF Chromium made holds.

/** The paper's name as Electron takes it, for a PDF and for a printer alike. */
const PAPER: Readonly<Record<PrintPaper, "Letter" | "Legal" | "Tabloid" | "A3" | "A4" | "A5">> = {
  letter: "Letter",
  legal: "Legal",
  tabloid: "Tabloid",
  a3: "A3",
  a4: "A4",
  a5: "A5",
};

/** A run of pages, both ends counted, from 1. */
export interface PageRun {
  readonly from: number;
  readonly to: number;
}

/**
 * The pages of a document of `total` pages that `pages` asks for: all of
 * them, some of them in order, each once; or ranges that are not pages of
 * it, as `0`, `3-1` or a page past its end; or none, as the even pages of
 * one page.
 */
export type PageSelection =
  | { readonly _tag: "all" }
  | { readonly _tag: "some"; readonly runs: ReadonlyArray<PageRun> }
  | { readonly _tag: "badRange" }
  | { readonly _tag: "noPages" };

/** `runs` sorted, with those that touch or overlap joined. */
const joined = (runs: ReadonlyArray<PageRun>): ReadonlyArray<PageRun> => {
  const sorted = [...runs].sort((a, b) => a.from - b.from);
  const out: Array<PageRun> = [];
  for (const run of sorted) {
    const last = out.at(-1);
    if (last !== undefined && run.from <= last.to + 1) {
      out[out.length - 1] = { from: last.from, to: Math.max(last.to, run.to) };
    } else out.push(run);
  }
  return out;
};

const RUN = /^(\d+)(?:\s*-\s*(\d*))?$/;

/**
 * Reads ranges typed as Chrome's print preview takes them: pages and runs
 * between commas, as `1-5, 8, 11-13`, a run open at its end (`11-`) going
 * to the last page.
 */
const typedRuns = (typed: string, total: number): ReadonlyArray<PageRun> | null => {
  const parts = typed.split(",").map((part) => part.trim());
  if (parts.every((part) => part === "")) return null;
  const runs: Array<PageRun> = [];
  for (const part of parts) {
    if (part === "") continue;
    const match = RUN.exec(part);
    if (match === null) return null;
    const from = Number(match[1]);
    const end = match[2];
    const to = end === undefined ? from : end === "" ? total : Number(end);
    if (from < 1 || to < from || to > total) return null;
    runs.push({ from, to });
  }
  return runs;
};

export const pageSelectionOf = (pages: PrintPages, total: number): PageSelection => {
  switch (pages._tag) {
    case "all":
      return total === 0 ? { _tag: "noPages" } : { _tag: "all" };
    case "odd":
    case "even": {
      const runs: Array<PageRun> = [];
      for (let page = pages._tag === "odd" ? 1 : 2; page <= total; page += 2) {
        runs.push({ from: page, to: page });
      }
      return runs.length === 0 ? { _tag: "noPages" } : { _tag: "some", runs };
    }
    case "custom": {
      const runs = typedRuns(pages.ranges, total);
      if (runs === null) return { _tag: "badRange" };
      const pick = joined(runs);
      // Every page, typed as ranges, is all of it.
      const first = pick[0];
      return pick.length === 1 && first !== undefined && first.from === 1 && first.to === total
        ? { _tag: "all" }
        : { _tag: "some", runs: pick };
    }
  }
};

/** How many pages `selection` prints of `total`. */
export const pagesIn = (selection: PageSelection, total: number): number => {
  switch (selection._tag) {
    case "all":
      return total;
    case "some":
      return selection.runs.reduce((sum, run) => sum + run.to - run.from + 1, 0);
    case "badRange":
    case "noPages":
      return 0;
  }
};

/** `runs` as `printToPDF` takes them: `1-5, 8`. */
const rangesText = (runs: ReadonlyArray<PageRun>): string =>
  runs.map((run) => (run.from === run.to ? `${run.from}` : `${run.from}-${run.to}`)).join(", ");

/** Points, of 72 an inch, in inches. */
const inches = (points: number) => points / 72;

/**
 * The options that make `settings`' PDF of the page, of the runs given or
 * all of it. Headers and footers are Chromium's own (no template), which
 * are the date, the title, the address and the page numbers, as Chrome's.
 */
export const pdfOptionsOf = (
  settings: PrintSettings,
  runs: ReadonlyArray<PageRun> | null,
): PrintToPDFOptions => {
  const { margins } = settings;
  return {
    landscape: settings.landscape,
    pageSize: PAPER[settings.paper],
    scale: settings.scale / 100,
    printBackground: settings.background,
    displayHeaderFooter: settings.headerFooter,
    ...(runs === null ? {} : { pageRanges: rangesText(runs) }),
    // A PDF can be drawn to its paper's edge: its least margins are none.
    ...(margins._tag === "none" || margins._tag === "minimum"
      ? { margins: { top: 0, right: 0, bottom: 0, left: 0 } }
      : margins._tag === "custom"
        ? {
            margins: {
              top: inches(margins.top),
              right: inches(margins.right),
              bottom: inches(margins.bottom),
              left: inches(margins.left),
            },
          }
        : {}),
  };
};

/**
 * The options that print `settings` to its printer without a dialog: the
 * runs given (from 0, as Electron counts them), or all of it. Headers and
 * footers are Chromium's own, with the page's title and address, which
 * Electron gives it as its header and footer (**Read** in Electron 44.10.1,
 * `WebContents::Print`). Custom margins go as whole points, which Chromium
 * reads them as.
 */
export const printOptionsOf = (
  settings: PrintSettings,
  runs: ReadonlyArray<PageRun> | null,
  page: { readonly title: string; readonly url: string },
): WebContentsPrintOptions => {
  const { margins, destination } = settings;
  return {
    silent: true,
    ...(destination._tag === "printer" ? { deviceName: destination.name } : {}),
    landscape: settings.landscape,
    pageSize: PAPER[settings.paper],
    scaleFactor: settings.scale,
    printBackground: settings.background,
    color: settings.color,
    copies: settings.copies,
    collate: settings.collate,
    ...(settings.headerFooter ? { header: page.title, footer: page.url } : {}),
    ...(runs === null
      ? {}
      : { pageRanges: runs.map((run) => ({ from: run.from - 1, to: run.to - 1 })) }),
    margins:
      margins._tag === "custom"
        ? {
            marginType: "custom",
            top: Math.round(margins.top),
            right: Math.round(margins.right),
            bottom: Math.round(margins.bottom),
            left: Math.round(margins.left),
          }
        : {
            marginType:
              margins._tag === "minimum"
                ? "printableArea"
                : margins._tag === "none"
                  ? "none"
                  : "default",
          },
  };
};

// ---------------------------------------------------------------------------
// How many pages a PDF Chromium made holds.
//
// Chromium writes its PDFs with Skia, as PDF 1.4 with a cross-reference
// table: no object streams. The count is read the way a reader finds it,
// from the end: the last `startxref` points to the table, whose trailer names
// the catalog, which names the page tree, whose `/Count` is every page. The
// page's own text reaches the file only in strings (its title, its language)
// and in compressed streams, so a page cannot write a count of its own where
// this reads one: each object is read at the offset the table gives, past
// any string in it.

const latin1 = (bytes: Uint8Array, from: number, to: number) =>
  Buffer.from(bytes.buffer, bytes.byteOffset + from, Math.max(0, to - from)).toString("latin1");

/** `text` with its PDF strings taken out: `(…)`, nested and escaped, and `<hex>`, not `<<`. */
const withoutStrings = (text: string): string => {
  let out = "";
  let at = 0;
  while (at < text.length) {
    const char = text[at];
    if (char === "(") {
      let depth = 1;
      at += 1;
      while (at < text.length && depth > 0) {
        const inside = text[at];
        if (inside === "\\") at += 2;
        else {
          if (inside === "(") depth += 1;
          else if (inside === ")") depth -= 1;
          at += 1;
        }
      }
      out += " ";
    } else if (char === "<" && text[at + 1] !== "<") {
      const end = text.indexOf(">", at);
      if (end === -1) return out;
      at = end + 1;
      out += " ";
    } else if (char === "<" || char === ">") {
      // A dictionary's `<<` or `>>`, kept whole.
      out += text.slice(at, at + 2);
      at += 2;
    } else {
      out += char;
      at += 1;
    }
  }
  return out;
};

/** The object `number` at `offset` in `pdf`, past its strings, up to its `endobj`. */
const objectAt = (pdf: Uint8Array, offset: number, number: number): string | null => {
  const end = Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength).indexOf("endobj", offset);
  if (end === -1) return null;
  const text = latin1(pdf, offset, end);
  const head = /^(\d+)\s+(\d+)\s+obj\b/.exec(text);
  if (head === null || Number(head[1]) !== number) return null;
  return withoutStrings(text.slice(head[0].length));
};

/** The object a dictionary's `key` refers to (`/Key 12 0 R`), in `text` without strings. */
const refTo = (text: string, key: string): number | null => {
  const match = new RegExp(`/${key}\\s+(\\d+)\\s+\\d+\\s+R\\b`).exec(text);
  return match === null ? null : Number(match[1]);
};

/** The offsets of the objects a classic cross-reference table at `offset` lists, and its trailer. */
const tableAt = (
  pdf: Uint8Array,
  offset: number,
): { readonly offsets: ReadonlyMap<number, number>; readonly trailer: string } | null => {
  const text = latin1(pdf, offset, pdf.length);
  if (!text.startsWith("xref")) return null;
  const lines = text.split(/\r\n|\r|\n/);
  const offsets = new Map<number, number>();
  let line = 1;
  for (;;) {
    const section = /^(\d+)\s+(\d+)\s*$/.exec(lines[line] ?? "");
    if (section === null) break;
    const first = Number(section[1]);
    const count = Number(section[2]);
    for (let index = 0; index < count; index += 1) {
      const entry = /^(\d{10})\s+(\d{5})\s+([nf])/.exec(lines[line + 1 + index] ?? "");
      if (entry === null) return null;
      if (entry[3] === "n") offsets.set(first + index, Number(entry[1]));
    }
    line += 1 + count;
  }
  const rest = lines.slice(line).join("\n");
  if (!rest.startsWith("trailer")) return null;
  const end = rest.indexOf("startxref");
  return { offsets, trailer: withoutStrings(rest.slice(0, end === -1 ? undefined : end)) };
};

/** How many pages `pdf`, a PDF Chromium made, holds; `null` for one it cannot read so. */
export const pageCountOf = (pdf: Uint8Array): number | null => {
  const tail = latin1(pdf, Math.max(0, pdf.length - 1024), pdf.length);
  const at = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail);
  if (at === null) return null;
  const table = tableAt(pdf, Number(at[1]));
  if (table === null) return null;
  const root = refTo(table.trailer, "Root");
  const rootAt = root === null ? undefined : table.offsets.get(root);
  if (root === null || rootAt === undefined) return null;
  const catalog = objectAt(pdf, rootAt, root);
  const pages = catalog === null ? null : refTo(catalog, "Pages");
  const pagesAt = pages === null ? undefined : table.offsets.get(pages);
  if (pages === null || pagesAt === undefined) return null;
  const tree = objectAt(pdf, pagesAt, pages);
  const count = tree === null ? undefined : /\/Count\s+(\d+)/.exec(tree)?.[1];
  return count === undefined ? null : Number(count);
};
