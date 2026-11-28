// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The server is started as the desktop app starts it: with node:child_process, a pipe at fd 3 and stdin as its lifeline.
import * as NodeChildProcess from "node:child_process";
import * as NodeNet from "node:net";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { CommandId, type EngineStatus, HTTP_PATHS, J3Rpcs } from "@j3-bots/contracts";
import { system32, windowsNameKey } from "@j3-bots/processes";
import { assert, describe, it } from "@effect/vitest";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as AdminClient from "../src/admin/AdminClient.ts";
import { runPowerShell } from "../src/system/PowerShell.ts";
import { freePort } from "./host.ts";

// The server on Windows, run as the desktop app runs it: the built server on
// the Node J3 Bots pins, started by a Node parent that holds its stdin and a
// pipe at fd 3, its only admin channel there. Its home is named by its 8.3
// short name, as `%TEMP%` is under a profile whose name is long or has a
// space. It downloads the pinned engine and starts it; the parent gets the
// desktop's device over the pipe; a bot answers through the engine, from the
// scripted agent, which starts a stand-in harness that runs until it is
// ended. Then only the engine is ended, as in a crash: the harness must go
// with it, and the engine come back. The server is run twice on the same
// home, stopped once by `/shutdown` and once by the end of its stdin, as the
// desktop app stops it; each time no process the server started is left.
// Needs the built server's entry point in J3_SERVER_ENTRY and the network, to
// download the engine.

const ENGINE_READY_WITHIN = Duration.minutes(3);
const TURN_WITHIN = Duration.minutes(1);
const STOPPED_WITHIN = Duration.seconds(60);
const GONE_WITHIN = Duration.seconds(15);

const SCRIPTED_AGENT = `${import.meta.dirname}/../../../packages/engine-t3/scripted-agent/agent.ts`;

// Windows gives a pid out again soon after its process ends, so a pid alone
// does not name a process: one that took it since would pass for it. Every
// process here is named by its pid and when it started.

const Process = Schema.Struct({
  pid: Schema.Int,
  parent: Schema.Int,
  /** When it started, in UTC ticks; null for the system's own, which have no start time. */
  created: Schema.NullOr(Schema.String),
  commandLine: Schema.NullOr(Schema.String),
});
type Process = typeof Process.Type;
const decodeProcesses = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Process)));

/** Every process on the machine, with its parent, when it started and its command line. */
const processTable = runPowerShell(
  `$found = @(Get-CimInstance -ClassName Win32_Process | ForEach-Object {
  [ordered]@{
    pid = [int]$_.ProcessId
    parent = [int]$_.ParentProcessId
    created = if ($_.CreationDate) { [string]$_.CreationDate.ToUniversalTime().Ticks } else { $null }
    commandLine = $_.CommandLine
  }
})
[Console]::Out.Write((ConvertTo-Json -InputObject $found -Depth 3 -Compress))`,
  {},
).pipe(Effect.flatMap(decodeProcesses));

const sameProcess = (one: Process, other: Process) =>
  one.pid === other.pid && one.created !== null && one.created === other.created;

/**
 * Whether `child` can have been started by `parent`. Windows keeps the pid of
 * the process that started each one, which may name another process by now:
 * one that took the pid after the child started is not its parent.
 */
const startedBy = (child: Process, parent: Process) =>
  child.parent === parent.pid &&
  child.created !== null &&
  parent.created !== null &&
  BigInt(child.created) >= BigInt(parent.created);

/** The processes `root` started, and theirs. */
const descendantsOf = (root: number, table: ReadonlyArray<Process>) => {
  const tree = table.filter(({ pid }) => pid === root);
  // An array's iterator reaches what is pushed onto it as it goes.
  for (const parent of tree) {
    for (const child of table) {
      if (child !== parent && startedBy(child, parent) && !tree.includes(child)) tree.push(child);
    }
  }
  return tree.slice(1);
};

/** The processes whose command line has `text` in it. */
const running = (table: ReadonlyArray<Process>, text: string) =>
  table.filter(({ commandLine }) => commandLine !== null && commandLine.includes(text));

