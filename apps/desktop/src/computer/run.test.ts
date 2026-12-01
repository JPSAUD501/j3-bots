// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import { MAX_COMPUTER_COMMAND } from "@j3-bots/contracts";
import { runCommand, shellFor } from "./run.ts";

const shell = shellFor("linux", { SHELL: "/bin/sh", PATH: process.env["PATH"] });

/** Whether a process of that id still runs. */
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Waits until none of `pids` runs, for ten seconds at most. */
const allEnded = (pids: ReadonlyArray<number>) =>
  Effect.suspend(() =>
    pids.some(alive) ? Effect.fail("still running" as const) : Effect.void,
  ).pipe(
    Effect.retry({ schedule: Schedule.spaced(Duration.millis(50)), times: 200 }),
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

/** The process ids a command wrote to `file`, once it has written both, within half a minute. */
const pidsIn = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(file);
    const pids = text.trim().split(/\s+/u).map(Number);
    if (pids.length < 2 || pids.some((pid) => !Number.isInteger(pid))) {
      return yield* Effect.fail("not yet" as const);
    }
    return pids;
  }).pipe(Effect.retry({ schedule: Schedule.spaced(Duration.millis(50)), times: 600 }));

describe.skipIf(process.platform === "win32")("a command a bot runs on this computer", () => {
  it.live("answers its exit code and what it wrote, both streams, as it came", () =>
    Effect.gen(function* () {
      const said: Array<string> = [];
      const result = yield* runCommand({
        shell,
        command: "echo out; echo err >&2; printf 'olá'; exit 3",
        cwd: "/",
        seconds: 10,
        output: (text) => said.push(text),
      });
      assert.strictEqual(result.exitCode, 3);
      assert.isFalse(result.timedOut);
      assert.include(result.output, "out\n");
      assert.include(result.output, "err\n");
      assert.include(result.output, "olá");
      assert.strictEqual(said.join("").length, result.output.length);
    }),
  );

  it.live("ends a command and every process it started once it is stopped", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped();
      const file = path.join(dir, "pids");
      // The shell starts a child, which starts a grandchild; each says its id.
      const running = yield* runCommand({
        shell,
        command: `sh -c 'sleep 300 & echo $$ $! > "${file}"; wait'`,
        cwd: dir,
        seconds: 300,
        output: () => undefined,
      }).pipe(Effect.forkChild({ startImmediately: true }));
      const pids = yield* pidsIn(file);
      assert.isTrue(pids.every(alive));
      yield* Fiber.interrupt(running);
      assert.isTrue(yield* allEnded(pids));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("stops a command whose time ran out, with what it started, and says so", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped();
      const file = path.join(dir, "pids");
      const result = yield* runCommand({
        shell,
        command: `echo started; sh -c 'sleep 300 & echo $$ $! > "${file}"; wait'`,
        cwd: dir,
        seconds: 1,
        output: () => undefined,
      });
      assert.isTrue(result.timedOut);
      assert.isNull(result.exitCode);
      assert.include(result.output, "started");
      assert.isTrue(yield* allEnded(yield* pidsIn(file)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("says a command could not start in a folder that is not there", () =>
    Effect.gen(function* () {
      const failed = yield* runCommand({
        shell,
        command: "true",
        cwd: "/no/such/folder",
        seconds: 5,
        output: () => undefined,
      }).pipe(Effect.flip);
      assert.strictEqual(failed._tag, "RunNotStarted");
    }),
  );
});

describe("the shell a command runs in", () => {
  const environment = {
    HOME: "/home/lia",
    PATH: "/usr/local/bin:/usr/bin",
    SHELL: "/bin/zsh",
    LANG: "pt_BR.UTF-8",
    NODE_EXTRA_CA_CERTS: "/etc/company-ca.pem",
    ELECTRON_RUN_AS_NODE: "1",
    NODE_OPTIONS: "--require /app/preload.js",
    J3_HOME: "/home/lia/.j3-bots",
    APPIMAGE: "/home/lia/J3.AppImage",
    APPDIR: "/tmp/.mount_J3",
    ARGV0: "J3",
    OWD: "/home/lia",
    PSModulePath: "C:\\Program Files\\WindowsPowerShell\\Modules",
  };

  it("starts with the person's environment, without the app's own variables", () => {
    assert.deepStrictEqual(Object.keys(shellFor("linux", environment).env).toSorted(), [
      "HOME",
      "LANG",
      "NODE_EXTRA_CA_CERTS",
      "PATH",
      "PSModulePath",
      "SHELL",
    ]);
    assert.deepStrictEqual(Object.keys(shellFor("win32", environment).env).toSorted(), [
      "HOME",
      "LANG",
      "NODE_EXTRA_CA_CERTS",
      "PATH",
      "SHELL",
    ]);
  });

  it("gives Windows PowerShell the command on its input, not its command line", () => {
    const command = `Write-Output '${"x".repeat(MAX_COMPUTER_COMMAND - 20)}'`;
    const { args, input } = shellFor("win32", environment).invoke(command);
    assert.strictEqual(input, command);
    assert.isBelow(args.join(" ").length, 1000);
  });
});

describe.runIf(process.platform === "win32")("a command a bot runs on Windows", () => {
  const windowsShell = shellFor("win32", process.env);

  it.live("answers its exit code and what it wrote, in UTF-8", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped();
      const result = yield* runCommand({
        shell: windowsShell,
        command: "Write-Output 'olá'; [Console]::Error.WriteLine('err'); exit 3",
        cwd: dir,
        seconds: 60,
        output: () => undefined,
      });
      assert.strictEqual(result.exitCode, 3);
      assert.include(result.output, "olá");
      assert.include(result.output, "err");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("runs a command as long as a bot may give", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped();
      const head = "$j3Long = '";
      const tail = "'; Write-Output $j3Long.Length";
      const long = "é".repeat(MAX_COMPUTER_COMMAND - head.length - tail.length);
      const command = `${head}${long}${tail}`;
      assert.strictEqual(command.length, MAX_COMPUTER_COMMAND);
      const result = yield* runCommand({
        shell: windowsShell,
        command,
        cwd: dir,
        seconds: 60,
        output: () => undefined,
      });
      assert.strictEqual(result.exitCode, 0);
      assert.include(result.output, String(long.length));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  // The folder it ran in is removed as the test's scope closes: Windows refuses
  // that while a process of the tree still holds it as its current folder.
  it.live("ends a command and the process it started before its stop returns", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped();
      const file = path.join(dir, "pids");
      const running = yield* runCommand({
        shell: windowsShell,
        command: [
          "$j3Child = Start-Process -PassThru -WindowStyle Hidden -FilePath powershell.exe -ArgumentList '-NoProfile','-Command','Start-Sleep 300'",
          `"$PID $($j3Child.Id)" | Set-Content -Encoding ascii -Path '${file}'`,
          "Start-Sleep 300",
        ].join("; "),
        cwd: dir,
        seconds: 300,
        output: () => undefined,
      }).pipe(Effect.forkChild({ startImmediately: true }));
      const pids = yield* pidsIn(file);
      assert.isTrue(pids.every(alive));
      yield* Fiber.interrupt(running);
      assert.isFalse(pids.some(alive));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
