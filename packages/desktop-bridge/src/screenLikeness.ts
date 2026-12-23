// SPDX-License-Identifier: AGPL-3.0-or-later
// Whether the place the bot is about to act on still looks as it did in the
// picture it chose it from (decision 0192), so a click never lands on what
// came in its place.

/** The side of the square around the point that is compared, in the screen's logical pixels. */
export const PATCH_SIDE = 48;

/** How far a pixel's gray may move, of 255: a button that lights up under the pointer is the same button. */
const GRAY_SHIFT = 32;
/** The share of the patch that may differ: the pointer, or a caret that blinks. */
const SHARE = 0.14;

export interface Patch {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The square around `at`, a point of a screen of `screen`'s logical size, in
 * the pixels of a picture of it of `picture`'s size, cut at the edges. Null
 * for a point outside the screen.
 */
export const patchAround = (
  at: { readonly x: number; readonly y: number },
  screen: { readonly width: number; readonly height: number },
  picture: { readonly width: number; readonly height: number },
): Patch | null => {
  if (!(at.x >= 0 && at.y >= 0 && at.x <= screen.width && at.y <= screen.height)) return null;
  const cut = (point: number, side: number, pixels: number) => {
    const scale = pixels / side;
    const from = Math.max(0, Math.floor((point - PATCH_SIDE / 2) * scale));
    const to = Math.min(pixels, Math.ceil((point + PATCH_SIDE / 2) * scale));
    return { from, length: Math.max(1, to - from) };
  };
  const across = cut(at.x, screen.width, picture.width);
  const down = cut(at.y, screen.height, picture.height);
  return { x: across.from, y: down.from, width: across.length, height: down.length };
};

/** Whether two gray patches of one size show the same thing. */
export const sameLook = (before: Uint8Array, now: Uint8Array): boolean => {
  if (before.length !== now.length) return false;
  let moved = 0;
  for (let at = 0; at < now.length; at++) {
    if (Math.abs((before[at] ?? 0) - (now[at] ?? 0)) > GRAY_SHIFT) moved++;
  }
  return moved <= now.length * SHARE;
};
