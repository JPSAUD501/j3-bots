// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { avatarFrame } from "./avatar.ts";
import {
  avatarBusy,
  avatarFace,
  avatarLife,
  avatarNearness,
  avatarSeed,
  avatarStates,
  callGaps,
  createAvatar,
  ladderReset,
  plainTraits,
  pointerNear,
  pokeAvatar,
  restAvatar,
  restingFace,
  setAvatarState,
  stepAvatar,
  stillFace,
  tapLadder,
  type AvatarSim,
  type AvatarState,
} from "./avatarMotion.ts";
/** What a still face shows of its state, at `px`: the eye, the light and the signal. */
function cues(state: AvatarState, stalled = false, px = 40) {
  const face = stillFace(state, plainTraits, stalled);
  const frame = avatarFrame("dome", face, px);
  const eye = !frame.open
    ? "shut"
    : face.lidTop + face.lidBottom >= 0.6
      ? "slit"
      : face.pupil >= 8
        ? "wide"
        : face.lidTop >= 0.25
          ? "lidded"
          : "open";
  return {
    eye,
    smiling: face.smile > 0,
    light: face.light,
    cut: frame.lightCut > frame.light.r,
    signal: face.signal,
    asleep: face.asleep,
  };
}

describe("still forms", () => {
  const plain = { smiling: false, light: "body", cut: false, signal: null, asleep: false } as const;
  const expected: Record<AvatarState, ReturnType<typeof cues>> = {
    idle: { ...plain, eye: "open" },
    thinking: { ...plain, eye: "lidded", signal: "dots" },
    working: { ...plain, eye: "slit", signal: "ring" },
    waiting: { ...plain, eye: "wide", light: "waiting", cut: true, signal: "ping" },
    blocked: { ...plain, eye: "shut", light: "blocked", cut: true },
    unread: { ...plain, eye: "open", smiling: true, light: "foreground", cut: true },
    speaking: { ...plain, eye: "open", signal: "arcs" },
    listening: { ...plain, eye: "wide" },
    offline: { ...plain, eye: "shut", asleep: true },
  };

  it.each(avatarStates)("show %s by its eye, its light and its signal", (state) => {
    expect(cues(state)).toEqual(expected[state]);
  });

  it("show no two states alike", () => {
    const shown = new Set(avatarStates.map((state) => JSON.stringify(cues(state))));
    expect(shown.size).toBe(avatarStates.length);
  });

  it("set a state's light apart from the body at every size", () => {
    for (const px of [24, 40, 96]) {
      expect(cues("blocked", false, px).cut).toBe(true);
      expect(cues("idle", false, px).cut).toBe(false);
    }
  });

  it.each(["thinking", "working"] as const)(
    "drop the signal of a stalled %s turn, keeping its eye",
    (state) => {
      expect(cues(state, true)).toEqual({ ...expected[state], signal: null });
    },
  );
});

/** `sim` stepped at `rate` frames a second for `seconds`. */
const run = (sim: AvatarSim, seconds: number, rate = 60) => {
  let next = sim;
  for (let i = 0; i < Math.round(seconds * rate); i++) next = stepAvatar(next, 1 / rate, null);
  return next;
};

/** `sim` pressed and let go where it was pressed: a tap. */
const tap = (sim: AvatarSim) => pokeAvatar(pokeAvatar(sim, "press"), "tap");

/** The highest `sim` rises off the ground over `seconds`, in the avatar's units. */
const highest = (
  sim: AvatarSim,
  seconds: number,
  each?: (sim: AvatarSim, frame: number) => AvatarSim,
) => {
  let next = sim;
  let top = 0;
  for (let frame = 0; frame < Math.round(seconds * 60); frame++) {
    next = stepAvatar(each?.(next, frame) ?? next, 1 / 60, null);
    top = Math.max(top, -next.hop.x);
  }
  return { top, sim: next };
};

describe("an avatar's variation", () => {
  it("comes from the bot's id, the same on every run", () => {
    expect(avatarSeed("bot-1")).toBe(avatarSeed("bot-1"));
    expect(avatarSeed("bot-1")).not.toBe(avatarSeed("bot-2"));
    expect(run(createAvatar(avatarSeed("bot-1"), "idle"), 3)).toEqual(
      run(createAvatar(avatarSeed("bot-1"), "idle"), 3),
    );
  });

  it("keeps two bots out of step", () => {
    const a = createAvatar(avatarSeed("bot-1"), "working");
    const b = createAvatar(avatarSeed("bot-2"), "working");
    expect(a.traits).not.toEqual(b.traits);
    expect(avatarFace(run(a, 1)).gazeX).not.toBeCloseTo(avatarFace(run(b, 1)).gazeX, 2);
  });

  it("blinks on its own within a few seconds", () => {
    let sim = createAvatar(avatarSeed("bot-1"), "idle");
    let blinked = false;
    for (let i = 0; i < 8 * 60 && !blinked; i++) {
      sim = stepAvatar(sim, 1 / 60, null);
      blinked = avatarFace(sim).blink > 0.5;
    }
    expect(blinked).toBe(true);
  });
});

