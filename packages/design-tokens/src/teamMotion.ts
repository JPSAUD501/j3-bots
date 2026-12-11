// SPDX-License-Identifier: AGPL-3.0-or-later
import { type AvatarBeat, type AvatarPose, type AvatarSim, handOverLaugh } from "./avatarMotion.ts";
import { spring, type Spring } from "./springs.ts";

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
 * - `flight`: let go on a bot or a room, its face flies on `spring` into the
 *   place it takes in the room's picture (`roomPicture`), along a curve
 *   lifted by `arc` of the way at its middle (`flightAt`), as the card fades.
 * - `picture`: when a room's members change, its faces travel to their new
 *   places on `spring`; a face that joins grows in from `enter` of its size.
 * - `building`: while the server says a formed room's team is still
 *   building (`formationPhase`), its faces melt into one soft blob of their
 *   colors that swirls once every `swirl` seconds, with one eye. Ready, it
 *   splits back into the faces, each from the middle, and a thin ring of
 *   their colors grows from `ring.from` to `ring.to` of the picture as it
 *   fades.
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
  flight: { spring: spring(1.7, 0.6), arc: 0.28 },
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
  readonly flight: { readonly spring: Spring; readonly arc: number };
  readonly picture: { readonly spring: Spring; readonly enter: number };
  readonly building: {
    readonly swirl: number;
    readonly melt: number;
    readonly ring: { readonly from: number; readonly to: number; readonly seconds: number };
  };
  readonly swap: { readonly blur: number; readonly seconds: number; readonly stagger: number };
};

/**
 * Where a face flying from `from` to `to` (`teamMotion.flight`) is when its
 * spring is at `progress`, which overshoots 1 before it settles: along the
 * line between them, lifted into an arc of `flight.arc` of the way at its
 * middle, so it is thrown rather than slid.
 */
export function flightAt(
  progress: number,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
): { readonly x: number; readonly y: number } {
  "worklet";
  const way = Math.hypot(to.x - from.x, to.y - from.y);
  const along = Math.min(1, Math.max(0, progress));
  return {
    x: from.x + (to.x - from.x) * progress,
    y:
      from.y + (to.y - from.y) * progress - way * teamMotion.flight.arc * Math.sin(Math.PI * along),
  };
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
