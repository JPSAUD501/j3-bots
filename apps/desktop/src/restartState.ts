// SPDX-License-Identifier: AGPL-3.0-or-later
import { AppUpdatedReport, AppWindowTarget } from "@j3-bots/desktop-bridge";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { isAppUrl } from "./navigation.ts";

// What a restart into an update, or after an error (crash/guard.ts), brings
// back: the main window as it was (shown, minimized or out of sight), the
// page it showed, and the other windows that were open. The window's place
// and size are the settings' own, kept as it closes. It is written right
// before the app quits, read and deleted as it starts again, and taken only
// when it is recent: an install that failed and a launch days later start as
// any launch does.

/** How long after the install began a launch still restores what it wrote. */
export const RESTORE_WITHIN_MS = 10 * 60 * 1000;

/** The main window as it was: in front of the operator, minimized, or out of sight in the tray. */
const MainWindowShown = Schema.Literals(["shown", "minimized", "hidden"]);

/** A segment of a page's path, as the router writes it. */
const SEGMENT = "[A-Za-z0-9._~%-]{1,400}";

/**
 * The pages a restart may bring back: the main window's own, a
 * conversation, a room, a pair's, an app. Anything else opens the start.
 */
const PAGE = new RegExp(
  `^/(?:(?:bots|rooms)/${SEGMENT}|pairs/${SEGMENT}/${SEGMENT}|apps(?:/${SEGMENT})?)?$`,
);

/** The path of `url`, a page of the app at `origin`, when a restart may bring it back; else `/`. */
export const pageToRestore = (url: string, origin: string): string => {
  const parsed = URL.parse(url);
  if (parsed === null || !isAppUrl(url, origin)) return "/";
  const path = parsed.pathname.endsWith("/") ? parsed.pathname.slice(0, -1) : parsed.pathname;
  return path === "" ? "/" : PAGE.test(path) ? path : "/";
};

/** The update the app installs as it quits, less the restart's time, which only the new version sees. */
export const InstalledUpdate = AppUpdatedReport.mapFields(
  ({ restartSeconds: _, ...fields }) => fields,
);
export type InstalledUpdate = typeof InstalledUpdate.Type;

export const RestartState = Schema.Struct({
  /** When the install, or the restart after an error, began, in ms since the epoch. */
  installStartedAt: Schema.Int,
  main: MainWindowShown,
  /** Whether the operator asked for the restart, or was in the window: it comes back in front, focused. */
  asked: Schema.Boolean,
  /** The main window's page, as `pageToRestore` gave it. */
  page: Schema.String.check(Schema.isMaxLength(2048)),
  browser: Schema.Boolean,
  appWindows: Schema.Array(AppWindowTarget).check(Schema.isMaxLength(32)),
  /** The update installed; null for none, or when its versions are not releases', as in a development build. */
  update: Schema.NullOr(InstalledUpdate),
});
export type RestartState = typeof RestartState.Type;

/** `state`, read at `now`, when it is still to be restored: written less than `RESTORE_WITHIN_MS` ago. */
export const toRestore = (state: RestartState, now: number): RestartState | null =>
  now >= state.installStartedAt && now - state.installStartedAt < RESTORE_WITHIN_MS ? state : null;

/**
 * What the new version tells its server of the update it restarted into,
 * at `now`, as its page asks: nothing when it runs another version than the
 * one installed, as after an install that failed.
 */
export const updatedReport = (
  state: RestartState,
  running: string,
  now: number,
): AppUpdatedReport | null =>
  state.update !== null && state.update.to === running
    ? {
        ...state.update,
        restartSeconds: Math.max(0, Math.round((now - state.installStartedAt) / 1000)),
      }
    : null;

/** The file, in the app's data folder, the state is kept in between the two versions. */
export const RESTART_FILE = "restart.json";

const RestartStateJson = Schema.fromJsonString(RestartState);
const decodeState = Schema.decodeUnknownOption(RestartStateJson);
/** `state` as the file holds it. */
export const restartStateText = Schema.encodeSync(RestartStateJson);

/** Keeps `state` at `file` for the version the app restarts into; one that cannot be written is logged. */
export const keepRestartState = Effect.fn("keepRestartState")(
  function* (file: string, state: RestartState) {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.writeFileString(file, restartStateText(state));
  },
  Effect.catch((error) => Effect.logWarning("Keeping what the restart brings back failed", error)),
);

/** Deletes the state at `file`, if any: the install it was kept for failed, or it was read. */
export const dropRestartState = Effect.fn("dropRestartState")(
  function* (file: string) {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.remove(file, { force: true });
  },
  Effect.catch((error) =>
    Effect.logWarning("Deleting what a restart would bring back failed", error),
  ),
);

/** Reads and deletes the state at `file`: what to bring back, when it is there and still to be restored. */
export const takeRestartState = Effect.fn("takeRestartState")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(file).pipe(Effect.option);
  if (Option.isNone(text)) return null;
  yield* dropRestartState(file);
  const state = decodeState(text.value);
  return Option.isSome(state) ? toRestore(state.value, yield* Clock.currentTimeMillis) : null;
});
