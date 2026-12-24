// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { CDPSession, Page, Request, Response } from "playwright-core";
import type { LeavingCheck } from "./DriverPage.ts";

/** How long after an action, or after a request it started is answered or ends, a request still counts as its. */
const STARTS_WITHIN = 100;
/** The same after typing: a page that searches or checks as one types waits for a pause first. */
const STARTS_AFTER_TYPING = 400;
/**
 * How long after an action a page that shows no change is looked at again: one that goes on by a
 * timer of its own, as to close a menu or to hold back a second click, started nothing till then.
 */
const LOOK_AGAIN = 500;
/** The longest wait for requests, and for a page the action goes to. */
const REQUESTS_WITHIN = 2_000;
const PAGE_WITHIN = 5_000;

/** What a page shows comes with these; a picture, a font, a stream or a ping changes no words. */
const COUNTED = new Set(["document", "script", "fetch", "xhr"]);

type Settled = "quiet" | "waiting";

/**
 * Knows when a page is done with what an action started, for a reading to show what came of
 * it: the page the action went to, and the requests it began, and those these began in turn.
 * A page that never goes quiet, as one that asks its server every second, is read all the same.
 *
 * One rule says when a request that counts and is still open stops counting: as the next action
 * runs, once an answer said that the page was `waiting`. Nothing else ends it but a new document,
 * as what the one before it asked for went with it. So the first step after a navigation waits for
 * what the page still loads, and is told, once, of a request that a page holds open without end.
 *
 * What the page went on to ask for after that answer stops counting too, though no answer told of
 * it, and whoever was answered. It cannot be told from a page that asks its server again each time
 * it is answered, as a chat does: kept apart by request, every step there would take the whole
 * wait and be said to be `waiting`.
 */
interface Settling {
  /** Runs `action`, noting what the page starts meanwhile. */
  readonly during: <A, E, R>(
    action: Effect.Effect<A, E, R>,
    options?: { readonly typing: boolean },
  ) => Effect.Effect<A, E, R>;
  /**
   * Returns once the page is done with what counts, `quiet`: at once when nothing does.
   * `waiting` when the wait ran out with a page or a request of it still to come, so what the
   * page shows may not be all the action does.
   */
  readonly settled: Effect.Effect<Settled>;
  /**
   * For a page that shows no change in a reading that began at `readAt`: `settled` once more, half
   * a second after the action, with what the page began by then. None when the reading began after
   * that already and nothing is open: how long it took says nothing of when it saw the page.
   */
  readonly settledAgain: (readAt: number) => Effect.Effect<Settled | undefined>;
  /** An answer says that the page was `waiting`. */
  readonly saidWaiting: () => void;
}

