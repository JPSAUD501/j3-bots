// SPDX-License-Identifier: AGPL-3.0-or-later
import { IPC_CHANNELS } from "@j3-bots/desktop-bridge";
import {
  type DefaultBrowserState,
  DefaultBrowserState as DefaultBrowserStateSchema,
  OpenLinksRequest,
} from "@j3-bots/desktop-bridge/browserImport";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { app, ipcMain, type IpcMainInvokeEvent, shell } from "electron";
import {
  isDefaultOnLinux,
  type LinuxBrowserEntry,
  makeDefaultOnLinux,
} from "./defaultBrowserLinux.ts";
import { renderBrowserEntry, WEB_SCHEMES } from "./desktopEntry.ts";
import { appOrigin, schemeOf } from "./identity.ts";
import { BROWSER_SWITCH } from "./browserLaunch.ts";
import { launchCommand, runningAppImage, windowsCommandLine } from "./restart.ts";
import { DesktopSettings } from "./settings.ts";

// The app as the system's web browser, which the person makes it from
// Settings → Browser, and whether links in conversations open in its
// browser (`openLinks`). The system keeps the default; the app only asks:
//
// - Linux: the app's desktop entry for web links is named the handler of
//   `http` and `https` (`defaultBrowserLinux.ts`). A deb's is the package's
//   own, `j3-bots.desktop`, named after the executable (electron-builder.yml);
//   an AppImage and a development build write one of their own.
// - macOS: Electron asks Launch Services for both schemes, which the app's
//   Info.plist declares (electron-builder.yml), and macOS asks the person to
//   confirm (Assumed: not run on a Mac here).
// - Windows: the app lists itself among the system's web browsers, for the
//   user alone, and opens Settings → Default apps at its entry, where the
//   person picks it; Windows lets no app make itself the default (Assumed:
//   not run on Windows here). The installer removes the listing.

const IDENTITY = schemeOf(appOrigin(app.isPackaged));
const NAME = app.isPackaged ? "J3 Bots" : "J3 Bots Development";
/** The deb's own desktop entry, named after the executable (electron-builder.yml). */
const PACKAGE_ENTRY = "j3-bots.desktop";

const decodeOpenLinks = Schema.decodeUnknownOption(OpenLinksRequest);
const encodeState = Schema.encodeSync(DefaultBrowserStateSchema);

/** The entry that opens web links in this build, on Linux. */
const linuxEntry = Effect.fn("DefaultBrowser.linuxEntry")(function* () {
  const path = yield* Path.Path;
  const dataHome = yield* Config.option(Config.NonEmptyString("XDG_DATA_HOME")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const applications = path.join(
    Option.getOrElse(dataHome, () => path.join(app.getPath("home"), ".local", "share")),
    "applications",
  );
  const packaged = app.isPackaged && runningAppImage === null;
  return {
    applications,
    name: packaged ? PACKAGE_ENTRY : `${IDENTITY}-browser.desktop`,
    text: packaged
      ? null
      : renderBrowserEntry({ name: NAME, command: [...launchCommand(), BROWSER_SWITCH] }),
  } satisfies LinuxBrowserEntry;
});

// ---------------------------------------------------------------------------
// Windows: the app among the user's web browsers (RegisteredApplications)

/** The class web links open with, and the app's key among the system's browsers. */
const WINDOWS_CLASS = app.isPackaged ? "J3BotsURL" : "J3BotsDevURL";
const WINDOWS_CLIENT = `Software\\Clients\\StartMenuInternet\\${app.isPackaged ? "J3Bots" : "J3BotsDev"}`;

/**
 * Runs Windows' own `reg.exe` to its end, from the system's folder rather
 * than wherever the path finds one; whether it succeeded, and what it printed.
 */
const reg = Effect.fn("DefaultBrowser.reg")(
  function* (args: ReadonlyArray<string>) {
    const path = yield* Path.Path;
    const systemRoot = yield* Config.option(Config.NonEmptyString("SystemRoot")).pipe(
      Effect.orElseSucceed(() => Option.none<string>()),
    );
    const program = path.join(
      Option.getOrElse(systemRoot, () => "C:\\Windows"),
      "System32",
      "reg.exe",
    );
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(program, [...args], {
        stdin: "ignore",
        stderr: "ignore",
        windowsHide: true,
      }),
    );
    const [printed, code] = yield* Effect.all(
      [handle.stdout.pipe(Stream.decodeText, Stream.mkString), handle.exitCode],
      { concurrency: 2 },
    );
    return { ok: Number(code) === 0, printed };
  },
  Effect.scoped,
  Effect.timeoutOption("5 seconds"),
  Effect.map(Option.getOrElse(() => ({ ok: false, printed: "" }))),
  Effect.orElseSucceed(() => ({ ok: false, printed: "" })),
);

/** `reg add` of one value: `name` null for the key's default value. */
const regValue = (key: string, name: string | null, value: string) =>
  reg([
    "add",
    `HKCU\\${key}`,
    ...(name === null ? ["/ve"] : ["/v", name]),
    "/t",
    "REG_SZ",
    "/d",
    value,
    "/f",
  ]);

