// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserVisit } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Scope from "effect/Scope";
import {
  EMPTY_HISTORY,
  History,
  historyToStart,
  type ImportedVisit,
  type LinkedPage,
  type Visit,
  withImported,
  withLinkedPages,
  withoutVisits,
  withTitle,
  withVisit,
} from "./history.ts";
import { makeKept } from "./kept.ts";

// Where the shared tabs went, kept between launches in one file.

export interface HistoryStore {
  /** The pages and their visits, the latest first. */
  readonly history: () => History;
  /** Keeps `visit`, a reload of the page or not, written to the file a moment later. */
  readonly visited: (visit: BrowserVisit, reload: boolean) => void;
  /** The page at `url` settled on `title`, if the history has it. */
  readonly retitled: (url: string, title: string) => void;
  /** Drops every visit `forgotten` names, and the pages left with none, written a moment later. */
  readonly forget: (forgotten: (visit: Visit) => boolean) => void;
  /** Counts each change to the history, so a page that lists it knows to read it again. */
  readonly revision: () => number;
  /** Brings in another browser's visits, written a moment later; answers how many pages it added. */
  readonly imported: (visits: ReadonlyArray<ImportedVisit>) => number;
  /**
   * The browser linked as `link` holds these visits to `pages`, or these
   * are all it holds (`whole`): the history keeps its visits as it does.
   */
  readonly linked: (link: string, pages: ReadonlyArray<LinkedPage>, whole: boolean) => void;
  /** The browser linked as `link` removed every visit to `urls`. */
  readonly linkedForgotten: (link: string, urls: ReadonlyArray<string>) => void;
}

/**
 * The history kept in `file`, for as long as the scope lives, written once
 * more as it ends. Until `file` exists, it starts from what 0.16 kept in
 * `fileOf016`, and writes it to `file` at once (`historyToStart`).
 */
export const makeHistoryStore = (
  file: string,
  fileOf016: string,
): Effect.Effect<HistoryStore, never, Scope.Scope | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const first = yield* historyToStart(file, fileOf016);
    const kept = yield* makeKept(file, History, first ?? EMPTY_HISTORY);
    if (first !== null && first.visits.length > 0) kept.set(first);
    let revision = 0;
    const set = (next: History) => {
      if (next === kept.get()) return;
      revision += 1;
      kept.set(next);
    };
    return {
      history: kept.get,
      visited: (visit, reload) => set(withVisit(kept.get(), visit, reload)),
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
      linked: (link, pages, whole) => set(withLinkedPages(kept.get(), link, pages, whole)),
      linkedForgotten: (link, urls) =>
        set(
          withLinkedPages(
            kept.get(),
            link,
            urls.map((url) => ({ url, title: "", visits: [] })),
            false,
          ),
        ),
    };
  });
