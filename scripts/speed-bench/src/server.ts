// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalDate:off -- a tool run by plain Node, outside any Effect program.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeTimers from "node:timers/promises";
import { HTTP_PATHS } from "@j3-bots/contracts";
import { type FixturePaths, REPOSITORY } from "./fixture.ts";

// A development server of this checkout in the fixture's home, with bots on
// the scripted agent only, as the scripted end-to-end tests run it
// (apps/server/scripted/harness.ts). It serves the web client built in
// apps/web/dist, as a release serves its own.

const SERVER = NodePath.join(REPOSITORY, "apps", "server", "src", "bin.ts");
const SCRIPTED_AGENT = NodePath.join(
  REPOSITORY,
  "packages",
  "engine-t3",
  "scripted-agent",
  "agent.ts",
);
const WEB_CLIENT = NodePath.join(REPOSITORY, "apps", "web", "dist");

/** The first start of a home downloads the engine, about 200 MB. */
const ANSWERS_WITHIN_MS = 10 * 60_000;
const STOPS_WITHIN_MS = 30_000;

export interface Ports {
  readonly http: number;
  readonly tool: number;
  readonly engine: number;
}

export interface RunningServer {
  readonly origin: string;
  readonly stop: () => Promise<void>;
}

/** Claude Code, Codex and gh fail, so none of this machine's own runs or writes in the home. */
const writeStandIns = (paths: FixturePaths) => {
  NodeFS.mkdirSync(paths.commands, { recursive: true });
  for (const name of ["claude", "codex", "gh"])
    NodeFS.writeFileSync(NodePath.join(paths.commands, name), "#!/bin/sh\nexit 1\n", {
      mode: 0o755,
    });
};

/** The environment the server runs in. */
const serverEnvironment = (paths: FixturePaths, ports: Ports): NodeJS.ProcessEnv => ({
  ...process.env,
  PATH: `${paths.commands}${NodePath.delimiter}${process.env["PATH"] ?? ""}`,
  HOME: paths.user,
  J3_HOME: paths.home,
  J3_HOST: "127.0.0.1",
  J3_PORT: String(ports.http),
  J3_TOOL_PORT: String(ports.tool),
  J3_ENGINE_PORT: String(ports.engine),
  J3_SCRIPTED_AGENT: SCRIPTED_AGENT,
  J3_WEB_CLIENT: WEB_CLIENT,
});

/** Whether something already listens on the port, such as another checkout's server. */
const taken = (port: number) =>
  new Promise<boolean>((resolve) => {
    const probe = NodeNet.createServer();
    probe.once("error", () => resolve(true));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(false)));
  });

/**
 * Starts the server and resolves once it answers `/api/server`. Its output
 * goes to `log`. `stop` ends it with SIGTERM, as the service manager does.
 */
export const startServer = async (
  paths: FixturePaths,
  ports: Ports,
  log: string,
): Promise<RunningServer> => {
  if (!NodeFS.existsSync(NodePath.join(WEB_CLIENT, "index.html")))
    throw new Error(`No built web client in ${WEB_CLIENT}; run without --no-build.`);
  for (const port of [ports.http, ports.tool, ports.engine])
    if (await taken(port))
      throw new Error(
        `Port ${port} is taken. Stop what listens there, or seed a fixture on other ports (--port).`,
      );
  // The server refuses a home other users can open.
  NodeFS.mkdirSync(paths.home, { recursive: true });
  NodeFS.chmodSync(paths.home, 0o700);
  NodeFS.mkdirSync(paths.user, { recursive: true });
  writeStandIns(paths);
  const out = NodeFS.openSync(log, "a");
  const child = NodeChildProcess.spawn(process.execPath, [SERVER, "serve"], {
    cwd: REPOSITORY,
    env: serverEnvironment(paths, ports),
    stdio: ["ignore", out, out],
  });
  NodeFS.closeSync(out);
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  let running = true;
  void exited.then(() => {
    running = false;
  });

  const stop = async () => {
    if (!running) return;
    child.kill("SIGTERM");
    const stopped = await Promise.race([
      exited.then(() => true),
      NodeTimers.setTimeout(STOPS_WITHIN_MS, false),
    ]);
    if (!stopped) {
      child.kill("SIGKILL");
      await exited;
    }
  };
  // A bench stopped with Ctrl-C stops its server too.
  const onSignal = () => void stop().finally(() => process.exit(130));
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const origin = `http://127.0.0.1:${ports.http}`;
  const deadline = Date.now() + ANSWERS_WITHIN_MS;
  while (Date.now() < deadline) {
    if (!running) throw new Error(`The server exited before it answered; see ${log}.`);
    const answered = await fetch(`${origin}${HTTP_PATHS.server}`).then(
      (response) => response.ok,
      () => false,
    );
    if (answered)
      return {
        origin,
        stop: async () => {
          process.off("SIGINT", onSignal);
          process.off("SIGTERM", onSignal);
          await stop();
        },
      };
    await NodeTimers.setTimeout(250);
  }
  await stop();
  throw new Error(
    `The server did not answer within ${ANSWERS_WITHIN_MS / 60_000} minutes; see ${log}.`,
  );
};
