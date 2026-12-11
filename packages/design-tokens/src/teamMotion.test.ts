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
import {
  type Flight,
  flightLanded,
  type FlightPlace,
  flightStart,
  flightStep,
  poseAvatar,
  teamMotion,
} from "./teamMotion.ts";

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

/** `flight` flown at 60 frames a second toward where `to` says the place is at each frame, until it lands. */
const fly = (flight: Flight, to: (frame: number) => FlightPlace) => {
  let now = flight;
  const path: Array<Flight> = [];
  for (let frame = 0; frame < 240; frame++) {
    now = flightStep(now, to(frame), 1 / 60);
    path.push(now);
    if (flightLanded(now, to(frame))) return { landed: true, frames: frame + 1, path };
  }
  return { landed: false, frames: 240, path };
};

describe("a face thrown into a room's picture", () => {
  const from: FlightPlace = { x: 200, y: 400, scale: 1.04 };
  const to: FlightPlace = { x: 40, y: 120, scale: 1.2 };

  it("rises off the straight way, and lands in its place within a second", () => {
    const { landed, frames, path } = fly(flightStart(from, to), () => to);
    expect(landed).toBe(true);
    expect(frames).toBeLessThan(60);
    const last = path.at(-1);
    expect(last?.scale.x).toBeCloseTo(to.scale, 2);
    // How far above the straight line from `from` to `to` it went: it curves.
    const above = Math.max(
      ...path.map(({ x, y }) => {
        const along = (x.x - from.x) / (to.x - from.x);
        return from.y + (to.y - from.y) * along - y.x;
      }),
    );
    expect(above).toBeGreaterThan(10);
  });

  it("bends toward a place that moves while it flies, and lands there", () => {
    const moved: FlightPlace = { x: 40, y: 260, scale: 1.2 };
    const { landed, path } = fly(flightStart(from, to), (frame) => (frame < 12 ? to : moved));
    expect(landed).toBe(true);
    const last = path.at(-1);
    expect(last?.x.x).toBeCloseTo(moved.x, 0);
    expect(last?.y.x).toBeCloseTo(moved.y, 0);
  });
});
