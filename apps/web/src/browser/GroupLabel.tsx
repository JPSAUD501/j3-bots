// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LitFace } from "@j3-bots/client-runtime/presentation";
import type { BotColor } from "@j3-bots/design-tokens";
import { cn } from "../lib/cn";
import { Faces } from "./Faces";

/** How big a face is on a group's label: a 15 px face in a 24 px chip. */
export const GROUP_FACE_SIZE = 15;

/**
 * A group of tabs' mark and name, as its chip on the strip and its card in a
 * phone's tab list show them: the faces of the bots on its tabs now, lit as
 * they are there, or, with no bot on them, a dot of its color; then its name,
 * which a group may not have. Its color is in the dot and the line under its
 * tabs, never a fill. `measuring`: drawn out of sight to be measured, with
 * room for the faces and none of their drawing.
 */
export function GroupLabel({
  title,
  color,
  faces,
  measuring = false,
}: {
  readonly title: string;
  readonly color: BotColor;
  readonly faces: ReadonlyArray<LitFace>;
  readonly measuring?: boolean;
}) {
  return (
    <>
      {faces.length === 0 ? (
        <span
          aria-hidden
          className={cn("shrink-0 rounded-full", title === "" ? "size-3" : "size-2.5")}
          style={{ background: `var(--bot-${color})` }}
        />
      ) : measuring ? (
        // Two faces overlap by 6 px.
        <span style={{ width: GROUP_FACE_SIZE * faces.length - 6 * (faces.length - 1) }} />
      ) : (
        <Faces faces={faces} size={GROUP_FACE_SIZE} />
      )}
      {title !== "" && <span className="truncate">{title}</span>}
    </>
  );
}
