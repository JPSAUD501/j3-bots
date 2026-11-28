// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type { ChromiumBrowser } from "./sources.ts";

// The password a Chromium browser keeps its cookies' key under, asked of the
// system's own key store with the system's own tool, which decides whether
// to hand it over:
//
// - macOS: `security find-generic-password`, for the keychain item the
//   browser made ("Chrome Safe Storage"). The keychain asks the person every
//   time whether `security` may use it, and hands nothing over without them.
// - Linux: `secret-tool lookup`, for the item the browser keeps in the
//   secret service (GNOME Keyring, or KWallet where it serves that
//   protocol). A locked keyring asks the person for its password first; an
//   unlocked one hands it over, as it does to every program of theirs.
//
// The key store's files are never read, and nothing is tried another way.

/** How long the person has to answer the system's question. */
const ANSWER_WITHIN = Duration.minutes(2);

/** The keychain item each browser keeps its password in (macOS): its service and account. */
const KEYCHAIN: Record<ChromiumBrowser, { readonly service: string; readonly account: string }> = {
  chrome: { service: "Chrome Safe Storage", account: "Chrome" },
  chromium: { service: "Chromium Safe Storage", account: "Chromium" },
  edge: { service: "Microsoft Edge Safe Storage", account: "Microsoft Edge" },
  brave: { service: "Brave Safe Storage", account: "Brave" },
};

/**
 * The `application` each browser names its secret-service item with (Linux).
 * Chrome's and Chromium's are Read in Chromium's
 * `os_crypt/async/browser/freedesktop_secret_key_provider.h` at `4ea669dd`;
 * Edge's and Brave's are Assumed, from their own product names.
 */
const SECRET_SERVICE: Record<ChromiumBrowser, string> = {
  chrome: "chrome",
  chromium: "chromium",
  edge: "microsoft-edge",
  brave: "brave",
};

export type KeyAnswer =
  | { readonly _tag: "password"; readonly password: string }
  /** The system kept it: the person said no, or the browser keeps none there. */
  | { readonly _tag: "refused" }
  /** The system's tool is not there to ask with. */
  | { readonly _tag: "no-tool" };

/** What `command` printed and how it ended; none when it could not start. */
const ask = Effect.fn("BrowserImport.askKeyStore")(
  function* (command: string, args: ReadonlyArray<string>) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(command, [...args], {
        stdin: "ignore",
        stderr: "ignore",
        killSignal: "SIGTERM",
        forceKillAfter: Duration.seconds(2),
      }),
    );
    const [printed, code] = yield* Effect.all(
      [handle.stdout.pipe(Stream.decodeText, Stream.mkString), handle.exitCode],
      { concurrency: 2 },
    );
    return { printed, code: Number(code) };
  },
  Effect.scoped,
  Effect.option,
);

/** Whether `program` is on the PATH, as Linux would run it. */
export const onPath = Effect.fn("BrowserImport.onPath")(function* (program: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folders = yield* Config.option(Config.String("PATH")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  for (const folder of Option.getOrElse(folders, () => "").split(":")) {
    if (folder === "") continue;
    if (yield* fs.exists(path.join(folder, program)).pipe(Effect.orElseSucceed(() => false)))
      return true;
  }
  return false;
});

/** Asks the system for `browser`'s cookie password, on macOS or Linux. */
export const browserPassword = Effect.fn("BrowserImport.browserPassword")(
  function* (browser: ChromiumBrowser, platform: "darwin" | "linux") {
    const answer =
      platform === "darwin"
        ? yield* ask("security", [
            "find-generic-password",
            "-w",
            "-s",
            KEYCHAIN[browser].service,
            "-a",
            KEYCHAIN[browser].account,
          ])
        : yield* ask("secret-tool", ["lookup", "application", SECRET_SERVICE[browser]]);
    if (Option.isNone(answer)) return { _tag: "no-tool" } satisfies KeyAnswer;
    const password = answer.value.printed.replace(/\r?\n$/, "");
    return answer.value.code === 0 && password !== ""
      ? ({ _tag: "password", password } satisfies KeyAnswer)
      : ({ _tag: "refused" } satisfies KeyAnswer);
  },
  Effect.timeoutOption(ANSWER_WITHIN),
  Effect.map(Option.getOrElse((): KeyAnswer => ({ _tag: "refused" }))),
);
