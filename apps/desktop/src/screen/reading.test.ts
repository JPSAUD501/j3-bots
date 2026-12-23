// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { readingIn, sameScreen } from "./reading.ts";

it("finds more to read where the picture has words than where it is plain", () => {
  const size = { width: 800, height: 400 };
  const pixels = new Uint8Array(size.width * size.height * 4).fill(255);
  // Strokes, two pixels wide, over the left half.
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width / 2; x++) {
      if (x % 4 < 2) pixels.fill(0, (y * size.width + x) * 4, (y * size.width + x) * 4 + 3);
    }
  }
  const { columns, cells } = readingIn(pixels, size);
  assert.strictEqual(cells.length / columns, 40);
  const middle = 20 * columns;
  assert.strictEqual(cells[middle + 10], 255);
  assert.strictEqual(cells[middle + 60], 0);
});

it("takes a screen for the same through its own bar and a blinking caret, not a typed letter", () => {
  const size = { width: 80, height: 40 };
  /** A white screen with black where `x` and `y` say. */
  const drawn = (x: number, y: number, width: number, height: number) => {
    const bytes = new Uint8Array(size.width * size.height * 4).fill(255);
    for (let row = y; row < y + height; row++) {
      bytes.fill(0, (row * size.width + x) * 4, (row * size.width + x + width) * 4);
    }
    return { bytes, ...size };
  };
  const plain = drawn(0, 0, 0, 0);
  const bar = { from: { x: 20, y: 0 }, to: { x: 60, y: 10 } };
  assert.isTrue(sameScreen(plain, drawn(30, 20, 2, 9), null));
  assert.isFalse(sameScreen(plain, drawn(30, 20, 5, 9), null));
  assert.isTrue(sameScreen(plain, drawn(25, 2, 30, 6), bar));
  assert.isFalse(sameScreen(plain, drawn(25, 2, 30, 6), null));
});
