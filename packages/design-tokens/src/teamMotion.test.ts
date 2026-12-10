// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import {
  avatarBusy,
  avatarFace,
  avatarSeed,
  createAvatar,
  playAvatar,
  stepAvatar,
  type AvatarSim,
} from "./avatarMotion.ts";
import { poseAvatar, teamMotion } from "./teamMotion.ts";

/** `sim` stepped at 60 frames a second for `seconds`, and whether it began an act of its own meanwhile. */
const play = (sim: AvatarSim, seconds: number) => {
  let next = sim;
  let acted = false;
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    const before = next.act;
    next = stepAvatar(next, 1 / 60, null);
    acted ||= next.act !== null && next.act !== before;
  }
  return { sim: next, acted };
};

const run = (sim: AvatarSim, seconds: number) => play(sim, seconds).sim;

/** How wide its eye is drawn. */
const pupil = (sim: AvatarSim) => avatarFace(sim).pupil;

const idle = () => run(createAvatar(avatarSeed("bot-1"), "idle"), 0.5);

describe("a bot held in a pose", () => {
  it("keeps it, with none of its own acts, until let go", () => {
    const rest = idle();
    const { sim: held, acted } = play(poseAvatar(rest, teamMotion.held), 30);
    expect(acted).toBe(false);
    expect(avatarBusy(held)).toBe(true);
    expect(pupil(held)).toBeLessThan(pupil(rest) - 1.5);

    const letGo = run(poseAvatar(held, null), 2);
    expect(Math.abs(pupil(letGo) - pupil(rest))).toBeLessThan(0.3);
  });

  it("plays a move given to it, then shows the pose again", () => {
    const held = run(poseAvatar(idle(), teamMotion.held), 1);
    const refusing = run(playAvatar(held, teamMotion.refuse), 0.3);
    expect(refusing.act).not.toBeNull();

    const after = run(refusing, 1);
    expect(after.act).toBeNull();
    expect(after.pose).toBe(teamMotion.held);
    expect(pupil(after)).toBeLessThan(pupil(idle()) - 1.5);
  });
});
