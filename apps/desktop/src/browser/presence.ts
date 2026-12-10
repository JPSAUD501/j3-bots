// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserHostError, type BrowserPointerAim } from "@j3-bots/contracts";
import {
  type PointerVerbs,
  PRESENCE_GLOBAL,
  PresenceCall,
  type PresenceBot,
} from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import type { WebContents } from "electron";
import { ISOLATED_WORLD } from "./worlds.ts";

// The bots' pointers in the pages of the desktop's browser (docs/architecture/browser.md,
// "Presence in the page"): the web client's drawing (apps/web/src/browser/desktop/presence),
// run in a world of the tab's page that is neither the page's nor Electron's, while a bot
// is on the tab and the tab is on the person's screen or watched: a viewer's picture of
// the page shows the pointers as the person here sees them.

/**
 * How long a call to the drawing may take. A page held by a dialog, or busy,
 * runs no script: after one call it leaves unanswered this long, the tab's page
 * is sent nothing until that call settles, and is then drawn again.
 */
const CALL_MS = 1_000;

const encodeCall = Schema.encodeSync(PresenceCall);

/** The script of a call: false when the world has no drawing yet. */
const callScript = (call: PresenceCall) =>
  `(() => {
    const drawing = globalThis[${JSON.stringify(PRESENCE_GLOBAL)}];
    if (typeof drawing !== "function") return false;
    drawing(JSON.parse(${JSON.stringify(JSON.stringify(encodeCall(call)))}));
    return true;
  })()`;

/** Where a bot points on the tab, as the host hears it, and what it is to do there. */
interface PagePointer {
  readonly action: "move" | "click";
  readonly x: number;
  readonly y: number;
  readonly aim?: BrowserPointerAim;
}

/** The tab's bots, most recent first, and whether the person holds it. */
type Presence = { readonly bots: ReadonlyArray<PresenceBot>; readonly held: boolean };
type PointCall = Extract<PresenceCall, { readonly _tag: "point" }>;

/** A tab's page, as it shows the bots on the tab. */
export interface TabDrawing {
  /** Who is on the tab: null with no bot on it. */
  readonly onTab: (presence: Presence | null) => Effect.Effect<void>;
  /** Whether the tab is on the person's screen. */
  readonly shown: (shown: boolean) => Effect.Effect<void>;
  /** Drawn for as long as the scope lives, shown or not: a viewer watches the page's pictures. */
  readonly watched: Effect.Effect<void, never, Scope.Scope>;
  readonly point: (pointer: PagePointer) => Effect.Effect<void>;
  /**
   * Whether someone sees the bots' pointers the page draws: a bot is on the
   * tab, and it is shown where the person can see it (`inSight`, its window on
   * the screen), or a viewer watches it. A bot's action then waits for its pointer.
   */
  readonly drawnFor: (inSight: boolean) => Effect.Effect<boolean>;
  /** Nothing drawn for as long as the scope lives: a bot reads the page, never its own pointer. */
  readonly hidden: Effect.Effect<void, never, Scope.Scope>;
  /** The tab went to a new document: its world is new, with nothing drawn. */
  readonly navigated: Effect.Effect<void>;
}

const NOTHING: PresenceCall = { _tag: "draw", bots: [], held: false, hidden: false };
/** A call as the page last took it, to tell whether the next one changes anything. */
const keyOf = (call: PresenceCall) => JSON.stringify(encodeCall(call));

/**
 * The drawing of `contents`' page, from `script`, the drawing's bundle:
 * null where the app carries none, and then nothing is drawn. Nothing runs
 * in a page until a bot is on its tab while it shows or is watched. What it
 * waits on in the page lives in `scope`, the tab's. `verbs` are what a
 * pointer's label says, in the app's language as it is now.
 */
