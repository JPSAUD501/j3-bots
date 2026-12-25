// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Synchronous checks before the updater is configured: that the development feed exists, and that the AppImage's folder is writable.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { UpdateChannel } from "@j3-bots/contracts";
import {
  AutomaticUpdatesRequest,
  IPC_CHANNELS,
  releaseFile,
  SavingReport,
  ServerCurrentReport,
  UpdateChannelRequest,
  UpdateStatus,
} from "@j3-bots/desktop-bridge";
import type { Candidate } from "@j3-bots/release";
import { sha256File, signatureCheck } from "@j3-bots/release/node";
import type * as Duration from "effect/Duration";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import {
  app,
  BrowserWindow,
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  powerMonitor,
  type WebContents,
} from "electron";
import {
  AppImageUpdater,
  autoUpdater,
  BaseUpdater,
  type UpdateDownloadedEvent,
} from "electron-updater";
import { type DownloadCheckPorts, verifyDownload } from "./downloadCheck.ts";
import { electronFetch, electronFetchUpTo } from "./electronFetch.ts";
import {
  feedKeeps,
  feedOf,
  newestRelease,
  type ReleaseChoicePorts,
  type ReleasesUnreadable,
} from "./releaseChoice.ts";
import { appImageRun, restartApp, runningAppImage } from "./restart.ts";
import { InstalledUpdate } from "./restartState.ts";
import { DesktopSettings } from "./settings.ts";
import {
  type Action,
  checkFailed,
  initial,
  mayCheck,
  mayChooseChannel,
  step,
  type UpdateEvent,
  type UpdateMode,
  type Updates,
} from "./updates.ts";

// Updating the app from its releases: at launch and every six hours the app
// picks the newest release its channel offers (`releaseChoice.ts`),
// electron-updater reads that release's feed file and downloads it in the
// background, and each download is checked against the release's signed
// checksums (`downloadCheck.ts`). The download, the check of it and the
// wait for the restart all happen while the app stays in use: electron-updater
// streams the download to disk, and the checksum of the file is read as a
// stream, so neither holds the main process, nor any window with it. The
// operator restarts into the new version from the page; where "Update
// automatically" is on, it also installs as the app quits, and restarts into
// it by itself while the operator is away from the app (`updates.ts` decides
// when; decision 0158).

const CHECK_EVERY = "6 hours";

/**
 * When a check that failed to reach the release is tried again, one after
 * the other, before the six-hourly check takes over: a laptop opened before
 * its Wi-Fi connects should not say for six hours that it could not check.
 * The system waking from sleep tries it again at once.
 */
const RETRY_AFTER: ReadonlyArray<Duration.Input> = ["1 minute", "5 minutes", "30 minutes"];

/** The feed a development build reads, beside its package.json, as electron-updater names it. */
const DEV_FEED = "dev-app-update.yml";

const encodeStatus = Schema.encodeSync(UpdateStatus);
const decodeSaving = Schema.decodeUnknownOption(SavingReport);
const decodeChannel = Schema.decodeUnknownOption(UpdateChannelRequest);
const decodeAutomatic = Schema.decodeUnknownOption(AutomaticUpdatesRequest);
const decodeServerCurrent = Schema.decodeUnknownOption(ServerCurrentReport);
const decodeInstalled = Schema.decodeUnknownOption(InstalledUpdate);

/** How often the updater looks at whether the operator is away from the app. */
const LOOK_AWAY_EVERY = "30 seconds";

/**
 * How long the system has had no input before the operator counts as away
 * from an app none of whose windows has the focus.
 */
const IDLE_AWAY_SECONDS = 10 * 60;

/** Whole seconds from `from` to `to`, in ms since the epoch; null when either was not seen. */
const secondsBetween = (from: number | null, to: number | null): number | null =>
  from === null || to === null ? null : Math.max(0, Math.round((to - from) / 1000));