const seed = avatarSeed("bot-1");

describe("a change of state", () => {
  it("eases into the new pose within a second", () => {
    const sim = run(setAvatarState(createAvatar(seed, "idle"), "working"), 1.2);
    const face = avatarFace(sim);
    const pose = stillFace("working");
    expect(face.lidTop).toBeCloseTo(pose.lidTop, 2);
    expect(face.pupil).toBeCloseTo(pose.pupil, 2);
  });

  it("moves the body once, its own way: a hop up for waiting, a slump for blocked", () => {
    const idle = createAvatar(seed, "idle");
    expect(highest(setAvatarState(idle, "waiting"), 0.5).top).toBeGreaterThan(4);
    const blocked = run(setAvatarState(idle, "blocked"), 0.2);
    expect(blocked.hop.x).toBeGreaterThan(1);
    expect(blocked.air).toBe(false);
    expect(setAvatarState(idle, "idle")).toBe(idle);
  });

  it("comes to rest afterwards", () => {
    const sim = run(setAvatarState(createAvatar(seed, "idle"), "blocked"), 4);
    expect(Math.abs(sim.hop.x)).toBeLessThan(0.5);
    expect(Math.abs(sim.lagX.x)).toBeLessThan(0.5);
  });
});

describe("the pointer", () => {
  const { full, none } = avatarNearness;

  it("has an avatar's eye only within a close radius of it", () => {
    expect(pointerNear(none * 40 + 1, 0, 40)).toBeNull();
    expect(pointerNear(0, 400, 96)).toBeNull();
    expect(pointerNear(full * 40 - 1, 0, 40)?.attention).toBe(1);
    expect(pointerNear(30, 30, 96)?.attention).toBe(1);
  });

  it("eases in at the edge of that radius, never all at once", () => {
    const at = (widths: number) => pointerNear(widths * 96, 0, 96)?.attention ?? 0;
    const edge = [2.95, 2.75, 2.5, 2.25, 2.05].map(at);
    expect(edge[0]).toBeLessThan(0.02);
    expect(edge.at(-1)).toBeGreaterThan(0.98);
    for (let i = 1; i < edge.length; i++) expect(edge[i]).toBeGreaterThan(edge[i - 1] ?? 1);
  });

  it("turns the eye toward it, and straight out when it is right over the avatar", () => {
    const right = pointerNear(120, 0, 96);
    expect(right?.x).toBeCloseTo(1, 6);
    expect(right?.y).toBeCloseTo(0, 6);
    expect(pointerNear(0, 0, 96)).toMatchObject({ x: 0, y: 0, closeness: 1 });
  });

  it("leads the eye of a bot that looks out, and not of one at work", () => {
    const near = pointerNear(100, 0, 96);
    const follow = (state: AvatarState) => {
      let sim = createAvatar(seed, state);
      for (let i = 0; i < 90; i++) sim = stepAvatar(sim, 1 / 60, near);
      return avatarFace(sim).gazeX;
    };
    expect(follow("idle")).toBeGreaterThan(0.9);
    expect(follow("working")).toBeLessThan(0.7);
  });

  it("lets the eye go gently once it is out of reach", () => {
    let sim = createAvatar(seed, "waiting");
    for (let i = 0; i < 90; i++) sim = stepAvatar(sim, 1 / 60, pointerNear(100, 0, 96));
    const held = avatarFace(sim).gazeX;
    const after = avatarFace(stepAvatar(sim, 1 / 60, null)).gazeX;
    expect(held - after).toBeLessThan(0.08);
    expect(avatarFace(run(sim, 1.5)).gazeX).toBeCloseTo(0, 1);
  });
});

