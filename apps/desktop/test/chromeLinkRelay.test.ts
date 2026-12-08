// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The host is the app's executable as a browser starts it: a process of its own, with pipes the check plays the browser on.
// @effect-diagnostics globalTimers:off globalDate:off -- the check waits on that process in real time.
import * as NodeChildProcess from "node:child_process";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { frame, makeFrameReader } from "../src/chromeLink/framing.ts";
import { LINK_FILE, posixLauncher, windowsLauncher } from "../src/chromeLink/hostFiles.ts";
import { EXTENSION_ORIGIN, listen } from "../src/chromeLink/listener.ts";
import { RELAY_ARGUMENTS } from "../src/chromeLink/relaySwitch.ts";
import { sandboxInstalled } from "../scripts/sandbox.ts";
import { ARGS, electronPath, environment, STEP } from "./electron.ts";

// J3 Link's host as a browser starts it (decision 0177): its launcher, which
// starts the app's own executable with the relay's switch, against the app's
// listener. The app is the development build, as the smoke starts it, or the
// package's executable `J3_PACKAGED_APP` names, as CI checks each package it
// builds, with the package's fuses, which leave it no way to run as Node.

const packaged = process.env["J3_PACKAGED_APP"] ?? "";
/** The app's executable, and the arguments that start this app, as `launchCommand` gives them. */
const APP =
  packaged === ""
    ? { program: electronPath(), args: ARGS }
    : {
        program: NodePath.resolve(packaged),
        // An unpacked Linux package's sandbox helper is not installed, as a deb's is.
        args: sandboxInstalled(NodePath.resolve(packaged)) ? [] : ["--no-sandbox"],
      };

/** The relays started, each with its exit, which a failed check ends before removing their folders. */
const started: Array<{
  readonly process: NodeChildProcess.ChildProcess;
  readonly exited: Promise<unknown>;
}> = [];
const folders: Array<string> = [];
afterEach(async () => {
  for (const relay of started.splice(0)) {
    if (relay.process.exitCode !== null || relay.process.signalCode !== null) continue;
    // The relay's whole tree: on Windows `cmd.exe`, the app it started and Chromium's processes.
    if (process.platform === "win32" && relay.process.pid !== undefined)
      NodeChildProcess.spawnSync("taskkill", ["/pid", String(relay.process.pid), "/t", "/f"]);
    else relay.process.kill("SIGKILL");
    await relay.exited;
  }
  // Windows lets a folder go only once the processes that held files there have.
  for (const folder of folders.splice(0))
    NodeFs.rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});
const folder = () => {
  const made = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "j3-relay-check-"));
  folders.push(made);
  return made;
};

