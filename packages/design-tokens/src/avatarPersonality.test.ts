// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { avatarFrame } from "./avatar.ts";
import {
  avatarFace,
  avatarSeed,
  createAvatar,
  pokeAvatar,
  setAvatarBearing,
  setAvatarGlance,
  stepAvatar,
  type AvatarLife,
  type AvatarSim,
  type AvatarState,
} from "./avatarMotion.ts";
import {
  nightOf,
  plainBearing,
  type AvatarBearing,
  type AvatarMoodName,
  type AvatarWork,
} from "./avatarPersonality.ts";
import type { Temperament } from "./names.ts";
import { poseAvatar, teamMotion } from "./teamMotion.ts";

const calm: Temperament = { energy: "low", curiosity: "low", warmth: "mid" };
const lively: Temperament = { energy: "high", curiosity: "high", warmth: "high" };

/** A bot of `temperament`, `mood` at full strength, in `state`, settled a moment. */
const bot = (state: AvatarState, bearing: Partial<AvatarBearing> = {}, id = "bot-1"): AvatarSim =>
  run(setAvatarBearing(createAvatar(avatarSeed(id), state), { ...plainBearing, ...bearing }), 0.1);

const mood = (name: AvatarMoodName) => ({ name, strength: 1 });

/** `sim` stepped at 60 frames a second for `seconds`, and the acts it began by itself meanwhile. */
const play = (sim: AvatarSim, seconds: number, life: AvatarLife = "full") => {
  let next = sim;
  const acts: Array<string> = [];
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    const before = next.act;
    next = stepAvatar(next, 1 / 60, null, life);
    if (typeof next.act === "string" && next.act !== before) acts.push(next.act);
  }
  return { sim: next, acts };
};

const run = (sim: AvatarSim, seconds: number) => play(sim, seconds).sim;

/** Where `sim`'s eye is, frame by frame at 60 a second, over `seconds`. */
const trace = (sim: AvatarSim, seconds: number) => {
  let next = sim;
  const xs: Array<number> = [];
  const ys: Array<number> = [];
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    next = stepAvatar(next, 1 / 60, null);
    xs.push(next.gazeX.x);
    ys.push(next.gazeY.x);
  }
  return { xs, ys };
};
type Trace = ReturnType<typeof trace>;
const spread = (values: ReadonlyArray<number>) => Math.max(...values) - Math.min(...values);
const share = <T>(values: ReadonlyArray<T>, test: (value: T) => boolean) =>
  values.filter(test).length / values.length;
/** How far the eye travels a second, on average. */
const speed = ({ xs, ys }: Trace) =>
  (xs
    .slice(1)
    .reduce((sum, x, i) => sum + Math.hypot(x - (xs[i] ?? x), (ys[i + 1] ?? 0) - (ys[i] ?? 0)), 0) *
    60) /
  xs.length;
/** Frame by frame, whether the eye is all but still. */
const stillness = ({ xs, ys }: Trace) =>
  xs
    .slice(1)
    .map((x, i) => Math.hypot(x - (xs[i] ?? x), (ys[i + 1] ?? 0) - (ys[i] ?? 0)) * 60 < 0.15);
/** How many times the eye sweeps back to the left, at least half its reach within a quarter second. */
const sweepsBack = ({ xs }: Trace) => {
  let sweeps = 0;
  let last = -Infinity;
  xs.forEach((x, i) => {
    const before = xs[i - 15];
    if (before !== undefined && before - x > 0.5 && i - last > 15) {
      sweeps += 1;
      last = i;
    }
  });
  return sweeps;
};

/** The highest `sim` rises off the ground over `seconds`. */
const highest = (sim: AvatarSim, seconds: number) => {
  let next = sim;
  let top = 0;
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    next = stepAvatar(next, 1 / 60, null);
    top = Math.max(top, -next.hop.x);
  }
  return top;
};

/** The range `sim`'s eye covers over `seconds`, across and up and down, and where it is on average. */
const gaze = (sim: AvatarSim, seconds: number) => {
  let next = sim;
  const xs: Array<number> = [];
  const ys: Array<number> = [];
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    next = stepAvatar(next, 1 / 60, null);
    xs.push(next.gazeX.x);
    ys.push(next.gazeY.x);
  }
  const mean = (values: ReadonlyArray<number>) =>
    values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    across: Math.max(...xs) - Math.min(...xs),
    upDown: Math.max(...ys) - Math.min(...ys),
    x: mean(xs),
    y: mean(ys),
  };
};