describe("a press and a tap", () => {
  const idle = () => run(createAvatar(seed, "idle"), 0.5);

  it("holds the body down while pressed, and lets it up when let go", () => {
    const pressed = run(pokeAvatar(idle(), "press"), 0.5);
    expect(pressed.hop.x).toBeGreaterThan(4);
    expect(avatarFace(pressed).squash).toBeGreaterThan(0.05);
    const released = run(pokeAvatar(pressed, "release"), 1.5);
    expect(Math.abs(released.hop.x)).toBeLessThan(0.2);
  });

  it("climbs the ladder with each tap in a row, up to a dizzy spell", () => {
    let sim = idle();
    const acts: Array<AvatarSim["act"]> = [];
    for (let i = 0; i < tapLadder.length; i++) {
      sim = tap(sim);
      acts.push(sim.act);
      sim = run(sim, 0.6);
    }
    expect(["hop", "boing"]).toContain(acts[0]);
    expect(acts.slice(1)).toEqual(tapLadder.slice(1));
  });

  it("starts the ladder over after a pause, never with the same first step twice running", () => {
    const first = tap(idle());
    const second = tap(run(tap(first), 0.5));
    expect(second.act).toBe(tapLadder[2]);
    const again = tap(run(second, ladderReset + 0.5));
    expect(["hop", "boing"]).toContain(again.act);
    expect(again.act).not.toBe(first.act);
  });

  it("takes no taps while dizzy, and starts over once it has shaken it off", () => {
    let sim = idle();
    for (let i = 0; i < tapLadder.length; i++) sim = run(tap(sim), 0.3);
    expect(sim.act).toBe("dizzy");
    const dizzyAt = sim.actAt;
    sim = tap(run(sim, 0.5));
    expect(sim.act).toBe("dizzy");
    expect(sim.actAt).toBe(dizzyAt);
    const after = tap(run(sim, 2.5));
    expect(["hop", "boing"]).toContain(after.act);
  });

  it("answers a bot stuck on an error with a small wobble, not a hop", () => {
    const blocked = run(createAvatar(seed, "blocked"), 3);
    for (let i = 0; i < 3; i++) {
      const answered = tap(blocked);
      expect(answered.act).toBe("meh");
    }
    const { top, sim } = highest(tap(blocked), 0.5);
    expect(top).toBeLessThan(0.5);
    expect(sim.act).toBe("meh");
  });

  it("laughs at the second tap by hopping: three lifts, leaning back, its eye a dark ^", () => {
    let sim = tap(run(tap(idle()), 0.6));
    expect(sim.act).toBe("giggle");
    /** How high the body's feet are off the ground at `px`, in px. */
    const lift = (px: number) => {
      const [, b, , d, , f] = avatarFrame("dome", avatarFace(sim), px).body;
      return ((94 - (b * 50 + d * 94 + f)) * px) / 91;
    };
    const lifts: Array<number> = [];
    let off = false;
    let squashed = 0;
    let leaned = 0;
    let sparkled = false;
    for (let frame = 0; frame < Math.round(0.7 * 120); frame++) {
      sim = stepAvatar(sim, 1 / 120, null);
      const face = avatarFace(sim);
      const small = lift(28);
      // A lift starts once the body is a pixel up, and ends when it is back under half of one.
      if (!off && small > 1) lifts.push(0);
      off = off ? small > 0.5 : small > 1;
      if (off) lifts[lifts.length - 1] = Math.max(lifts.at(-1) ?? 0, small);
      squashed = Math.max(squashed, face.squash);
      leaned = Math.max(leaned, Math.abs(face.tilt));
      const large = avatarFrame("dome", face, 96);
      if (frame > 12) {
        expect(large.caretOpacity).toBe(1);
        expect(large.arcOpacity).toBe(0);
        expect(avatarFrame("dome", face, 28).caretOpacity).toBe(1);
      }
      sparkled ||= large.sparkles?.some(([a]) => a > 0.5) ?? false;
      expect(avatarFrame("dome", face, 28).sparkles).toBeNull();
    }
    // Each hop moves even a list's avatar whole pixels, and the body is never squashed down.
    expect(lifts).toHaveLength(3);
    for (const height of lifts) expect(height).toBeGreaterThanOrEqual(3);
    expect(squashed).toBeLessThan(0.01);
    expect(leaned).toBeGreaterThan(5);
    expect(sparkled).toBe(true);
    // Then it is back on its feet, upright, its eye open.
    const after = avatarFace(run(sim, 0.8));
    expect(after.hop + after.bob).toBeGreaterThan(-0.5);
    expect(Math.abs(after.tilt)).toBeLessThan(1);
    expect(avatarFrame("dome", after, 96).open).toBe(true);
  });

  it("does not add up: ten taps in a second rise no higher than a hop can", () => {
    const { top: once } = highest(pokeAvatar(idle(), "hop"), 1);
    const { top, sim } = highest(idle(), 1, (now, frame) =>
      frame % 6 === 0 ? pokeAvatar(pokeAvatar(now, "press"), "tap") : now,
    );
    expect(once).toBeGreaterThan(4);
    expect(top).toBeLessThan(once * 3);
    const rested = run(sim, 2.5);
    expect(Math.abs(rested.hop.x)).toBeLessThan(0.2);
    expect(Math.abs(rested.tilt.x)).toBeLessThan(3);
  });

  it("moves on from where it is: a tap mid-hop never jumps what is drawn", () => {
    let sim = pokeAvatar(idle(), "hop");
    let before = avatarFace(sim);
    for (let frame = 0; frame < 90; frame++) {
      if (frame % 7 === 3) sim = pokeAvatar(pokeAvatar(sim, "press"), "tap");
      sim = stepAvatar(sim, 1 / 60, null);
      const now = avatarFace(sim);
      // A frame moves the body no further than its fastest launch does, turns it no further than
      // the giggle's quick lean back, and reshapes it a little; a laugh cut short included.
      expect(Math.abs(now.hop + now.bob - (before.hop + before.bob))).toBeLessThan(3.5);
      expect(Math.abs(now.squash - before.squash)).toBeLessThan(0.07);
      expect(Math.abs(now.tilt - before.tilt)).toBeLessThan(3);
      before = now;
    }
  });
});

