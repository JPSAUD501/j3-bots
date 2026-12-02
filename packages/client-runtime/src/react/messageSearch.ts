// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- a React hook, which runs on the platform's timers, outside any Effect program.
import {
  MAX_SEARCH_QUERY_LENGTH,
  type MessageSearchHit,
  type MessageSearchPage,
} from "@j3-bots/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { IntentResult } from "../intents/Actions.ts";
import { groupHits, type HitGroup, SEARCH_PAUSE } from "../presentation/messageSearch.ts";

/** A page of a search, as the client asks the server for it (`J3Client.searchMessages`). */
export type SearchMessages = (
  query: string,
  offset: number,
) => Promise<IntentResult<MessageSearchPage>>;

/**
 * Where a search of messages stands: none (no words, or a server that does
 * not search messages), waiting for its first page, found, or failed.
 */
export type MessageSearchView =
  | { readonly _tag: "none" }
  | { readonly _tag: "searching" }
  | {
      readonly _tag: "found";
      readonly groups: ReadonlyArray<HitGroup>;
      readonly more: boolean;
      readonly loadingMore: boolean;
    }
  | { readonly _tag: "failed" };

type Held =
  | {
      readonly _tag: "found";
      readonly query: string;
      readonly attempt: number;
      readonly hits: ReadonlyArray<MessageSearchHit>;
      readonly more: boolean;
      readonly loadingMore: boolean;
    }
  | { readonly _tag: "failed"; readonly query: string; readonly attempt: number };

/**
 * The messages `query` finds (decision 0153), with `search` the client's,
 * or null where the server does not search messages: asked once the person
 * pauses typing, the first page first and each next one on `loadMore`. An
 * answer to words the person has since changed is dropped.
 */
export const useMessageSearch = (
  search: SearchMessages | null,
  query: string,
): {
  readonly view: MessageSearchView;
  readonly loadMore: () => void;
  readonly retry: () => void;
} => {
  // The server takes words up to its limit: a longer search looks for its start.
  const words = query.trim().slice(0, MAX_SEARCH_QUERY_LENGTH).trim();
  const [held, setHeld] = useState<Held | null>(null);
  // Each Try again asks again, for the same words.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (search === null || words === "") return;
    let asked = true;
    const pause = setTimeout(() => {
      void search(words, 0).then((result) => {
        if (!asked) return;
        setHeld(
          result._tag === "done"
            ? { _tag: "found", query: words, attempt, ...result.value, loadingMore: false }
            : { _tag: "failed", query: words, attempt },
        );
      });
    }, SEARCH_PAUSE);
    return () => {
      asked = false;
      clearTimeout(pause);
    };
  }, [search, words, attempt]);

  const loadMore = useCallback(() => {
    if (search === null || held?._tag !== "found" || !held.more || held.loadingMore) return;
    const { query: asked, hits } = held;
    setHeld({ ...held, loadingMore: true });
    void search(asked, hits.length).then((result) =>
      setHeld((now) =>
        now?._tag !== "found" || now.query !== asked
          ? now
          : result._tag === "done"
            ? {
                ...now,
                hits: [...now.hits, ...result.value.hits],
                more: result.value.more,
                loadingMore: false,
              }
            : { ...now, loadingMore: false },
      ),
    );
  }, [search, held]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);

  const hits = held?._tag === "found" ? held.hits : null;
  const groups = useMemo(() => (hits === null ? [] : groupHits(hits)), [hits]);
  let view: MessageSearchView;
  if (search === null || words === "") view = { _tag: "none" };
  else if (held === null || held.query !== words || held.attempt !== attempt)
    view = { _tag: "searching" };
  else if (held._tag === "found")
    view = { _tag: "found", groups, more: held.more, loadingMore: held.loadingMore };
  else view = { _tag: "failed" };
  return { view, loadMore, retry };
};