describe("a temperament", () => {
  it("sets a bot's tempo: a lively bot breathes faster and does more by itself than a calm one", () => {
    const slow = play(bot("idle", { temperament: calm }), 120);
    const quick = play(bot("idle", { temperament: lively }), 120);
    expect(quick.sim.breathPhase).toBeGreaterThan(slow.sim.breathPhase * 1.4);
    expect(quick.acts.length).toBeGreaterThan(slow.acts.length * 1.8);
  });

  it("sizes its answer to a tap", () => {
    const tap = (sim: AvatarSim) => pokeAvatar(pokeAvatar(sim, "press"), "tap");
    const small = highest(tap(bot("idle", { temperament: calm })), 1);
    const big = highest(tap(bot("idle", { temperament: lively })), 1);
    expect(big).toBeGreaterThan(small * 1.5);
  });

  it("sends a curious bot's eye further, more often", () => {
    const incurious = gaze(bot("idle", { temperament: calm }), 60);
    const curious = gaze(bot("idle", { temperament: lively }), 60);
    expect(curious.across).toBeGreaterThan(incurious.across * 1.5);
  });

  it("does nothing more by itself at list size, however lively", () => {
    const { acts } = play(bot("idle", { temperament: lively, mood: mood("proud") }), 120, "quiet");
    expect(acts).toEqual([]);
  });
});

describe("a mood", () => {
  it("shows in the eye and the stance, and fades away when it ends", () => {
    const plain = avatarFace(bot("idle"));
    const proudSim = run(bot("idle", { mood: mood("proud") }), 3);
    const proud = avatarFace(proudSim);
    expect(proud.eyeLift).toBeLessThan(plain.eyeLift - 1);
    expect(proud.smile).toBeGreaterThan(plain.smile + 0.5);
    expect(proud.glint).toBeGreaterThan(0.3);

    const over = avatarFace(run(setAvatarBearing(proudSim, plainBearing), 5));
    expect(over.eyeLift).toBeCloseTo(plain.eyeLift, 1);
    expect(over.smile).toBeCloseTo(plain.smile, 1);
  });

  it("never shows while the bot waits on the operator or is stuck", () => {
    for (const state of ["waiting", "blocked"] as const) {
      const without = avatarFace(run(bot(state), 3));
      const with_ = avatarFace(run(bot(state, { mood: mood("content") }), 3));
      expect(with_.smile).toBeCloseTo(without.smile, 3);
      expect(with_.lidTop).toBeCloseTo(without.lidTop, 3);
    }
  });

  it("shows on a calm bot and a lively one in their own ways", () => {
    const slow = play(bot("idle", { temperament: calm, mood: mood("proud") }), 240);
    const quick = play(bot("idle", { temperament: lively, mood: mood("proud") }), 240);
    expect(slow.acts).toEqual(expect.arrayContaining(["preen"]));
    expect(slow.acts).not.toContain("tapDance");
    expect(quick.acts).toEqual(expect.arrayContaining(["bounce"]));
    expect(quick.acts).not.toContain("preen");
  });

  it("gives way to the next one only once it has faded out", () => {
    const proud = run(bot("idle", { mood: mood("proud") }), 3);
    const turning = run(setAvatarBearing(proud, { ...plainBearing, mood: mood("calm") }), 0.2);
    expect(turning.moodName).toBe("proud");
    expect(run(turning, 4).moodName).toBe("calm");
  });
});

describe("work", () => {
  const at = (work: AvatarWork | null) => bot("working", { work });

  it("moves the eye in a rhythm of its own for each kind", () => {
    const writing = trace(at("writing"), 10);
    const browsing = trace(at("browsing"), 10);
    const running = trace(at("running"), 10);
    const searching = trace(at("searching"), 10);
    const reading = trace(at("reading"), 10);
    const other = trace(at(null), 10);
    // Reading jumps along its lines and sweeps back to the start of the next, again and again.
    expect(sweepsBack(reading)).toBeGreaterThanOrEqual(6);
    expect(Math.min(...reading.ys)).toBeGreaterThan(0.1);
    // Writing keeps its eye low on its keys, and glances up between bursts.
    expect(share(writing.ys, (y) => y > 0.6)).toBeGreaterThan(0.5);
    expect(Math.min(...writing.ys)).toBeLessThan(0);
    // A command is watched, still.
    expect(spread(running.xs)).toBeLessThan(0.2);
    // A search darts far and fast; browsing looks across as far, slowly, resting on what it finds.
    expect(spread(searching.xs)).toBeGreaterThan(1);
    expect(spread(browsing.xs)).toBeGreaterThan(0.8);
    expect(speed(searching)).toBeGreaterThan(2 * speed(browsing));
    expect(share(stillness(browsing), (still) => still)).toBeGreaterThan(0.4);
    // Work of another kind neither reads in lines nor darts.
    expect(sweepsBack(other)).toBeLessThan(2);
    expect(speed(other)).toBeLessThan(speed(reading));
  });

  it("types in bursts while it writes, and bounces now and then while a command runs", () => {
    expect(play(at("writing"), 6).acts).toContain("keys");
    expect(play(at("running"), 20).acts).toContain("tap");
    expect(play(at(null), 20).acts).toEqual([]);
  });
});

