// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import {
  placeSpeech,
  speech,
  type SpeechArea,
  speechFrame,
  speechGrown,
  speechHolds,
  speechShared,
} from "./speech.ts";

const screen: SpeechArea = { x: 0, y: 0, width: 1920, height: 1080 };
const note = { width: 300, height: 48 };
const covers = (one: SpeechArea, other: SpeechArea) => {
  const { width, height } = speechShared(one, other);
  return width * height > 0;
};

describe("a frame", () => {
  it("leaves what it is around in sight, and is whole on the screen in its very corner", () => {
    const target = { x: 400, y: 300, width: 120, height: 40 };
    const frame = speechFrame(target, screen);
    expect(speechHolds(speechGrown(frame, -speech.line - speech.edge), target)).toBe(true);
    for (const corner of [
      { x: 0, y: 0, width: 4, height: 4 },
      { x: 1916, y: 1076, width: 4, height: 4 },
      { x: 0, y: 0, width: 1920, height: 1080 },
    ]) {
      const cut = speechFrame(corner, screen);
      expect(speechHolds(speechGrown(screen, -speech.inside), cut)).toBe(true);
      expect(Math.min(cut.width, cut.height)).toBeGreaterThanOrEqual(speech.smallest);
    }
  });
});

describe("a note's place", () => {
  const targets: ReadonlyArray<SpeechArea> = [
    { x: 700, y: 400, width: 200, height: 40 },
    { x: 0, y: 0, width: 60, height: 20 },
    { x: 1800, y: 1050, width: 110, height: 20 },
    { x: 1880, y: 500, width: 30, height: 30 },
    { x: 20, y: 20, width: 1880, height: 1040 },
  ];

  it("is whole on the screen, with the beak on the frame, wherever the frame is", () => {
    for (const target of targets) {
      const frame = speechFrame(target, screen);
      const { side, area, beak } = placeSpeech(frame, note, { screen, blocked: [] });
      expect(speechHolds(screen, area)).toBe(true);
      const flat = side === "below" || side === "above";
      const [from, length] = flat ? [frame.x, frame.width] : [frame.y, frame.height];
      const [start, along] = flat ? [area.x, area.width] : [area.y, area.height];
      for (const [least, most] of [
        [from, from + length],
        [start, start + along],
      ] as const) {
        expect(beak).toBeGreaterThanOrEqual(least);
        expect(beak).toBeLessThanOrEqual(most);
      }
    }
  });

  it("is clear of a small target near any corner of the screen", () => {
    for (const x of [10, 1884]) {
      for (const y of [10, 1054]) {
        const target = { x, y, width: 20, height: 16 };
        const { area } = placeSpeech(speechFrame(target, screen), note, { screen, blocked: [] });
        expect(speechHolds(screen, area)).toBe(true);
        expect(covers(area, target)).toBe(false);
      }
    }
  });

  it("is clear in the middle of a screen larger than the picture its target is on", () => {
    const scaled: SpeechArea = { x: 0, y: 0, width: 1536, height: 864 };
    for (let at = 300; at < 340; at++) {
      const target = { x: at * 1.2, y: at * 1.2, width: 101 * 1.2, height: 33 * 1.2 };
      const place = placeSpeech(speechFrame(target, scaled), note, { screen: scaled, blocked: [] });
      expect(place.clear).toBe(true);
    }
  });

  it("covers neither its frame nor what is blocked while there is room", () => {
    const frame = speechFrame({ x: 700, y: 400, width: 200, height: 40 }, screen);
    const below = placeSpeech(frame, note, { screen, blocked: [] });
    expect(below.side).toBe("below");
    const blocked = [below.area];
    const moved = placeSpeech(frame, note, { screen, blocked });
    expect(covers(moved.area, below.area)).toBe(false);
    expect(covers(moved.area, frame)).toBe(false);
  });

  it("says when no place was clear, where a narrower one may have one", () => {
    const narrow = { width: speech.narrow, height: 72 };
    const frame = speechFrame({ x: 10, y: 500, width: 60, height: 90 }, screen);
    // Only what is right of it is free, for 250 px.
    const { y, height } = frame;
    const blocked = [
      { ...screen, height: y },
      { ...screen, y: y + height },
      { ...screen, x: frame.x + frame.width + 250 },
    ];
    expect(placeSpeech(frame, note, { screen, blocked }).clear).toBe(false);
    expect(placeSpeech(frame, narrow, { screen, blocked }).clear).toBe(true);
  });

  it("goes where there is less to read, and off the target's own line when it can", () => {
    const frame = speechFrame({ x: 700, y: 400, width: 200, height: 40 }, screen);
    const text = (areas: ReadonlyArray<SpeechArea>) => (area: SpeechArea) =>
      areas.reduce((sum, one) => {
        const { width, height } = speechShared(area, one);
        return sum + width * height;
      }, 0);
    const under = { x: 0, y: 450, width: 1920, height: 630 };
    const above = placeSpeech(frame, note, { screen, blocked: [], read: text([under]) });
    expect(above.side).toBe("right");
    const row = { x: 0, y: 390, width: 1920, height: 60 };
    const offRow = placeSpeech(frame, note, { screen, blocked: [], read: text([under, row]) });
    expect(offRow.side).toBe("above");
  });
});
