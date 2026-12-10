// SPDX-License-Identifier: AGPL-3.0-or-later
import { type AvatarBeat, type AvatarPose, type AvatarSim, handOverLaugh } from "./avatarMotion.ts";

/**
 * How a bot behaves while the operator puts it together with others by hand
 * (decision 0188), the same on every client's drag. Picked up, it is
 * frightened: its eye wide on a small pupil, its mouth dropped open, its
 * antenna stiff, trembling (`poseAvatar` with `held`). Over a bot it would
 * form a room with, the two look at each other and it calms a little
 * (`heldFacing`, `facing`). Over a room with no place left, it shakes its
 * head (`playAvatar` with `refuse`, over the pose). Set down where it was
 * carried, it lets go of the pose, breathes out, hops and smiles (`relief`).
 * Only the drag uses these: an avatar anywhere else never sees them.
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
} as const satisfies {
  readonly held: AvatarPose;
  readonly heldFacing: AvatarPose;
  readonly facing: AvatarPose;
  readonly relief: ReadonlyArray<AvatarBeat>;
  readonly refuse: ReadonlyArray<AvatarBeat>;
};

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
