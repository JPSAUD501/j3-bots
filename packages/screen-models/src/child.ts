// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A harness's standard streams are node:child_process's pipes, read by the line as they come, and its folder is this package's own.
import * as NodeChildProcess from "node:child_process";
import * as NodeFs from "node:fs/promises";
import * as NodePath from "node:path";
import { inJob, jobLauncher } from "@j3-bots/processes";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import { type HarnessLaunch, ScreenModelFailed } from "./model.ts";

/**
 * A harness a driver runs: a process that takes one JSON message a line and
 * answers so, ended with everything it started. It is started with no shell,
 * in a folder of its own, and what it writes to its standard error goes
 * nowhere: a harness may say there what it was given.
 *
 * On Linux and macOS it leads a process group, which the stop signals as a
 * whole. On Windows, which has none, it runs in a job object that ends with
 * its launcher (`inJob`, in `@j3-bots/processes`).
 */

/** The longest message read; one that is longer ends the conversation. */
const MAX_LINE = 32 * 1024 * 1024;
/** How long it gets to end once its input is closed, then after SIGTERM, then after SIGKILL. */
const INPUT_CLOSED_GRACE = Duration.millis(500);
const TERM_GRACE = Duration.seconds(2);
const KILL_GRACE = Duration.seconds(3);
const POLL = Duration.millis(20);

const unavailable = (detail: string) => new ScreenModelFailed({ reason: "unavailable", detail });

export interface HarnessChild {
  /** One message on its input; to one that has ended, it goes nowhere. */
  readonly send: (message: unknown) => void;
}

export interface ChildInput {
  readonly launch: HarnessLaunch;
  /** What it starts with, the operator's own arguments among them. */
  readonly args: ReadonlyArray<string>;
  /** Variables of the driver's, over the launch's own. */
  readonly environment: Readonly<Record<string, string>>;
  readonly cwd: string;
  /** Every message it writes, as parsed; a line that is no JSON is skipped. */
  readonly onMessage: (message: unknown) => void;
  /** It ended, or can no longer be read: nothing comes of it any more. */
  readonly onEnded: () => void;
}

const hasEnded = (child: NodeChildProcess.ChildProcess) =>
  child.exitCode !== null || child.signalCode !== null;

/** Whether the process group `pid` leads took `signal`; false once none of it is left. */
const signalGroup = (pid: number, signal: NodeJS.Signals | 0): boolean => {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
};

const within = (done: () => boolean, duration: Duration.Duration) =>
  Effect.sync(done).pipe(
    Effect.repeat({ schedule: Schedule.spaced(POLL), until: (holds) => holds }),
    Effect.timeoutOption(duration),
    Effect.map(Option.isSome),
  );

const stop = Effect.fn("HarnessChild.stop")(function* (child: NodeChildProcess.ChildProcess) {
  child.stdin?.end();
  yield* within(() => hasEnded(child), INPUT_CLOSED_GRACE);
  const { pid } = child;
  if (pid === undefined) return;
  if (process.platform === "win32") {
    // Ending the launcher closes the job's only handle, and Windows ends the rest.
    if (!hasEnded(child)) child.kill();
    yield* within(() => hasEnded(child), KILL_GRACE);
    return;
  }
  // What it started may outlive it, still in its group.
  if (!signalGroup(pid, "SIGTERM")) return;
  if (yield* within(() => !signalGroup(pid, 0), TERM_GRACE)) return;
  signalGroup(pid, "SIGKILL");
  yield* within(() => !signalGroup(pid, 0), KILL_GRACE);
});

/** Hands each line of `output` to `onMessage`, parsed, joining each only once however it is cut. */
const readMessages = (
  output: NodeJS.ReadableStream,
  onMessage: (message: unknown) => void,
  onEnded: () => void,
) => {
  let partial: Array<Buffer> = [];
  let held = 0;
  const onData = (chunk: Buffer) => {
    let start = 0;
    for (;;) {
      const end = chunk.indexOf(0x0a, start);
      const piece = chunk.subarray(start, end === -1 ? chunk.length : end);
      held += piece.length;
      if (held > MAX_LINE) {
        output.off("data", onData);
        output.resume();
        partial = [];
        onEnded();
        return;
      }
      partial.push(piece);
      if (end === -1) return;
      const line = Buffer.concat(partial).toString("utf8");
      partial = [];
      held = 0;
      start = end + 1;
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      onMessage(message);
    }
  };
  output.on("data", onData);
  output.once("end", onEnded);
  output.once("close", onEnded);
};

/**
 * The executable on Windows, whose own lookup finds no `.cmd`: a bare name is
 * looked for on the environment's search path, first as a program, then as
 * the batch file npm installs.
 */
const windowsProgram = async (
  command: string,
  environment: Readonly<Record<string, string>>,
): Promise<string | null> => {
  if (NodePath.win32.isAbsolute(command)) return command;
  const searched =
    Object.entries(environment).find(([name]) => name.toUpperCase() === "PATH")?.[1] ?? "";
  for (const folder of searched.split(";").filter((each) => NodePath.win32.isAbsolute(each))) {
    for (const extension of [".exe", ".cmd"]) {
      const file = NodePath.win32.join(folder, `${command}${extension}`);
      const found = await NodeFs.stat(file).catch(() => null);
      if (found?.isFile() === true) return file;
    }
  }
  return null;
};