export const makeTabDrawing = Effect.fn("makeTabDrawing")(function* (
  contents: WebContents,
  script: Effect.Effect<string | null>,
  scope: Scope.Scope,
  verbs: () => PointerVerbs,
) {
  const turns = yield* Semaphore.make(1);
  let presence: Presence | null = null;
  let shown = false;
  let watchers = 0;
  let capturing = 0;
  let sequence = 0;
  /** Where the tab's bot last pointed on this document: a drawing begun later shows it there. */
  let last: PointCall | null = null;
  /** Whether this document's world may hold a drawing: one never drawn in is left untouched. */
  let touched = false;
  /** What the page draws now, as last told: null once a call went unanswered. */
  let drawn: string | null = keyOf(NOTHING);
  const drawing = () => drawn !== null && drawn !== keyOf(NOTHING);

  /** Whether a call to the page is still unanswered: none is sent until it is. */
  let unanswered = false;

  /** What the page answered `code` with: none while it answers nothing. */
  const run = Effect.fn("TabDrawing.run")(function* (code: string) {
    if (unanswered || contents.isDestroyed()) return Option.none<unknown>();
    const call = yield* Effect.forkIn(
      Effect.tryPromise({
        try: (): Promise<unknown> =>
          contents.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.pointers, [{ code }]),
        catch: (cause) =>
          new BrowserHostError({ reason: "page", detail: String(cause).slice(0, 500) }),
      }),
      scope,
    );
    const answer = yield* Effect.timeoutOption(Fiber.join(call), CALL_MS);
    if (Option.isNone(answer)) {
      unanswered = true;
      // The page draws again, as it should be by then, once it answers.
      yield* Effect.forkIn(
        Effect.andThen(
          Fiber.await(call),
          inTurn(() => {
            unanswered = false;
            drawn = null;
          }),
        ),
        scope,
      );
    }
    return answer;
  });
  const answered = (answer: Option.Option<unknown>) =>
    Option.isSome(answer) && answer.value === true;

  /** Hands `call` to the page's drawing, running the drawing first where a bot is to be drawn. */
  const send = Effect.fn("TabDrawing.send")(
    function* (call: PresenceCall) {
      const first = yield* run(callScript(call));
      if (answered(first)) return true;
      if (Option.isNone(first)) return false;
      // A world with no drawing has nothing to take away.
      if (call._tag === "draw" && call.bots.length === 0) return true;
      const bundle = yield* script;
      if (bundle === null || Option.isNone(yield* run(bundle))) return false;
      return answered(yield* run(callScript(call)));
    },
    Effect.catch((cause) =>
      Effect.as(Effect.logDebug("A tab's page did not take the bots' pointers", cause), false),
    ),
  );

  /** Tells the page what it should draw now, if that changed. */
  const sync: Effect.Effect<void> = Effect.gen(function* () {
    const wanted: PresenceCall =
      presence !== null && presence.bots.length > 0 && (shown || watchers > 0)
        ? {
            _tag: "draw",
            bots: presence.bots,
            held: presence.held,
            hidden: capturing > 0,
            verbs: verbs(),
          }
        : NOTHING;
    const key = keyOf(wanted);
    if (key === drawn) return;
    if (wanted === NOTHING && !touched) {
      drawn = key;
      return;
    }
    touched = true;
    const was = drawing();
    drawn = (yield* send(wanted)) ? key : null;
    // A drawing begun shows the bot where it last pointed, without clicking there again, and
    // without what it was about to do there, done by now.
    if (!was && drawing() && last !== null) {
      const { aim: _aim, ...there } = last;
      if (!(yield* send({ ...there, action: "move" }))) drawn = null;
    }
  });

  const inTurn = (change: () => void): Effect.Effect<void> =>
    turns.withPermits(1)(
      Effect.suspend(() => {
        change();
        return sync;
      }),
    );

  const tabDrawing: TabDrawing = {
    onTab: (now) =>
      inTurn(() => {
        presence = now;
      }),
    shown: (now) =>
      inTurn(() => {
        shown = now;
      }),
    point: ({ action, x, y, aim }) =>
      turns.withPermits(1)(
        Effect.gen(function* () {
          // A drawing a call left unsure of is drawn again first.
          yield* sync;
          sequence += 1;
          const now: PointCall = {
            _tag: "point",
            action,
            x,
            y,
            sequence,
            ...(aim === undefined ? {} : { aim }),
          };
          last = now;
          if (drawing() && !(yield* send(now))) drawn = null;
        }),
      ),
    drawnFor: (inSight) =>
      Effect.sync(
        () => presence !== null && presence.bots.length > 0 && ((shown && inSight) || watchers > 0),
      ),
    watched: Effect.acquireRelease(
      inTurn(() => {
        watchers += 1;
      }),
      () =>
        Effect.asVoid(
          Effect.forkIn(
            inTurn(() => {
              watchers -= 1;
            }),
            scope,
          ),
        ),
    ),
    hidden: Effect.acquireRelease(
      inTurn(() => {
        capturing += 1;
      }),
      // The capture is done: it waits on no page to draw again.
      () =>
        Effect.asVoid(
          Effect.forkIn(
            inTurn(() => {
              capturing -= 1;
            }),
            scope,
          ),
        ),
    ),
    navigated: inTurn(() => {
      drawn = keyOf(NOTHING);
      touched = false;
      last = null;
    }),
  };
  return tabDrawing;
});
