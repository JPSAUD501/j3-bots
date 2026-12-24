// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- a build script run by plain Node, outside any Effect program.
//
// Takes the source maps of what was just built in this checkout to
// dist/symbols/<artifact>/, as a release keeps them (scripts/symbols.ts):
//
//   node scripts/stage-symbols.ts <server|web|desktop|android>...
import * as NodePath from "node:path";
import { ARTIFACTS, isArtifact, stageSymbols } from "./symbols.ts";

const ROOT = NodePath.resolve(import.meta.dirname, "..");

const named = process.argv.slice(2);
if (named.length === 0 || !named.every(isArtifact)) {
  throw new Error(`Name what was built: ${ARTIFACTS.join(", ")}.`);
}
for (const artifact of named) {
  const count = stageSymbols(artifact, ROOT, NodePath.join(ROOT, "dist", "symbols"));
  console.log(`  • symbols         ${artifact}, ${count} ${count === 1 ? "bundle" : "bundles"}`);
}