/** What a batch file's interpreter would read as more than text, whatever quoting it was given. */
const READ_BY_INTERPRETER = /["%!^&|<>()\r\n]/;

/** What the system is given to run `command` with `args`. */
const invocation = Effect.fn("HarnessChild.invocation")(function* (
  command: string,
  args: ReadonlyArray<string>,
  environment: Readonly<Record<string, string>>,
) {
  if (process.platform !== "win32") return { command, args };
  const { program, launcher } = yield* Effect.tryPromise({
    try: async () => ({
      program: await windowsProgram(command, environment),
      launcher: await jobLauncher(environment),
    }),
    catch: () => unavailable("the harness could not be prepared to start"),
  });
  if (program === null) return yield* unavailable("the harness is not installed");
  if (/\.(cmd|bat)$/i.test(program) && args.some((arg) => READ_BY_INTERPRETER.test(arg))) {
    return yield* unavailable(
      "the harness is a batch file, which these arguments cannot go through",
    );
  }
  return inJob(launcher, program, args, "relay");
});

/** Starts the harness; it is ended, with everything it started, when the scope closes. */
export const startChild = Effect.fn("HarnessChild.start")(function* (
  input: ChildInput,
): Effect.fn.Return<HarnessChild, ScreenModelFailed, Scope.Scope> {
  const environment = {
    ...Object.fromEntries(
      [...input.launch.environment].map(([name, value]) => [name, Redacted.value(value)] as const),
    ),
    ...input.environment,
  };
  const { command, args } = yield* invocation(input.launch.command, input.args, environment);
  const child = yield* Effect.acquireRelease(
    Effect.callback<NodeChildProcess.ChildProcess, ScreenModelFailed>((resume) => {
      const failed = () => resume(Effect.fail(unavailable("the harness could not be started")));
      let started: NodeChildProcess.ChildProcess;
      try {
        started = NodeChildProcess.spawn(command, [...args], {
          cwd: input.cwd,
          // Node adds its own NODE_V8_COVERAGE to a child's environment unless this one names it.
          env: { NODE_V8_COVERAGE: undefined, ...environment },
          stdio: ["pipe", "pipe", "ignore"],
          detached: process.platform !== "win32",
          windowsHide: true,
        });
      } catch {
        failed();
        return;
      }
      // What is written to one that has ended is lost, and its end is told by its output.
      started.stdin?.on("error", () => undefined);
      started.stdout?.on("error", () => undefined);
      started.on("error", failed);
      started.once("spawn", () => resume(Effect.succeed(started)));
    }),
    stop,
  );
  const { stdin, stdout } = child;
  if (stdin === null || stdout === null) return yield* unavailable("the harness has no pipes");
  readMessages(stdout, input.onMessage, input.onEnded);
  return {
    send: (message) => {
      if (stdin.writable) stdin.write(`${JSON.stringify(message)}\n`);
    },
  };
});

/** Where one conversation's harness keeps what it is started with, and the empty folder it runs in. */
export interface SessionFolder {
  /** Writes a private file beside the empty folder, and answers its path. */
  readonly write: (name: string, text: string) => Effect.Effect<string, ScreenModelFailed>;
  /** The same, of `value` as JSON. */
  readonly writeJson: (name: string, value: unknown) => Effect.Effect<string, ScreenModelFailed>;
  /** Empty, so there is nothing in it to be read as instructions or settings. */
  readonly empty: string;
}

/** A folder of the conversation's own inside `folder`, removed when the scope closes. */
export const sessionFolder = Effect.fn("HarnessChild.sessionFolder")(function* (
  folder: string,
): Effect.fn.Return<SessionFolder, ScreenModelFailed, Scope.Scope> {
  const failed = () => unavailable("its folder could not be written");
  const own = yield* Effect.acquireRelease(
    Effect.tryPromise({
      try: async () => {
        await NodeFs.mkdir(folder, { recursive: true, mode: 0o700 });
        return await NodeFs.mkdtemp(NodePath.join(folder, "session-"));
      },
      catch: failed,
    }),
    // Windows refuses while an ended process's handles are being closed.
    (made) =>
      Effect.promise(() =>
        NodeFs.rm(made, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined),
      ),
  );
  const empty = NodePath.join(own, "empty");
  yield* Effect.tryPromise({ try: () => NodeFs.mkdir(empty, { mode: 0o700 }), catch: failed });
  const write = (name: string, text: string) => {
    const file = NodePath.join(own, name);
    return Effect.tryPromise({
      try: () => NodeFs.writeFile(file, text, { mode: 0o600 }),
      catch: failed,
    }).pipe(Effect.as(file));
  };
  return { empty, write, writeJson: (name, value) => write(name, JSON.stringify(value)) };
});
