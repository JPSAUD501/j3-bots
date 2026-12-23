// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { patchAround, sameLook } from "./screenLikeness.ts";

const SIDE = 48;
/** A square of the screen, white but where `dark` says. */
const patch = (dark: (x: number, y: number) => boolean) =>
  Uint8Array.from({ length: SIDE * SIDE }, (_, at) =>
    dark(at % SIDE, Math.floor(at / SIDE)) ? 30 : 250,
  );
const field = patch((_, y) => y === 4 || y === 40);

describe("the place a bot is about to click", () => {
  it("is the same with a caret blinking in it, or the pointer resting on it", () => {
    expect(
      sameLook(
        field,
        patch((x, y) => y === 4 || y === 40 || (x === 10 && y > 8 && y < 36)),
      ),
    ).toBe(true);
    expect(
      sameLook(
        field,
        patch((x, y) => y === 4 || y === 40 || (x > 23 && x < 36 && y > 23 && y < 43)),
      ),
    ).toBe(true);
  });

  it("is another once something else covers it", () => {
    expect(
      sameLook(
        field,
        patch((x) => x > 30),
      ),
    ).toBe(false);
  });
});

describe("patchAround", () => {
  const screen = { width: 1600, height: 1000 };

  it("finds the point in a picture smaller than the screen", () => {
    expect(patchAround({ x: 800, y: 500 }, screen, { width: 800, height: 500 })).toEqual({
      x: 388,
      y: 238,
      width: 24,
      height: 24,
    });
  });

  it("is cut at the screen's edges, and is nowhere outside it", () => {
    expect(patchAround({ x: 0, y: 1000 }, screen, screen)).toEqual({
      x: 0,
      y: 976,
      width: 24,
      height: 24,
    });
    expect(patchAround({ x: 1700, y: 10 }, screen, screen)).toBeNull();
  });
});
