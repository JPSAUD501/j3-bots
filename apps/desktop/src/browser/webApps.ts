// SPDX-License-Identifier: AGPL-3.0-or-later
import { drawIconScript, ICON_TIMEOUT_MS, MAX_ICON_FILE_BYTES } from "@j3-bots/browser";
import { BROWSER_ICON_SIZE, type BrowserTabRef, BrowserTabIcon } from "@j3-bots/contracts";
import {
  type BrowserAppId,
  DesktopWebApp,
  type DesktopTabWebApp,
  MAX_APPS,
} from "@j3-bots/desktop-bridge";
import { NoSuchElementError } from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { app, shell, type WebContents } from "electron";
import { isBrowserSwitch, BROWSER_APP_SWITCH } from "../browserSwitch.ts";
import { refreshDesktopEntries, userApplications } from "../defaultBrowserLinux.ts";
import { renderInstalledAppEntry } from "../desktopEntry.ts";
import { APP_ID, appOrigin, schemeOf } from "../identity.ts";
import { launchCommand } from "../restart.ts";
import { WindowState } from "../settings.ts";
import { inIconWorld } from "./icons.ts";
import { makeKept } from "./kept.ts";
import { fetchThroughPage } from "./pageFetch.ts";
import { type FoundApp, icoOf, inScope, installableOf, isPng } from "./webAppManifest.ts";

// The sites the person installed as apps (decision 0175), kept on this
// device: in `browser-apps.json`, with each app's icon in a folder of its own
// under `browser-apps`. Each gets a shortcut of its own in the system, which
// starts the app's window (`--browser-app=<id>`):
//
// - Linux: a desktop entry in the user's applications folder, with the
//   app's icon (**Verified** by `browserApps.test.ts`: written on
//   install, removed on uninstall).
// - Windows: a Start menu shortcut with an AppUserModelID of its own, which
//   the app's window carries too, so its taskbar button is apart from J3
//   Browser's and pins as the app (**Assumed**: not run on Windows here).
// - macOS: none. A shortcut there is an app bundle of its own, an app shim,
//   which Chrome builds and signs; Electron has nothing for it. The app is
//   on the Apps page and in the Dock's menu while J3 Bots runs.
//
// Its icon is fetched as the tab's page would fetch it, through the page
// (`fetchThroughPage`), and drawn there, in the icons' isolated world, at the
// two sizes kept: the browser's own and the system's. No file the site
// serves is decoded in the app's process; the PNG the page drew is only
// checked to start as one before it is written.

/** The side of the icon the system shows for an app, in pixels. */
const SYSTEM_ICON_SIDE = 256;

/** The longest PNG `data:` address the system's icon may come as. */
const MAX_SYSTEM_ICON_LENGTH = 1_500_000;

const SystemIcon = Schema.String.check(
  Schema.isStartingWith("data:image/png;base64,"),
  Schema.isMaxLength(MAX_SYSTEM_ICON_LENGTH),
);
const decodeSystemIcon = Schema.decodeUnknownOption(SystemIcon);
const decodeIcon = Schema.decodeUnknownOption(BrowserTabIcon);

/** An installed app as it is kept: as the windows show it, with its shortcut and its window's place. */
const KeptApp = Schema.Struct({
  ...DesktopWebApp.fields,
  /** Its icon at the system's size was kept, beside the list: its window and its shortcut show it. */
  systemIcon: Schema.Boolean,
  /** The system's shortcut to it, which goes as it is uninstalled; `null` where none was made. */
  shortcut: Schema.NullOr(Schema.String),
  /** Where its window was as it last closed. */
  place: Schema.NullOr(WindowState),
});
type KeptApp = typeof KeptApp.Type;
const KeptApps = Schema.Struct({ apps: Schema.Array(KeptApp).check(Schema.isMaxLength(MAX_APPS)) });

/** The name of the system's shortcut file on Windows: what a file name cannot hold, left out. */
const shortcutName = (name: string, id: BrowserAppId) => {
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").trim();
  return `${clean === "" ? id : clean}.lnk`;
};

export interface WebApps {
  /** The installed apps, the one installed first first. */
  readonly list: () => ReadonlyArray<DesktopWebApp>;
  readonly get: (id: BrowserAppId) => KeptApp | undefined;
  /** Reads the app the page `ref` shows can be installed as, now that it has loaded. */
  readonly check: (ref: BrowserTabRef, contents: WebContents) => void;
  /** The page `ref` showed is gone: what was read of it goes with it. */
  readonly forget: (ref: BrowserTabRef) => void;
  /** What the page of the shared tab `ref`, at `url`, is as an app. */
  readonly of: (ref: BrowserTabRef, url: string) => DesktopTabWebApp | null;
  /**
   * Installs the app the page of `ref` can be installed as, named `name`;
   * installed again, it is the same app, renamed. Answers it, or `null` when
   * the page is no app's.
   */
  readonly install: (
    ref: BrowserTabRef,
    contents: WebContents,
    name: string,
  ) => Effect.Effect<KeptApp | null>;
  /** Uninstalls the app: its shortcut and its icons go with it. */
  readonly uninstall: (id: BrowserAppId) => Effect.Effect<void>;
  /** Keeps where the app's window was as it closed. */
  readonly placed: (id: BrowserAppId, place: WindowState) => void;
  /** The app's icon file for its window: a PNG, or on Windows an ICO; `null` for an app with none. */
  readonly windowIcon: (id: BrowserAppId) => string | null;
  /** The AppUserModelID the app's window carries on Windows, which its shortcut does. */
  readonly modelId: (id: BrowserAppId) => string;
  /** The command that opens the app's window, as its shortcut starts it. */
  readonly launch: (id: BrowserAppId) => ReadonlyArray<string>;
}

