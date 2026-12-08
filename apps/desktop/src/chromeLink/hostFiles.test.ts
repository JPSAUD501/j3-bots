// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The launcher runs as the browser runs it: a file the system starts.
import * as NodeChildProcess from "node:child_process";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { posixLauncher, windowsLauncher } from "./hostFiles.ts";

describe("J3 Link's launcher", () => {
  it.skipIf(process.platform === "win32")(
    "starts the app as the relay with the browser's arguments, whatever its path holds",
    () => {
      const folder = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "j3-launcher-"));
      try {
        const appFolder = NodePath.join(folder, "it's $HOME `app`");
        NodeFs.mkdirSync(appFolder);
        // Stands for the app: says what it was started with.
        const program = NodePath.join(appFolder, "J3 Bots");
        NodeFs.writeFileSync(program, '#!/bin/sh\nprintf \'%s\\n\' "$J3_CHROME_LINK" "$@"\n', {
          mode: 0o755,
        });
        const launcher = NodePath.join(folder, "host.sh");
        NodeFs.writeFileSync(
          launcher,
          posixLauncher({
            program,
            args: [appFolder, "--j3-link-relay"],
            environment: { J3_CHROME_LINK: NodePath.join(appFolder, "link.json") },
          }),
          { mode: 0o755 },
        );
        const said = NodeChildProcess.execFileSync(launcher, [
          "chrome-extension://abcdefghijklmnopabcdefghijklmnop/",
          "--parent-window=0",
        ]).toString("utf8");
        expect(said.split("\n").slice(0, -1)).toEqual([
          NodePath.join(appFolder, "link.json"),
          appFolder,
          "--j3-link-relay",
          "chrome-extension://abcdefghijklmnopabcdefghijklmnop/",
          "--parent-window=0",
        ]);
      } finally {
        NodeFs.rmSync(folder, { recursive: true, force: true });
      }
    },
  );

  it.runIf(process.platform === "win32")(
    "starts the app on Windows from folders whose names are not ASCII, writing to the browser only what the relay does",
    () => {
      const folder = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "j3-launcher-"));
      try {
        // Stands for the app: Node on a script that says what it was started with, all under
        // names that are not ASCII either, on its stderr, where the relay writes to the browser
        // on Windows; and writes to its stdout, as Electron does as it starts, which the browser
        // never sees.
        const appFolder = NodePath.join(folder, "Programas de João 100%");
        NodeFs.mkdirSync(appFolder);
        const program = NodePath.join(appFolder, "J3 Bots.exe");
        NodeFs.copyFileSync(process.execPath, program);
        // The person's own folder, as `userData` lies under it.
        const hostFolder = NodePath.join(folder, "Usuários", "João", "chrome-link");
        NodeFs.mkdirSync(hostFolder, { recursive: true });
        const says = NodePath.join(appFolder, "says.cjs");
        NodeFs.writeFileSync(
          says,
          'process.stdout.write("\\r\\n");\nprocess.stderr.write([process.env.J3_CHROME_LINK, ...process.argv.slice(2)].join("\\n") + "\\n");\n',
        );
        const launcher = NodePath.join(hostFolder, "host.bat");
        NodeFs.writeFileSync(
          launcher,
          windowsLauncher({ program, args: [says, "--j3-link-relay"], environment: {} }),
        );
        // As Chrome starts a native messaging host.
        const said = NodeChildProcess.spawnSync(
          "cmd.exe",
          [
            "/d",
            "/s",
            "/c",
            `""${launcher}" chrome-extension://abcdefghijklmnopabcdefghijklmnop/ --parent-window=0"`,
          ],
          { windowsVerbatimArguments: true },
        );
        expect(said.stdout.toString("utf8").split("\n").slice(0, -1)).toEqual([
          NodePath.join(hostFolder, "link.json"),
          "--j3-link-relay",
          "chrome-extension://abcdefghijklmnopabcdefghijklmnop/",
          "--parent-window=0",
        ]);
      } finally {
        NodeFs.rmSync(folder, { recursive: true, force: true });
      }
    },
  );
});
