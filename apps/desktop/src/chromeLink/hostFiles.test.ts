// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The launcher runs as the browser runs it: a file the system starts.
import * as NodeChildProcess from "node:child_process";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { posixLauncher } from "./hostFiles.ts";

describe("J3 Link's launcher", () => {
  it.skipIf(process.platform === "win32")(
    "starts the app as Node on the relay with the browser's arguments, whatever its path holds",
    () => {
      const folder = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "j3-launcher-"));
      try {
        const appFolder = NodePath.join(folder, "it's $HOME `app`");
        NodeFs.mkdirSync(appFolder);
        // Stands for the app: says what it was started with.
        const program = NodePath.join(appFolder, "J3 Bots");
        NodeFs.writeFileSync(
          program,
          '#!/bin/sh\nprintf \'%s\\n\' "$ELECTRON_RUN_AS_NODE" "$J3_CHROME_LINK" "$@"\n',
          { mode: 0o755 },
        );
        const relay = NodePath.join(appFolder, "relay.cjs");
        const launcher = NodePath.join(folder, "host.sh");
        NodeFs.writeFileSync(
          launcher,
          posixLauncher({
            program,
            relay,
            environment: { J3_CHROME_LINK: NodePath.join(appFolder, "link.json") },
          }),
          { mode: 0o755 },
        );
        const said = NodeChildProcess.execFileSync(launcher, [
          "chrome-extension://abcdefghijklmnopabcdefghijklmnop/",
          "--parent-window=0",
        ]).toString("utf8");
        expect(said.split("\n").slice(0, -1)).toEqual([
          "1",
          NodePath.join(appFolder, "link.json"),
          relay,
          "chrome-extension://abcdefghijklmnopabcdefghijklmnop/",
          "--parent-window=0",
        ]);
      } finally {
        NodeFs.rmSync(folder, { recursive: true, force: true });
      }
    },
  );
});