describe("a bot held from outside", () => {
  it("shows only the pose it is held in, and its mood and work again once let go", () => {
    const busy = run(bot("working", { work: "reading", mood: mood("content") }), 3);
    const held = run(poseAvatar(busy, teamMotion.held), 3);
    expect(avatarFace(held).blush).toBeLessThan(0.02);
    expect(sweepsBack(trace(held, 10))).toBeLessThan(2);

    const letGo = run(poseAvatar(held, null), 3);
    expect(avatarFace(letGo).blush).toBeGreaterThan(0.2);
    expect(sweepsBack(trace(letGo, 10))).toBeGreaterThanOrEqual(6);
  });
});

describe("the hour", () => {
  it("is night late in the operator's evening and before dawn, and day otherwise", () => {
    expect(nightOf(14)).toBe(0);
    expect(nightOf(20)).toBe(0);
    expect(nightOf(23)).toBeGreaterThan(0.2);
    expect(nightOf(2)).toBe(0.7);
    expect(nightOf(9)).toBe(0);
  });

  it("makes an idle bot drowsier at night, and leaves one at work alone", () => {
    const lid = (state: AvatarState, night: number) =>
      avatarFace(run(bot(state, { night }), 3)).lidTop;
    expect(lid("idle", 0.7)).toBeGreaterThan(lid("idle", 0) + 0.12);
    expect(lid("working", 0.7)).toBeCloseTo(lid("working", 0), 3);
  });
});

describe("a team", () => {
  it("has an idle bot look at the teammate it is shown, and one at work keep to its work", () => {
    const glancing = run(setAvatarGlance(bot("idle"), { x: 0.85, y: 0.3 }), 1.5);
    expect(glancing.gazeX.x).toBeGreaterThan(0.6);
    const working = run(setAvatarGlance(bot("working"), { x: -0.85, y: -0.3 }), 1.5);
    expect(working.gazeX.x).toBeGreaterThan(-0.6);
  });

  it("nods toward the teammate it looks at", () => {
    const left = run(setAvatarGlance(bot("idle"), { x: -0.85, y: 0 }), 0.5);
    const nodded = pokeAvatar(left, "teamNod");
    expect(nodded.act).toBe("teamNod");
    expect(nodded.actSide).toBe(-1);
  });
});

describe("a glad face", () => {
  // A face with one eye and no mouth reads any arch in its middle as a mouth: a white one
  // bent up, or a glad eye with no smile under it, reads as a frown.
  const neverFrowns = (sim: AvatarSim, seconds: number) => {
    let next = sim;
    let glad = 0;
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      next = stepAvatar(next, 1 / 60, null);
      const face = avatarFace(next);
      for (const px of [32, 64, 96]) {
        const frame = avatarFrame("drop", face, px);
        if (frame.arcOpacity > 0) expect(face.curve).toBeLessThanOrEqual(0);
        if (frame.happyOpacity > 0) {
          glad += 1;
          expect(frame.smile).not.toBe("");
        }
      }
    }
    return glad;
  };

  it("smiles under its eye, and never shows a frown, in its moments and its answers to taps", () => {
    let glad = 0;
    for (const temperament of [calm, plainBearing.temperament, lively]) {
      const idle = bot("idle", { temperament });
      for (const moment of ["done", "first", "milestone", "composed"] as const) {
        glad += neverFrowns(pokeAvatar(idle, moment), 3);
      }
      for (const id of ["a", "b", "c", "d", "e", "f"]) {
        const tapped = pokeAvatar(pokeAvatar(bot("idle", { temperament }, id), "press"), "tap");
        glad += neverFrowns(tapped, 3);
      }
    }
    expect(glad).toBeGreaterThan(0);
  });

  it("smiles in every glad mood", () => {
    for (const name of ["proud", "relieved", "content"] as const) {
      const face = avatarFace(run(bot("idle", { mood: mood(name) }), 3));
      expect(avatarFrame("drop", face, 64).smile).not.toBe("");
      expect(face.shut).toBe(0);
    }
  });
});
