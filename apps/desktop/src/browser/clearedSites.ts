// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PageReach } from "@j3-bots/browser";
import { loginMayGoTo } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

// A site that asks the browser to forget what it keeps of it, as one does as
// the person signs out (`Clear-Site-Data`). Chromium clears the store and every
// open page, and knows nothing of what is kept for a tab that sleeps
// (pageSleep.ts). The answers are read through each page's debugger: a
// `webRequest` listener would turn off what uBO Lite blocks
// (docs/architecture/browser.md). Only the headers told apart from the answer
// have this one (**Verified** on Linux, Electron 44).

/** The header names what goes as quoted types: these, or everything. */
const CLEARS_STORAGE = /"(?:storage|\*)"/;

/**
 * How many requests may wait for their headers at once, the latest: one that fails, or whose page
 * goes, may never have any, and those of one that ended may still come, by a way of their own.
 */
const WAITING = 1_000;

const decodeAsked = Schema.decodeUnknownOption(
  Schema.Struct({
    requestId: Schema.String,
    request: Schema.Struct({ url: Schema.String }),
    /** For one told again as it is sent elsewhere: whether the answer that sent it there has headers told apart. */
    redirectHasExtraInfo: Schema.optionalKey(Schema.Boolean),
  }),
);
const decodeAnswered = Schema.decodeUnknownOption(
  Schema.Struct({
    requestId: Schema.String,
    /** Whether its headers are told apart, before this or after it. */
    hasExtraInfo: Schema.Boolean,
  }),
);
const decodeHeaders = Schema.decodeUnknownOption(
  Schema.Struct({
    requestId: Schema.String,
    headers: Schema.Record(Schema.String, Schema.String),
  }),
);

/**
 * Tells `cleared` of each origin whose site clears its storage in an answer to the page, or to a
 * frame of it, for as long as the scope lives. The page's sessions tell of their requests already
 * (pageEdits.ts).
 */
export const watchClearedSites = (options: {
  readonly reach: PageReach;
  readonly cleared: (origin: string) => void;
}): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      /** The addresses each request went to whose headers are still to come, in the order they come in. */
      const waiting = new Map<string, Array<string>>();
      const wait = (id: string, addresses: Array<string>) => {
        if (addresses.length === 0) waiting.delete(id);
        else waiting.set(id, addresses);
        const [first] = waiting.keys();
        if (first !== undefined && waiting.size > WAITING) waiting.delete(first);
      };
      return options.reach.listen({
        event: (session, method, params) => {
          switch (method) {
            case "Network.requestWillBeSent": {
              const asked = decodeAsked(params);
              if (Option.isNone(asked)) return;
              const { requestId, request, redirectHasExtraInfo } = asked.value;
              const id = `${session} ${requestId}`;
              const addresses = waiting.get(id) ?? [];
              if (redirectHasExtraInfo === false) addresses.pop();
              wait(id, [...addresses, request.url]);
              return;
            }
            case "Network.responseReceived": {
              const answered = decodeAnswered(params);
              if (Option.isNone(answered) || answered.value.hasExtraInfo) return;
              const id = `${session} ${answered.value.requestId}`;
              wait(id, (waiting.get(id) ?? []).slice(0, -1));
              return;
            }
            case "Network.responseReceivedExtraInfo": {
              const told = decodeHeaders(params);
              if (Option.isNone(told)) return;
              const { requestId, headers } = told.value;
              const id = `${session} ${requestId}`;
              const [address, ...later] = waiting.get(id) ?? [];
              wait(id, later);
              const clears = Object.entries(headers).some(
                ([name, value]) =>
                  name.toLowerCase() === "clear-site-data" && CLEARS_STORAGE.test(value),
              );
              const url = clears && address !== undefined ? URL.parse(address) : null;
              // Chromium takes it from the origins it trusts alone: the same a login may go to.
              if (url !== null && loginMayGoTo(url)) options.cleared(url.origin);
            }
          }
        },
        joined: () => undefined,
        left: (gone) => {
          for (const id of waiting.keys()) if (id.startsWith(`${gone} `)) waiting.delete(id);
        },
      });
    }),
    (stop) => Effect.sync(stop),
  ).pipe(Effect.asVoid);
