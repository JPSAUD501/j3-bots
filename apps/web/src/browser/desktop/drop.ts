// SPDX-License-Identifier: AGPL-3.0-or-later

// A link or text dropped on the browser's tabs or on a new tab, which the
// browser opens as if it were typed in the address bar: a link goes there,
// and words are searched for. Files are not opened: no tab shows a file.

/** The longest address or text a tab is asked to open (`go`'s and `open`'s `input`). */
const LONGEST = 8192;

/** Whether a drag carrying `types` holds a link or text, and no file. */
export const opensDropped = (types: ReadonlyArray<string>): boolean =>
  !types.includes("Files") && (types.includes("text/uri-list") || types.includes("text/plain"));

/**
 * What a drop opens: its first link, else its text on one line. Null when it
 * holds neither, or a link too long to open; words too long are cut.
 */
export const droppedInput = (data: Pick<DataTransfer, "getData">): string | null => {
  // `text/uri-list` holds one address a line, with comments after `#`.
  const link = data
    .getData("text/uri-list")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== "" && !line.startsWith("#"));
  if (link !== undefined) return link.length <= LONGEST ? link : null;
  const text = data.getData("text/plain").replace(/\s+/g, " ").trim();
  return text === "" ? null : text.slice(0, LONGEST);
};

/**
 * Whether a drop at `x` over a tab spanning `start` to `start + width` goes
 * into that tab: over its middle half. Nearer an edge, it goes between two
 * tabs, in a new one, as Chrome's strip shows with a mark there.
 */
export const dropsInto = (x: number, start: number, width: number): boolean =>
  x >= start + width / 4 && x <= start + width - width / 4;
