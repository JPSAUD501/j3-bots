// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenArea } from "@j3-bots/contracts";
import type { ScreenReading } from "@j3-bots/desktop-bridge/screen";
import { nativeImage } from "electron";
import type { Size } from "./geometry.ts";

// How much there is to read all over a picture of the screen, so that the
// bot's notes go where they hide the least of it (decision 0192). Words and
// symbols are edges: it counts them, and knows nothing of what they mean. And
// whether two pictures show the same, so that the second need not be sent.

/** How many cells a picture has across; those down it are about as high as wide. */
const COLUMNS = 80;
/** How far the gray of two pixels side by side is apart, of 255, for an edge between them. */
const EDGE = 40;
/** The share of a cell's pixels on an edge that counts as full of words. */
const FULL = 0.2;

/** The cells of `pixels`, four bytes each: blue, green, red and one more. */
export const readingIn = (pixels: Uint8Array, { width, height }: Size): ScreenReading => {
  const rows = Math.max(1, Math.round((COLUMNS * height) / width));
  const edges = new Float64Array(COLUMNS * rows);
  const gray = (at: number) =>
    ((pixels[at] ?? 0) * 29 + (pixels[at + 1] ?? 0) * 150 + (pixels[at + 2] ?? 0) * 77) >> 8;
  const line = width * 4;
  for (let y = 0; y < height - 1; y++) {
    const row = Math.floor((y * rows) / height) * COLUMNS;
    for (let x = 0; x < width - 1; x++) {
      const at = y * line + x * 4;
      const here = gray(at);
      if (Math.abs(here - gray(at + 4)) + Math.abs(here - gray(at + line)) <= EDGE) continue;
      const cell = row + Math.floor((x * COLUMNS) / width);
      edges[cell] = (edges[cell] ?? 0) + 1;
    }
  }
  const full = ((width * height) / edges.length) * FULL;
  return { columns: COLUMNS, cells: Uint8Array.from(edges, (n) => Math.min(1, n / full) * 255) };
};

/** A picture's pixels, as `readingIn` takes them. */
export interface Pixels extends Size {
  readonly bytes: Uint8Array;
}

/** The pixels of a JPEG; null for one the app cannot read. */
export const pixelsOf = (jpeg: Uint8Array): Pixels | null => {
  const image = nativeImage.createFromBuffer(Buffer.from(jpeg));
  return image.isEmpty() ? null : { bytes: image.toBitmap(), ...image.getSize() };
};

/** How far a pixel's colors may move, of 3 times 255, without counting as a change: a picture's own noise. */
const NOISE = 48;
/** How wide the line where the keys go is at most, in pixels: that it blinks is no change. */
const CARET = 3;
const within = (at: number, from: number, to: number) => at >= from && at <= to;

/**
 * Whether two pictures show the same screen, but for a line that blinks where
 * the keys go and for what is in `bar`, which is the app's own.
 */
export const sameScreen = (before: Pixels, now: Pixels, bar: ScreenArea | null): boolean => {
  if (before.width !== now.width || before.height !== now.height) return false;
  let from = now.width;
  let to = -1;
  const apart = (at: number) => Math.abs((before.bytes[at] ?? 0) - (now.bytes[at] ?? 0));
  for (let at = 0; at < now.bytes.length; at += 4) {
    if (apart(at) + apart(at + 1) + apart(at + 2) <= NOISE) continue;
    const x = (at / 4) % now.width;
    const y = Math.floor(at / 4 / now.width);
    if (bar !== null && within(x, bar.from.x, bar.to.x) && within(y, bar.from.y, bar.to.y))
      continue;
    from = Math.min(from, x);
    to = Math.max(to, x);
    if (to - from >= CARET) return false;
  }
  return true;
};
