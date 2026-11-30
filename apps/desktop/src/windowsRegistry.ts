// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

// The user's own registry on Windows, as the app writes it: the app among
// the system's web browsers (defaultBrowser.ts), and J3 Link's native
// messaging host (chromeLink/host.ts). Only `HKCU`, which needs no admin.

/**
 * Runs Windows' own `reg.exe` to its end, from the system's folder rather
 * than wherever the path finds one; whether it succeeded, and what it printed.
 */
export const reg = Effect.fn("WindowsRegistry.reg")(
  function* (args: ReadonlyArray<string>) {
    const path = yield* Path.Path;
    const systemRoot = yield* Config.option(Config.NonEmptyString("SystemRoot")).pipe(
      Effect.orElseSucceed(() => Option.none<string>()),
    );
    const program = path.join(
      Option.getOrElse(systemRoot, () => "C:\\Windows"),
      "System32",
      "reg.exe",
    );
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(program, [...args], {
        stdin: "ignore",
        stderr: "ignore",
        windowsHide: true,
      }),
    );
    const [printed, code] = yield* Effect.all(
      [handle.stdout.pipe(Stream.decodeText, Stream.mkString), handle.exitCode],
      { concurrency: 2 },
    );
    return { ok: Number(code) === 0, printed };
  },
  Effect.scoped,
  Effect.timeoutOption("5 seconds"),
  Effect.map(Option.getOrElse(() => ({ ok: false, printed: "" }))),
  Effect.orElseSucceed(() => ({ ok: false, printed: "" })),
);

/** `reg add` of one value: `name` null for the key's default value. */
export const regValue = (key: string, name: string | null, value: string) =>
  reg([
    "add",
    `HKCU\\${key}`,
    ...(name === null ? ["/ve"] : ["/v", name]),
    "/t",
    "REG_SZ",
    "/d",
    value,
    "/f",
  ]);
