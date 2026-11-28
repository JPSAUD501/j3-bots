// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Scope from "effect/Scope";
import { History, type Visit, withImported, withVisit } from "./history.ts";
import { makeKept } from "./kept.ts";

// Where the shared tabs went, kept between launches in one file.

export interface HistoryStore {
  /** The visits, the latest first. */
  readonly visits: () => ReadonlyArray<Visit>;
  /** Keeps `visit`, written to the file a moment later. */
  readonly visited: (visit: Visit) => void;
  /** Drops every visit `forgotten` names, written a moment later. */
  readonly forget: (forgotten: (visit: Visit) => boolean) => void;
  /** Counts each change to the visits, so a page that lists them knows to read them again. */
  readonly revision: () => number;
  /** Brings in another browser's visits, written a moment later; answers how many it kept. */
  readonly imported: (visits: ReadonlyArray<Visit>) => number;
}

/** The history kept in `file`, for as long as the scope lives, written once more as it ends. */
export const makeHistoryStore = (
  file: string,
): Effect.Effect<HistoryStore, never, Scope.Scope | FileSystem.FileSystem> =>
  Effect.map(makeKept(file, History, { visits: [] }), (kept) => {
    let revision = 0;
    const set = (visits: ReadonlyArray<Visit>) => {
      revision += 1;
      kept.set({ visits });
    };
    return {
      visits: () => kept.get().visits,
      visited: (visit) => set(withVisit(kept.get().visits, visit)),
      forget: (forgotten) => {
        const visits = kept.get().visits;
        const left = visits.filter((visit) => !forgotten(visit));
        if (left.length !== visits.length) set(left);
      },
      revision: () => revision,
      imported: (brought) => {
        const merged = withImported(kept.get().visits, brought);
        set(merged.visits);
        return merged.added;
      },
    };
  });
