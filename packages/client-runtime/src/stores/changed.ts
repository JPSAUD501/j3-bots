// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Routine, RoutineId } from "@j3-bots/contracts";

// Values with a change made to them, each itself when the change is there
// already, as a change drawn before its answer (`pending.ts`) must leave it.

/** `list` with `next` of each of its values, or `list` itself when none changed. */
export const mapped = <A>(list: ReadonlyArray<A>, next: (value: A) => A): ReadonlyArray<A> => {
  const changed = list.map(next);
  return changed.every((value, index) => value === list[index]) ? list : changed;
};

/** `value` with `fields`, or `value` itself when it has them already. */
export const having = <A extends object>(value: A, fields: Partial<A>): A => {
  for (const key in fields) if (fields[key] !== value[key]) return { ...value, ...fields };
  return value;
};

/** `routines` with one of them turned on or off. */
export const routinesWith = (
  routines: ReadonlyArray<Routine>,
  routineId: RoutineId,
  enabled: boolean,
): ReadonlyArray<Routine> =>
  mapped(routines, (routine) =>
    routine.id === routineId ? having(routine, { enabled }) : routine,
  );