describe("a bot that calls", () => {
  /** When `sim` began each of its acts over `seconds`. */
  const starts = (sim: AvatarSim, seconds: number) => {
    const at: Array<number> = [];
    let next = sim;
    for (let i = 0; i < Math.round(seconds * 30); i++) {
      const before = next.actAt;
      next = stepAvatar(next, 1 / 30, null);
      if (next.actAt !== before && next.act !== null) at.push(next.actAt);
    }
    return at;
  };

  it("calls less and less often while it waits, up to a gap it keeps", () => {
    const waiting = setAvatarState(createAvatar(seed, "idle"), "waiting");
    const at = [waiting.actAt, ...starts(waiting, 150)];
    const gaps = at.slice(1).map((time, i) => time - (at[i] ?? 0));
    const { first, most, jitter } = callGaps;
    expect(gaps[0]).toBeGreaterThan(first * (1 - jitter) - 0.05);
    expect(gaps[0]).toBeLessThan(first + 0.05);
    for (let i = 1; i < gaps.length; i++) {
      expect(gaps[i]).toBeGreaterThan((gaps[i - 1] ?? 0) * 0.9);
      expect(gaps[i]).toBeLessThan(most + 0.05);
    }
    expect(gaps.at(-1)).toBeGreaterThan(most * (1 - jitter) - 0.05);
  });

  it("never cheers the same way twice in a row", () => {
    let sim = run(createAvatar(seed, "idle"), 0.5);
    const cheers: Array<AvatarSim["act"]> = [];
    for (let i = 0; i < 24; i++) {
      sim = pokeAvatar(sim, "cheer");
      cheers.push(sim.act);
      sim = run(sim, 1.6);
    }
    for (let i = 1; i < cheers.length; i++) expect(cheers[i]).not.toBe(cheers[i - 1]);
    expect(new Set(cheers).size).toBeGreaterThan(2);
  });
});

describe("its life", () => {
  it("is quiet at list size with nothing near and nothing to do, and full otherwise", () => {
    const resting = run(createAvatar(seed, "idle"), 0.5);
    expect(avatarLife(resting, true, null)).toBe("quiet");
    expect(avatarLife(resting, false, null)).toBe("full");
    expect(avatarLife(resting, true, pointerNear(20, 0, 24))).toBe("full");
    expect(avatarLife(tap(resting), true, null)).toBe("full");
  });

  it("under reduced motion only breathes and blinks, and answers a tap with its eye alone", () => {
    let sim = tap(run(createAvatar(seed, "idle"), 0.5));
    expect(restingFace(sim).shut).toBe(1);
    // The giggle's answer is its laughing eye, the dark ^.
    const giggled = tap(restAvatar(sim, 0.2));
    expect(giggled.act).toBe("giggle");
    const laughing = avatarFrame("dome", restingFace(giggled), 96);
    expect([laughing.caretOpacity, laughing.arcOpacity]).toEqual([1, 0]);
    let blinked = false;
    let deepest = 0;
    for (let frame = 0; frame < 8 * 30; frame++) {
      sim = restAvatar(sim, 1 / 30);
      const face = restingFace(sim);
      expect(sim.hop.x).toBe(0);
      expect(face.tilt).toBe(stillFace("idle", sim.traits).tilt);
      if (frame > 30) {
        expect(face.shut).toBe(0);
        blinked ||= face.blink > 0.5;
      }
      deepest = Math.max(deepest, Math.abs(face.breath));
    }
    expect(blinked).toBe(true);
    expect(deepest).toBeGreaterThan(0.004);
  });
});

