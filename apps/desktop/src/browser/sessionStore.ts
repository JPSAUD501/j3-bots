// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the session is written as the app quits, after which no fiber runs.
import * as NodeFS from "node:fs";
import { BrowserTabRef, DeviceId } from "@j3-bots/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { app } from "electron";

// The shared tabs open as the app last ran, kept in one file so the next
// launch opens them again, under the same refs, in the same order. A
// private tab is never kept: it leaves nothing behind.

/** A shared tab as the app keeps it between launches. */
const SessionTab = Schema.Struct({
  ref: BrowserTabRef,
  /** Its page's address: empty for a tab with no page yet. */
  url: Schema.String.check(Schema.isMaxLength(8192)),
  /** A bot was on it: its page says so from the start, as the server will. */
  automated: Schema.Boolean,
  /** The person pinned it: it opens pinned, first of the tabs, as it was. */
  pinned: Schema.Boolean,
});

export const BrowserSession = Schema.Struct({
  /**
   * The device the tabs were the server's under: the hello names them
   * opened again only to that device's server. Null when none was.
   */
  device: Schema.NullOr(DeviceId),
  /** In the order the strips showed them. */
  tabs: Schema.Array(SessionTab).check(Schema.isMaxLength(500)),
  /** The tab the person had in front of them. */
  front: Schema.NullOr(BrowserTabRef),
});
export type BrowserSession = typeof BrowserSession.Type;

const decodeSession = Schema.decodeUnknownOption(Schema.fromJsonString(BrowserSession));
const encodeSession = Schema.encodeSync(Schema.fromJsonString(BrowserSession));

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
 * what it is at the moment of writing. As the app begins to quit it is
 * written a last time, and never again: the tabs closing as the app quits
 * are not the person closing them.
 */
export const makeSessionStore = (
  file: string,
  now: () => BrowserSession,
): Effect.Effect<SessionStore, never, Scope.Scope | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const saved = yield* fs.readFileString(file).pipe(
      Effect.map((text) => Option.getOrNull(decodeSession(text))),
      Effect.orElseSucceed((): BrowserSession | null => null),
    );
    let writing = false;
    let ended = false;
    const save = Effect.gen(function* () {
      writing = false;
      if (ended) return;
      const next = `${file}.next`;
      yield* fs.writeFileString(next, encodeSession(now()));
      yield* fs.rename(next, file);
    }).pipe(Effect.catch((error) => Effect.logWarning("Keeping the browser's tabs failed", error)));
    const write = Effect.andThen(Effect.sleep(SESSION_WRITE_DELAY), save);
    // Written at once, before the process ends: Electron ends it on quit without closing this
    // scope, so not in a fiber.
    const end = () => {
      if (ended) return;
      ended = true;
      try {
        NodeFS.writeFileSync(`${file}.next`, encodeSession(now()));
        NodeFS.renameSync(`${file}.next`, file);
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
