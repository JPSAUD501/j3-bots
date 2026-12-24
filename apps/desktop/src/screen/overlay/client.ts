// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Effect's Node worker platform runs the child process it is handed, whose messages only Node's own spawn gives.
import * as NodeChildProcess from "node:child_process";
import * as NodeWorker from "@effect/platform-node/NodeWorker";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RcRef from "effect/RcRef";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as RpcClient from "effect/rpc/RpcClient";
import { app } from "electron";
import type { FromWindows, ScreenWindows } from "../windows.ts";
import { OverlayRpcs, type PagesLook } from "./protocol.ts";
import { OVERLAY_ARGUMENTS } from "./start.ts";

// The app's side of the process that shows a run's windows on Wayland
// (`main.ts` here says why there is one). It starts the first time it is
// needed, or ahead of that once the person lets bots use the screen, and stays
// for the next run, as its start is most of a second. One that ends by itself
// takes the run's windows with it, and the next run starts another.

/** More than are ever asked at once: `open` lasts as long as the run. */
const AT_ONCE = 1000;

/** It ended before it showed the windows, as with an X server it cannot reach. */
class OverlayNotStarted extends Schema.TaggedError<OverlayNotStarted>()("OverlayNotStarted", {}) {}

const childEnv = (): NodeJS.ProcessEnv => {
  // Electron names the app's desktop entry in it as it starts, and one that
  // inherits it cannot start its own processes (Verified, Electron 44).
  const { CHROME_DESKTOP: _, ...env } = process.env;
  return { ...env, GDK_BACKEND: "x11" };
};

const start = (ended: () => void) => {
  const child = NodeChildProcess.spawn(
    process.execPath,
    [
      ...(app.isPackaged ? [] : [app.getAppPath()]),
      ...(app.commandLine.hasSwitch("no-sandbox") ? ["--no-sandbox"] : []),
      ...OVERLAY_ARGUMENTS,
    ],
    { env: childEnv(), stdio: ["ignore", "inherit", "inherit", "ipc"] },
  );
  child.on("exit", ended);
  child.on("error", ended);
  return child;
};

/** The overlay process, for as long as the scope of the app's screen lasts. */
export const serveOverlay = Effect.fn("screen.overlay")(function* (options: {
  /** How the app's pages look on this device now. */
  readonly look: Effect.Effect<PagesLook>;
}) {
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const overlay = yield* RcRef.make({
    acquire: Effect.gen(function* () {
      const protocol = RpcClient.layerProtocolWorker({ size: 1, concurrency: AT_ONCE }).pipe(
        Layer.provide(
          NodeWorker.layer(() =>
            start(() => {
              runFork(RcRef.invalidate(overlay));
            }),
          ),
        ),
      );
      const services = yield* Layer.build(protocol);
      return yield* RpcClient.make(OverlayRpcs).pipe(Effect.provideContext(services));
    }),
    idleTimeToLive: "Infinity",
  });

  /** An answer of the overlay's, or `none` once it is gone, which the run hears by itself. */
  const orElse = <A, E>(asked: Effect.Effect<A, E>, none: A) =>
    Effect.orElseSucceed(asked, () => none);

  const open = Effect.fn("screen.openOverlay")(function* (heard: (what: FromWindows) => void) {
    const client = yield* RcRef.get(overlay);
    const opened = yield* Deferred.make<void, OverlayNotStarted>();
    let gone = false;
    yield* client.open({ look: yield* options.look }).pipe(
      Stream.runForEach((what) =>
        Effect.sync(() => {
          if (what._tag === "open") Deferred.doneUnsafe(opened, Effect.void);
          else heard(what);
        }),
      ),
      Effect.catch((error) => Effect.logWarning("A bot's bar on the screen went away", error)),
      Effect.ensuring(
        Effect.sync(() => {
          gone = true;
          if (!Deferred.doneUnsafe(opened, Effect.fail(new OverlayNotStarted()))) {
            heard({ _tag: "gone" });
          }
        }),
      ),
      Effect.forkScoped,
    );
    yield* Deferred.await(opened);
    return {
      screen: orElse(client.screen(), { x: 0, y: 0, width: 1, height: 1 }),
      standOn: (share) => orElse(client.standOn({ share }), undefined),
      bar: (bar) => orElse(client.bar({ bar }), undefined),
      marks: (drawn) => orElse(client.marks({ drawn }), undefined),
      draws: true,
      eyes: null,
      makeRoom: (spots) => orElse(client.makeRoom({ spots }), false),
      focus: orElse(client.focus(), undefined),
      cue: (cue) => orElse(client.cue({ cue }), undefined),
      // The process that would come in place of one that ended has no windows to hide.
      leave: Effect.suspend(() => (gone ? Effect.void : orElse(client.leave(), undefined))),
      giveKeysBack: orElse(client.giveKeysBack(), undefined),
      barNow: orElse(client.barNow(), { area: null, draws: null, keys: false }),
    } satisfies ScreenWindows;
  });

  return {
    open,
    /** Starts the process and makes the next run's bar ahead of it. */
    prepare: Effect.gen(function* () {
      const client = yield* RcRef.get(overlay);
      yield* client.prepare({ look: yield* options.look });
    }).pipe(
      Effect.scoped,
      Effect.catch((error) =>
        Effect.logWarning("Readying the windows of a bot on the screen failed", error),
      ),
    ),
    /** Ends the process, once no run is open. */
    end: RcRef.invalidate(overlay),
  };
});
