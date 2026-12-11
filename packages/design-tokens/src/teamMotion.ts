// SPDX-License-Identifier: AGPL-3.0-or-later
import { type AvatarBeat, type AvatarPose, type AvatarSim, handOverLaugh } from "./avatarMotion.ts";
import { spring, type Spring, springStep, type SpringState } from "./springs.ts";

/**
 * How a bot behaves while the operator puts it together with others by hand
 * (decision 0188), the same on every client's drag. Picked up, it is
 * frightened: its eye wide on a small pupil, its mouth dropped open, its
 * antenna stiff, trembling (`poseAvatar` with `held`). Over a bot it would
 * form a room with, the two look at each other and it calms a little
 * (`heldFacing`, `facing`). Over a room with no place left, it shakes its
 * head (`playAvatar` with `refuse`, over the pose). Set down where it was
 * carried, it lets go of the pose, breathes out, hops and smiles (`relief`).
 *
 * Around the faces, the same choreography on every client:
 *
 * - `lift`: the row it is picked up from lifts as a card, `scale` larger
 *   over a wide soft shadow, and what stays in its place shows at `source`.
 * - `flight`: let go on a bot or a room, its face is thrown into the place
 *   it takes in the room's picture (`roomPicture`), on `spring` along each
 *   axis, pushed across its way at `kick` times its length a second so it
 *   curves (`flightStart`, `flightStep`). The place may move while it flies,
 *   as the room's row comes into the list, and it bends toward it.
 * - `picture`: when a room's members change, its faces travel to their new
 *   places on `spring`; a face that joins grows in from `enter` of its size.
 * - `building`: while the server says a formed room's team is still
 *   building (`formationPhase`), its faces melt into one soft blob of their
 *   colors, a part for each, that swirls once every `swirl` seconds, with two
 *   eyes. Ready, it splits back into the faces, each from the middle, and a
 *   thin ring of their colors grows from `ring.from` to `ring.to` of the
 *   picture as it fades.
 * - `greet`: once the team is ready, each face blinks, looks at the others
 *   and bounces once, then rests.
 * - `swap`: what a formed room's row says changes with the old words
 *   blurring out as the new ones blur in, `stagger` ms after.
 *
 * Only the drag and a room being built use these: an avatar anywhere else
 * never sees them. Under reduced motion, every one of them is a fade.
 */
export const teamMotion = {
  held: {
    lid: 0,
    lidBottom: 0,
    wide: -2.8,
    mouth: 0.4,
    tall: 0.04,
    perk: 5,
    shake: 1.7,
    sway: 0.7,
  },
  heldFacing: {
    lid: 0,
    lidBottom: 0,
    wide: -0.8,
    mouth: 0.2,
    tall: 0.02,
    perk: 2.2,
    shake: 0.8,
    sway: 0.3,
    look: [-0.55, -0.45],
  },
  facing: { wide: 0.9, look: [0.15, -0.75] },
  relief: [
    { until: 0.14, duck: 4, lid: 0.55 },
    { until: 0.6, launch: 6, happy: 1, tall: 0.03 },
    { until: 1.15, smile: 1, lid: 0, lean: -3 },
  ],
  refuse: [
    { until: 0.06, duck: 1.5 },
    { until: 0.62, shake: 7, lid: 0.22, look: [0, 0.15] },
    { until: 0.85, lid: 0 },
  ],
  greet: [
    { until: 0.1, lid: 1, lidBottom: 0.6 },
    { until: 0.22, lid: 0, lidBottom: 0 },
    { until: 0.85, look: [0.85, -0.05], wide: 0.6, smile: 0.6 },
    { until: 1.0, duck: 3.5, look: [0.85, -0.05], smile: 0.6 },
    { until: 1.45, launch: 4, smile: 1, look: [0.4, -0.2] },
    { until: 1.9, smile: 0.4 },
  ],
  lift: { scale: 1.04, source: 0.35 },
  flight: { spring: spring(1.8, 0.68), kick: 2.5 },
  picture: { spring: spring(3.2, 0.62), enter: 0.3 },
  building: { swirl: 5.5, melt: 0.45, ring: { from: 1, to: 1.75, seconds: 0.75 } },
  swap: { blur: 5, seconds: 0.36, stagger: 80 },
} as const satisfies {
  readonly held: AvatarPose;
  readonly heldFacing: AvatarPose;
  readonly facing: AvatarPose;
  readonly relief: ReadonlyArray<AvatarBeat>;
  readonly refuse: ReadonlyArray<AvatarBeat>;
  readonly greet: ReadonlyArray<AvatarBeat>;
  readonly lift: { readonly scale: number; readonly source: number };
  readonly flight: { readonly spring: Spring; readonly kick: number };
  readonly picture: { readonly spring: Spring; readonly enter: number };
  readonly building: {
    readonly swirl: number;
    readonly melt: number;
    readonly ring: { readonly from: number; readonly to: number; readonly seconds: number };
  };
  readonly swap: { readonly blur: number; readonly seconds: number; readonly stagger: number };
};

