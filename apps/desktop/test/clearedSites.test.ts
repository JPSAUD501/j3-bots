// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PageReach } from "@j3-bots/browser";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { watchClearedSites } from "../src/browser/clearedSites.ts";

// The headers of an answer come from Chromium's network process, and the rest from the page's: in
// which order is Chromium's, and no page brings one about.

type Listener = Parameters<PageReach["listen"]>[0];

const SIGN_OUT = "https://shop.test/sign-out";
const asked = (requestId: string, url: string, redirect: object = {}) =>
  ["Network.requestWillBeSent", { requestId, request: { url }, ...redirect }] as const;
const answered = (requestId: string, hasExtraInfo: boolean) =>
  ["Network.responseReceived", { requestId, hasExtraInfo }] as const;
const finished = (requestId: string) => ["Network.loadingFinished", { requestId }] as const;
const failed = (requestId: string) => ["Network.loadingFailed", { requestId }] as const;
const headers = (requestId: string, clears: boolean) =>
  [
    "Network.responseReceivedExtraInfo",
    { requestId, headers: clears ? { "Clear-Site-Data": '"storage"' } : {} },
  ] as const;

/** The origins told as cleared by what the page's session tells, in order. */
const clearedBy = (events: ReadonlyArray<readonly [method: string, params: object]>) =>
  Effect.gen(function* () {
    const cleared: Array<string> = [];
    const listeners: Array<Listener> = [];
    yield* watchClearedSites({
      reach: {
        send: () => Promise.resolve({}),
        listen: (listener) => {
          listeners.push(listener);
          return () => undefined;
        },
        release: () => undefined,
        bound: () => undefined,
      },
      cleared: (origin) => cleared.push(origin),
    });
    for (const [method, params] of events)
      for (const listener of listeners) listener.event("", method, params);
    return cleared;
  }).pipe(Effect.scoped);

it.effect.each<{
  readonly name: string;
  readonly events: ReadonlyArray<readonly [method: string, params: object]>;
  readonly cleared: ReadonlyArray<string>;
}>([
  {
    name: "after the request finished",
    events: [asked("1", SIGN_OUT), answered("1", true), finished("1"), headers("1", true)],
    cleared: ["https://shop.test"],
  },
  {
    name: "after it failed, with no answer told",
    events: [asked("1", SIGN_OUT), failed("1"), headers("1", true)],
    cleared: ["https://shop.test"],
  },
  {
    name: "each for its own address, after a redirect whose page has none",
    events: [
      asked("1", SIGN_OUT),
      asked("1", "https://pay.test/", { redirectHasExtraInfo: true }),
      answered("1", false),
      finished("1"),
      headers("1", true),
      headers("1", true),
    ],
    cleared: ["https://shop.test"],
  },
])("hears a site clear its storage in headers told $name", ({ events, cleared }) =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* clearedBy(events), cleared);
  }),
);
