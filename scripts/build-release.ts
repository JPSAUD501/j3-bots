// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- a build script run by plain Node, outside any Effect program.
//
// Builds what a release of J3 Bots holds for one platform
// (docs/decisions/0015-a-release-is-a-self-contained-archive.md):
//
//   pnpm release [--platform <platform>] [--out <folder>] [--server-runtime]
//
// The platform defaults to this machine's, and the folder to dist/release.
// It writes what the platform has (scripts/release-layout.ts says which, and
// what each holds):
//
// - the server archive, j3-bots-<version>-<platform>.tar.gz, which install.sh
//   installs: one folder with the server's files, its web client in web/ and
//   bin/j3-bots, an sh launcher that runs the bundle on the Node beside it;
// - the server runtime the desktop packages carry, server-runtime/<platform>/,
//   the same files without web/ or the launcher, which electron-builder.yml
//   takes into each package.
//
// --server-runtime builds only the runtime, as the desktop packages need. On a
// machine with no runtime of its own (an Intel Mac, Linux on arm64), it builds
// nothing and says so: a desktop package built there carries none.
//
// Needs the network, to reach nodejs.org. The archive needs GNU tar, and Node
// for Linux or macOS tar and xz; Node for Windows is unpacked in-process.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { readJson, required, text } from "./json.ts";
import { type Bundle, NOTICES, READABLE_LICENSES, bundled, notices } from "./notices.ts";
import {
  PLATFORMS,
  type Platform,
  downloadNode,
  hostPlatform,
  isPlatform,
  nodePin,
  platformBuild,
  stageServer,
  unpackNode,
} from "./release-layout.ts";

const ROOT = NodePath.resolve(import.meta.dirname, "..");
const WEB = NodePath.join(ROOT, "apps", "web");
const SERVER = NodePath.join(ROOT, "apps", "server");

/** Starts the bundle on the Node beside it, from wherever the release is unpacked or linked. */
const LAUNCHER = `#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# J3 Bots, run on the Node.js that comes with this release.
set -eu
release=$(dirname -- "$(dirname -- "$(readlink -f -- "$0")")")
exec "$release/node/bin/node" "$release/server/bin.mjs" "$@"
`;

// ---------------------------------------------------------------------------

/** Throws unless the command behind `result`, from `spawnSync`, started and exited with 0. */
const check = (
  command: string,
  args: ReadonlyArray<string>,
  cwd: string,
  result: NodeChildProcess.SpawnSyncReturns<Buffer>,
) => {
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    throw new Error(`\`${[command, ...args].join(" ")}\` in ${cwd} exited with ${result.status}.`);
  }
};

/** Runs `command` with `args`, each passed to it as it is, without a shell. */
const run = (command: string, args: ReadonlyArray<string>, cwd: string) =>
  check(command, args, cwd, NodeChildProcess.spawnSync(command, args, { cwd, stdio: "inherit" }));

/**
 * Runs `vp <task>`. On Windows it goes through the shell, which is what finds
 * `vp` there whatever form it is installed in (an .exe, or a .cmd shim, which
 * Node starts only through a shell). The command line is `vp` and one word.
 */
const vp = (task: "build" | "pack", cwd: string) =>
  check(
    "vp",
    [task],
    cwd,
    process.platform === "win32"
      ? NodeChildProcess.spawnSync(`vp ${task}`, { cwd, stdio: "inherit", shell: true })
      : NodeChildProcess.spawnSync("vp", [task], { cwd, stdio: "inherit" }),
  );

const sha256 = (bytes: Uint8Array) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");

/** The bytes a folder's files take, links not followed. */
const folderSize = (folder: string): number =>
  NodeFS.readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .reduce(
      (total, entry) => total + NodeFS.statSync(NodePath.join(entry.parentPath, entry.name)).size,
      0,
    );

