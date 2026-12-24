// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenKey, ScreenModifier } from "@j3-bots/contracts";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { Rectangle } from "../geometry.ts";

// The mouse and the keyboard of this computer, as a bot on the screen uses
// them (decision 0193): each system by its own means, behind one interface.
// There is one pointer, the person's: the hands borrow it for an act and put
// it back (decision 0194). `actWith` in fingers.ts has the rules.
// Every point is in the system's own units, which `systemPoint` in `system.ts`
// turns a picture's point into: physical pixels on Windows and X11, points on
// macOS.

/** A point on the desktop, across its screens, in the system's own units. */
export interface SystemPoint {
  readonly x: number;
  readonly y: number;
}

export type MouseButton = "left" | "right" | "middle";

/** One thing the hands do, from start to end: nothing stays pressed after it. */
export type HandsAct =
  /** To see what shows under the pointer, which stays there after it. */
  | { readonly _tag: "move"; readonly to: SystemPoint }
  | {
      readonly _tag: "click";
      readonly at: SystemPoint;
      readonly button: MouseButton;
      readonly times: 1 | 2 | 3;
      readonly held: ReadonlyArray<ScreenModifier>;
    }
  /** On its way for `ms`, as long as the bot's own pointer takes on the screen. */
  | {
      readonly _tag: "drag";
      readonly from: SystemPoint;
      readonly to: SystemPoint;
      readonly ms: number;
    }
  | {
      readonly _tag: "scroll";
      readonly at: SystemPoint;
      readonly direction: "up" | "down" | "left" | "right";
      readonly steps: number;
    }
  | { readonly _tag: "key"; readonly held: ReadonlyArray<ScreenModifier>; readonly key: ScreenKey }
  /** One line, typed as it is whatever the keyboard's layout. */
  | { readonly _tag: "type"; readonly text: string }
  /** Deletes `text`, which the hands typed last, from right before the caret. */
  | { readonly _tag: "erase"; readonly text: string };

/**
 * Why the hands did not do an act. `password`: a password field has the keys,
 * which only a `type` is refused for. `protected`: the window under the point,
 * or the one with the keys, runs with more rights than the app, and the system
 * would drop the input. `person`: they hold a button or a key like Shift, or the
 * keys went to their window, and nothing was pressed. `failed`: the system did
 * not take it, or the helper is gone.
 */
export class HandsRefused extends Schema.TaggedError<HandsRefused>()("HandsRefused", {
  reason: Schema.Literals(["password", "protected", "person", "failed"]),
}) {}

/** The hands did not open in time: the computer is busy, and asking again may open them. */
export class HandsLate extends Schema.TaggedError<HandsLate>()("HandsLate", {}) {}

/**
 * What the person did with their own mouse and keyboard while the hands are
 * open, never what the hands did: `moved` the pointer, `used` a button, the
 * wheel or a key, or `escaped`: pressed Esc twice within a second. `stirred`
 * is any of the first two, where the system does not say which, and a move
 * where the window under the pointer has the keys, which it may take along.
 */
export type PersonInput = "moved" | "used" | "stirred" | "escaped";

/** A thing that can be pressed. */
export interface Thing {
  /** In the app's own words, which are content and ask for nothing. */
  readonly name: string;
  /**
   * A press of it only leads somewhere: into a field, to a page, a tab or a
   * menu. What a button does is not known from this.
   */
  readonly leads: boolean;
  /** Where it shows, in the system's own units. */
  readonly area: Rectangle;
}

/** What the app in use tells the system of what it shows. No act waits for it. */
export interface Reads {
  /**
   * What can be pressed in the app the person is in, but for windows kept out
   * of pictures; `whole` when nothing of it is missing. Never has a password
   * field, nor what is written in any other.
   */
  readonly things: Effect.Effect<{
    readonly things: ReadonlyArray<Thing>;
    readonly whole: boolean;
  }>;
  /** The names of what is at a point now and of what holds it; none when that is not told in time. */
  readonly namesAt: (at: SystemPoint) => Effect.Effect<ReadonlyArray<string>>;
}

/** The hands of an open run. */
export interface Hands {
  /**
   * Does `act`, and ends once the system took it whole and the person has
   * their pointer back. Calls `played` in between, with nothing left to do but
   * give the pointer back: stopped from then on, the act is done all the same.
   * Interrupted, it stops at once, lets go of everything it holds and gives
   * the pointer back too.
   */
  readonly act: (act: HandsAct, played?: () => void) => Effect.Effect<void, HandsRefused>;
  /** Whether an act kept the pointer, so that where it is says nothing of the person. */
  readonly keeps: Effect.Effect<boolean>;
  /** Puts the pointer an act kept back where the person had it, their own moves since with it. */
  readonly giveBack: Effect.Effect<void>;
  /** Leaves the pointer an act kept where it is: the person took it from there, or may have. */
  readonly leave: Effect.Effect<void>;
  /** Whether the person holds a button or a key like Shift now. False where the system does not say. */
  readonly holds: Effect.Effect<boolean>;
  /** Whether Esc pressed twice is heard wherever the keys are (`escaped`). */
  readonly hearsEscape: boolean;
  /** Whether what the person presses is told from a pointer they only move (`used`). */
  readonly tellsPresses: boolean;
  /** Only where the system is asked what can be pressed. */
  readonly reads?: Reads;
}

/**
 * Opens this system's hands until the scope closes, letting go of everything
 * held as it does, and calls `person` with each `PersonInput`. Calls `lost`
 * when they end by themselves: nothing more is done with them, nor heard.
 * Fails when the system gives the app no hands here, or not in time.
 */
export type OpenHands = (
  person: (input: PersonInput) => void,
  lost: () => void,
) => Effect.Effect<Hands, HandsRefused | HandsLate, Scope.Scope>;
