// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the session is written at once, the last time as the app quits, after which no fiber runs.
import * as NodeFS from "node:fs";
import { BrowserTabIcon, BrowserTabRef, DeviceId } from "@j3-bots/contracts";
import {
  BrowserInternalPage,
  DesktopTabGroup,
  MAX_WINDOW_NAME,
  TabGroupId,
} from "@j3-bots/desktop-bridge";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { app } from "electron";
import { WindowState } from "../settings.ts";
import { CLOSED_KEPT } from "./strip.ts";
import { TabHistory } from "./tabHistory.ts";

// The shared tabs open as the app last ran, kept in one file so the next
// launch opens them again, under the same refs, in the same windows and
// order (decision 0142), each on its pages to go back and forward to; and
// what the person closed that the next launch can open again. A private tab
// is never kept: it leaves nothing behind.

/** A shared tab as the app keeps it between launches. */
const SessionTab = Schema.Struct({
  ref: BrowserTabRef,
  /** Its page's address: empty for a tab with no page yet. */
  url: Schema.String.check(Schema.isMaxLength(8192)),
  /**
   * Its pages to go back and forward to, where each was scrolled to, and the
   * one shown, which it opens on; null as an earlier release kept it, or for
   * a tab on no page it may keep.
   */
  history: Schema.NullOr(TabHistory).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** Its site's icon, which it shows until its page opens; null as an earlier release kept it. */
  icon: Schema.NullOr(BrowserTabIcon).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** The app's own page it showed, on a tab with no page: it opens showing it again. */
  internal: Schema.NullOr(BrowserInternalPage),
  /** A bot was on it: its page says so from the start, as the server will. */
  automated: Schema.Boolean,
  /** The person pinned it: it opens pinned, first of the tabs, as it was. */
  pinned: Schema.Boolean,
  /** The group it was in, one of its window's `groups`: it opens in it again. */
  group: Schema.NullOr(TabGroupId).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** The person muted it: it opens muted. */
  muted: Schema.Boolean,
  /**
   * The device whose server had heard of it: the hello names it opened
   * again only to that device's server. Null when none had, as for a tab
   * opened while the server was out of reach: it opens as a new one.
   */
  device: Schema.NullOr(DeviceId),
});

/** The most tabs kept: the first ones, past which the file would take long to write. */
export const SESSION_TABS_KEPT = 500;

/** A window of the browser as the app keeps it, with the shared tabs it held. */
const SessionWindow = Schema.Struct({
  /** In the order its strip showed them. */
  tabs: Schema.Array(SessionTab).check(Schema.isMaxLength(SESSION_TABS_KEPT)),
  /** The groups its tabs were in, with their names, colors and whether they were collapsed. */
  groups: Schema.Array(DesktopTabGroup)
    .check(Schema.isMaxLength(SESSION_TABS_KEPT))
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** The tab in front in it. */
  front: Schema.NullOr(BrowserTabRef),
  /** Where it was on the screen, as it was open or as it was put away; `null` if it never showed. */
  place: Schema.NullOr(WindowState),
  /** The name the person gave it; none, as an earlier release kept it. */
  name: Schema.String.check(Schema.isMaxLength(MAX_WINDOW_NAME)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("")),
  ),
});
export type SessionWindow = typeof SessionWindow.Type;

/** A shared tab closed, as it is kept to open again. */
const ClosedTabKept = Schema.Struct({
  url: SessionTab.fields.url,
  internal: SessionTab.fields.internal,
  pinned: Schema.Boolean,
  history: Schema.NullOr(TabHistory),
});

/**
 * Something the person closed, as the next launch can open it again: a tab,
 * where it was in its window and its group, or a group closed whole, each
 * in the window used last: the windows of a launch are not another's, and a
 * window put away comes back with the tabs it holds. Or a window of a launch
 * the person did not continue in (`BrowserStartup`), whose tabs open again
 * under their refs, in a window of their own.
 */
