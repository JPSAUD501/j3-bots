// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { areaOn, pointOn, shareOf, spotOf } from "./geometry.ts";

const picture = { width: 1280, height: 720 };
/** A screen to the left of the main one, twice the picture. */
const screen = { x: -2560, y: 100, width: 2560, height: 1440 };

it("keeps a picture's point and its spot on the screen the same place", () => {
  for (const point of [
    { x: 0, y: 0 },
    { x: 640, y: 359 },
    { x: 1279, y: 719 },
  ]) {
    const { x, y } = spotOf(point, picture, screen);
    assert.deepStrictEqual(pointOn({ x: x + screen.x, y: y + screen.y }, screen, picture), point);
  }
  assert.isNull(pointOn({ x: 10, y: 200 }, screen, picture));
});

it("says what a window covers of the picture, cut at the screen's edges", () => {
  assert.deepStrictEqual(areaOn({ x: -200, y: 50, width: 400, height: 150 }, screen, picture), {
    from: { x: 1180, y: 0 },
    to: { x: 1279, y: 49 },
  });
  assert.isNull(areaOn({ x: 0, y: 100, width: 400, height: 60 }, screen, picture));
});

it("says where a screen is on a desktop that starts left of and above the main one", () => {
  const main = { x: 0, y: 0, width: 1920, height: 1080 };
  const other = { x: -1920, y: -360, width: 1920, height: 1440 };
  assert.deepStrictEqual(shareOf(main, [main, other]), { x: 0.75, y: 0.625 });
  assert.deepStrictEqual(shareOf(other, [main, other]), { x: 0.25, y: 0.5 });
});
