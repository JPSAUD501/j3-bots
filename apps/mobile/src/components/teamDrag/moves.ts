// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AvatarPose,
  type AvatarSim,
  playAvatar,
  poseAvatar,
  teamMotion,
} from "@j3-bots/design-tokens";

/**
 * What the drag asks of a bot's face (`teamMotion`), as the worklets its
 * avatar runs where it is stepped (`AvatarHandle.change`).
 */

/** Holds the face in `to`, or lets it go with null. */
export const posed =
  (to: AvatarPose | null) =>
  (sim: AvatarSim): AvatarSim => {
    "worklet";
    return poseAvatar(sim, to);
  };

/** Over a room with no place left: it shakes its head, still held. */
export const refusing = (sim: AvatarSim): AvatarSim => {
  "worklet";
  return playAvatar(sim, teamMotion.refuse);
};

/** Set down where it was carried: it lets go, breathes out, hops and smiles. */
export const relieved = (sim: AvatarSim): AvatarSim => {
  "worklet";
  return playAvatar(poseAvatar(sim, null), teamMotion.relief);
};
