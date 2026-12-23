// SPDX-License-Identifier: AGPL-3.0-or-later
import { doubleEscape } from "./doubleEscape.ts";
import type { PersonInput } from "./hands.ts";

/**
 * What the hardware says at one moment: how many times the pointer moved and
 * a button, the wheel or a key was used since the computer started, and
 * whether Esc is down. `at` is when, in milliseconds.
 */
export interface Reading {
  readonly at: number;
  readonly moved: number;
  readonly used: number;
  readonly escape: boolean;
}

/**
 * What the person did between each reading and the one before, by its counts.
 * The first tells nothing: it is what the others are held against.
 */
export const personFrom = (): ((reading: Reading) => ReadonlyArray<PersonInput>) => {
  const pressed = doubleEscape();
  let before: Reading | null = null;
  return (reading) => {
    const last = before;
    before = reading;
    if (last === null) return [];
    const inputs: Array<PersonInput> = [];
    if (reading.moved !== last.moved) inputs.push("moved");
    // Esc counts as it goes down: held, it keeps repeating.
    const escape = reading.escape && !last.escape;
    if (escape || (reading.used !== last.used && !reading.escape)) {
      inputs.push(pressed(escape, reading.at));
    } else if (reading.used !== last.used) inputs.push("used");
    return inputs;
  };
};
