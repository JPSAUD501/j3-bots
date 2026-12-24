// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * State the server owns, as a client holds it. `loading` until the first
 * answer; then `ready`, keeping the last value through a disconnection with
 * `stale` set, so the UI never blanks and never shows old state as current.
 */
export type Synced<A> =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly value: A; readonly stale: boolean };

export const loading: Synced<never> = { _tag: "loading" };

export const ready = <A>(value: A): Synced<A> => ({ _tag: "ready", value, stale: false });

export const markStale = <A>(synced: Synced<A>): Synced<A> =>
  synced._tag === "ready" && !synced.stale ? { ...synced, stale: true } : synced;

/**
 * Whether the connection closed since the server said `synced`. A change to
 * what a bot may use or reach that has no answer yet is not drawn then: it
 * must not read as made for as long as that may not be so.
 */
export const isStale = (
  synced: { readonly _tag: "loading" } | { readonly _tag: "ready"; readonly stale: boolean },
): boolean => synced._tag === "ready" && synced.stale;

/** `synced` with its value as `next` makes it; itself when that changes nothing, or before it has one. */
export const mapReady = <A>(synced: Synced<A>, next: (value: A) => A): Synced<A> => {
  if (synced._tag === "loading") return synced;
  const value = next(synced.value);
  return value === synced.value ? synced : { ...synced, value };
};
