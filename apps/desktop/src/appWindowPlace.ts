// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AppWindowPlace, WindowState } from "./settings.ts";

// An app's own window: one per app, which a second ask brings forward, and
// where each app's window last closed, so it opens there again
// (docs/architecture/clients.md, "Desktop").

/** How many apps' windows keep where they last closed: those of the latest apps closed. */
export const APP_WINDOW_PLACES = 20;

/** Where the window of the app `key` names last closed; null for one never opened, or long ago. */
export const placeOf = (places: ReadonlyArray<AppWindowPlace>, key: string): WindowState | null =>
  places.find((each) => each.key === key)?.place ?? null;

/** `places` with the app `key` names last closed at `place`: the latest last, the oldest let go. */
export const keptPlaces = (
  places: ReadonlyArray<AppWindowPlace>,
  key: string,
  place: WindowState,
): ReadonlyArray<AppWindowPlace> =>
  [...places.filter((each) => each.key !== key), { key, place }].slice(-APP_WINDOW_PLACES);

/** The apps' windows open, one for each app, by the key of the app each shows. */
export interface OneEach<W> {
  /** The window of the app `key` names: the one open, or the one `make` makes, kept until it closes. */
  readonly open: (key: string, make: () => W) => { readonly window: W; readonly made: boolean };
  /** `window`, of the app `key` names, has closed: an ask after makes another. */
  readonly closed: (key: string, window: W) => void;
  /** Every window open, with the key of its app. */
  readonly all: () => ReadonlyArray<{ readonly key: string; readonly window: W }>;
}

export const oneEach = <W>(): OneEach<W> => {
  const open = new Map<string, W>();
  return {
    open: (key, make) => {
      const found = open.get(key);
      if (found !== undefined) return { window: found, made: false };
      const window = make();
      open.set(key, window);
      return { window, made: true };
    },
    // A window that closed late, after another took its app, leaves that one be.
    closed: (key, window) => {
      if (open.get(key) === window) open.delete(key);
    },
    all: () => [...open].map(([key, window]) => ({ key, window })),
  };
};
