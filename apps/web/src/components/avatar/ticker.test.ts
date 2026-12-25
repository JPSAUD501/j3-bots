// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { animate, holdAvatars, type Running } from "./ticker";

const frames: Array<FrameRequestCallback> = [];
let now = 0;

beforeEach(() => {
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => {
    frames.length = 0;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Runs the frame the loop asked for. */
function nextFrame() {
  now += 16;
  for (const callback of frames.splice(0)) callback(now);
}

/** An avatar that always may move, and records each time it is drawn and in which state. */
function avatar(size: number, { urgent = false, throughHolds = false } = {}) {
  const avatar = { state: "idle", drawn: [] as Array<string> };
  const running: Running = animate({
    size,
    urgent: () => urgent,
    throughHolds,
    moving: () => true,
    measure: null,
    step: () => avatar.drawn.push(`moving ${avatar.state}`),
    still: () => avatar.drawn.push(`still ${avatar.state}`),
  });
  return Object.assign(avatar, running);
}

it("draws the new state of an avatar it holds over its cap, once", () => {
  const large = Array.from({ length: 24 }, () => avatar(96));
  const held = avatar(48);
  nextFrame();
  expect(large.every(({ drawn }) => drawn.at(-1) === "moving idle")).toBe(true);
  expect(held.drawn).toEqual(["still idle"]);

  held.state = "working";
  held.restate();
  nextFrame();
  nextFrame();
  expect(held.drawn).toEqual(["still idle", "still working"]);

  for (const each of [...large, held]) each.stop();
});

it("holds the avatars in their still form until each hold lets go, and draws a new state meanwhile", () => {
  const face = avatar(96);
  const through = avatar(96, { throughHolds: true });
  nextFrame();
  expect(face.drawn).toEqual(["still idle", "moving idle"]);

  const first = holdAvatars();
  const second = holdAvatars();
  nextFrame();
  expect(face.drawn.at(-1)).toBe("still idle");
  expect(through.drawn.at(-1)).toBe("moving idle");
  face.state = "working";
  face.restate();
  nextFrame();
  expect(face.drawn.at(-1)).toBe("still working");

  first();
  first();
  nextFrame();
  expect(face.drawn.at(-1)).toBe("still working");
  second();
  nextFrame();
  expect(face.drawn.at(-1)).toBe("moving working");

  face.stop();
  through.stop();
});

it("moves one that was asked to do something before the larger ones that only idle", () => {
  const large = Array.from({ length: 24 }, () => avatar(96));
  const family = avatar(18, { urgent: true });
  // Two frames: one this small steps on every other.
  nextFrame();
  nextFrame();
  expect(family.drawn.at(-1)).toBe("moving idle");
  expect(large.filter(({ drawn }) => drawn.at(-1) === "moving idle")).toHaveLength(23);

  for (const each of [...large, family]) each.stop();
});

it("counts a frame asked for long ago as one frame to what set off since", async () => {
  vi.stubGlobal("performance", { now: () => now });
  vi.resetModules();
  const { drive } = await import("./ticker");
  // It was on its way as the page went out of sight, which leaves its frame waiting.
  drive(() => true)();
  now += 60_000;
  const steps: Array<number> = [];
  const stop = drive((seconds) => steps.push(seconds) < 2);
  nextFrame();
  nextFrame();
  expect(steps[0]).toBeLessThan(0.02);
  expect(steps[1]).toBeCloseTo(0.016, 6);
  stop();
});

it("lands what travels at the next frame that finds motion reduced, though the change is never told", async () => {
  // The query is the loop's own, taken as it loads: loaded again here, over one that never tells.
  const reduced = { matches: false, addEventListener: () => {}, removeEventListener: () => {} };
  vi.stubGlobal("window", {
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => reduced,
  });
  vi.resetModules();
  const { drive } = await import("./ticker");
  const steps: Array<number> = [];
  drive((seconds) => {
    steps.push(seconds);
    return Number.isFinite(seconds);
  });
  nextFrame();
  expect(steps.every(Number.isFinite)).toBe(true);

  reduced.matches = true;
  nextFrame();
  expect(steps.at(-1)).toBe(Number.POSITIVE_INFINITY);
  nextFrame();
  expect(steps.filter((seconds) => !Number.isFinite(seconds))).toHaveLength(1);
});

it("under reduced motion rests every avatar that can, every other frame, and holds the others still", async () => {
  vi.stubGlobal("window", {
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
  vi.resetModules();
  const ticker = await import("./ticker");
  const drawn = { resting: [] as Array<string>, plain: [] as Array<string> };
  const avatar = (name: keyof typeof drawn, rests: boolean) =>
    ticker.animate({
      size: 96,
      moving: () => true,
      measure: null,
      step: () => drawn[name].push("step"),
      still: () => drawn[name].push("still"),
      ...(rests ? { rest: () => drawn[name].push("rest") } : {}),
    });
  const running = [avatar("resting", true), avatar("plain", false)];
  for (let i = 0; i < 4; i++) nextFrame();
  expect(drawn.resting.filter((what) => what === "rest")).toHaveLength(2);
  expect(drawn.resting).not.toContain("step");
  expect(drawn.plain).toEqual(["still"]);
  for (const each of running) each.stop();
});
