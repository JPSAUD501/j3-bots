// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  MAX_LABEL_LENGTH,
  MAX_SCREEN_NAMES,
  type ScreenArea,
  type ScreenNames,
  type ScreenPoint,
} from "@j3-bots/contracts";
import type { ScreenSpot } from "@j3-bots/desktop-bridge/screen";
import type * as Effect from "effect/Effect";
import { areaOn, contains, pointOn, type Rectangle, type Size } from "./geometry.ts";
import type { SystemPoint, Thing } from "./hands/hands.ts";
import { wordsOf } from "./words.ts";

// What the app in use says can be pressed in it, by its places on a picture.
// It is known a moment after the picture, seconds before the model has named
// what it sees, and its places are exact. The model knows what needs care, so
// what it says of the same names counts for more.

/** Of more words, a name is a whole row read out, which nobody says. */
const MOST_WORDS = 8;
/** How far from the middle of a thing the model may aim and mean it, in a picture's pixels. */
const AIMED_NEAR = 48;
/** How far past the edge of a thing it may still be meant, in the same. */
const AIM_SLIPS = 4;

/** A thing on the screen, and where to press it. */
export interface Place {
  readonly name: string;
  readonly at: ScreenPoint;
}

/** A thing that can be pressed, on a picture. */
export interface Placed {
  readonly name: string;
  /** Its middle; null when that is out of the picture, or another thing's. */
  readonly at: ScreenPoint | null;
  /** All of it; null when a part of that is out of the picture. */
  readonly area: ScreenArea | null;
  /** A press of it only leads somewhere, so it needs no word of the model's. */
  readonly leads: boolean;
}

/** What a run needs of the app to know what can be pressed. */
export interface ThingsPort {
  /**
   * What can be pressed in the app the person is in, on `picture`, which shows
   * the screen as it is now; `whole` when nothing of it is missing. An app
   * that says nothing of itself, as a game, has none and is not `whole`.
   */
  readonly on: (
    picture: Size,
  ) => Effect.Effect<{ readonly placed: ReadonlyArray<Placed>; readonly whole: boolean }>;
  /** The names of what is at a spot of the screen now; none when that is not told in time. */
  readonly namesAt: (at: ScreenSpot) => Effect.Effect<ReadonlyArray<string>>;
}

/** A name as it is said, without a count beside it. */
const saidOf = (name: string): string =>
  name
    .replace(/\s+/g, " ")
    .replace(/ ?\(\d+\+?\)$/, "")
    .trim();

/** What two names that are said the same have in common. */
const keyOf = (name: string): string => wordsOf(saidOf(name)).join(" ");

const holds = (outer: Rectangle, inner: Rectangle): boolean =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/**
 * `things` on a `picture` of the screen at `on`, in the units they are placed
 * in. One on another screen is not there: the bot was never shown that.
 */
export const placedOf = (
  things: ReadonlyArray<Thing>,
  on: Rectangle,
  picture: Size,
): ReadonlyArray<Placed> => {
  const toPicture = (at: SystemPoint) => pointOn(at, on, picture);
  const named = things
    .filter(({ area }) => areaOn(area, on, picture) !== null)
    .map((thing) => ({ ...thing, key: keyOf(thing.name) }))
    .filter(({ key }) => key !== "");
  // A row and the link that is all there is in it are one thing: the inner of the two.
  const single = named.filter(
    (one, nth) =>
      !named.some(
        (other, its) =>
          its !== nth &&
          other.key === one.key &&
          holds(one.area, other.area) &&
          (its > nth || !holds(other.area, one.area)),
      ),
  );
  return single.map((one) => {
    const { x, y, width, height } = one.area;
    const middle = { x: x + width / 2, y: y + height / 2 };
    const isTaken = single.some(
      (other) => other !== one && holds(one.area, other.area) && contains(other.area, middle),
    );
    const from = toPicture({ x, y });
    const to = toPicture({ x: x + width - 1, y: y + height - 1 });
    return {
      name: saidOf(one.name),
      at: isTaken ? null : toPicture(middle),
      area: from === null || to === null ? null : { from, to },
      leads: one.leads,
    };
  });
};

/** Whether `at` is on `area`, or slipped just off it. */
const isOn = (at: ScreenPoint, { from, to }: ScreenArea): boolean =>
  at.x >= from.x - AIM_SLIPS &&
  at.x <= to.x + AIM_SLIPS &&
  at.y >= from.y - AIM_SLIPS &&
  at.y <= to.y + AIM_SLIPS;

/** Where to press what the model aimed at: the middle of the one thing of that name there, or where it said. */
export const aimedAt = (
  at: ScreenPoint,
  name: string,
  placed: ReadonlyArray<Placed>,
): ScreenPoint => {
  const near = placed.flatMap((one) =>
    one.at !== null &&
    one.area !== null &&
    isOn(at, one.area) &&
    keyOf(one.name) === keyOf(name) &&
    Math.hypot(one.at.x - at.x, one.at.y - at.y) <= AIMED_NEAR
      ? [one.at]
      : [],
  );
  const [one, other] = near;
  return one === undefined || other !== undefined ? at : one;
};

/**
 * The names that need care, which the model gives no place: they keep it until
 * it gives them one, as a new picture is read before the model has seen it.
 */
export const carefulOf = (before: ReadonlySet<string>, told: ScreenNames): ReadonlySet<string> => {
  const careful = new Set(before);
  for (const { name, at } of told) {
    if (at === null) careful.add(keyOf(name));
    else careful.delete(keyOf(name));
  }
  return careful;
};

/**
 * All that is known by name on a picture, each name once: as the model `told`
 * it, and else as it was `placed`. What was placed has no place here, and so is
 * pressed only once the model gives it one, when two have its name, when it is
 * `careful`, and when a press of it may do more than lead somewhere.
 */
export const merged = (
  placed: ReadonlyArray<Placed>,
  told: ScreenNames,
  careful: ReadonlySet<string>,
): ScreenNames => {
  const names = new Map<string, ScreenNames[number]>();
  for (const { name, at } of told) {
    const key = keyOf(name);
    if (key === "") continue;
    names.set(key, { name, at: at === null || names.has(key) ? null : aimedAt(at, name, placed) });
  }
  const byModel = new Set(names.keys());
  for (const { name, at, leads } of placed) {
    const key = keyOf(name);
    if (byModel.has(key) || wordsOf(name).length > MOST_WORDS) continue;
    if (name.length > MAX_LABEL_LENGTH) continue;
    names.set(key, { name, at: leads && !careful.has(key) && !names.has(key) ? at : null });
  }
  return [...names.values()].slice(0, MAX_SCREEN_NAMES);
};

/** Whether `name` is one of the names of what is `there`. */
export const isAmong = (name: string, there: ReadonlyArray<string>): boolean =>
  there.some((one) => keyOf(one) === keyOf(name));