/** The installed apps, kept under `userData`; `changed` hears each change of what the windows show. */
export const makeWebApps = (options: {
  readonly userData: string;
  readonly changed: () => void;
}): Effect.Effect<
  WebApps,
  never,
  Scope.Scope | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const context = yield* Effect.context<
      FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
    >();
    const runFork = Effect.runForkWith(context);
    const kept = yield* makeKept(path.join(options.userData, "browser-apps.json"), KeptApps, {
      apps: [],
    });
    const folder = (id: BrowserAppId) => path.join(options.userData, "browser-apps", id);
    const pngOf = (id: BrowserAppId) => path.join(folder(id), "icon.png");
    const icoOfApp = (id: BrowserAppId) => path.join(folder(id), "icon.ico");
    /** What each shared tab's page can be installed as, once it has loaded. */
    const found = new Map<BrowserTabRef, FoundApp>();
    const checks = yield* FiberMap.make<BrowserTabRef>();

    const get = (id: BrowserAppId) => kept.get().apps.find((each) => each.id === id);
    const keep = (next: ReadonlyArray<KeptApp>) => {
      kept.set({ apps: next });
      options.changed();
    };
    const launch = (id: BrowserAppId) => [
      ...launchCommand().filter((word) => !isBrowserSwitch(word)),
      `${BROWSER_APP_SWITCH}=${id}`,
    ];
    const modelId = (id: BrowserAppId) => `${APP_ID}.app.${id}`;

    /** The first of the page's icons it fetches, as it would fetch it. */
    const iconFile = Effect.fn("WebApps.iconFile")(function* (
      contents: WebContents,
      icons: ReadonlyArray<string>,
    ) {
      for (const url of icons.slice(0, 3)) {
        const fetched = yield* fetchThroughPage(
          contents,
          url,
          MAX_ICON_FILE_BYTES,
          ICON_TIMEOUT_MS,
        );
        if (Option.isSome(fetched) && fetched.value.status < 300 && fetched.value.bytes.length > 0)
          return { type: fetched.value.type, bytes: fetched.value.bytes };
      }
      return null;
    });

    /** The system's shortcut to `entry`, made or made again; its file, or `null` where none is made. */
    const writeShortcut = Effect.fn("WebApps.writeShortcut")(function* (entry: KeptApp) {
      if (process.platform === "linux") {
        const applications = yield* userApplications;
        const file = path.join(
          applications,
          `${schemeOf(appOrigin(app.isPackaged))}-app-${entry.id}.desktop`,
        );
        yield* fs.makeDirectory(applications, { recursive: true });
        yield* fs.writeFileString(
          file,
          renderInstalledAppEntry({
            name: entry.name,
            command: launch(entry.id),
            // An app with no icon shows the system's own for an application.
            icon: entry.systemIcon ? pngOf(entry.id) : "applications-internet",
          }),
        );
        yield* refreshDesktopEntries(applications);
        return file;
      }
      if (process.platform === "win32") {
        const programs = path.join(
          app.getPath("appData"),
          "Microsoft",
          "Windows",
          "Start Menu",
          "Programs",
        );
        // Another app's shortcut of the same name stays its own.
        const taken = kept
          .get()
          .apps.some(
            (other) =>
              other.id !== entry.id &&
              other.shortcut === path.join(programs, shortcutName(entry.name, entry.id)),
          );
        const file = path.join(
          programs,
          taken
            ? shortcutName(`${entry.name} ${entry.id.slice(0, 6)}`, entry.id)
            : shortcutName(entry.name, entry.id),
        );
        const [target = process.execPath, ...args] = launch(entry.id);
        const made = shell.writeShortcutLink(file, "create", {
          target,
          args: args.map((word) => `"${word.replaceAll('"', '\\"')}"`).join(" "),
          description: entry.name,
          appUserModelId: modelId(entry.id),
          ...(entry.systemIcon ? { icon: icoOfApp(entry.id), iconIndex: 0 } : {}),
        });
        return made ? file : null;
      }
      return null;
    });

    const removeShortcut = Effect.fn("WebApps.removeShortcut")(function* (entry: KeptApp) {
      if (entry.shortcut === null) return;
      yield* fs.remove(entry.shortcut, { force: true });
      if (process.platform === "linux") yield* refreshDesktopEntries(path.dirname(entry.shortcut));
    });

    /** Draws the page's icon file in its renderer at `side`, as `decode` reads it. */
    const drawn = <A>(
      contents: WebContents,
      file: { readonly type: string; readonly bytes: Uint8Array },
      side: number,
      decode: (drawn: unknown) => Option.Option<A>,
    ) =>
      Effect.map(inIconWorld(contents, drawIconScript(file, side)), (out) =>
        Option.getOrNull(decode(out)),
      );

    return {
      list: () =>
        kept
          .get()
          .apps.map(
            ({ shortcut: _shortcut, place: _place, systemIcon: _systemIcon, ...shown }) => shown,
          ),
      get,
      check: (ref, contents) =>
        runFork(
          FiberMap.run(
            checks,
            ref,
            Effect.gen(function* () {
              const pageUrl = contents.getURL();
              // A page with no debugger, or one gone meanwhile, has no app to read.
              const answer = yield* Effect.tryPromise({
                try: (): Promise<unknown> =>
                  contents.debugger.sendCommand("Page.getAppManifest", {}),
                catch: () => new NoSuchElementError(),
              }).pipe(Effect.timeout("5 seconds"), Effect.option);
              if (contents.isDestroyed() || contents.getURL() !== pageUrl) return;
              const app = Option.match(answer, {
                onNone: () => null,
                onSome: (read) => installableOf(pageUrl, read),
              });
              const was = found.get(ref) ?? null;
              if (app === null) found.delete(ref);
              else found.set(ref, app);
              if (was?.id !== app?.id || was?.name !== app?.name) options.changed();
            }),
          ).pipe(Effect.asVoid),
        ),
      forget: (ref) => {
        runFork(FiberMap.remove(checks, ref));
        if (found.delete(ref)) options.changed();
      },
      of: (ref, url) => {
        const page = found.get(ref);
        const apps = kept.get().apps;
        if (page !== undefined && apps.some((each) => each.id === page.id))
          return { _tag: "installed", app: page.id };
        const holding = apps.find((each) => inScope(url, each.scope));
        if (holding !== undefined) return { _tag: "installed", app: holding.id };
        return page === undefined ? null : { _tag: "installable", name: page.name };
      },
      install: Effect.fn("WebApps.install")(
        function* (ref, contents, name) {
          const page = found.get(ref);
          if (page === undefined) return null;
          const file = yield* iconFile(contents, page.icons);
          const icon =
            file === null ? null : yield* drawn(contents, file, BROWSER_ICON_SIZE, decodeIcon);
          const big =
            file === null ? null : yield* drawn(contents, file, SYSTEM_ICON_SIDE, decodeSystemIcon);
          const png = big === null ? null : Buffer.from(big.slice(big.indexOf(",") + 1), "base64");
          const hasIcon = png !== null && isPng(png);
          yield* fs.makeDirectory(folder(page.id), { recursive: true });
          if (hasIcon) {
            yield* fs.writeFile(pngOf(page.id), png);
            if (process.platform === "win32")
              yield* fs.writeFile(icoOfApp(page.id), icoOf(png, SYSTEM_ICON_SIDE));
          }
          const before = get(page.id);
          const entry: KeptApp = {
            id: page.id,
            name,
            start: page.start,
            scope: page.scope,
            color: page.color,
            icon,
            systemIcon: hasIcon,
            shortcut: null,
            place: before?.place ?? null,
          };
          // Renamed, its shortcut is made again under its new name.
          if (before !== undefined) yield* removeShortcut(before);
          const shortcut = yield* writeShortcut(entry).pipe(
            Effect.catch((error) =>
              Effect.as(Effect.logWarning("Making an app's shortcut failed", error), null),
            ),
          );
          const made = { ...entry, shortcut };
          const others = kept.get().apps.filter((each) => each.id !== page.id);
          keep([...others.slice(Math.max(0, others.length - (MAX_APPS - 1))), made]);
          return made;
        },
        Effect.orElseSucceed(() => null),
        Effect.provide(context),
      ),
      uninstall: Effect.fn("WebApps.uninstall")(function* (id) {
        const entry = get(id);
        if (entry === undefined) return;
        keep(kept.get().apps.filter((each) => each.id !== id));
        yield* removeShortcut(entry).pipe(
          Effect.catch((error) => Effect.logWarning("Removing an app's shortcut failed", error)),
        );
        yield* fs.remove(folder(id), { recursive: true, force: true }).pipe(Effect.ignore);
      }, Effect.provide(context)),
      placed: (id, place) => {
        const apps = kept.get().apps;
        if (!apps.some((each) => each.id === id)) return;
        kept.set({ apps: apps.map((each) => (each.id === id ? { ...each, place } : each)) });
      },
      windowIcon: (id) => {
        if (get(id)?.systemIcon !== true) return null;
        return process.platform === "win32" ? icoOfApp(id) : pngOf(id);
      },
      modelId,
      launch,
    } satisfies WebApps;
  });
