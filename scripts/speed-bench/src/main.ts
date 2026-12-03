// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off -- a tool run by plain Node, outside any Effect program.
//
// How fast J3 Bots feels, measured the same way before a change and after it
// (docs/operations/performance.md, "The speed bench"):
//
//   pnpm speed-bench seed [--fixture <dir>] [--port <port>] [--force]
//   pnpm speed-bench run [--fixture <dir>] [--profiles phone,desktop] [--runs <n>]
//                        [--no-build] [--no-server] [--out <file>]
//   pnpm speed-bench compare <before.json> <after.json>
//   pnpm speed-bench show <report.json>
//
// It is a measuring tool, not a test: it asserts nothing and CI does not run it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimers from "node:timers/promises";
import * as NodeUtil from "node:util";
import { EngineStatus } from "@j3-bots/contracts";
import { HOME_ENTRIES } from "@j3-bots/server/home-entries";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { chromium } from "playwright-core";
import { chromiumPath, isProfileName, type ProfileName, runFlows } from "./browser.ts";
import {
  DEFAULT_FIXTURE,
  type Fixture,
  fixturePaths,
  type FixturePaths,
  readFixture,
  REPOSITORY,
} from "./fixture.ts";
import { connect } from "./rawRpc.ts";
import { compare, readReport, type Report, Samples, table, writeReport } from "./report.ts";
import { DEFAULT_SHAPE, seed } from "./seed.ts";
import { startServer } from "./server.ts";
import { runServerTimings } from "./serverTimings.ts";

/** Runs of each profile unless `--runs` says otherwise: the phone's take minutes each. */
const DEFAULT_RUNS: Record<ProfileName, number> = { desktop: 5, phone: 3 };
const DEFAULT_PORT = 4770;

const git = (...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync("git", args, { cwd: REPOSITORY, encoding: "utf8" }).trim();

const decodeEngine = Schema.decodeUnknownOption(Schema.toCodecJson(EngineStatus));

/** Waits until the engine runs and the scripted agent is ready, as bots need. */
const engineReady = async (origin: string, fixture: Fixture) => {
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    const rpc = await connect(origin, fixture.token);
    const reply = await rpc.first("engine.subscribe", null);
    rpc.close();
    const status =
      reply.message._tag === "Chunk" ? decodeEngine(reply.message.values[0]) : Option.none();
    if (
      Option.isSome(status) &&
      status.value.state._tag === "ready" &&
      status.value.providers.some(
        (provider) => provider.id === "scripted" && provider.status._tag === "ready",
      )
    )
      return;
    await NodeTimers.setTimeout(1000);
  }
  throw new Error("The engine was not ready within 10 minutes.");
};

/** Puts the seeded database back, so every run starts from the same data. */
const restore = (paths: FixturePaths) => {
  const database = NodePath.join(paths.home, HOME_ENTRIES.database);
  for (const file of [HOME_ENTRIES.databaseLog, HOME_ENTRIES.databaseLogIndex])
    NodeFS.rmSync(NodePath.join(paths.home, file), { force: true });
  NodeFS.copyFileSync(paths.database, database);
};

const { values, positionals } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: {
    fixture: { type: "string", default: DEFAULT_FIXTURE },
    port: { type: "string" },
    force: { type: "boolean", default: false },
    profiles: { type: "string", default: "phone,desktop" },
    runs: { type: "string" },
    "no-build": { type: "boolean", default: false },
    "no-server": { type: "boolean", default: false },
    out: { type: "string" },
  },
});
const [command, ...files] = positionals;
const paths = fixturePaths(NodePath.resolve(values.fixture));

const seedCommand = async () => {
  chromiumPath();
  if (NodeFS.existsSync(paths.root)) {
    if (!values.force)
      throw new Error(`${paths.root} already holds a fixture; pass --force to seed it again.`);
    NodeFS.rmSync(paths.root, { recursive: true, force: true });
  }
  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
  if (!Number.isInteger(port) || port <= 0) throw new Error(`--port ${values.port} is not a port.`);
  buildWebClient();
  const fixture = await seed(paths, {
    ports: { http: port, tool: port + 1, engine: port + 2 },
    shape: DEFAULT_SHAPE,
    commit: git("rev-parse", "HEAD"),
  });
  console.log(
    `Seeded ${fixture.bots} bots, ${fixture.rooms} rooms and ${fixture.entries.toLocaleString("en-US")} entries in ${paths.root}.`,
  );
};