const until = async (holds: () => boolean) => {
  const deadline = Date.now() + STEP;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error("It never happened.");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

/**
 * The host's launcher in `folder`, beside its link file, as the app writes it
 * (chromeLink/host.ts), starting the app as `relayCommand` does.
 */
const writeLauncher = (folder: string) => {
  const command = {
    program: APP.program,
    args: [
      ...APP.args,
      ...(process.platform === "linux" ? ["--ozone-platform=headless"] : []),
      ...RELAY_ARGUMENTS,
    ],
  };
  const windows = process.platform === "win32";
  const launcher = NodePath.join(folder, windows ? "host.bat" : "host.sh");
  NodeFs.writeFileSync(
    launcher,
    windows
      ? windowsLauncher({ ...command, environment: {} })
      : posixLauncher({
          ...command,
          environment: { J3_CHROME_LINK: NodePath.join(folder, LINK_FILE) },
        }),
    { mode: 0o700 },
  );
  return launcher;
};

/**
 * Starts the host through `launcher` as a browser does, on `profile` and
 * `temporary`, says hello as message `n`, and closes the browser's end once
 * the app answers: what the host wrote back, its exit code, and the relay's
 * process id, which names its scratch folder.
 */
const relayOnce = async (options: {
  readonly launcher: string;
  readonly profile: string;
  readonly temporary: string;
  readonly n: number;
}) => {
  // The app's profile under `profile`, where each system keeps an account's:
  // XDG_CONFIG_HOME on Linux, APPDATA on Windows, the home on macOS.
  const env = {
    ...environment(options.profile),
    ...(process.platform === "win32"
      ? { APPDATA: options.profile, LOCALAPPDATA: NodePath.join(options.profile, "local") }
      : {}),
    ...(process.platform === "darwin" ? { HOME: options.profile } : {}),
    TMPDIR: options.temporary,
    TEMP: options.temporary,
    TMP: options.temporary,
  };
  // As Chrome starts a native messaging host: through `cmd.exe` on Windows.
  const relay =
    process.platform === "win32"
      ? NodeChildProcess.spawn(
          "cmd.exe",
          ["/d", "/s", "/c", `""${options.launcher}" ${EXTENSION_ORIGIN} --parent-window=0"`],
          { env, stdio: ["pipe", "pipe", "inherit"], windowsVerbatimArguments: true },
        )
      : NodeChildProcess.spawn(options.launcher, [EXTENSION_ORIGIN], {
          env,
          stdio: ["pipe", "pipe", "inherit"],
        });
  let ended: { readonly code: number | null } | undefined;
  const exited = new Promise<number | null>((resolve) =>
    relay.once("exit", (code) => {
      ended = { code };
      resolve(code);
    }),
  );
  started.push({ process: relay, exited });
  const reader = makeFrameReader(1024 * 1024);
  const heard: Array<unknown> = [];
  relay.stdout.on("data", (chunk: Buffer) => heard.push(...reader.push(chunk).messages));
  relay.stdin.write(frame({ _tag: "hello", n: options.n }));
  await until(() => heard.length > 0 || ended !== undefined);
  if (heard.length === 0)
    throw new Error(`The relay ended, with ${ended?.code}, before it answered.`);
  relay.stdin.end();
  return { heard, code: await exited };
};

describe("J3 Link's relay, the app's executable as a browser starts it", () => {
  it(
    "passes the browser's frames to the app and back, keeping nothing of the app's profile or of relays before it",
    async () => {
      const profile = folder();
      const temporary = folder();
      const link = folder();
      const address =
        process.platform === "win32"
          ? `\\\\.\\pipe\\j3-relay-check-${process.pid}`
          : NodePath.join(link, "link.sock");
      const secret = "secret-of-the-app-0004";
      NodeFs.writeFileSync(NodePath.join(link, LINK_FILE), JSON.stringify({ address, secret }));
      const launcher = writeLauncher(link);
      const got: Array<unknown> = [];
      const leftByFirst: Array<string> = [];
      const [first, second] = await Effect.runPromise(
        Effect.scoped(
          Effect.andThen(
            listen({
              address,
              secret,
              accept: (connection) => ({
                message: (message) => {
                  got.push(message);
                  connection.post({ _tag: "status", status: "linked" });
                },
                closed: () => undefined,
              }),
            }),
            Effect.promise(async () => {
              const one = await relayOnce({ launcher, profile, temporary, n: 1 });
              leftByFirst.push(...NodeFs.readdirSync(temporary));
              return [one, await relayOnce({ launcher, profile, temporary, n: 2 })];
            }),
          ),
        ),
      );
      expect(got).toEqual([
        { _tag: "hello", n: 1 },
        { _tag: "hello", n: 2 },
      ]);
      for (const relay of [first, second]) {
        expect(relay?.heard).toEqual([{ _tag: "status", status: "linked" }]);
        expect(relay?.code).toBe(0);
      }
      // Nothing of the app's own profile: Electron makes the folder it would
      // keep user data in, empty, before any of the app's code runs, and
      // nothing more is written there.
      const written = NodeFs.readdirSync(profile, { recursive: true, withFileTypes: true });
      expect(written.filter((entry) => !entry.isDirectory()).map((entry) => entry.name)).toEqual(
        [],
      );
      // Chromium may write into a relay's scratch folder as it exits, after
      // the relay removed it; the next relay removes what is left.
      const left = NodeFs.readdirSync(temporary);
      expect(left.filter((name) => leftByFirst.includes(name))).toEqual([]);
      expect(left.length).toBeLessThanOrEqual(1);
    },
    STEP * 2,
  );
});