/** Which of `processes` run now. */
const stillRunning = (processes: ReadonlyArray<Process>) =>
  processTable.pipe(
    Effect.map((table) =>
      processes.filter((wanted) => table.some((row) => sameProcess(row, wanted))),
    ),
  );

/** Which of `processes` still run once they had `GONE_WITHIN` to end. */
const leftRunning = (processes: ReadonlyArray<Process>) =>
  stillRunning(processes).pipe(
    Effect.repeat({ schedule: Schedule.spaced("500 millis"), until: (left) => left.length === 0 }),
    Effect.timeoutOption(GONE_WITHIN),
    Effect.flatMap(Option.match({ onNone: () => stillRunning(processes), onSome: Effect.succeed })),
  );

/**
 * The scripted agent, started through a file that first starts the stand-in
 * harness: a process that runs until it is ended, with `marker` in its
 * command line, which the agent does not wait for or end.
 */
const agentWithHarness = (agent: string, marker: string) => `
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", ${JSON.stringify(marker)}], {
  stdio: "ignore",
  detached: true,
}).unref();
await import(pathToFileURL(${JSON.stringify(agent)}).href);
`;

/** Ends the process `pid` and every process it started, as the desktop app does. */
const killTree = (pid: number) =>
  Effect.callback<void>((resume) => {
    const taskkill = NodeChildProcess.spawn(
      system32(process.env, "taskkill.exe"),
      ["/PID", String(pid), "/T", "/F"],
      { stdio: "ignore", windowsHide: true },
    );
    taskkill.once("error", () => resume(Effect.void));
    taskkill.once("exit", () => resume(Effect.void));
  });

/**
 * Stops the server `child` as the desktop app does when a stop is not asked
 * for: the end of its stdin, and, if it has not exited within
 * `STOPPED_WITHIN`, `taskkill /T`. `exited` settles with its exit. Then waits,
 * for `GONE_WITHIN` at most, for the processes `holds` names to end, since
 * Windows ends a job's processes and gives their files back only soon after.
 */
const stopTree = (
  child: NodeChildProcess.ChildProcess,
  exited: Promise<number | null>,
  holds: (table: ReadonlyArray<Process>) => ReadonlyArray<Process>,
) =>
  Effect.sync(() => child.stdin?.end()).pipe(
    Effect.andThen(Effect.promise(() => exited)),
    Effect.timeoutOption(STOPPED_WITHIN),
    Effect.flatMap((stopped) =>
      Option.isSome(stopped) || child.pid === undefined
        ? Effect.void
        : killTree(child.pid).pipe(
            Effect.andThen(Effect.promise(() => exited)),
            Effect.timeoutOption(GONE_WITHIN),
          ),
    ),
    Effect.andThen(processTable),
    Effect.flatMap((table) => leftRunning(holds(table))),
    Effect.orDie,
  );

const services = AdminClient.layer.pipe(Layer.provideMerge(NodeServices.layer));

