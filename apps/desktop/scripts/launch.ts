// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- A development launcher that starts Electron, run by Node with no Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { sandboxInstalled } from "./sandbox.ts";

// Starts the development build (`pnpm dev`) with the arguments given.

const electron: unknown = NodeModule.createRequire(import.meta.url)("electron");
if (typeof electron !== "string") throw new Error("The electron package gave no executable path.");

const sandboxArgs = sandboxInstalled(electron) ? [] : ["--no-sandbox"];
if (sandboxArgs.length > 0) {
  console.warn("Chromium's sandbox helper is not installed; starting Electron with --no-sandbox.");
}
const child = NodeChildProcess.spawn(
  electron,
  [NodePath.join(import.meta.dirname, ".."), ...sandboxArgs, ...process.argv.slice(2)],
  { stdio: "inherit" },
);
child.on("exit", (code) => process.exit(code ?? 0));