/** The most GitHub's answer for a page of releases may hold; each release lists all its files. */
const RELEASES_BODY_LIMIT = 8 * 1024 * 1024;

/** What choosing a release reads: GitHub's API, over the system's network stack. */
const releaseChoice: ReleaseChoicePorts = {
  getJson: async (url, signal) => {
    const response = await electronFetchUpTo(RELEASES_BODY_LIMIT)(url, {
      signal,
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": `j3-bots-desktop/${app.getVersion()}`,
      },
    });
    if (response.status === 404) return null;
    if (response.status !== 200) throw new Error(`GitHub answered ${response.status}.`);
    return response.json();
  },
};

/**
 * What checking a download reads: the release's files from the repository
 * the releases are (`releaseFile`), over the system's network stack, and the
 * release key. A file the release does not have answers 404.
 */
const downloadCheck: DownloadCheckPorts = {
  releaseFile: async (version, name, signal) => {
    const response = await electronFetch(releaseFile(version, name), { signal });
    if (response.status === 404) return null;
    if (response.status !== 200) throw new Error(`The release answered ${response.status}.`);
    return new Uint8Array(await response.arrayBuffer());
  },
  sha256File,
  check: signatureCheck(),
  platform: process.platform,
};

/** What a check reads: the release `channel` offers, none, or a development build's own feed. */
type Target =
  | { readonly _tag: "release"; readonly release: Candidate }
  | { readonly _tag: "none" }
  | { readonly _tag: "development" };

/**
 * Points electron-updater at the newest release `channel` offers, and says
 * which. A development build keeps the `dev-app-update.yml` it was given.
 * The feed is set before each check and never through electron-updater's
 * `channel`, whose setter would let it install an older version
 * (`AppUpdater.js`, `set channel`); the app never does.
 */
const pointAtNewest = (channel: UpdateChannel): Effect.Effect<Target, ReleasesUnreadable> =>
  app.isPackaged
    ? Effect.map(newestRelease(channel, releaseChoice), (newest) => {
        if (Option.isNone(newest)) return { _tag: "none" };
        autoUpdater.setFeedURL(feedOf(newest.value));
        return { _tag: "release", release: newest.value };
      })
    : Effect.succeed({ _tag: "development" });

/**
 * Whether this process may replace `file`: electron-updater deletes the
 * AppImage and moves the new one into its folder, so that folder must be one
 * the operator's user can write to, which `/opt` or a read-only mount is not.
 */
