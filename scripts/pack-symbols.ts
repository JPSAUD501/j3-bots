// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- a build script run by plain Node, outside any Effect program.
//
// Packs what the release's build jobs staged (scripts/stage-symbols.ts) into
// one file, j3-bots-<version>-symbols.tar.gz, which scripts/symbolicate.ts reads:
//
//   node scripts/pack-symbols.ts --version <version> --out <folder> <staged folder>...
//
// Runs on Node's own modules and GNU tar alone, with nothing installed.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { required } from "./release-layout.ts";
import { ARTIFACTS, mapsIn, mergeSymbols } from "./symbols.ts";

const { values, positionals: staged } = NodeUtil.parseArgs({
  options: { version: { type: "string" }, out: { type: "string" } },
  allowPositionals: true,
  strict: true,
});
const version = required(values.version, "--version");
const out = NodePath.resolve(required(values.out, "--out"));

const work = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-symbols-"));
try {
  const name = `j3-bots-${version}-symbols`;
  const folder = NodePath.join(work, name);
  const differing = mergeSymbols(staged, folder);
  if (differing.length > 0) {
    // A warning on the page of the workflow's run.
    console.log(
      `::warning::Not every build made the same bundles. Of these there is one more map: ${differing.join(", ")}. docs/operations/releasing.md#if-something-goes-wrong`,
    );
  }
  NodeFS.writeFileSync(
    NodePath.join(folder, "release.json"),
    `${JSON.stringify({ version }, null, 2)}\n`,
  );
  NodeFS.mkdirSync(out, { recursive: true });
  const archive = NodePath.join(out, `${name}.tar.gz`);
  NodeChildProcess.execFileSync(
    "tar",
    ["--sort=name", "--owner=0", "--group=0", "--numeric-owner", "-czf", archive, "-C", work, name],
    { stdio: "inherit" },
  );
  const counts = ARTIFACTS.map(
    (artifact) => `${artifact} ${mapsIn(NodePath.join(folder, artifact)).length}`,
  );
  console.log(
    `${archive}\n  ${(NodeFS.statSync(archive).size / 1024 ** 2).toFixed(1)} MB, bundles: ${counts.join(", ")}`,
  );
} finally {
  NodeFS.rmSync(work, { recursive: true, force: true });
}
