// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserMenuRow, TabGroupColor } from "@j3-bots/desktop-bridge";

// A menu the browser's window draws over a tab (`BrowserContextMenu`), as the
// main process holds it: each row with what picking it does.

/** A row of a drawn menu that opens no menu of its own. */
export type DrawnMenuLeaf =
  | {
      readonly _tag: "item";
      readonly label: string;
      readonly enabled: boolean;
      /** A row that is on or off: which it is now. */
      readonly checked?: boolean;
      /** The color of the tab group the row is, shown before its label. */
      readonly swatch?: TabGroupColor;
      readonly run: () => void;
    }
  | { readonly _tag: "note"; readonly label: string }
  | { readonly _tag: "separator" };

/** A row of a drawn menu: a leaf, or a submenu of leaves. */
export type DrawnMenuEntry =
  | DrawnMenuLeaf
  | {
      readonly _tag: "submenu";
      readonly label: string;
      readonly rows: ReadonlyArray<DrawnMenuLeaf>;
    };

/** The entries in the order the window counts its rows (`menuRowsInOrder`). */
export const entriesInOrder = (
  entries: ReadonlyArray<DrawnMenuEntry>,
): ReadonlyArray<DrawnMenuEntry> =>
  entries.flatMap((entry) => (entry._tag === "submenu" ? [entry, ...entry.rows] : [entry]));

/** A row a submenu holds: any but another submenu. */
type LeafRow = Extract<BrowserMenuRow, { readonly _tag: "submenu" }>["rows"][number];

const leafRow = (entry: DrawnMenuLeaf): LeafRow =>
  entry._tag !== "item"
    ? entry
    : {
        _tag: "item",
        label: entry.label,
        enabled: entry.enabled,
        ...(entry.checked === undefined ? {} : { checked: entry.checked }),
        ...(entry.swatch === undefined ? {} : { swatch: entry.swatch }),
      };

/** The rows the window draws for `entries`. */
export const rowsOf = (entries: ReadonlyArray<DrawnMenuEntry>): ReadonlyArray<BrowserMenuRow> =>
  entries.map((entry) =>
    entry._tag === "submenu"
      ? { _tag: "submenu", label: entry.label, rows: entry.rows.map(leafRow) }
      : leafRow(entry),
  );

/**
 * The first entries, as many as the window draws in all, a submenu's rows
 * counted: one that does not fit whole is left out.
 */
export const fitted = (
  entries: ReadonlyArray<DrawnMenuEntry>,
  most: number,
): ReadonlyArray<DrawnMenuEntry> => {
  const kept: Array<DrawnMenuEntry> = [];
  let count = 0;
  for (const entry of entries) {
    const size = entry._tag === "submenu" ? entry.rows.length + 1 : 1;
    if (count + size > most) break;
    kept.push(entry);
    count += size;
  }
  return kept;
};
