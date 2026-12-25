// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Where the app runs from, read once as it starts, and a detached process started as it quits, after its runtime is gone.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import { app } from "electron";
import { isBrowserSwitch } from "./browserSwitch.ts";
import { RELAY_ARGUMENTS } from "./chromeLink/relaySwitch.ts";
import { HIDDEN_SWITCH } from "./hiddenStart.ts";
import { appOrigin, schemeOf } from "./identity.ts";
import { webLinksIn } from "./webLinkArgs.ts";

// Restarting the app: after a keyring is unlocked, into an update, and after an
// error (crash/guard.ts).

/** Where this process runs from: an AppImage's file, and whether its runtime unpacked it. */
interface AppImage {
  readonly file: string;
  /**
   * Whether the runtime unpacked the AppImage rather than mount it, as
   * `--appimage-extract-and-run` does where FUSE is missing. Whatever the app
   * starts from an AppImage, a restart or an update's first run, must then be
   * unpacked too, which `APPIMAGE_EXTRACT_AND_RUN` asks (`appImageRun`).
   */
  readonly unpacked: boolean;
}

/**
 * The AppImage this process runs from, or `null` when it runs from anything
 * else. An AppImage's runtime mounts or unpacks it at `APPDIR` and names its
 * file in `APPIMAGE`, and every process the app starts inherits both, a
 * deb's included when started from one; so only a process whose own
 * executable lies inside `APPDIR` runs from the AppImage. A runtime that
 * mounts it names the folder `.mount_*`; any other is one it unpacked.
 */
const running: AppImage | null = (() => {
  const file = process.env["APPIMAGE"];
  const appDir = process.env["APPDIR"];
  if (process.platform !== "linux" || file === undefined || appDir === undefined) return null;
  if (!NodePath.isAbsolute(file) || !NodePath.isAbsolute(appDir)) return null;
  const inside = NodePath.relative(appDir, process.execPath);
  if (inside === "" || inside.startsWith("..") || NodePath.isAbsolute(inside)) return null;
  return { file, unpacked: !NodePath.basename(appDir).startsWith(".mount_") };
})();

/** The AppImage file this process runs from, or `null` when it runs from anything else. */
export const runningAppImage: string | null = running?.file ?? null;

/** What an AppImage the app starts is told: to unpack itself where this one was unpacked. */
const UNPACK: Readonly<Record<string, string>> = { APPIMAGE_EXTRACT_AND_RUN: "1" };

/**
 * Runs `start`, which starts an AppImage with the app's own environment, as
 * electron-updater's install does, with the environment an AppImage the app
 * starts needs. Only for that synchronous call: the app's own environment,
 * which the server and everything a bot runs inherit, never asks an AppImage
 * they start to unpack into the temporary folder and stay there.
 */
export const appImageRun = <A>(start: () => A): A => {
  if (running === null || !running.unpacked) return start();
  const before = process.env["APPIMAGE_EXTRACT_AND_RUN"];
  Object.assign(process.env, UNPACK);
  try {
    return start();
  } finally {
    if (before === undefined) delete process.env["APPIMAGE_EXTRACT_AND_RUN"];
    else process.env["APPIMAGE_EXTRACT_AND_RUN"] = before;
  }
};

/**
 * What starts this app anew from outside it, as a link or the system's sign-in
 * does: the AppImage it runs from, whose launcher adds what it needs, or the
 * executable it runs as, which is the deb's or the installed app's; in
 * development, Electron with the app's folder, without Chromium's sandbox
 * when this run has none (`scripts/launch.ts`).
 */
export const launchCommand = (): ReadonlyArray<string> => {
  if (runningAppImage !== null) return [runningAppImage];
  if (app.isPackaged) return [process.execPath];
  const unsandboxed = app.commandLine.hasSwitch("no-sandbox") ? ["--no-sandbox"] : [];
  return [process.execPath, app.getAppPath(), ...unsandboxed];
};

/**
 * What starts this app's executable as J3 Link's relay from outside it, as
 * the host's launcher does (chromeLink/hostFiles.ts): the command that starts
 * the app (`launchCommand`), with J3 Link's arguments last, for the
 * browser's own to follow (`RELAY_ARGUMENTS`); on Linux without a display,
 * which a browser's relay needs none of and may not have, and with the
 * environment an AppImage that runs unpacked needs to start the same way.
 */
