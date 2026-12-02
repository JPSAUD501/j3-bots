// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EntryTarget, MessageSearchHit, SnippetPart } from "@j3-bots/contracts";
import { targetKey } from "./targetKey.ts";

/** How long the person's typing pauses before a search goes to the server, in milliseconds. */
export const SEARCH_PAUSE = 250;

/** The messages a search found in one conversation, Telegram conversation or room, best first. */
export interface HitGroup {
  readonly key: string;
  readonly target: EntryTarget;
  readonly hits: ReadonlyArray<MessageSearchHit>;
}

/**
 * A search's hits, best first, as a client lists them (decision 0153): one
 * group per place, in the order of each place's best hit, its hits in the
 * server's order. A later page's hits join their place's group.
 */
export const groupHits = (hits: ReadonlyArray<MessageSearchHit>): ReadonlyArray<HitGroup> => {
  const groups = new Map<string, { target: EntryTarget; hits: Array<MessageSearchHit> }>();
  for (const hit of hits) {
    const key = targetKey(hit.target);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { target: hit.target, hits: [hit] });
    else group.hits.push(hit);
  }
  return [...groups].map(([key, group]) => ({ key, ...group }));
};

/** A run of a snippet, with where it starts in the snippet's text, which tells it apart in a list. */
export interface SnippetRun extends SnippetPart {
  readonly at: number;
}

/** A snippet's runs, each with where it starts, as a client draws them. */
export const snippetRuns = (snippet: ReadonlyArray<SnippetPart>): ReadonlyArray<SnippetRun> => {
  let at = 0;
  return snippet.map((part) => {
    const run = { ...part, at };
    at += part.text.length;
    return run;
  });
};