/** A point on the page and how large a face is drawn there. */
export interface FlightPlace {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

/** A face in flight (`teamMotion.flight`): where its middle is and its scale, each on the spring. */
export interface Flight {
  readonly x: SpringState;
  readonly y: SpringState;
  readonly scale: SpringState;
}

/**
 * A face thrown from `from` toward `to`: still, but for a push across its
 * way of `flight.kick` times the way's length a second, to the side that
 * rises (to the right, on a way straight up or down), so it curves.
 */
export function flightStart(from: FlightPlace, to: FlightPlace): Flight {
  "worklet";
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const way = Math.hypot(dx, dy);
  // Across the way, to the side whose push rises; on a way straight up or down, to the right.
  const across = dx !== 0 ? -Math.sign(dx) : dy > 0 ? -1 : 1;
  const push = teamMotion.flight.kick * across;
  return {
    x: { x: from.x, v: way === 0 ? 0 : -dy * push },
    y: { x: from.y, v: way === 0 ? 0 : dx * push },
    scale: { x: from.scale, v: 0 },
  };
}

/**
 * `flight` after `seconds`, pulled toward `to`. A `to` that moved since the
 * last step bends the flight toward it: the face goes on from where it is,
 * at the speed it has.
 */
export function flightStep(flight: Flight, to: FlightPlace, seconds: number): Flight {
  "worklet";
  const { frequency, damping } = teamMotion.flight.spring;
  return {
    x: springStep(flight.x, to.x, frequency, damping, seconds),
    y: springStep(flight.y, to.y, frequency, damping, seconds),
    scale: springStep(flight.scale, to.scale, frequency, damping, seconds),
  };
}

/** Whether `flight` has come to rest at `to`: within half a pixel, barely moving, at its size. */
export function flightLanded(flight: Flight, to: FlightPlace): boolean {
  "worklet";
  return (
    Math.hypot(flight.x.x - to.x, flight.y.x - to.y) < 0.5 &&
    Math.hypot(flight.x.v, flight.y.v) < 15 &&
    Math.abs(flight.scale.x - to.scale) < 0.005 &&
    Math.abs(flight.scale.v) < 0.05
  );
}

/**
 * `sim` held in `pose` from outside, or let go with null: its face and body
 * keep the pose until then, as a bot the operator has picked up. Whatever it
 * was doing stops.
 */
export function poseAvatar(sim: AvatarSim, pose: AvatarPose | null): AvatarSim {
  "worklet";
  if (pose === null) return sim.pose === null ? sim : { ...sim, pose: null, quietSince: sim.time };
  return {
    ...handOverLaugh(sim),
    pose,
    pressed: false,
    act: null,
    actSide: 1,
    quietSince: sim.time,
  };
}