export const relayCommand = (): {
  readonly program: string;
  readonly args: ReadonlyArray<string>;
  readonly environment: Readonly<Record<string, string>>;
} => {
  const [program = process.execPath, ...args] = launchCommand();
  const headless = process.platform === "linux" ? ["--ozone-platform=headless"] : [];
  return {
    program,
    args: [...args, ...headless, ...RELAY_ARGUMENTS],
    environment: running?.unpacked === true ? UNPACK : {},
  };
};

/** `words`, a command such as `launchCommand()`'s, as a line Windows reads: each quoted. */
export const windowsCommandLine = (words: ReadonlyArray<string>): string =>
  words.map((word) => `"${word.replaceAll('"', '\\"')}"`).join(" ");

/**
 * Closes every descriptor above standard error, waits until the process `$1`
 * is gone, then runs the rest of the arguments in its place.
 */
const START_ONCE_GONE = [
  'for fd in /proc/$$/fd/*; do n="${fd##*/}"; if [ "$n" -gt 2 ]; then eval "exec $n>&-"; fi; done',
  'while kill -0 "$1" 2>/dev/null; do sleep 0.1; done',
  "shift",
  'exec "$@"',
].join("\n");

/**
 * The arguments the app was started with, such as `--no-sandbox`, without a
 * link to the app it was started to follow (`appLinks.ts`), a web link the
 * system handed it (`webLinks.ts`), or J3 Browser's or an installed app's
 * switch: a restart opens nothing by itself, and shows the main window, with
 * the browser's tabs where they were. One no person `asked` for keeps the
 * system's own switch, so an app that never left the tray comes back in it.
 */
const restartArgs = (asked: boolean): Array<string> => {
  const scheme = schemeOf(appOrigin(app.isPackaged));
  return process.argv
    .slice(1)
    .filter(
      (arg) =>
        !isBrowserSwitch(arg) &&
        !(asked && arg === HIDDEN_SWITCH) &&
        !arg.toLowerCase().startsWith(`${scheme}:`) &&
        webLinksIn([arg]).length === 0,
    );
};

interface Restart {
  /** Whether a person asked for it: they see the window come back, though the system started the app in the tray. */
  readonly asked: boolean;
  /** The AppImage started in this one's place, or `null` where Electron restarts the app. */
  readonly appImage?: string | null;
}

/**
 * Starts the app again once this process has exited, and quits. Quitting
 * closes the window as the operator would, so its place is saved and
 * IndexedDB is flushed.
 *
 * An AppImage starts `appImage`: by default the one it runs from, and after
 * an update the file the update was installed to, which electron-updater
 * names after the release when the operator's file had a version in its
 * name. Electron's relaunch will not do there: its relauncher runs from the
 * AppImage's mount, which goes as this process exits, and nothing starts.
 * Nor will starting it at once: the new process holds the old runtime's
 * descriptors, so that runtime and its mount never exit (as T3 Code found),
 * and races this one for the profile. A detached Bash, which the AppImage's
 * own launcher needs, closes what it inherited and waits for this process to
 * exit, with `-p` so that no `BASH_ENV` runs first. It is given the
 * arguments this process was, and an AppImage that runs unpacked starts
 * unpacked again (`APPIMAGE_EXTRACT_AND_RUN`, in this spawn's environment
 * only). Anything else is restarted by Electron.
 */
export const restartApp = ({ asked, appImage = runningAppImage }: Restart): void => {
  // Electron names the app's desktop entry in it as it starts, and an app that
  // inherits it cannot start its own processes, and ends (seen without a
  // sandbox, Electron 44).
  delete process.env["CHROME_DESKTOP"];
  if (appImage === null) app.relaunch({ args: restartArgs(asked) });
  else {
    NodeChildProcess.spawn(
      "bash",
      [
        "-p",
        "-c",
        START_ONCE_GONE,
        "j3-bots-restart",
        String(process.pid),
        appImage,
        ...restartArgs(asked),
      ],
      {
        detached: true,
        stdio: "ignore",
        env: running?.unpacked === true ? { ...process.env, ...UNPACK } : process.env,
      },
    ).unref();
  }
  app.quit();
};
