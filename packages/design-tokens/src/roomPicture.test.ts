// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { roomPicture, type RoomSlot } from "./roomPicture.ts";

/** How far two slots' squares overlap, as a share of the side, along their narrower axis. */
const overlap = (a: RoomSlot, b: RoomSlot) =>
  Math.min(
    Math.min(a.x + a.size, b.x + b.size) - Math.max(a.x, b.x),
    Math.min(a.y + a.size, b.y + b.size) - Math.max(a.y, b.y),
  );

const places = (count: number) => {
  const { faces, more } = roomPicture(count);
  return more === null ? faces : [...faces, more.slot];
};

describe("a room's picture", () => {
  it.each([1, 2, 3, 4, 5, 6])("keeps every place of a room of %i inside the picture", (count) => {
    for (const slot of places(count)) {
      expect(slot.x).toBeGreaterThanOrEqual(0);
      expect(slot.y).toBeGreaterThanOrEqual(0);
      expect(slot.x + slot.size).toBeLessThanOrEqual(1 + 1e-9);
      expect(slot.y + slot.size).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it.each([2, 3, 4, 5, 6])(
    "cuts each face of a room of %i out of any it is drawn over, and only those",
    (count) => {
      const slots = places(count);
      slots.forEach((slot, index) => {
        const over = slots.slice(0, index).some((before) => overlap(before, slot) > 0);
        expect(slot.cutout).toBe(over);
      });
    },
  );

  it("draws a face for every member up to four, and past four three and how many more", () => {
    expect([2, 3, 4].map((count) => roomPicture(count).faces.length)).toEqual([2, 3, 4]);
    expect(roomPicture(4).more).toBeNull();
    expect(roomPicture(6)).toMatchObject({ faces: { length: 3 }, more: { count: 3 } });
    // The "+N" takes the place a fourth face has in the grid.
    expect(roomPicture(5).more?.slot).toEqual(roomPicture(4).faces[3]);
  });
});