const buildWebClient = () => {
  if (values["no-build"]) return;
  console.log("Building the web client…");
  NodeChildProcess.execFileSync("vp", ["build"], {
    cwd: NodePath.join(REPOSITORY, "apps", "web"),
    stdio: "inherit",
  });
};

const runCommand = async () => {
  chromiumPath();
  const fixture = readFixture(paths);
  const profiles = values.profiles.split(",").filter((name) => name !== "");
  const unknown = profiles.filter((name) => !isProfileName(name));
  if (unknown.length > 0) throw new Error(`No profile named ${unknown.join(", ")}.`);
  const runs = Object.fromEntries(
    profiles
      .filter(isProfileName)
      .map((name) => [name, values.runs === undefined ? DEFAULT_RUNS[name] : Number(values.runs)]),
  );
  buildWebClient();
  restore(paths);
  NodeFS.mkdirSync(paths.results, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(":", "-").slice(0, 19);
  const server = await startServer(
    paths,
    fixture.ports,
    NodePath.join(paths.results, `${stamp}-server.log`),
  );
  const samples = new Samples();
  const completed: Partial<Record<ProfileName, number>> = {};
  try {
    await engineReady(server.origin, fixture);
    for (const [name, count] of Object.entries(runs)) {
      if (!isProfileName(name)) continue;
      for (let run = 0; run < count; run++) {
        console.log(`${name}: run ${run + 1} of ${count}…`);
        // A run whose browser crashed, as one can on a machine short of
        // memory, is left out; the timings it took before stay.
        try {
          await runFlows(paths, fixture, server.origin, name, samples);
          completed[name] = (completed[name] ?? 0) + 1;
        } catch (error) {
          console.error(`${name}: run ${run + 1} failed and is left out:`, error);
        }
      }
      if ((completed[name] ?? 0) === 0) throw new Error(`Every ${name} run failed.`);
    }
    if (!values["no-server"]) {
      console.log("Server timings…");
      await runServerTimings(server.origin, fixture, samples);
    }
  } finally {
    await server.stop();
  }

  const browser = await chromium.launch({ executablePath: chromiumPath(), headless: true });
  const chromiumVersion = browser.version();
  await browser.close();
  const commit = git("rev-parse", "HEAD");
  const dirty = git("status", "--porcelain") !== "";
  const report: Report = {
    version: 1,
    environment: {
      commit,
      dirty,
      branch: git("rev-parse", "--abbrev-ref", "HEAD"),
      date: new Date().toISOString(),
      cpu: NodeOS.cpus()[0]?.model.trim() ?? "unknown",
      cores: NodeOS.availableParallelism(),
      memoryGiB: Math.round(NodeOS.totalmem() / 2 ** 30),
      os: `${NodeOS.type()} ${NodeOS.release()} ${NodeOS.arch()}`,
      node: process.versions.node,
      chromium: chromiumVersion,
    },
    fixture: {
      commit: fixture.commit,
      bots: fixture.bots,
      rooms: fixture.rooms,
      entries: fixture.entries,
    },
    runs: completed,
    metrics: samples.summary(),
  };
  const out =
    values.out ??
    NodePath.join(
      paths.results,
      `speed-bench-${commit.slice(0, 8)}${dirty ? "-dirty" : ""}-${stamp}.json`,
    );
  writeReport(out, report);
  console.log(`\n${table(report)}\n\nWritten to ${out}`);
};

switch (command) {
  case "seed":
    await seedCommand();
    break;
  case "run":
    await runCommand();
    break;
  case "compare": {
    const [before, after] = files;
    if (before === undefined || after === undefined)
      throw new Error("compare takes two reports: before.json after.json");
    console.log(compare(readReport(before), readReport(after)));
    break;
  }
  case "show": {
    const [file] = files;
    if (file === undefined) throw new Error("show takes a report.");
    console.log(table(readReport(file)));
    break;
  }
  default:
    console.error(
      "Usage: pnpm speed-bench <seed|run|compare|show> (see scripts/speed-bench/src/main.ts)",
    );
    process.exitCode = 2;
}
