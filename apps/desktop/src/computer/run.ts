// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A command runs in a process group of its own, which only Node's own spawn starts (`detached`), so that stopping it ends every process it started.
import * as NodeChildProcess from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import type { ComputerResult } from "@j3-bots/contracts";
import {
  POWERSHELL,
  powerShellArgs,
  powerShellLiteral,
  system32,
  withoutModulePath,
} from "@j3-bots/processes";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { isAppOnly } from "../appEnvironment.ts";
import { makeCapture } from "./output.ts";

// How a command a bot asked for runs on this computer (decision 0143): in the
// computer's own shell, as the person, with what it writes kept for the bot
// and passed on as it comes for the person to see.
//
// Stopping one, on a `cancel` or when its time runs out, ends its process
// tree, as far as the system tells: elsewhere than on Windows it runs in a
// process group of its own, which is signalled whole; on Windows, `taskkill
// /T` walks its tree, and the stop waits until the processes it ended are
// gone. A process that leaves the group or the tree on purpose (`setsid`, a
// detached start whose parent ended) may outlive it.

/** How long a stopped command's processes have to end on their own before they are killed. */
const GRACE = Duration.seconds(2);
/**
 * How long, once the shell ended, its output is read still: a process it left
 * running in the background may hold the output open long after.
 */
const DRAIN = Duration.millis(200);

/** How a shell is started for one command. */
interface Invocation {
  readonly args: ReadonlyArray<string>;
  /** What the shell reads on its standard input, or `null` for nothing. */
  readonly input: string | null;
}

/** The shell a command runs in, and how it is given the command. */
export interface Shell {
  readonly program: string;
  readonly invoke: (command: string) => Invocation;
  /** The environment the shell starts with. */
  readonly env: Readonly<Record<string, string>>;
}

/**
 * What Windows PowerShell is told to do: write in UTF-8, read the command
 * whole from its standard input as UTF-8, and run it. A command passed on its
 * command line instead would be held to Windows' 32,767 characters, which a
 * long one, UTF-16 and base64 encoded, outgrows.
 */
const POWERSHELL_RUNS_ITS_INPUT = Buffer.from(
  [
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
    "$OutputEncoding = [Text.Encoding]::UTF8",
    "Invoke-Expression ([IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.UTF8Encoding]::new($false)).ReadToEnd())",
  ].join("; "),
  "utf16le",
).toString("base64");

/**
 * The shell of this computer for `platform`: Windows PowerShell without the
 * person's profile, its output in UTF-8; elsewhere the person's login shell
 * (`$SHELL`), or `/bin/sh` when none is named, as a login shell, so it has
 * the person's own path. It starts with the person's environment, without
 * the app's own variables (`isAppOnly`).
 */
export const shellFor = (
  platform: NodeJS.Platform,
  environment: Readonly<Record<string, string | undefined>>,
): Shell => {
  const persons = Object.fromEntries(
    Object.entries(environment).filter(([name]) => !isAppOnly(name)),
  );
  if (platform === "win32") {
    return {
      program: `${environment["SystemRoot"] ?? "C:\\Windows"}\\System32\\${POWERSHELL}`,
      invoke: (command) => ({
        args: [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-EncodedCommand",
          POWERSHELL_RUNS_ITS_INPUT,
        ],
        input: command,
      }),
      env: withoutModulePath(persons),
    };
  }
  const named = environment["SHELL"];
  return {
    program: named !== undefined && named.startsWith("/") ? named : "/bin/sh",
    invoke: (command) => ({ args: ["-l", "-c", command], input: null }),
    env: Object.fromEntries(
      Object.entries(persons).filter((entry): entry is [string, string] => entry[1] !== undefined),
    ),
  };
};

/** A command that could not be started, as when its folder does not exist. */
export class RunNotStarted extends Schema.TaggedError<RunNotStarted>()("RunNotStarted", {
  detail: Schema.String,
}) {}

/** How long a stop on Windows waits for the processes of the tree to be gone before it goes on without them. */
const TREE_WAIT = Duration.seconds(10);
/** How long a stop on Windows has, past `TREE_WAIT`, for PowerShell to start and read the tree. */
const TREE_READ = Duration.seconds(10);

/**
 * What stops `pid`'s tree on Windows: it reads the tree first, each process
 * whose parent is in it and started after that parent did, so a parent's id
 * a later process took does not count, and holds a handle to each. Then
 * `taskkill /T /F` ends the tree, and it waits on those handles. `taskkill`
 * returns once it has asked Windows to end each process (`TerminateProcess`
 * only starts the end), and Windows closes what a process held, its current
 * folder among them, before its handle is signalled ("Terminating a
 * Process"): so once this has ended, the folder a stopped command ran in can
 * be removed. It exits 4 when a process was still there after `TREE_WAIT`.
 */
const stopTreeScript = (pid: number) =>
  [
    "$tree = [Collections.Generic.List[object]]::new()",
    "try {",
    "  $all = @(Get-CimInstance -ClassName Win32_Process -Property ProcessId, ParentProcessId, CreationDate)",
    `  $tree.AddRange([object[]]@($all | Where-Object { $_.ProcessId -eq ${pid} }))`,
    "  for ($i = 0; $i -lt $tree.Count; $i++) {",
    "    $parent = $tree[$i]",
    "    foreach ($found in $all) {",
    "      if ($found.ParentProcessId -eq $parent.ProcessId -and $found.ProcessId -ne $parent.ProcessId -and $found.CreationDate -ge $parent.CreationDate) { $tree.Add($found) }",
    "    }",
    "  }",
    "} catch {}",
    "$held = @(foreach ($found in $tree) { try { $process = Get-Process -Id $found.ProcessId; $null = $process.Handle; $process } catch {} })",
    `try { & ${powerShellLiteral(system32(process.env, "taskkill.exe"))} /PID ${pid} /T /F | Out-Null } catch {}`,
    `$until = [DateTime]::UtcNow.AddMilliseconds(${Duration.toMillis(TREE_WAIT)})`,
    "foreach ($process in $held) {",
    "  $left = [int][Math]::Max(0, ($until - [DateTime]::UtcNow).TotalMilliseconds)",
    "  if (-not $process.WaitForExit($left)) { exit 4 }",
    "}",
  ].join("\n");

