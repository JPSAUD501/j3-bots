// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- When a Codex home was last signed in to is read from its own file.
import * as NodeFs from "node:fs/promises";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as RcMap from "effect/RcMap";
import * as Redacted from "effect/Redacted";
import type * as Scope from "effect/Scope";
import { type AppServer, startAppServer } from "./appServer.ts";
import { toollessCatalog } from "./catalog.ts";
import { sessionFolder } from "./child.ts";
import type { HarnessLaunch, ScreenModelFailed } from "./model.ts";

/**
 * How long a process stays with nothing on it. One takes seconds to start on
 * a small computer, and a thread on it a tenth of one: whoever puts a bot on
 * their screen again soon after finds it there.
 */
const IDLE = "1 hour";

/** What a process was started with. Another of any of it takes another process. */
interface StartedWith {
  readonly launch: HarnessLaunch;
  readonly models: ReadonlyArray<string>;
  /** When its home's sign-in was last written; null when no file holds one. */
  readonly signedInAt: number | null;
}

/** Codex's app servers, one for all an account has on people's screens. */
export interface CodexServers {
  /** The one `launch` runs, whose catalog is of `models`, held until the scope closes. */
  readonly of: (
    launch: HarnessLaunch,
    models: ReadonlyArray<string>,
  ) => Effect.Effect<AppServer, ScreenModelFailed, Scope.Scope>;
}

/**
 * A process keeps the sign-in it started with, whatever becomes of it: signed
 * out, or in to another account, it would still send the pictures to the one
 * before (**Verified** on 0.178.0).
 */
const signedInAt = ({ environment }: HarnessLaunch) =>
  Effect.promise(async () => {
    const home = environment.get("CODEX_HOME");
    if (home === undefined) return null;
    const file = NodePath.join(Redacted.value(home), "auth.json");
    return (await NodeFs.stat(file).catch(() => null))?.mtimeMs ?? null;
  });

/** Starts them as they are asked for, each with a folder of its own in `folder`; they end with the scope. */
export const makeCodexServers = Effect.fn("CodexServers.make")(function* (
  folder: string,
): Effect.fn.Return<CodexServers, never, Scope.Scope> {
  const runFork = Effect.runForkWith(yield* Effect.context<never>());

  const start = Effect.fn("CodexServers.start")(function* (
    { launch, models }: StartedWith,
    onSpent: () => void,
  ) {
    const own = yield* sessionFolder(folder);
    const catalog = yield* own.writeJson(
      "models.json",
      yield* toollessCatalog(launch, own.empty, models),
    );
    return yield* startAppServer({
      launch,
      // Without quotes, which a Windows batch file would lose: what is no TOML is read as text.
      args: ["-c", `model_catalog_json=${catalog}`],
      cwd: own.empty,
      onSpent,
    });
  });

  const servers: RcMap.RcMap<StartedWith, AppServer, ScreenModelFailed> = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (by: StartedWith) {
      /** Whether it is the one given out for `by`: once it is not, another may be. */
      let isGiven = true;
      const onSpent = () => {
        if (!isGiven) return;
        isGiven = false;
        // At once: who hears that it ended may open the next right after.
        runFork(RcMap.invalidate(servers, by));
      };
      const server = yield* start(by, onSpent).pipe(Effect.tapError(() => Effect.sync(onSpent)));
      // Runs before the process is stopped, which would say that it ended.
      yield* Effect.addFinalizer(() => Effect.sync(() => (isGiven = false)));
      return server;
    }),
    idleTimeToLive: IDLE,
  });

  return {
    of: Effect.fnUntraced(function* (launch, models) {
      return yield* RcMap.get(servers, { launch, models, signedInAt: yield* signedInAt(launch) });
    }),
  };
});
