// SPDX-License-Identifier: AGPL-3.0-or-later
import { moveArrival, pointer } from "@j3-bots/design-tokens";
import { describe, expect, it } from "vite-plus/test";
import { pointerArrival } from "./pointerPace.ts";

const viewport = { width: 1280, height: 800 };
const diagonal = Math.hypot(viewport.width, viewport.height);

describe("how long a drawn pointer takes to get where a bot acts", () => {
  it("is nothing where it already is, longer the further it goes, and never past the longest move", () => {
    const from = { x: 100, y: 100 };
    expect(pointerArrival(from, from, viewport)).toBe(0);
    const times = [10, 100, 400, diagonal * 0.5, diagonal * 0.9].map((far) =>
      pointerArrival(from, { x: from.x + far * 0.8, y: from.y + far * 0.6 }, viewport),
    );
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(times[3]).toBe(times[4]);
    expect(times[4]).toBe(moveArrival(pointer.response.longest));
  });

  it("is its arrival from behind its arrow where it is new to the page", () => {
    expect(pointerArrival(null, { x: 640, y: 400 }, viewport)).toBe(
      moveArrival(pointer.arriveResponse),
    );
  });
});