/**
 * Ends `pid` and the processes it started: its group elsewhere, its tree on
 * Windows, where it returns once they are gone, or once `TREE_WAIT` passed.
 */
const stopTree = (
  pid: number,
  platform: NodeJS.Platform,
  signal: "SIGTERM" | "SIGKILL",
): Effect.Effect<void> => {
  if (platform === "win32") {
    return Effect.callback<void>((resume) => {
      // By its full path: a PowerShell earlier on the search path would be run instead.
      const stopping = NodeChildProcess.spawn(
        system32(process.env, POWERSHELL),
        powerShellArgs(stopTreeScript(pid)),
        { stdio: "ignore", windowsHide: true, env: withoutModulePath(process.env) },
      );
      stopping.once("exit", () => resume(Effect.void));
      stopping.once("error", () => resume(Effect.void));
    }).pipe(
      Effect.timeoutOrElse({
        duration: Duration.sum(TREE_WAIT, TREE_READ),
        orElse: () => Effect.void,
      }),
    );
  }
  return Effect.sync(() => {
    try {
      process.kill(-pid, signal);
    } catch {
      // The group is gone already.
    }
  });
};

/**
 * Runs `command` in `shell`, in `cwd`, for at most `seconds`, telling
 * `output` what it writes as it comes, standard output and standard error as
 * they arrive. Interrupted, it ends every process the command started before
 * it returns. Its result is what the bot reads (`COMPUTER_RESULTS.run`).
 */
export const runCommand = (options: {
  readonly shell: Shell;
  readonly command: string;
  readonly cwd: string;
  readonly seconds: number;
  readonly output: (text: string) => void;
  readonly platform?: NodeJS.Platform;
}): Effect.Effect<ComputerResult<"run">, RunNotStarted> => {
  const platform = options.platform ?? process.platform;
  return Effect.gen(function* () {
    const capture = makeCapture();
    const take = (text: string) => {
      if (text === "") return;
      capture.add(text);
      options.output(text);
    };
    const invocation = options.shell.invoke(options.command);
    const child = yield* Effect.try({
      try: () =>
        NodeChildProcess.spawn(options.shell.program, invocation.args, {
          cwd: options.cwd,
          env: options.shell.env,
          stdio: [invocation.input === null ? "ignore" : "pipe", "pipe", "pipe"],
          // A group of its own, to stop whole; on Windows, no console window of its own.
          detached: platform !== "win32",
          windowsHide: true,
        }),
      catch: (error) => new RunNotStarted({ detail: String(error) }),
    });
    // Listened for at once: a process that fails to start, or ends, at once says so before any wait.
    const exited = new Promise<number | null>((resolve, reject) => {
      child.once("exit", resolve);
      child.once("error", reject);
    });
    const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
    if (invocation.input !== null) {
      // A shell that ends before it read it all closes the pipe: what it did is in its exit.
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(invocation.input, "utf8");
    }
    // Each stream decoded on its own, so a character written in two pieces is never split.
    for (const stream of [child.stdout, child.stderr]) {
      const decoder = new StringDecoder("utf8");
      stream?.on("data", (chunk: Buffer) => take(decoder.write(chunk)));
      stream?.on("end", () => take(decoder.end()));
    }
    const endStreams = Effect.sync(() => {
      child.stdout?.destroy();
      child.stderr?.destroy();
    });
    const stop = (signal: "SIGTERM" | "SIGKILL") =>
      Effect.suspend(() =>
        child.pid === undefined ? Effect.void : stopTree(child.pid, platform, signal),
      );

    let timedOut = false;
    // Its time running out stops it, and kills what is left of it a little later: that kill
    // stays due once the command ended, as what it left running may not have ended on its own.
    const timer = yield* Effect.forkScoped(
      Effect.gen(function* () {
        yield* Effect.sleep(Duration.seconds(options.seconds));
        timedOut = true;
        yield* stop("SIGTERM");
        if (platform !== "win32") {
          yield* Effect.forkDetach(Effect.andThen(Effect.sleep(GRACE), stop("SIGKILL")));
        }
      }),
    );

    const exitCode = yield* Effect.tryPromise({
      try: () => exited,
      catch: (error) =>
        new RunNotStarted({ detail: error instanceof Error ? error.message : String(error) }),
    }).pipe(
      // Interrupted, as by a `cancel`: everything it started ends, at once.
      Effect.onInterrupt(() =>
        Effect.andThen(stop(platform === "win32" ? "SIGTERM" : "SIGKILL"), endStreams),
      ),
    );
    // It ended in time: the time it had no longer runs out while its last output is read.
    yield* Fiber.interrupt(timer);
    // What it wrote last comes after; a process it left in the background may keep the output open.
    yield* Effect.promise(() => closed).pipe(
      Effect.timeoutOrElse({ duration: DRAIN, orElse: () => Effect.void }),
    );
    yield* endStreams;
    const { output, cut } = capture.captured();
    return { exitCode: timedOut ? null : exitCode, timedOut, cwd: options.cwd, output, cut };
  }).pipe(Effect.scoped);
};
