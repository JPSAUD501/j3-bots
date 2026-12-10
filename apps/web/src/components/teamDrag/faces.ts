// SPDX-License-Identifier: AGPL-3.0-or-later
import type { RefCallback } from "react";
import type { AvatarHandle, RoomAvatarHandle } from "../avatar/BotAvatar";

/** A face a drag can move: a bot's, which looks and hops, or a room's, which only answers. */
export type Face = AvatarHandle | RoomAvatarHandle;

/**
 * The faces of the roster's rows, tiles and rail, by the key their row
 * carries (`data-roster-row`): a row that rises makes its bot hop, and a drag
 * turns the eye of the bot it is over, or has a full room shake its head.
 * One key may show in several places at once, as a pinned bot's tile and its
 * row: each place's face is kept.
 */
export class FaceRegistry {
  private readonly faces = new Map<string, Set<Face>>();
  private readonly refs = new Map<string, RefCallback<Face>>();

  /** The face's ref, the same from render to render, so React keeps it attached. */
  ref(key: string): RefCallback<Face> {
    const known = this.refs.get(key);
    if (known !== undefined) return known;
    const ref: RefCallback<Face> = (face) => {
      if (face === null) return;
      const all = this.faces.get(key) ?? new Set<Face>();
      all.add(face);
      this.faces.set(key, all);
      return () => {
        all.delete(face);
        if (all.size === 0 && this.faces.get(key) === all) this.faces.delete(key);
      };
    };
    this.refs.set(key, ref);
    return ref;
  }

  /** Every face shown for the key now. */
  of(key: string): ReadonlyArray<Face> {
    return [...(this.faces.get(key) ?? [])];
  }

  hop(key: string): void {
    for (const face of this.of(key)) face.poke("hop");
  }
}

/** Whether the face is a bot's, which can be held and turn its eye. */
export const isBotFace = (face: Face): face is AvatarHandle => "hold" in face;