const registerOnWindows = Effect.fn("DefaultBrowser.registerOnWindows")(function* () {
  const command = windowsCommandLine(launchCommand());
  const classKey = `Software\\Classes\\${WINDOWS_CLASS}`;
  const values: ReadonlyArray<readonly [string, string | null, string]> = [
    [classKey, null, `${NAME} web page`],
    [classKey, "URL Protocol", ""],
    [`${classKey}\\shell\\open\\command`, null, `${command} "%1"`],
    [WINDOWS_CLIENT, null, NAME],
    [`${WINDOWS_CLIENT}\\Capabilities`, "ApplicationName", NAME],
    [
      `${WINDOWS_CLIENT}\\Capabilities`,
      "ApplicationDescription",
      "Persistent AI teammates on your own machine",
    ],
    ...WEB_SCHEMES.map(
      (scheme) =>
        [`${WINDOWS_CLIENT}\\Capabilities\\URLAssociations`, scheme, WINDOWS_CLASS] as const,
    ),
    // Started as the system's browser without a link, the app opens J3 Browser.
    [
      `${WINDOWS_CLIENT}\\shell\\open\\command`,
      null,
      windowsCommandLine([...launchCommand(), BROWSER_SWITCH]),
    ],
    ["Software\\RegisteredApplications", NAME, `${WINDOWS_CLIENT}\\Capabilities`],
  ];
  for (const [key, name, value] of values) {
    if (!(yield* regValue(key, name, value)).ok) return false;
  }
  return true;
});

const isDefaultOnWindows = Effect.fn("DefaultBrowser.isDefaultOnWindows")(function* () {
  for (const scheme of WEB_SCHEMES) {
    const choice = yield* reg([
      "query",
      `HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\${scheme}\\UserChoice`,
      "/v",
      "ProgId",
    ]);
    if (!choice.ok) return "no" as const;
    if (!new RegExp(`\\s${WINDOWS_CLASS}\\s*$`, "m").test(choice.printed)) return "no" as const;
  }
  return "yes" as const;
});

// ---------------------------------------------------------------------------

const isDefault = Effect.fn("DefaultBrowser.isDefault")(function* () {
  if (process.platform === "linux") return yield* isDefaultOnLinux(yield* linuxEntry());
  if (process.platform === "win32") return yield* isDefaultOnWindows();
  if (process.platform === "darwin") {
    return WEB_SCHEMES.every((scheme) => app.isDefaultProtocolClient(scheme)) ? "yes" : "no";
  }
  return "unknown" as const;
});

const makeDefault = Effect.fn("DefaultBrowser.makeDefault")(function* () {
  if (process.platform === "linux") {
    const made = yield* makeDefaultOnLinux(yield* linuxEntry()).pipe(
      Effect.catch((error) =>
        Effect.as(Effect.logWarning("Writing the app's web entry failed", error), false),
      ),
    );
    if (!made) yield* Effect.logWarning("Making the app the system's web browser failed");
    return;
  }
  if (process.platform === "win32") {
    if (!(yield* registerOnWindows())) {
      return yield* Effect.logWarning("Listing the app among the system's web browsers failed");
    }
    yield* Effect.promise(() =>
      shell
        .openExternal(`ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(NAME)}`)
        .catch(() => undefined),
    );
    return;
  }
  for (const scheme of WEB_SCHEMES) {
    if (!app.setAsDefaultProtocolClient(scheme)) {
      yield* Effect.logWarning("Making the app the system's web browser failed", { scheme });
    }
  }
});

export const serve = Effect.fn("desktop.defaultBrowser")(function* (
  fromApp: (event: IpcMainInvokeEvent) => boolean,
) {
  const settings = yield* DesktopSettings;
  const context = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  >();
  const runPromise = Effect.runPromiseWith(context);
  const how: DefaultBrowserState["how"] = process.platform === "win32" ? "system-settings" : "here";
  const state = Effect.gen(function* () {
    const { openLinks } = yield* settings.get;
    return encodeState({ isDefault: yield* isDefault(), how, openLinks });
  });
  const setOpenLinks = (request: unknown) =>
    Option.match(decodeOpenLinks(request), {
      onNone: () => state,
      onSome: ({ on }) =>
        settings
          .update((current) => ({ ...current, openLinks: on }))
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("Saving where conversations' links open failed", error),
            ),
            Effect.andThen(state),
          ),
    });
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      ipcMain.handle(IPC_CHANNELS.defaultBrowser, (event) =>
        fromApp(event) ? runPromise(state) : null,
      );
      ipcMain.handle(IPC_CHANNELS.makeDefaultBrowser, (event) =>
        fromApp(event) ? runPromise(Effect.andThen(makeDefault(), state)) : null,
      );
      ipcMain.handle(IPC_CHANNELS.setOpenLinks, (event, request: unknown) =>
        fromApp(event) ? runPromise(setOpenLinks(request)) : null,
      );
    }),
    () =>
      Effect.sync(() => {
        ipcMain.removeHandler(IPC_CHANNELS.defaultBrowser);
        ipcMain.removeHandler(IPC_CHANNELS.makeDefaultBrowser);
        ipcMain.removeHandler(IPC_CHANNELS.setOpenLinks);
      }),
  );
});