describe("a bot and its little ones", () => {
  const working = () => run(createAvatar(seed, "working"), 0.5);

  it("squashes down while it braces, and is let up once the last one is out", () => {
    const braced = run(pokeAvatar(working(), "brace"), 0.4);
    expect(braced.hop.x).toBeGreaterThan(5);
    expect(avatarFace(braced).squash).toBeGreaterThan(0.1);
    const popped = run(pokeAvatar(braced, "pop"), 2.5);
    expect(Math.abs(popped.hop.x)).toBeLessThan(0.2);
  });

  it("springs up off each one that comes out, and four in a row rise no higher than a hop", () => {
    const { top: once } = highest(pokeAvatar(working(), "hop"), 1);
    const { top } = highest(pokeAvatar(working(), "brace"), 1.4, (now, frame) =>
      frame >= 28 && frame < 68 && (frame - 28) % 10 === 0 ? pokeAvatar(now, "pop") : now,
    );
    expect(top).toBeGreaterThan(1);
    expect(top).toBeLessThan(once);
  });

  it("swells as it gulps one back in, and comes back to its size", () => {
    let sim = pokeAvatar(working(), "gulp");
    let most = 0;
    for (let frame = 0; frame < 30; frame++) {
      sim = stepAvatar(sim, 1 / 60, null);
      most = Math.max(most, avatarFace(sim).swell);
    }
    expect(most).toBeGreaterThan(0.04);
    expect(Math.abs(avatarFace(run(sim, 2)).swell)).toBeLessThan(0.005);
  });

  it("glows as it gulps one that did its part, and not one that failed", () => {
    const glow = (poke: "gulp" | "sulk") => {
      let sim = pokeAvatar(working(), poke);
      let most = 0;
      for (let frame = 0; frame < 30; frame++) {
        sim = stepAvatar(sim, 1 / 60, null);
        most = Math.max(most, avatarFace(sim).glow);
      }
      return most;
    };
    expect(glow("gulp")).toBeGreaterThan(0.5);
    expect(glow("sulk")).toBe(0);
  });
});

describe("an entrance", () => {
  const entering = () => pokeAvatar(createAvatar(seed, "idle"), "arrive");

  it("comes down from above, lands, and only then lights its antenna", () => {
    const start = entering();
    expect(-start.hop.x).toBeGreaterThan(100);
    const falling = run(start, 0.3);
    expect(falling.air).toBe(true);
    expect(avatarFace(falling).lightScale).toBeLessThan(0.7);
    const landed = run(start, 1.4);
    expect(landed.entering).toBe(false);
    expect(avatarFace(landed).lightScale).toBeGreaterThan(0.9);
    expect(avatarBusy(run(start, 4))).toBe(false);
  });

  it("lands with weight: it squashes as it meets the ground", () => {
    let sim = entering();
    let deepest = 0;
    for (let i = 0; i < 120; i++) {
      sim = stepAvatar(sim, 1 / 60, null);
      deepest = Math.max(deepest, avatarFace(sim).squash);
    }
    expect(deepest).toBeGreaterThan(0.12);
    expect(deepest).toBeLessThan(0.4);
  });

  it("is the same motion at any frame rate", () => {
    const smooth = run(entering(), 0.5, 120);
    const coarse = run(entering(), 0.5, 20);
    expect(coarse.hop.x).toBeCloseTo(smooth.hop.x, 3);
    expect(coarse.hop.v).toBeCloseTo(smooth.hop.v, 2);
    // Past the landing and the rebound, which fall inside a frame at one rate and on one at the other.
    const after = (rate: number) => run(entering(), 0.875, rate);
    expect(after(24).hop.x).toBeCloseTo(after(120).hop.x, 3);
  });

  it("survives a frame of any length", () => {
    const stalled = stepAvatar(pokeAvatar(pokeAvatar(entering(), "press"), "tap"), 30, null);
    const face = avatarFace(stalled);
    for (const value of [face.hop, face.squash, face.tilt, face.lagX, face.lagY, face.gazeX]) {
      expect(Number.isFinite(value)).toBe(true);
    }
    expect(Math.abs(face.hop)).toBeLessThan(1);
    expect(Math.abs(face.squash)).toBeLessThan(0.2);
  });
});
