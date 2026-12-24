// SPDX-License-Identifier: AGPL-3.0-or-later

/** A point in CSS pixels. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

const FRAME = /^(?: {2})*- iframe\b.*?\[ref=([^\]\s]+)\]/;
const BOX = / \[box=(-?\d+),(-?\d+),(\d+),(\d+)\]/;
const indentOf = (line: string) => (line.length - line.trimStart().length) / 2;

/**
 * Where a line's key ends: at the `:` before its value or the lines under
 * it, outside a quoted name. A box past it is the page's text, not one of
 * Playwright's attributes.
 */
export const keyEnd = (line: string): number => {
  let quote: '"' | "'" | undefined;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote === '"') {
      if (c === "\\") i++;
      else if (c === '"') quote = undefined;
    } else if (quote === "'") {
      if (c === "'" && line[i + 1] === "'") i++;
      else if (c === "'") quote = undefined;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ":" && (i + 1 === line.length || line[i + 1] === " ")) return i;
  }
  return line.length;
};

/** `line` with the box its key carries, if any, as `box` writes it; `""` takes it out. */
const withBox = (line: string, box: (at: Point, size: string) => string): string => {
  const end = keyEnd(line);
  const key = line
    .slice(0, end)
    .replace(BOX, (_box, x: string, y: string, width: string, height: string) =>
      box({ x: Number(x), y: Number(y) }, `${width},${height}`),
    );
  return key + line.slice(end);
};

/** The refs of the frames a tree from Playwright's `ai` mode shows, as it wrote them. */
export const frameRefs = (tree: string): ReadonlyArray<string> =>
  tree.split("\n").flatMap((line) => {
    const ref = FRAME.exec(line)?.[1];
    return ref === undefined ? [] : [ref];
  });

/**
 * The tree with every box in the top frame's viewport. Playwright gives the
 * boxes of what a frame holds in the frame's own viewport, so each moves by
 * where that viewport lies: `origins`, by the frame's ref, where its content
 * starts within the frame that holds it, past its border and padding. What a
 * frame holds whose origin is unknown, or within one that is, loses its
 * boxes, as a box there could only mislead.
 */
export const placeFrames = (tree: string, origins: ReadonlyMap<string, Point>): string => {
  // The frames the line is in, innermost last, with where each one's content starts in the viewport.
  const open: Array<{ readonly depth: number; readonly at: Point | undefined }> = [];
  return tree
    .split("\n")
    .map((line) => {
      const depth = indentOf(line);
      while (open.length > 0 && (open[open.length - 1]?.depth ?? -1) >= depth) open.pop();
      const at = open.length === 0 ? { x: 0, y: 0 } : open[open.length - 1]?.at;
      const ref = FRAME.exec(line)?.[1];
      if (ref !== undefined) {
        const origin = origins.get(ref);
        open.push({
          depth,
          at:
            at === undefined || origin === undefined
              ? undefined
              : { x: at.x + origin.x, y: at.y + origin.y },
        });
      }
      if (at === undefined) return withBox(line, () => "");
      if (at.x === 0 && at.y === 0) return line;
      return withBox(
        line,
        (box, size) => ` [box=${Math.round(box.x + at.x)},${Math.round(box.y + at.y)},${size}]`,
      );
    })
    .join("\n");
};

/** The tree without its boxes. */
export const withoutBoxes = (tree: string): string =>
  tree
    .split("\n")
    .map((line) => withBox(line, () => ""))
    .join("\n");

/** The tree without the boxes of what its frames hold, which are in each frame's own viewport. */
export const withoutFrameBoxes = (tree: string): string => placeFrames(tree, new Map());
