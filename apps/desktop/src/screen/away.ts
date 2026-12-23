// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A program that lives as long as the run, read line by line, which only Node's own spawn gives as a stream.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
import * as Effect from "effect/Effect";
import { powerMonitor } from "electron";

// The screen goes out of the person's sight when they lock the computer or it
// sleeps, and then the bot does nothing on it (decision 0192). Electron tells
// both, but for the lock on Linux, which each desktop's screen saver tells on
// the session's bus: `ActiveChanged`, under a name of its own.

/** Prints each such signal, with a line for what it carries. */
const LISTENER = {
  command: "dbus-monitor",
  args: ["--session", "type='signal',member='ActiveChanged'"],
};
const LOCKED = /^\s*boolean true$/;

/** Calls `locked` each time the desktop locks the screen, until the scope closes. */
const linuxLock = (locked: () => void) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const child = NodeChildProcess.spawn(LISTENER.command, LISTENER.args, {
        stdio: ["ignore", "pipe", "ignore"],
      });
      // Not on this system: the person's own input still stops the bot.
      child.on("error", () => {});
      NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => {
        if (LOCKED.test(line)) locked();
      });
      return child;
    }),
    (child) => Effect.sync(() => child.kill()),
  );

/** Calls `away` each time the screen goes out of the person's sight, until the scope closes. */
export const whenAway = Effect.fn("screen.whenAway")(function* (away: () => void) {
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      powerMonitor.on("lock-screen", away);
      powerMonitor.on("suspend", away);
    }),
    () =>
      Effect.sync(() => {
        powerMonitor.off("lock-screen", away);
        powerMonitor.off("suspend", away);
      }),
  );
  if (process.platform === "linux") yield* linuxLock(away);
});
