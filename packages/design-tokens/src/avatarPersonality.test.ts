// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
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
    expect(proud.cheek).toBeGreaterThan(plain.cheek + 0.2);
    expect(proud.glint).toBeGreaterThan(0.3);

    const over = avatarFace(run(setAvatarBearing(proudSim, plainBearing), 5));
    expect(over.eyeLift).toBeCloseTo(plain.eyeLift, 1);
    expect(over.cheek).toBeCloseTo(plain.cheek, 1);
  });

  it("never shows while the bot waits on the operator or is stuck", () => {
    for (const state of ["waiting", "blocked"] as const) {
      const without = avatarFace(run(bot(state), 3));
      const with_ = avatarFace(run(bot(state, { mood: mood("content") }), 3));
      expect(with_.cheek).toBeCloseTo(without.cheek, 3);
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

  it("holds the eye its own way for each kind", () => {
    const writing = gaze(at("writing"), 10);
    const browsing = gaze(at("browsing"), 10);
    const running = gaze(at("running"), 10);
    const searching = gaze(at("searching"), 10);
    const reading = gaze(at("reading"), 10);
    // Writing looks down at its keys; browsing scrolls a page; a command is watched, still;
    // a search sweeps from side to side; reading runs along lines.
    expect(writing.y).toBeGreaterThan(0.6);
    expect(browsing.upDown).toBeGreaterThan(0.5);
    expect(running.across).toBeLessThan(0.2);
    expect(searching.across).toBeGreaterThan(1);
    expect(reading.across).toBeGreaterThan(0.8);
    expect(reading.y).toBeGreaterThan(0.3);
  });

  it("types in bursts while it writes, and bounces now and then while a command runs", () => {
    expect(play(at("writing"), 6).acts).toContain("keys");
    expect(play(at("running"), 20).acts).toContain("tap");
    expect(play(at(null), 20).acts).toEqual([]);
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
