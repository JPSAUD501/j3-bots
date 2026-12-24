// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { SCREEN_QUESTION_MARGIN } from "@j3-bots/desktop-bridge/screen";
import { barAside, barBeside, barBounds, barDragged, barWindow, homeAnchor } from "./barPlace.ts";

/** A screen to the right of another, under a panel. */
const area = { x: 1920, y: 30, width: 1280, height: 690 };
const size = { width: 400, height: 60 };

it("hangs the bar from the middle of its screen's top, and keeps it whole on the screen", () => {
  const home = homeAnchor(area);
  assert.deepStrictEqual(barBounds(home, size, area), { x: 2360, y: 30, ...size });
  assert.deepStrictEqual(barBounds({ x: 3190, y: 700 }, size, area), { x: 2784, y: 640, ...size });
});

it("keeps the bar under what drags it, and has it hang from the edge once near it", () => {
  assert.deepStrictEqual(barDragged({ x: 2300, y: 300 }, size, area), { x: 2300, y: 300 });
  assert.deepStrictEqual(barDragged({ x: 2300, y: 44 }, size, area), { x: 2300, y: 30 });
});

it("has the bar at the same place of the desktop wherever its window fits", () => {
  for (const anchor of [homeAnchor(area), { x: 1990, y: 500 }, { x: 3100, y: 30 }]) {
    const { bounds, at } = barWindow(anchor, size, area);
    assert.isTrue(bounds.x >= area.x && bounds.x + bounds.width <= area.x + area.width);
    assert.isTrue(bounds.y >= area.y && bounds.y + bounds.height <= area.y + area.height);
    assert.deepStrictEqual({ x: bounds.x + bounds.width / 2 + at.x, y: bounds.y + at.y }, anchor);
  }
});

it("moves the bar off what the bot uses, and leaves it where it is otherwise", () => {
  const home = homeAnchor(area);
  assert.deepStrictEqual(
    barAside(home, size, area, [{ x: 2000, y: 400, width: 0, height: 0 }]),
    home,
  );
  const under = { x: 2560, y: 50, width: 0, height: 0 };
  assert.deepStrictEqual(barAside(home, size, area, [under]), { x: 2560, y: 640 });
  // A drag from under it to its next place.
  assert.deepStrictEqual(barAside(home, size, area, [under, { ...under, y: 700 }]), {
    x: 2136,
    y: 30,
  });
});

it("stands the bar beside what it asks about, its beak on it, whole on the screen", () => {
  const screen = { x: 0, y: 30, width: 1280, height: 690 };
  const around = { blocked: [], read: () => 0 };
  const frame = { x: 500, y: 300, width: 200, height: 40 };
  const found = barBeside(frame, { width: 332, height: 152 }, screen, around);
  assert(found !== null);
  const { bounds, beside } = found;
  assert.strictEqual(beside.side, "below");
  assert.isAbove(bounds.y + SCREEN_QUESTION_MARGIN, frame.y + frame.height);
  const beak = bounds.x + beside.beak;
  assert.isTrue(beak > frame.x && beak < frame.x + frame.width);

  // Too tall for any place: the question stays on the bar.
  assert.isNull(barBeside(frame, { width: 332, height: 800 }, screen, around));
});
