// SPDX-License-Identifier: AGPL-3.0-or-later
import type { RosterItemKey } from "@j3-bots/contracts";
import type { ComponentRef, RefObject } from "react";
import type { View } from "react-native";
import type { AvatarHandle } from "../avatar/BotAvatar.tsx";

/**
 * How a row or tile looks while a bot is held: faded where the held bot was
 * picked up, outlined where letting go would put it, outlined in `blocked`
 * where a full room turns it down.
 */
export type Mark = "source" | "over" | "full";

/**
 * The marks of the rows and tiles, which each reads by its own key: a drag
 * that moves from one row to the next draws those two again, not the list.
 */
export class Marks {
  private readonly marks = new Map<string, Mark>();
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly of = (key: string): Mark | null => this.marks.get(key) ?? null;

  set(key: string, mark: Mark | null): void {
    if (this.of(key) === mark) return;
    if (mark === null) this.marks.delete(key);
    else this.marks.set(key, mark);
    for (const listener of this.listeners) listener();
  }
}

/** Where a row or tile is drawn in a roster list: one entry is one place, so one key. */
export type DropShape = "row" | "tile";

/** A bot or room a held bot can be put on, where it is drawn in the list. */
export interface DropTarget {
  readonly key: string;
  readonly item: RosterItemKey;
  readonly shape: DropShape;
  readonly view: RefObject<ComponentRef<typeof View> | null>;
  /** A bot's face, which looks at the bot held over it. */
  readonly avatar: RefObject<AvatarHandle | null> | null;
}

/** A box on screen, in window coordinates (`measureInWindow`). */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where `view` is on screen now, or null once it is gone. */
export const measured = (view: ComponentRef<typeof View> | null): Promise<Rect | null> =>
  new Promise((resolve) => {
    if (view === null) {
      resolve(null);
      return;
    }
    view.measureInWindow((x, y, width, height) =>
      resolve(width === 0 && height === 0 ? null : { x, y, width, height }),
    );
  });
