// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserVisit } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Scope from "effect/Scope";
import {
  EMPTY_HISTORY,
  History,
  type ImportedVisit,
  type Visit,
  withImported,
  withoutVisits,
  withTitle,
  withVisit,
} from "./history.ts";
import { makeKept } from "./kept.ts";

// Where the shared tabs went, kept between launches in one file.

export interface HistoryStore {
  /** The pages and their visits, the latest first. */
  readonly history: () => History;
  /** Keeps `visit`, written to the file a moment later. */
  readonly visited: (visit: BrowserVisit) => void;
  /** The page at `url` settled on `title`, if the history has it. */
  readonly retitled: (url: string, title: string) => void;
  /** Drops every visit `forgotten` names, and the pages left with none, written a moment later. */
  readonly forget: (forgotten: (visit: Visit) => boolean) => void;
  /** Counts each change to the history, so a page that lists it knows to read it again. */
  readonly revision: () => number;
  /** Brings in another browser's visits, written a moment later; answers how many pages it added. */
  readonly imported: (visits: ReadonlyArray<ImportedVisit>) => number;
}

/** The history kept in `file`, for as long as the scope lives, written once more as it ends. */
export const makeHistoryStore = (
  file: string,
): Effect.Effect<HistoryStore, never, Scope.Scope | FileSystem.FileSystem> =>
  Effect.map(makeKept(file, History, EMPTY_HISTORY), (kept) => {
    let revision = 0;
    const set = (next: History) => {
      if (next === kept.get()) return;
      revision += 1;
      kept.set(next);
    };
    return {
      history: kept.get,
      visited: (visit) => set(withVisit(kept.get(), visit)),
      retitled: (url, title) => set(withTitle(kept.get(), url, title)),
      forget: (forgotten) => {
        const history = kept.get();
        const left = withoutVisits(history, forgotten);
        if (left.visits.length !== history.visits.length) set(left);
      },
      revision: () => revision,
      imported: (brought) => {
        const merged = withImported(kept.get(), brought);
        set(merged.history);
        return merged.added;
      },
    };
  });