const ClosedKept = Schema.Union([
  Schema.TaggedStruct("tab", {
    index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: SESSION_TABS_KEPT })),
    group: Schema.NullOr(DesktopTabGroup),
    tab: ClosedTabKept,
  }),
  Schema.TaggedStruct("group", {
    index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: SESSION_TABS_KEPT })),
    group: DesktopTabGroup,
    tabs: Schema.Array(ClosedTabKept).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(SESSION_TABS_KEPT),
    ),
  }),
  Schema.TaggedStruct("window", { window: SessionWindow }),
]);
export type ClosedKept = typeof ClosedKept.Type;

export const BrowserSession = Schema.Struct({
  /** The windows that held a shared tab, the one used last last. */
  windows: Schema.Array(SessionWindow).check(Schema.isMaxLength(SESSION_TABS_KEPT)),
  /** What can be opened again, the last closed first; none, as an earlier release kept it. */
  closed: Schema.Array(ClosedKept)
    .check(Schema.isMaxLength(CLOSED_KEPT))
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
export type BrowserSession = typeof BrowserSession.Type;

/** The session as 0.20.0 and the releases before it kept it: one window's tabs. */
const OneWindowSession = Schema.Struct({
  tabs: SessionWindow.fields.tabs,
  front: SessionWindow.fields.front,
});

const decodeSession = Schema.decodeUnknownOption(Schema.fromJsonString(BrowserSession));
const decodeOneWindow = Schema.decodeUnknownOption(Schema.fromJsonString(OneWindowSession));
const encodeSession = Schema.encodeSync(Schema.fromJsonString(BrowserSession));

/** The session `text` keeps, in either shape: one window's, as an earlier release kept it, is one window. */
export const readSession = (text: string): BrowserSession | null =>
  Option.getOrNull(
    Option.orElse(decodeSession(text), () =>
      Option.map(decodeOneWindow(text), (one) => ({
        windows: [{ ...one, groups: [], place: null, name: "" }],
        closed: [],
      })),
    ),
  );

/** The session could not be written; the file before it stays whole. */
class SessionNotWritten extends Schema.TaggedError<SessionNotWritten>()("SessionNotWritten", {
  cause: Schema.Defect(),
}) {}

/** How long changes gather before the session is written. */
const SESSION_WRITE_DELAY = Duration.seconds(2);

export interface SessionStore {
  /** The session the last run left, read as the store was made: null when there is none to open. */
  readonly saved: BrowserSession | null;
  /** The session changed: `now` is written a moment later. */
  readonly changed: () => void;
}

/**
 * The session kept in `file`, for as long as the scope lives. `now` says
 * what it is at the moment of writing, or null to keep the file as it is,
 * until the last run's tabs are back. As the app begins to quit it is
 * written a last time, and never again: the tabs closing as the app quits
 * are not the person closing them.
 */
export const makeSessionStore = (
  file: string,
  now: () => BrowserSession | null,
): Effect.Effect<SessionStore, never, Scope.Scope | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const saved = yield* fs.readFileString(file).pipe(
      Effect.map(readSession),
      Effect.orElseSucceed((): BrowserSession | null => null),
    );
    let writing = false;
    let ended = false;
    // Written whole and at once, so no two writes meet; through a file renamed into place, so
    // a write cut short leaves the one before it whole.
    const writeNow = () => {
      const session = now();
      if (session === null) return;
      NodeFS.writeFileSync(`${file}.next`, encodeSession(session));
      NodeFS.renameSync(`${file}.next`, file);
    };
    const save = Effect.try({
      try: () => {
        writing = false;
        if (!ended) writeNow();
      },
      catch: (cause) => new SessionNotWritten({ cause }),
    }).pipe(Effect.catch((error) => Effect.logWarning("Keeping the browser's tabs failed", error)));
    const write = Effect.andThen(Effect.sleep(SESSION_WRITE_DELAY), save);
    // Before the process ends: Electron ends it on quit without closing this scope, so not in a
    // fiber.
    const end = () => {
      if (ended) return;
      ended = true;
      try {
        writeNow();
      } catch {
        // The tabs since the last write are lost; the file before them stays whole.
      }
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => app.on("before-quit", end)),
      () =>
        Effect.sync(() => {
          app.off("before-quit", end);
          end();
        }),
    );
    return {
      saved,
      changed: () => {
        if (writing || ended) return;
        writing = true;
        runFork(write);
      },
    };
  });