describe.runIf(process.platform === "win32")("the server on Windows", () => {
  it.live(
    "runs as the desktop's child: the engine, its device, a bot's turn, a crash of the engine, and stops that leave nothing",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const admin = yield* AdminClient.AdminClient;
        const entry = yield* Config.String("J3_SERVER_ENTRY");
        const scratch = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "j3-windows-" }),
        );
        const long = path.join(scratch, "a folder with a long name");
        yield* fs.makeDirectory(long);
        const short = (yield* (yield* ChildProcessSpawner.ChildProcessSpawner).string(
          ChildProcess.make(`for %I in ("${long}") do @echo %~sI`, { shell: true }),
        )).trim();
        assert.notStrictEqual(windowsNameKey(short), windowsNameKey(long), "no 8.3 names here");
        const home = path.join(short, "j3");
        // A process may name the home by either name: the server is given the
        // short one, and a path it resolves comes back long.
        const homeNames = [home, path.join(long, "j3")].map(windowsNameKey);
        const marker = `j3-smoke-harness-${path.basename(scratch)}`;
        /** The processes that name the home, or are a stand-in harness started here. */
        const holdingHome = (table: ReadonlyArray<Process>) =>
          table.filter(
            ({ commandLine }) =>
              commandLine !== null &&
              (commandLine.includes(marker) ||
                homeNames.some((name) => windowsNameKey(commandLine).includes(name))),
          );
        const agent = path.join(scratch, "agent-with-harness.mjs");
        yield* fs.writeFileString(agent, agentWithHarness(path.resolve(SCRIPTED_AGENT), marker));
        const env = {
          ...process.env,
          J3_HOME: home,
          J3_HOST: "127.0.0.1",
          J3_PORT: String(yield* freePort),
          J3_TOOL_PORT: String(yield* freePort),
          J3_ENGINE_PORT: String(yield* freePort),
          J3_SCRIPTED_AGENT: agent,
        };
        const port = Number(env.J3_PORT);
        const botCommand = CommandId.make("windows-smoke-bot");
        let messages = 0;

        /** One run of the server, from its start to its stop by `stopBy`. */
        const run = (stopBy: "shutdown" | "stdin") =>
          Effect.gen(function* () {
            let output = "";
            const { child, exited } = yield* Effect.acquireRelease(
              Effect.sync(() => {
                const child = NodeChildProcess.spawn(
                  process.execPath,
                  [entry, "serve", "--admin-fd", "3", "--exit-with-stdin"],
                  { env, stdio: ["pipe", "pipe", "pipe", "overlapped"] },
                );
                // The lifeline: closed at the stop, and by the system if the server is gone.
                child.stdin?.on("error", () => undefined);
                const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
                return { child, exited };
              }),
              // A check that failed before the stop: the server is stopped as the
              // desktop app stops it, so what it started does not hold the home.
              ({ child, exited }) =>
                child.exitCode === null && child.signalCode === null
                  ? stopTree(child, exited, holdingHome)
                  : Effect.void,
            );
            child.stdout?.on("data", (chunk) => (output += String(chunk)));
            child.stderr?.on("data", (chunk) => (output += String(chunk)));
            const end = child.stdio[3];
            if (!(end instanceof NodeNet.Socket))
              return yield* Effect.die("the child has no pipe at fd 3");
            const pipe = yield* AdminClient.openPipe(end);
            const serverPid = child.pid;
            if (serverPid === undefined)
              return yield* Effect.die(`the server did not start:\n${output}`);

            // No admin socket on Windows: the pipe is the only admin channel.
            const status = yield* admin
              .status(pipe, { within: Duration.minutes(1) })
              .pipe(Effect.flatMap((found) => Effect.fromOption(found)));
            assert.strictEqual(status.pid, serverPid, output);
            assert.isFalse(yield* fs.exists(path.join(home, "admin.sock")));

            // The desktop's device, without a code.
            const device = yield* admin
              .localDevice(pipe, { name: "This computer", replaces: null })
              .pipe(Effect.flatMap((found) => Effect.fromOption(found)));
            const protocol = yield* Layer.build(
              RpcClient.layerProtocolSocket().pipe(
                Layer.provide(
                  NodeSocket.layerWebSocket(`ws://127.0.0.1:${port}${HTTP_PATHS.rpc}`, {
                    headers: { authorization: `Bearer ${device.token}` },
                  }),
                ),
                Layer.provide(RpcSerialization.layerJson),
              ),
            );
            const client = yield* RpcClient.make(J3Rpcs).pipe(Effect.provide(protocol));

            /** Whether the engine is ready, with the scripted agent. */
            const isReady = (current: EngineStatus) =>
              current.state._tag === "ready" &&
              current.providers.some(
                (provider) => provider.id === "scripted" && provider.status._tag === "ready",
              );
            const ready = (skipFirst: boolean) =>
              client["engine.subscribe"]().pipe(
                skipFirst ? Stream.dropWhile(isReady) : (stream) => stream,
                Stream.filter(isReady),
                Stream.runHead,
                Effect.timeoutOrElse({
                  duration: ENGINE_READY_WITHIN,
                  orElse: () =>
                    Effect.die(`the engine was not ready; the server wrote:\n${output}`),
                }),
                Effect.flatMap((found) => Effect.fromOption(found)),
              );

            // The pinned engine, downloaded as a zip and unpacked by the server the
            // first time, ready with the scripted agent.
            yield* ready(false);
            const bot = yield* client["bot.create"]({ commandId: botCommand, name: "Smoke" });
            const target = { _tag: "conversation", botId: bot.id } as const;

            /** One turn, through the engine. */
            const turn = Effect.gen(function* () {
              const text = `Hello${++messages}`;
              const reply = yield* client["entries.subscribe"]({ target, after: null }).pipe(
                Stream.flatMap((frame) =>
                  Stream.fromIterable(frame._tag === "snapshot" ? frame.entries : frame.upsert),
                ),
                Stream.filter(
                  (entry) =>
                    entry._tag === "message" && entry.author._tag === "bot" && entry.text === text,
                ),
                Stream.runHead,
                Effect.forkScoped,
              );
              yield* client["message.send"]({
                commandId: CommandId.make(`windows-smoke-message-${messages}`),
                target,
                text: `[[script:speak text=${text}]]`,
                attachments: [],
              });
              assert.isTrue(
                Option.isSome(
                  yield* Fiber.join(reply).pipe(
                    Effect.timeoutOrElse({
                      duration: TURN_WITHIN,
                      orElse: () =>
                        Effect.die(`the bot did not answer ${text}; the server wrote:\n${output}`),
                    }),
                  ),
                ),
                output,
              );
            });
            yield* turn;

            // The engine among what the server started: the `t3.exe` whose parent is no `t3.exe` itself.
            const engineIn = (table: ReadonlyArray<Process>) => {
              const t3 = running(descendantsOf(serverPid, table), "t3.exe");
              const [engine, ...others] = t3.filter(
                (candidate) => !t3.some((other) => startedBy(candidate, other)),
              );
              return engine === undefined || others.length > 0
                ? Effect.die("the server does not run exactly one engine")
                : Effect.succeed(engine);
            };

            // The engine, and the stand-in harness under it.
            const before = yield* processTable;
            const startedBefore = descendantsOf(serverPid, before);
            const engine = yield* engineIn(before);
            const harnesses = running(before, marker);
            assert.isNotEmpty(harnesses, "the stand-in harness does not run");

            // Only the engine ends, as in a crash: what it started goes with it,
            // and the server starts it again.
            const back = yield* Effect.forkScoped(ready(true));
            yield* Effect.sync(() => process.kill(engine.pid, "SIGKILL"));
            assert.deepStrictEqual(
              yield* leftRunning(harnesses),
              [],
              "a harness outlived the engine",
            );
            yield* Fiber.join(back);
            yield* turn;

            const after = yield* processTable;
            const engineAfter = yield* engineIn(after);
            const started = [...startedBefore, ...descendantsOf(serverPid, after)].filter(
              (found, index, all) => all.findIndex((other) => sameProcess(other, found)) === index,
            );
            const harnessesAfter = running(after, marker);
            assert.isNotEmpty(harnessesAfter, "the engine started again runs no stand-in harness");

            // Stopped as the desktop stops it.
            if (stopBy === "shutdown") assert.isTrue(Option.isSome(yield* admin.shutdown(pipe)));
            else yield* Effect.sync(() => child.stdin?.end());
            const code = yield* Effect.promise(() => exited).pipe(
              Effect.timeoutOrElse({
                duration: STOPPED_WITHIN,
                orElse: () => Effect.die(`the server did not stop; it wrote:\n${output}`),
              }),
            );
            assert.strictEqual(code, 0, output);
            // An update snapshots the data once the server has exited: its engine is gone by then.
            assert.isEmpty(
              yield* stillRunning([engineAfter]),
              "the server exited before its engine",
            );
            assert.deepStrictEqual(yield* leftRunning([...started, ...harnessesAfter]), []);
            assert.deepStrictEqual(holdingHome(yield* processTable), []);
          }).pipe(Effect.scoped);

        yield* run("shutdown");
        yield* run("stdin");
      }).pipe(Effect.scoped, Effect.provide(services)),
    { timeout: Duration.toMillis(Duration.minutes(15)) },
  );
});
