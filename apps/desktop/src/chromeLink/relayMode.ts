// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The relay a browser starts, before and outside the app's own program: a scratch folder and the process's pipes.
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { app } from "electron";
import { relay } from "./relay.ts";
import { RELAY_ARGUMENTS, RELAY_SWITCH } from "./relaySwitch.ts";

// The app's executable as J3 Link's relay (decision 0177), which a browser
// starts for each connection to J3 Link (`start.ts`). Electron for Content
// Security is never Node (its `RunAsNode` fuse is off), so the relay is
// Electron with no window: it takes no single-instance lock, which would hand
// the launch to the running app, and keeps Chromium's profile in a scratch
// folder of its own, never the app's user data. Nothing it does needs the
// GPU or Chromium's components (the Widevine CDM); macOS shows it nowhere
// (Assumed: `prohibited` keeps it out of the Dock, as Electron documents).
// Linux's launcher starts it without a display (`--ozone-platform=headless`),
// which Chromium reads before this runs.

/** The scratch folders' names begin with this, then the relay's process id and a dash. */
const PREFIX = "j3-link-relay-";

/** Whether the process `pid` is running: signal 0 checks it, and EPERM is one of another account's. */
const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
};

/**
 * Removes the scratch folders of relays no longer running, this account's
 * own. A relay removes its folder as it ends, but Chromium may still write its
 * `Local State` there as it shuts down, after any of the relay's code runs.
 */
const sweep = (temporary: string) => {
  for (const name of NodeFs.readdirSync(temporary)) {
    if (!name.startsWith(PREFIX)) continue;
    const pid = Number(name.slice(PREFIX.length).split("-")[0]);
    if (!Number.isSafeInteger(pid) || pid <= 0 || running(pid)) continue;
    const folder = NodePath.join(temporary, name);
    try {
      const stat = NodeFs.lstatSync(folder);
      if (!stat.isDirectory() || (process.getuid !== undefined && stat.uid !== process.getuid()))
        continue;
      NodeFs.rmSync(folder, { recursive: true, force: true });
    } catch {
      // Gone already, or another relay's sweep is removing it.
    }
  }
};

const temporary = NodeOs.tmpdir();
const scratch = NodeFs.mkdtempSync(NodePath.join(temporary, `${PREFIX}${process.pid}-`));
sweep(temporary);
app.setPath("userData", scratch);
app.setPath("sessionData", scratch);
app.commandLine.appendSwitch("disable-component-update");
app.disableHardwareAcceleration();
if (process.platform === "darwin") app.setActivationPolicy("prohibited");

// Not awaited: Electron is ready only once the entry, this module with it, has run.
void app.whenReady().then(() => {
  // The browser's arguments, after the relay's own (`RELAY_ARGUMENTS`).
  const args = process.argv.slice(process.argv.indexOf(RELAY_SWITCH) + RELAY_ARGUMENTS.length);
  relay({
    origin: args[0] ?? "",
    linkFile: process.env["J3_CHROME_LINK"],
    input: process.stdin,
    output: process.stdout,
    end: (code) => {
      NodeFs.rmSync(scratch, { recursive: true, force: true });
      app.exit(code);
    },
  });
});
