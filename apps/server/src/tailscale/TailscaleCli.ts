// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TailscaleSystem } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { Host } from "../system/Host.ts";

/** Tailscale's command line, as found on this machine. */
export interface TailscaleExecutable {
  /** The file that runs. */
  readonly path: string;
  /** How the operator types it in a terminal: its name when it is on `PATH`, else its path. */
  readonly typed: string;
}

/** What one run of the command line gave. */
export type TailscaleRun =
  | {
      readonly _tag: "exited";
      readonly exitCode: number;
      readonly stdout: string;
      readonly stderr: string;
    }
  /** It could not start, or did not end within the time it was given, and was stopped. */
  | { readonly _tag: "did-not-run" };

/**
 * Tailscale's command line, which the server runs as its own user, never
 * through `sudo`. What it prints may hold an auth key (`tskey-…`), so a
 * caller never logs it as it is.
 */
export class TailscaleCli extends Context.Service<
  TailscaleCli,
  {
    /** The system this machine is, which says how Tailscale is installed and run on it. */
    readonly system: TailscaleSystem;
    /** Where the command line is, read again each time: Tailscale may be installed meanwhile. */
    readonly find: Effect.Effect<Option.Option<TailscaleExecutable>>;
    readonly run: (
      executable: TailscaleExecutable,
      args: ReadonlyArray<string>,
    ) => Effect.Effect<TailscaleRun>;
  }
>()("@j3-bots/server/tailscale/TailscaleCli") {}

/** The system a platform is, as Tailscale is installed and run on it. */
const systemOf = (platform: string): TailscaleSystem =>
  platform === "linux"
    ? "linux"
    : platform === "darwin"
      ? "macos"
      : platform === "win32"
        ? "windows"
        : "other";

/** How long one run may take. Reading the state is quick; adding a route asks the daemon for a certificate. */
const RUN_TIMEOUT = "30 seconds";

/**
 * Where Tailscale's installers put the command line when it is not on
 * `PATH`: on macOS the App Store app's own copy and the launcher the
 * standalone app installs (**Read** in Tailscale's CLI reference, 28 Nov
 * 2026), and Homebrew's; on Windows the installer's folder (**Assumed** for
 * Homebrew and Windows).
 */
const KNOWN_PLACES: Readonly<Record<string, ReadonlyArray<string>>> = {
  darwin: [
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/usr/local/bin/tailscale",
    "/opt/homebrew/bin/tailscale",
  ],
  win32: ["C:\\Program Files\\Tailscale\\tailscale.exe"],
};

/** A path as a terminal takes it: quoted when it has a space. */
const typedPath = (path: string, platform: string) =>
  /\s/.test(path) ? (platform === "win32" ? `& "${path}"` : `"${path}"`) : path;

export const layer = Layer.effect(
  TailscaleCli,
  Effect.gen(function* () {
    const host = yield* Host;
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const platform = host.platform;

    const find = Effect.gen(function* () {
      const onPath = yield* host.findExecutable("tailscale", host.searchPath);
      if (Option.isSome(onPath)) return Option.some({ path: onPath.value, typed: "tailscale" });
      for (const place of KNOWN_PLACES[platform] ?? []) {
        if (yield* fs.exists(place).pipe(Effect.orElseSucceed(() => false))) {
          return Option.some({ path: place, typed: typedPath(place, platform) });
        }
      }
      return Option.none();
    });

    const run = Effect.fn("TailscaleCli.run")(function* (
      executable: TailscaleExecutable,
      args: ReadonlyArray<string>,
    ) {
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(
            ChildProcess.make(executable.path, [...args], {
              stdin: "ignore",
              // The macOS app's binary is its interface too; this makes it the command line.
              env: { TAILSCALE_BE_CLI: "1" },
              extendEnv: true,
              killSignal: "SIGTERM",
              forceKillAfter: "2 seconds",
            }),
          );
          const [stdout, stderr, exitCode] = yield* Effect.all(
            [
              handle.stdout.pipe(Stream.decodeText, Stream.mkString),
              handle.stderr.pipe(Stream.decodeText, Stream.mkString),
              handle.exitCode,
            ],
            { concurrency: 3 },
          );
          return { _tag: "exited", exitCode: Number(exitCode), stdout, stderr } as const;
        }),
      ).pipe(
        Effect.timeout(RUN_TIMEOUT),
        // Why it did not run, or did not end in time; the cause holds none of its output.
        Effect.catch((error) =>
          Effect.as(Effect.logWarning("Tailscale's command line did not run", error), {
            _tag: "did-not-run",
          } satisfies TailscaleRun),
        ),
      );
    });

    return TailscaleCli.of({ system: systemOf(platform), find, run });
  }),
);
