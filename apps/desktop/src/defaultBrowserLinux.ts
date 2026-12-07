// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { app } from "electron";
import { WEB_SCHEMES } from "./desktopEntry.ts";

// The app as Linux's web browser: the desktop entry that opens web links in
// it named the default handler of `http` and `https` links, with `xdg-mime`,
// as the desktop's own settings do. `xdg-settings get default-web-browser`
// then names it. Not `xdg-settings set`, which also takes local HTML files,
// and a tab never shows a file of the computer.

/** What a command printed and its exit code; none when it could not start or took too long. */
const run = Effect.fn("DefaultBrowser.run")(
  function* (
    command: string,
    args: ReadonlyArray<string>,
    env: Readonly<Record<string, string>> | undefined,
  ) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(command, [...args], {
        ...(env === undefined ? {} : { env: { ...env }, extendEnv: false }),
        stdin: "ignore",
        stderr: "ignore",
      }),
    );
    const [printed, code] = yield* Effect.all(
      [handle.stdout.pipe(Stream.decodeText, Stream.mkString), handle.exitCode],
      { concurrency: 2 },
    );
    return { printed: printed.trim(), code: Number(code) };
  },
  Effect.scoped,
  Effect.timeoutOption("5 seconds"),
  Effect.option,
  Effect.map(Option.flatten),
);

/** The folder the user's own desktop entries are in: `$XDG_DATA_HOME/applications`. */
export const userApplications: Effect.Effect<string, never, Path.Path> = Effect.gen(function* () {
  const path = yield* Path.Path;
  const dataHome = yield* Config.option(Config.NonEmptyString("XDG_DATA_HOME")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  return path.join(
    Option.getOrElse(dataHome, () => path.join(app.getPath("home"), ".local", "share")),
    "applications",
  );
});

/**
 * Has the desktop read the user's entries in `applications` again, as one is
 * added or removed: GIO checks a scheme's handler against this cache, and an
 * app grid lists what it holds. Without the tool, nothing is done.
 */
export const refreshDesktopEntries = (
  applications: string,
  env?: Readonly<Record<string, string>>,
) => Effect.asVoid(run("update-desktop-database", [applications], env));

export interface LinuxBrowserEntry {
  /** The folder the user's own desktop entries are in (`$XDG_DATA_HOME/applications`). */
  readonly applications: string;
  /** The entry's file name, which the system names its handler by. */
  readonly name: string;
  /** What to write there; `null` for a package's own entry, installed with it. */
  readonly text: string | null;
  /** The environment the system's tools run in; the app's own when not given. */
  readonly env?: Readonly<Record<string, string>> | undefined;
}

/**
 * Names `entry` the handler of web links, writing it first where the app
 * keeps its own. Answers whether the system took it for both schemes.
 */
export const makeDefaultOnLinux = Effect.fn("DefaultBrowser.makeDefaultOnLinux")(function* (
  entry: LinuxBrowserEntry,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (entry.text !== null) {
    const file = path.join(entry.applications, entry.name);
    const written = yield* fs.readFileString(file).pipe(Effect.option);
    if (Option.getOrNull(written) !== entry.text) {
      yield* fs.makeDirectory(entry.applications, { recursive: true });
      yield* fs.writeFileString(file, entry.text);
    }
    // Without the tool the default is still set.
    yield* refreshDesktopEntries(entry.applications, entry.env);
  }
  const set = yield* run(
    "xdg-mime",
    ["default", entry.name, ...WEB_SCHEMES.map((scheme) => `x-scheme-handler/${scheme}`)],
    entry.env,
  );
  return Option.exists(set, ({ code }) => code === 0);
});

/**
 * Whether the system opens web links with `entry`: `unknown` when
 * `xdg-mime` cannot say.
 */
export const isDefaultOnLinux = Effect.fn("DefaultBrowser.isDefaultOnLinux")(function* (
  entry: Pick<LinuxBrowserEntry, "name" | "env">,
) {
  for (const scheme of WEB_SCHEMES) {
    const handler = yield* run(
      "xdg-mime",
      ["query", "default", `x-scheme-handler/${scheme}`],
      entry.env,
    );
    if (Option.isNone(handler) || handler.value.code !== 0) return "unknown" as const;
    if (handler.value.printed !== entry.name) return "no" as const;
  }
  return "yes" as const;
});