export const makeSettling = (options: {
  readonly page: Page;
  /** A session of the page whose `Page` events are on: a document's start and end come in order there. */
  readonly cdp: CDPSession;
  /** The host's own asking before the page is left, which is no dialog of the page's. */
  readonly leaving: Pick<LeavingCheck, "subscribe"> | undefined;
  /** Whether the page waits on a dialog, and so runs nothing until it is answered. */
  readonly stuck: () => boolean;
}): Effect.Effect<Settling, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { page, cdp, leaving, stuck } = options;
    const clock = yield* Clock.Clock;
    const now = () => clock.currentTimeMillisUnsafe();

    let acting = 0;
    let ended = 0;
    /** An answer said that the page waits: what is open no longer counts once another action runs. */
    let told = false;
    const requests = new Set<Request>();
    /**
     * Those that began after `countedUntil` and within `LOOK_AGAIN`: the action's by a timer, or
     * the page's own asking. They hold up no reading of a page that showed what the action did:
     * `settledAgain` counts them, and so does the next action, for those still open.
     */
    const late = new Set<Request>();
    /** The page the action goes to: asked for, then loading until its document is read. */
    let going: Request | null = null;
    let loading = false;
    /** Until when a request that starts is counted, and until when each kind of wait lasts. */
    let countedUntil = 0;
    let requestsUntil = 0;
    let pageUntil = 0;
    /** Grows with each thing that may end a wait, and `wake` ends the one that runs. */
    let news = 0;
    let wake: () => void = () => undefined;
    const tell = () => {
      news += 1;
      wake();
    };

    const counting = () => acting > 0 || loading || now() <= countedUntil;
    const soonAfter = () => now() <= ended + LOOK_AGAIN;
    const moreMayStart = () => {
      countedUntil = Math.max(countedUntil, now() + STARTS_WITHIN);
    };
    const countLate = () => {
      for (const request of late) requests.add(request);
      late.clear();
    };
    const forget = () => {
      told = false;
      requests.clear();
      late.clear();
      going = null;
      loading = false;
    };
    const onRequest = (request: Request) => {
      const counted = counting();
      if (!(counted || soonAfter()) || !COUNTED.has(request.resourceType())) return;
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) going = request;
      else (counted ? requests : late).add(request);
      tell();
    };
    // A page may go on once it is answered, before the answer's body has ended.
    const onResponse = (response: Response) => {
      if (requests.has(response.request())) moreMayStart();
    };
    const onDone = (request: Request) => {
      late.delete(request);
      const counted = requests.delete(request) || going === request;
      if (going === request) going = null;
      if (!counted) return;
      moreMayStart();
      tell();
    };
    const onDocument = (event: { readonly frame: { readonly parentId?: string } }) => {
      if (event.frame.parentId !== undefined) return;
      const counted = going !== null || counting() || soonAfter();
      // What the page before it asked for went with it.
      forget();
      if (!counted) return;
      loading = true;
      tell();
    };
    const onDocumentRead = () => {
      if (!loading) return;
      loading = false;
      moreMayStart();
      requestsUntil = now() + REQUESTS_WITHIN;
      tell();
    };
    page.on("request", onRequest);
    page.on("response", onResponse);
    page.on("requestfinished", onDone);
    page.on("requestfailed", onDone);
    page.on("dialog", tell);
    const unsubscribeLeaving = leaving?.subscribe(tell);
    cdp.on("Page.frameNavigated", onDocument);
    cdp.on("Page.domContentEventFired", onDocumentRead);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        page.off("request", onRequest);
        page.off("response", onResponse);
        page.off("requestfinished", onDone);
        page.off("requestfailed", onDone);
        page.off("dialog", tell);
        unsubscribeLeaving?.();
        cdp.off("Page.frameNavigated", onDocument);
        cdp.off("Page.domContentEventFired", onDocumentRead);
      }),
    );

    const toCome = () => going !== null || loading || requests.size > 0;
    /** How long to wait before looking again; none when the page is done, or has had its time. */
    const left = () => {
      if (stuck()) return 0;
      const at = now();
      if (going !== null || loading) return pageUntil - at;
      return Math.min(requests.size > 0 ? requestsUntil : countedUntil, requestsUntil) - at;
    };

    const settled = Effect.gen(function* () {
      for (let wait = left(); wait > 0; wait = left()) {
        const seen = news;
        yield* Effect.callback<void>((resume) => {
          // What came before this wait began ends it too.
          if (news !== seen) return resume(Effect.void);
          const woken = () => resume(Effect.void);
          wake = woken;
          return Effect.sync(() => {
            if (wake === woken) wake = () => undefined;
          });
        }).pipe(Effect.timeoutOption(Duration.millis(wait)));
      }
      return toCome() ? ("waiting" as const) : ("quiet" as const);
    });
    const settledAgain = Effect.fnUntraced(function* (readAt: number) {
      const lookAt = ended + LOOK_AGAIN;
      if (readAt >= lookAt && late.size === 0 && !toCome()) return undefined;
      const wait = lookAt - now();
      if (wait > 0) yield* Effect.sleep(Duration.millis(wait));
      countLate();
      return yield* settled;
    });

    return {
      during: (action, { typing } = { typing: false }) =>
        Effect.acquireUseRelease(
          Effect.sync(() => {
            acting += 1;
            if (told) forget();
            else countLate();
          }),
          () => action,
          () =>
            Effect.sync(() => {
              acting -= 1;
              const at = now();
              ended = at;
              countedUntil = at + (typing ? STARTS_AFTER_TYPING : STARTS_WITHIN);
              requestsUntil = at + REQUESTS_WITHIN;
              pageUntil = at + PAGE_WITHIN;
            }),
        ),
      settled,
      settledAgain,
      saidWaiting: () => {
        told = true;
      },
    };
  });
