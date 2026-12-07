// SPDX-License-Identifier: AGPL-3.0-or-later
import { IPC_CHANNELS } from "@j3-bots/desktop-bridge";
import { ProtectedMediaFailure, ProtectedMediaState } from "@j3-bots/desktop-bridge/protectedMedia";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { type BrowserWindow, components, ipcMain, type IpcMainInvokeEvent } from "electron";

// Protected video in the browser (decision 0177). Electron for Content
// Security downloads the Widevine Content Decryption Module from Google's
// update service into the app's user data as the app first starts (Verified
// on Linux, ECS 44.10.1+wvcus), and keeps it up to date from there (Read, in
// ECS's documentation of `components`). A page that asks for Widevine before the module is
// installed is told it is not supported, and stays told; once it is, every
// page, of the shared tabs or a private window's, and a bot's, has it, with
// no restart (Verified on Linux). So a tab of its own waits for it before its
// first page, and Settings → Browser says why when it could not be set up.

/**
 * The longest a tab of its own waits for the module before its first page.
 * Only the first start downloads it (about 21 MB); an installed one is ready
 * as soon as it is registered.
 */
const LONGEST_WAIT = "20 seconds";

/** The rejection of `components.whenReady`, a `ComponentsError`, as far as it is read. */
const ComponentsError = Schema.Struct({
  errors: Schema.Array(Schema.Struct({ message: Schema.String })),
});
const decodeComponentsError = Schema.decodeUnknownOption(ComponentsError);
const encodeState = Schema.encodeSync(ProtectedMediaState);

/**
 * Why the module could not be set up: the update service unreachable, which
 * ECS reports as "Update check error" (Verified on Linux, with no way to the
 * network), or anything else.
 */
const failureOf = (cause: unknown): ProtectedMediaFailure =>
  Option.match(decodeComponentsError(cause), {
    onNone: () => "failed",
    onSome: ({ errors }) =>
      errors.some((error) => error.message === "Update check error") ? "unreachable" : "failed",
  });

/** `components.whenReady` rejected: why, and what ECS said. */
class SetupFailed extends Schema.TaggedError<SetupFailed>()("ProtectedMediaSetupFailed", {
  reason: ProtectedMediaFailure,
  detail: Schema.String,
}) {}

export interface ProtectedMedia {
  readonly state: SubscriptionRef.SubscriptionRef<ProtectedMediaState>;
  /** Waits until the module is set up or could not be, or `LONGEST_WAIT` has passed. */
  readonly settled: Effect.Effect<void>;
}

/**
 * Sets the module up, for as long as the scope lives: once the app is ready,
 * without holding anything up. A start that fails is not tried again until
 * the app next starts: ECS answers every later `whenReady` with the same
 * failure (Verified on Linux).
 */
export const startProtectedMedia = Effect.fn("ProtectedMedia.start")(function* () {
  const state = yield* SubscriptionRef.make<ProtectedMediaState>({ _tag: "settingUp" });
  const done = yield* Deferred.make<void>();
  yield* Effect.tryPromise({
    try: () => components.whenReady([components.WIDEVINE_CDM_ID]),
    catch: (cause) => new SetupFailed({ reason: failureOf(cause), detail: String(cause) }),
  }).pipe(
    Effect.map((): ProtectedMediaState => {
      // Resolved with nothing installed where component updates are off (`--disable-component-update`).
      const version = components.status()[components.WIDEVINE_CDM_ID]?.version ?? null;
      return version === null ? { _tag: "failed", reason: "failed" } : { _tag: "ready", version };
    }),
    Effect.catch((failure) =>
      Effect.as(Effect.logWarning("Protected video could not be set up", failure.detail), {
        _tag: "failed",
        reason: failure.reason,
      } satisfies ProtectedMediaState),
    ),
    Effect.flatMap((now) => SubscriptionRef.set(state, now)),
    Effect.ensuring(Deferred.succeed(done, undefined)),
    Effect.forkScoped,
  );
  return {
    state,
    settled: Deferred.await(done).pipe(Effect.timeoutOption(LONGEST_WAIT), Effect.asVoid),
  } satisfies ProtectedMedia;
});

/** Answers the main window's page about protected video for as long as the scope lives. */
export const serveProtectedMediaPage = Effect.fn("ProtectedMedia.servePage")(function* (options: {
  readonly protectedMedia: ProtectedMedia;
  readonly main: BrowserWindow;
  readonly fromApp: (event: IpcMainInvokeEvent) => boolean;
}) {
  const { state } = options.protectedMedia;
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
  yield* SubscriptionRef.changes(state).pipe(
    Stream.runForEach((now) =>
      Effect.sync(() => {
        if (!options.main.isDestroyed())
          options.main.webContents.send(IPC_CHANNELS.protectedMediaChanged, encodeState(now));
      }),
    ),
    Effect.forkScoped,
  );
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      ipcMain.handle(IPC_CHANNELS.protectedMedia, (event) =>
        options.fromApp(event)
          ? runPromise(Effect.map(SubscriptionRef.get(state), encodeState))
          : null,
      ),
    ),
    () => Effect.sync(() => ipcMain.removeHandler(IPC_CHANNELS.protectedMedia)),
  );
});