const megabytes = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(1)} MB`;

// ---------------------------------------------------------------------------

const options = NodeUtil.parseArgs({
  options: {
    platform: { type: "string" },
    out: { type: "string" },
    "server-runtime": { type: "boolean", default: false },
  },
  strict: true,
}).values;
const carried = PLATFORMS.filter((each) => platformBuild(each).serverRuntime);

/** Builds what a release holds for `platform`, or only its server runtime. */
const buildRelease = async (platform: Platform, runtimeOnly: boolean) => {
  const build = platformBuild(platform);
  if (runtimeOnly && !build.serverRuntime) {
    throw new Error(
      `No desktop package carries a server runtime for ${platform}, only for ${carried.join(", ")}.`,
    );
  }
  const withArchive = build.archive && !runtimeOnly;
  const withRuntime = build.serverRuntime;

  const out = NodePath.resolve(options.out ?? NodePath.join(ROOT, "dist", "release"));
  const version = required(
    text(readJson(NodePath.join(SERVER, "package.json")), "version"),
    "The version in apps/server/package.json",
  );
  const engine = required(
    text(readJson(NodePath.join(ROOT, "engine.json")), "version"),
    "The engine version in engine.json",
  );

  const work = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-release-"));
  try {
    if (withArchive) vp("build", WEB);
    vp("pack", SERVER);
    const pin = nodePin(platform, readJson(NodePath.join(ROOT, "package.json")));
    const node = unpackNode(platform, pin, await downloadNode(pin), work);
    const noticesOf = (holder: "archive" | "folder", bundles: ReadonlyArray<Bundle>) =>
      notices({
        named: `J3 Bots ${version} for ${platform}`,
        holder,
        inputs: bundles.flatMap((bundle) => bundled(bundle, `${bundle}/`)),
        others: [
          {
            title: `Node.js ${node.version}`,
            text: [
              "In node/",
              "License: MIT, with the licenses of its own dependencies below",
              "",
              node.license.trimEnd(),
            ].join("\n"),
          },
        ],
      });
    const stageInto = (stage: string, text: string) =>
      stageServer({
        stage,
        manifest: { version, platform, node: node.version, engine },
        node,
        serverBundle: NodePath.join(SERVER, "dist"),
        notices: text,
      });
    NodeFS.mkdirSync(out, { recursive: true });
    const report: Array<string> = [];

    if (withArchive) {
      const name = `j3-bots-${version}-${platform}`;
      const stage = NodePath.join(work, "stage", name);
      NodeFS.mkdirSync(NodePath.dirname(stage));
      const held = noticesOf("archive", ["server", "web"]);
      stageInto(stage, held.text);
      NodeFS.mkdirSync(NodePath.join(stage, "bin"));
      NodeFS.writeFileSync(NodePath.join(stage, "bin", "j3-bots"), LAUNCHER, { mode: 0o755 });
      NodeFS.cpSync(NodePath.join(WEB, "dist"), NodePath.join(stage, "web"), {
        recursive: true,
        filter: (source) => !source.endsWith(".map"),
      });
      NodeFS.writeFileSync(NodePath.join(stage, "web", READABLE_LICENSES), held.readable);
      const archive = NodePath.join(out, `${name}.tar.gz`);
      run(
        "tar",
        [
          "--sort=name",
          "--owner=0",
          "--group=0",
          "--numeric-owner",
          "-czf",
          archive,
          "-C",
          NodePath.dirname(stage),
          name,
        ],
        work,
      );
      const bytes = NodeFS.readFileSync(archive);
      report.push(
        archive,
        `  ${megabytes(bytes.byteLength)}, SHA-256 ${sha256(bytes)}`,
        `  Node.js ${pin.version} and ${held.packages} third-party packages in ${NOTICES}`,
      );
    }

    if (withRuntime) {
      // Staged beside where it goes, so it replaces an earlier build in one rename.
      const runtimes = NodePath.join(out, "server-runtime");
      NodeFS.mkdirSync(runtimes, { recursive: true });
      const folder = NodePath.join(runtimes, platform);
      const stage = NodeFS.mkdtempSync(NodePath.join(runtimes, `.${platform}-`));
      NodeFS.rmdirSync(stage);
      const held = noticesOf("folder", ["server"]);
      try {
        stageInto(stage, held.text);
        NodeFS.rmSync(folder, { recursive: true, force: true });
        NodeFS.renameSync(stage, folder);
      } finally {
        NodeFS.rmSync(stage, { recursive: true, force: true });
      }
      report.push(
        folder,
        `  ${megabytes(folderSize(folder))} on disk`,
        `  Node.js ${pin.version} and ${held.packages} third-party packages in ${NOTICES}`,
      );
    }

    console.log(report.join("\n"));
  } finally {
    NodeFS.rmSync(work, { recursive: true, force: true });
  }
};

const runtimeOnly = options["server-runtime"];
const named = options.platform;
if (named !== undefined && !isPlatform(named)) {
  throw new Error(
    `J3 Bots builds nothing for ${named}. Name a platform with --platform: ${PLATFORMS.join(", ")}.`,
  );
}
const target = named ?? hostPlatform();
if (
  runtimeOnly &&
  named === undefined &&
  !(target !== undefined && platformBuild(target).serverRuntime)
) {
  // The desktop's own build asks for this machine's runtime. A package built
  // here, such as on an Intel Mac, carries none, and its packaging hook expects none.
  console.log(
    `No server runtime for this machine (${process.platform}-${process.arch}): local mode runs on ${carried.join(", ")}, so a desktop package built here carries none.`,
  );
} else if (target === undefined) {
  throw new Error(
    `J3 Bots builds nothing for this machine (${process.platform}-${process.arch}). Name a platform with --platform: ${PLATFORMS.join(", ")}.`,
  );
} else {
  await buildRelease(target, runtimeOnly);
}