const replaceable = (file: string): boolean => {
  try {
    NodeFS.accessSync(NodePath.dirname(file), NodeFS.constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * How this build updates. An NSIS install and an AppImage install a newer
 * version themselves: each replaces files the operator's user owns. An
 * AppImage in a folder the user cannot write to, and any other packaged
 * build, only says one is out: such an AppImage would fail to install every
 * time. A deb would need root to install it, and the app never asks for
 * that; Squirrel.Mac installs only a signed app, and builds are unsigned for
 * now. A development build checks only against a `dev-app-update.yml` of its
 * own.
 */
const updateMode = (): UpdateMode => {
  if (!app.isPackaged) {
    if (!NodeFS.existsSync(NodePath.join(app.getAppPath(), DEV_FEED))) return "off";
    autoUpdater.forceDevUpdateConfig = true;
  }
  if (!autoUpdater.isUpdaterActive()) return "off";
  const installs =
    process.platform === "win32" ||
    (runningAppImage !== null &&
      autoUpdater instanceof AppImageUpdater &&
      replaceable(runningAppImage));
  return installs ? "install" : "notify";
};

/** What the app does around an install, beyond the install itself. */
export interface InstallSteps {
  /**
   * Gets the app ready to quit into `update` (null when its versions are not
   * releases', as in a development build): keeps what the restart brings
   * back, shows "Updating J3 Bots…" where the operator may be looking or
   * asked for it, then stops the server this computer runs, whose runtime the
   * update may replace. Answers whether it showed it.
   */
  readonly beforeInstall: (install: {
    readonly update: InstalledUpdate | null;
    readonly asked: boolean;
  }) => Effect.Effect<boolean>;
  /** Undoes `beforeInstall` when the install failed and the app stays: the server starts again. */
  readonly installFailed: Effect.Effect<void>;
  /**
   * Whether a restart would cut something short: work of the bots of the
   * server this computer runs, true when it cannot say and false when it runs
   * none, or a page of the browser with work not saved.
   */
  readonly workRunning: Effect.Effect<boolean>;
  /** Whether the operator is in the middle of something the app does for them, such as a recording. */
  readonly busy: () => boolean;
  /** Whether the app may restart, as the operator asked: a page with work not saved is theirs to keep. */
  readonly mayRestart: Effect.Effect<boolean>;
  /** The restart its pages agreed to is off: each is asked again the next time. */
  readonly stays: Effect.Effect<void>;
}

/**
 * Serves the update's status to `window`'s page and keeps it current, for as
 * long as the scope lasts, and restarts the app when the page asks. `fromApp`
 * says whether an IPC message comes from the app's own top frame; nothing
 * else is heard.
 */
export const serve = Effect.fn("desktop.updates")(function* (
  window: BrowserWindow,
  fromApp: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean,
  steps: InstallSteps,
) {
  const context = yield* Effect.context<never>();
  const runPromise = Effect.runPromiseWith(context);
  const runFork = Effect.runForkWith(context);
  const nowMs = () => Effect.runSyncWith(context)(Clock.currentTimeMillis);
  const settings = yield* DesktopSettings;
  const { updateChannel, automaticUpdates } = yield* settings.get;
  const { check, lookAway } = yield* Effect.acquireRelease(
    Effect.sync(() => {
      let state: Updates = initial(updateMode(), updateChannel, automaticUpdates);
      autoUpdater.allowDowngrade = false;
      // Where the build installs, downloaded in the background once its feed
      // is shown to be the release's own, and installed only once it matched
      // the release's signed checksums: electron-updater's own install on
      // quit would take any download it completed, so the app installs as it
      // quits itself (`install-on-quit`).
      autoUpdater.autoDownload = false;
      autoUpdater.autoInstallOnAppQuit = false;
      // The AppImage an update was installed to, when not the one the app runs from.
      let installedTo: string | null = null;

      // The file electron-updater downloaded last, which a verdict is about.
      let downloadedFile: string | null = null;

      // When the version on its way was found, downloaded and verified, in ms
      // since the epoch, for how long each took (`app.updated`).
      let availableAt: number | null = null;
      let downloadedAt: number | null = null;
      let verifiedAt: number | null = null;

      // Whether the screen is locked, as the system last said.
      let locked = false;
      /**
       * Whether the operator is away from the app: the screen locked, none
       * of its windows in sight, or the system idle with none of them
       * focused. Never while the app does something for them, as recording.
       */
      const away = (): boolean => {
        if (steps.busy()) return false;
        if (locked) return true;
        const windows = BrowserWindow.getAllWindows().filter((each) => !each.isDestroyed());
        if (!windows.some((each) => each.isVisible() && !each.isMinimized())) return true;
        return (
          powerMonitor.getSystemIdleTime() >= IDLE_AWAY_SECONDS &&
          !windows.some((each) => each.isFocused())
        );
      };

      // A check that failed to reach the release: how many retries it has had, and the next.
      let retries = 0;
      let retry: Fiber.Fiber<void> | null = null;
      const cancelRetry = () => {
        if (retry !== null) retry.interruptUnsafe();
        retry = null;
      };
      /** Tries a check that just failed again soon, and counts afresh once one reached the release. */
      const watchFailedCheck = (previous: Updates) => {
        const failed = checkFailed(state);
        if (failed && !checkFailed(previous)) {
          const wait = RETRY_AFTER[retries];
          retries += 1;
          cancelRetry();
          if (wait !== undefined) {
            retry = runFork(
              Effect.sleep(wait).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    retry = null;
                    check();
                  }),
                ),
              ),
            );
          }
        } else if (!failed && state.phase._tag !== "checking") {
          retries = 0;
        }
      };

      const status = () =>
        encodeStatus({
          current: app.getVersion(),
          channel: state.channel,
          phase: state.phase,
          automatic: state.installs ? state.automatic : null,
        });
      const dispatch = (event: UpdateEvent) => {
        const taken = step(state, event);
        const changed =
          taken.next.phase !== state.phase ||
          taken.next.channel !== state.channel ||
          taken.next.automatic !== state.automatic;
        const previous = state;
        state = taken.next;
        watchFailedCheck(previous);
        if (changed && !window.isDestroyed()) {
          window.webContents.send(IPC_CHANNELS.updateChanged, status());
        }
        if (taken.action !== null) act(taken.action);
      };
      const act = (action: Action) => {
        switch (action._tag) {
          case "install":
            return action.reason === "away"
              ? install("away")
              : ifMayRestart(() =>
                  state.saving ? dispatch({ _tag: "restart-held" }) : install("asked"),
                );
          case "check-work":
            return checkWork();
          case "install-on-quit":
            return installOnQuit();
          case "verify":
            return verify(action.version);
          case "follow-channel":
            return check();
          case "relaunch":
            return ifMayRestart(() => restartApp({ asked: true }));
          case "stay":
            return void runFork(steps.stays);
        }
      };
      let asks = 0;
      /**
       * Restarts, as the operator asked, unless they stay on a page with work
       * not saved. Asked again meanwhile, the last ask alone is answered: the
       * pages answer no to the one it took the place of.
       */
      const ifMayRestart = (restart: () => void) => {
        const ask = ++asks;
        void runPromise(steps.mayRestart).then((may) => {
          if (ask !== asks) return;
          if (may) restart();
          else dispatch({ _tag: "restart-declined" });
        });
      };
      /**
       * Checks the downloaded file against the signed checksums of the
       * release it belongs to. Anything short of a match, including checksums
       * that cannot be read, refuses it: the restart is never offered.
       */
      const verify = (version: string) => {
        const file = downloadedFile;
        const verdict =
          file === null
            ? Effect.succeed(false)
            : verifyDownload({ file, version }, downloadCheck).pipe(
                Effect.as(true),
                Effect.catch((refusal) =>
                  Effect.logWarning("The app's update did not match its release", refusal).pipe(
                    Effect.as(false),
                  ),
                ),
              );
        // A check that broke rather than refused refuses as well.
        void runPromise(verdict).then(
          (matched) => {
            verifiedAt = matched ? nowMs() : null;
            dispatch({ _tag: "verified", version, matched });
          },
          () => dispatch({ _tag: "verified", version, matched: false }),
        );
      };
      /** Asks whether a restart by itself would cut something short, right before it. */
      const checkWork = () => {
        void runPromise(steps.workRunning).then(
          (running) => dispatch({ _tag: "work-checked", running }),
          () => dispatch({ _tag: "work-checked", running: true }),
        );
      };
      /**
       * Installs and starts the new version once this one has quit: the NSIS
       * installer starts it on Windows, and `restartApp` starts an AppImage,
       * which electron-updater replaced. What the restart brings back is kept
       * and the server this computer runs is stopped first, as T3 Code's
       * desktop stops its own (read at 64fe9a6,
       * `apps/desktop/src/updates/DesktopUpdates.ts`). Where "Updating J3
       * Bots…" shows, the Windows installer shows its own progress after it
       * rather than install silently, so nothing looks frozen until the new
       * version opens (Assumed: electron-builder's one-click NSIS installer
       * shows a progress window when not silent; not run here). A failure is
       * dispatched as an `error` before `quitAndInstall` returns, and the app
       * stays, with the server started again.
       */
      const install = (reason: "asked" | "away") => {
        const update =
          state.phase._tag === "installing"
            ? Option.getOrNull(
                decodeInstalled({
                  from: app.getVersion(),
                  to: state.phase.version,
                  automatic: reason === "away",
                  downloadSeconds: secondsBetween(availableAt, downloadedAt),
                  verifySeconds: secondsBetween(downloadedAt, verifiedAt),
                }),
              )
            : null;
        void runPromise(steps.beforeInstall({ update, asked: reason === "asked" })).then(
          (shown) => {
            if (runningAppImage === null) autoUpdater.quitAndInstall(!shown, true);
            else {
              appImageRun(() => autoUpdater.quitAndInstall(true, false));
              if (state.phase._tag === "installing") {
                restartApp({ asked: reason === "asked", appImage: installedTo ?? runningAppImage });
              }
            }
            if (state.phase._tag === "failed") void runPromise(steps.installFailed);
          },
        );
      };
      /**
       * Installs silently as the app goes, without starting the new version:
       * the operator quit. The quit has already stopped the server this
       * computer runs (`quitGate.ts`). It runs within the app's `quit`
       * event, which waits for nothing, so the install is started as
       * electron-updater's own install on quit starts it: the Windows
       * installer is spawned to run once the app has exited, and an AppImage
       * is replaced at once. One that fails leaves the version running for
       * the next launch, whose check finds the download again in
       * electron-updater's cache and installs it.
       */
      const installOnQuit = () => {
        if (autoUpdater instanceof BaseUpdater) {
          const base = autoUpdater;
          appImageRun(() => base.install(true, false));
        }
      };
      const check = () => {
        if (!mayCheck(state)) return;
        cancelRetry();
        dispatch({ _tag: "check-started" });
        // The release to read, electron-updater's read of its feed file, and,
        // once that file is shown to be the release's own, the download. No
        // newer version arrives as `update-not-available`; a failure of
        // electron-updater's also arrives as an `error` event.
        void runPromise(pointAtNewest(state.channel))
          .then(async (target) => {
            if (target._tag === "none") return dispatch({ _tag: "not-available" });
            const result = await autoUpdater.checkForUpdates();
            if (result === null || !result.isUpdateAvailable) return;
            if (target._tag === "release" && !feedKeeps(target.release, result.updateInfo)) {
              throw new Error(
                `The feed file of ${target.release.version} is not that release's own.`,
              );
            }
            availableAt = nowMs();
            downloadedAt = null;
            verifiedAt = null;
            dispatch({ _tag: "available", version: result.updateInfo.version });
            if (state.installs) await autoUpdater.downloadUpdate();
          })
          .catch((cause: unknown) => {
            void runPromise(Effect.logWarning("Checking for the app's update failed", cause));
            dispatch({ _tag: "failed" });
          });
      };

      const updater = {
        "update-not-available": () => dispatch({ _tag: "not-available" }),
        "download-progress": (info: { readonly percent: number }) =>
          dispatch({ _tag: "progress", percent: info.percent }),
        "update-downloaded": (info: UpdateDownloadedEvent) => {
          downloadedFile = info.downloadedFile;
          downloadedAt = nowMs();
          dispatch({ _tag: "downloaded", version: info.version });
        },
        "update-cancelled": () => dispatch({ _tag: "failed" }),
        error: () => dispatch({ _tag: "failed" }),
        "appimage-filename-updated": (path: string) => {
          installedTo = path;
        },
      } as const;
      // A quit that ends the app as asked, not one cut short by an error.
      const quit = (_event: unknown, exitCode: number) => {
        if (exitCode === 0) dispatch({ _tag: "quitting" });
      };
      app.on("quit", quit);
      autoUpdater.on("update-not-available", updater["update-not-available"]);
      autoUpdater.on("download-progress", updater["download-progress"]);
      autoUpdater.on("update-downloaded", updater["update-downloaded"]);
      autoUpdater.on("update-cancelled", updater["update-cancelled"]);
      autoUpdater.on("error", updater.error);
      autoUpdater.on("appimage-filename-updated", updater["appimage-filename-updated"]);

      ipcMain.handle(IPC_CHANNELS.update, (event) => (fromApp(event) ? status() : null));
      ipcMain.on(IPC_CHANNELS.checkForUpdates, (event) => {
        if (fromApp(event)) check();
      });
      ipcMain.on(IPC_CHANNELS.restartToUpdate, (event) => {
        if (fromApp(event)) dispatch({ _tag: "restart-requested" });
      });
      ipcMain.on(IPC_CHANNELS.cancelRestartToUpdate, (event) => {
        if (fromApp(event)) dispatch({ _tag: "restart-cancelled" });
      });
      // A restart the page asks for, as after a keyring is unlocked, is into
      // the version that waits to install as the app quits, if one does.
      ipcMain.on(IPC_CHANNELS.relaunch, (event) => {
        if (fromApp(event)) dispatch({ _tag: "relaunch-requested" });
      });
      /**
       * Follows the operator's channel at once, unless a version is on its
       * way, then keeps it. Choosing and following happen together, so no
       * check can start on the old channel in between. What is saved is the
       * channel that holds when the save runs, so saves that overlap end on
       * the last choice. A save that fails leaves the choice for this run
       * only; the answer says which channel holds.
       */
      const choose = Effect.fn("desktop.chooseUpdateChannel")(function* (channel: UpdateChannel) {
        if (channel === state.channel || !mayChooseChannel(state)) return status();
        dispatch({ _tag: "channel-chosen", channel });
        const saved = yield* settings
          .update((current) => ({ ...current, updateChannel: state.channel }))
          .pipe(Effect.result);
        if (saved._tag === "Failure") {
          yield* Effect.logWarning("Saving the app's update channel failed", saved.failure);
        }
        return status();
      });
      ipcMain.handle(IPC_CHANNELS.setUpdateChannel, (event, request: unknown) => {
        const decoded = decodeChannel(request);
        if (!fromApp(event)) return null;
        return Option.isSome(decoded) ? runPromise(choose(decoded.value.channel)) : status();
      });
      /**
       * Turns installing by itself on or off at once, and keeps the choice.
       * A save that fails leaves it for this run only; the answer says which
       * holds.
       */
      const chooseAutomatic = Effect.fn("desktop.chooseAutomaticUpdates")(function* (on: boolean) {
        dispatch({ _tag: "automatic-chosen", on });
        const saved = yield* settings
          .update((current) => ({ ...current, automaticUpdates: state.automatic }))
          .pipe(Effect.result);
        if (saved._tag === "Failure") {
          yield* Effect.logWarning(
            "Saving whether the app updates by itself failed",
            saved.failure,
          );
        }
        return status();
      });
      ipcMain.handle(IPC_CHANNELS.setAutomaticUpdates, (event, request: unknown) => {
        const decoded = decodeAutomatic(request);
        if (!fromApp(event)) return null;
        return Option.isSome(decoded) ? runPromise(chooseAutomatic(decoded.value.on)) : status();
      });
      // Each of the app's pages reports its own saves, the main window's and
      // quick access's: a save is under way while any of them has one. A page
      // that loads again, or that went with its renderer or its window, has none.
      const pagesSaving = new Set<WebContents>();
      const pagesWatched = new Map<WebContents, () => void>();
      const savesChanged = () => dispatch({ _tag: "saving", saving: pagesSaving.size > 0 });
      ipcMain.on(IPC_CHANNELS.saving, (event, report: unknown) => {
        const decoded = decodeSaving(report);
        if (!fromApp(event) || Option.isNone(decoded)) return;
        const page = event.sender;
        if (!pagesWatched.has(page)) {
          const pageGone = () => {
            pagesSaving.delete(page);
            savesChanged();
          };
          pagesWatched.set(page, pageGone);
          page.on("did-navigate", pageGone);
          page.on("render-process-gone", pageGone);
          page.once("destroyed", () => {
            pagesWatched.delete(page);
            pageGone();
          });
        }
        if (decoded.value.saving) pagesSaving.add(page);
        else pagesSaving.delete(page);
        savesChanged();
      });
      // The page says whether its server is current: the app follows it, never goes first.
      ipcMain.on(IPC_CHANNELS.serverCurrent, (event, report: unknown) => {
        const decoded = decodeServerCurrent(report);
        if (!fromApp(event) || Option.isNone(decoded) || event.sender !== window.webContents) {
          return;
        }
        dispatch({ _tag: "server-current", current: decoded.value.current });
      });
      // The network may be back after sleep: a check that could not reach the release tries again.
      const resumed = () => {
        if (checkFailed(state)) check();
      };
      powerMonitor.on("resume", resumed);
      const lookAway = () => dispatch({ _tag: "presence", away: away() });
      const lockScreen = () => {
        locked = true;
        lookAway();
      };
      const unlockScreen = () => {
        locked = false;
        lookAway();
      };
      powerMonitor.on("lock-screen", lockScreen);
      powerMonitor.on("unlock-screen", unlockScreen);

      return {
        updater,
        quit,
        pagesWatched,
        resumed,
        lockScreen,
        unlockScreen,
        lookAway,
        check,
        cancelRetry,
      };
    }),
    ({ updater, quit, pagesWatched, resumed, lockScreen, unlockScreen, cancelRetry }) =>
      Effect.sync(() => {
        cancelRetry();
        powerMonitor.off("resume", resumed);
        powerMonitor.off("lock-screen", lockScreen);
        powerMonitor.off("unlock-screen", unlockScreen);
        app.off("quit", quit);
        autoUpdater.off("update-not-available", updater["update-not-available"]);
        autoUpdater.off("download-progress", updater["download-progress"]);
        autoUpdater.off("update-downloaded", updater["update-downloaded"]);
        autoUpdater.off("update-cancelled", updater["update-cancelled"]);
        autoUpdater.off("error", updater.error);
        autoUpdater.off("appimage-filename-updated", updater["appimage-filename-updated"]);
        ipcMain.removeHandler(IPC_CHANNELS.update);
        ipcMain.removeAllListeners(IPC_CHANNELS.checkForUpdates);
        ipcMain.removeAllListeners(IPC_CHANNELS.restartToUpdate);
        ipcMain.removeAllListeners(IPC_CHANNELS.cancelRestartToUpdate);
        ipcMain.removeAllListeners(IPC_CHANNELS.relaunch);
        ipcMain.removeHandler(IPC_CHANNELS.setUpdateChannel);
        ipcMain.removeHandler(IPC_CHANNELS.setAutomaticUpdates);
        ipcMain.removeAllListeners(IPC_CHANNELS.saving);
        ipcMain.removeAllListeners(IPC_CHANNELS.serverCurrent);
        for (const [page, pageGone] of pagesWatched) {
          if (page.isDestroyed()) continue;
          page.off("did-navigate", pageGone);
          page.off("render-process-gone", pageGone);
        }
      }),
  );
  // At launch, then every six hours, for as long as the app runs.
  yield* Effect.forkScoped(Effect.sync(check).pipe(Effect.repeat(Schedule.spaced(CHECK_EVERY))));
  // Whether the operator is away, which a version that waits restarts into by itself.
  yield* Effect.forkScoped(
    Effect.sync(lookAway).pipe(Effect.repeat(Schedule.spaced(LOOK_AWAY_EVERY))),
  );
});
