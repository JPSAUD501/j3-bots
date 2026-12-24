// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Accelerator,
  DEFAULT_SCREEN_SHORTCUT,
  DEFAULT_SHORTCUT,
  IPC_CHANNELS,
  type LocalServerState,
  type PhoneAccess,
  type ShellCommand,
  type ShortcutChange,
  ShortcutRequest,
  type ShortcutStatus,
  type Theme,
  TrayReport,
} from "@j3-bots/desktop-bridge";
import { renderTrayIcon } from "@j3-bots/design-tokens/raster";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import {
  app,
  type BrowserWindow,
  globalShortcut,
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  Menu,
  type MenuItemConstructorOptions,
  nativeImage,
  Tray,
} from "electron";
import type { Appearance } from "./appearance.ts";
import { commandSender } from "./commands.ts";
import { onWayland } from "./displayServer.ts";
import { type Language, menuLabel } from "./language.ts";
import type { Opener } from "./quickAccess.ts";
import { DesktopSettings } from "./settings.ts";
import { makeTrayState, type TrayView } from "./trayState.ts";

// The ways to the app from outside its page: the application menu, which
// names every action with its shortcut; the tray, which lists the bots and
// rooms that need the operator and opens the window; and the two global
// shortcuts, one that opens and closes quick access (`quickAccess.ts`) and
// one that puts the primary bot on the screen (`screen/serve.ts`). The page
// decides what each command does, as it does for its own keys: the app only
// hands it the command.

const decodeTray = Schema.decodeUnknownOption(TrayReport);
const decodeShortcut = Schema.decodeUnknownOption(ShortcutRequest);

const MAC = process.platform === "darwin";

/** The page's shortcuts a macOS menu would take from what is typed (`pageKey`). */
const UNBOUND_ON_MAC: ReadonlySet<string> = new Set(["/", "CommandOrControl+B"]);

/**
 * The tray's icon: the app icon's pair, both looking out with their lights in
 * the waiting color while something waits, in `theme`, the one the system
 * draws its tray in.
 */
const trayIcon = (attention: boolean, theme: Theme) => {
  const size = process.platform === "linux" ? 24 : 16;
  const image = nativeImage.createEmpty();
  for (const scaleFactor of [1, 2]) {
    image.addRepresentation({
      scaleFactor,
      buffer: Buffer.from(renderTrayIcon(attention, theme, size, scaleFactor)),
    });
  }
  return image;
};

interface Options {
  readonly window: BrowserWindow;
  readonly appearance: Appearance;
  readonly language: Language;
  /** Whether an IPC message comes from the top frame of one of the app's own pages. */
  readonly fromApp: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean;
  /** Restores, shows and focuses the window. */
  readonly bringForward: () => void;
  /** What quick access's shortcut does: opens it, or closes it. */
  readonly toggleQuickAccess: (from: Opener) => void;
  /** Hands quick access a command while the cursor is in it, and answers whether it did. */
  readonly quickAccessTakes: (command: ShellCommand) => boolean;
  /** What the screen's shortcut does: puts the primary bot on the screen, or the keys in its bar. */
  readonly summonToScreen: () => void;
  /** Opens the browser in its own window, or brings it forward, as J3 Browser does. */
  readonly openBrowserWindow: () => void;
  /** Quits the app, as the person asks. */
  readonly quit: () => void;
  /** The server this computer runs, in local mode, now and as it changes; `null` in any other. */
  readonly localServer: Stream.Stream<LocalServerState | null>;
  /** Phone access to that server, now and as it changes. */
  readonly phoneAccess: Stream.Stream<PhoneAccess>;
}

/**
 * Puts up the application menu, the tray and the global shortcuts for as long
 * as the scope lasts. The menus follow the page's language once it reports
 * it, and the system's until then; the tray lists what the page reports, and
 * nothing once the page that reported it is replaced.
 */
export const serve = Effect.fn("desktop.menus")(function* ({
  window,
  appearance,
  language,
  fromApp,
  bringForward,
  toggleQuickAccess,
  quickAccessTakes,
  summonToScreen,
  openBrowserWindow,
  quit,
  localServer,
  phoneAccess,
}: Options) {
  const settings = yield* DesktopSettings;
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
  const saved = yield* settings.get;
  const wayland = onWayland();
  // One change of shortcut at a time, so two cannot both register and leave one untracked.
  const changing = yield* Semaphore.make(1);

  const { followLocalServer, followPhoneAccess } = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const icon = new Tray(trayIcon(false, appearance.systemTheme()));

      const send = commandSender(window);
      /** What quick access does as the main window does goes to the one the cursor is in. */
      const sendToFocused = (command: ShellCommand) => {
        if (!quickAccessTakes(command)) send(command);
      };
      /** Brings the window forward with the cursor in the composer, or on the roster. */
      const show = () => {
        bringForward();
        send({ _tag: "focus" });
      };

      /** One of the app's global shortcuts, held for as long as the menus are up. */
      const holdShortcut = (kept: "shortcut" | "screenShortcut", press: () => void) => {
        const usual = kept === "shortcut" ? DEFAULT_SHORTCUT : DEFAULT_SCREEN_SHORTCUT;
        /** Whether the system took `accelerator`; a malformed one throws, which is a refusal. */
        const register = (accelerator: Accelerator) => {
          try {
            return globalShortcut.register(accelerator, press);
          } catch {
            return false;
          }
        };
        const statusOf = (accelerator: Accelerator, registered: boolean): ShortcutStatus => ({
          accelerator,
          state: registered
            ? wayland
              ? "requested"
              : "registered"
            : wayland
              ? "unavailable"
              : "taken",
        });
        const first = saved[kept] ?? usual;
        let status = statusOf(first, register(first));
        const change = (accelerator: Accelerator): Effect.Effect<ShortcutChange> =>
          Effect.gen(function* () {
            const before = status;
            const held = before.state === "registered" || before.state === "requested";
            // One that was refused is tried again when chosen again.
            if (held && accelerator === before.accelerator) {
              return { outcome: "changed", status: before };
            }
            // The new one is held before the old one goes, so a refusal keeps the old one
            // working. The app's own other shortcut is taken too: registering it again would
            // move it from there without a word.
            if (globalShortcut.isRegistered(accelerator) || !register(accelerator)) {
              return { outcome: "taken", status: before };
            }
            const written = yield* settings
              .update((current) => ({
                ...current,
                [kept]: accelerator === usual ? null : accelerator,
              }))
              .pipe(
                Effect.as(true),
                Effect.catch((error) =>
                  Effect.logWarning("Saving the shortcut failed", error).pipe(Effect.as(false)),
                ),
              );
            if (!written) {
              globalShortcut.unregister(accelerator);
              return { outcome: "not-saved", status: before };
            }
            if (before.accelerator !== accelerator) globalShortcut.unregister(before.accelerator);
            status = statusOf(accelerator, true);
            applicationMenu();
            return { outcome: "changed", status };
          });
        return { status: () => status, change };
      };
      const quickAccess = holdShortcut("shortcut", () => toggleQuickAccess("shortcut"));
      const onScreen = holdShortcut("screenShortcut", summonToScreen);
      /**
       * A global shortcut in the menu: the system holds it once it took it.
       * Anywhere else the menu holds it too, for as long as the app is in
       * front: where it was refused, and on Wayland, where the desktop may
       * refuse it without telling the app.
       */
      const globalKey = (status: ShortcutStatus): Partial<MenuItemConstructorOptions> => ({
        accelerator: status.accelerator,
        registerAccelerator: status.state !== "registered",
      });

      const applicationMenu = () => {
        const { t } = language.i18n();
        /** A shortcut the page handles: shown in the menu, its keys left to the page. */
        const pageKey = (accelerator: string): Partial<MenuItemConstructorOptions> =>
          // On macOS a menu always takes its keys, which would take `/` from
          // what is typed, and ⌘B from every page of the browser's window,
          // where it makes text bold: those are named, not bound.
          MAC && UNBOUND_ON_MAC.has(accelerator) ? {} : { accelerator, registerAccelerator: false };
        const quitItem = (accelerator: string): MenuItemConstructorOptions => ({
          id: "quit",
          label: t("desktop.menu.quit"),
          accelerator,
          click: quit,
        });
        const go: MenuItemConstructorOptions[] = [
          {
            id: "quickAccess",
            label: t("desktop.menu.quickAccess"),
            ...globalKey(quickAccess.status()),
            click: () => toggleQuickAccess("menu"),
          },
          {
            id: "onScreen",
            label: t("desktop.menu.onScreen"),
            ...globalKey(onScreen.status()),
            click: summonToScreen,
          },
          { type: "separator" },
          {
            id: "composer",
            label: t("desktop.menu.composer"),
            ...pageKey("/"),
            click: () => send({ _tag: "composer" }),
          },
          {
            id: "next",
            label: t("desktop.menu.next"),
            ...pageKey("Alt+Down"),
            click: () => sendToFocused({ _tag: "next" }),
          },
          {
            id: "previous",
            label: t("desktop.menu.previous"),
            ...pageKey("Alt+Up"),
            click: () => sendToFocused({ _tag: "previous" }),
          },
          {
            id: "stop",
            label: t("desktop.menu.stop"),
            ...pageKey("CommandOrControl+."),
            click: () => sendToFocused({ _tag: "stop" }),
          },
          {
            id: "closeDetails",
            label: t("desktop.menu.closeDetails"),
            // No key: Escape closes what lies over something, and the panel lies beside.
            click: () => send({ _tag: "closeDetails" }),
          },
          {
            id: "sidebar",
            label: t("desktop.menu.sidebar"),
            ...pageKey("CommandOrControl+B"),
            click: () => send({ _tag: "sidebar" }),
          },
          { type: "separator" },
          {
            id: "settings",
            label: t("desktop.menu.settings"),
            ...pageKey("CommandOrControl+,"),
            click: () => send({ _tag: "settings" }),
          },
        ];
        const template: MenuItemConstructorOptions[] = [
          {
            label: t("desktop.menu.app"),
            submenu: MAC
              ? [
                  { role: "hide", label: t("desktop.menu.hide") },
                  { role: "hideOthers", label: t("desktop.menu.hideOthers") },
                  { role: "unhide", label: t("desktop.menu.showAll") },
                  { type: "separator" },
                  quitItem("Command+Q"),
                ]
              : [quitItem("Control+Q")],
          },
          {
            label: t("desktop.menu.edit"),
            submenu: [
              { role: "undo", label: t("desktop.menu.undo") },
              { role: "redo", label: t("desktop.menu.redo") },
              { type: "separator" },
              { role: "cut", label: t("desktop.menu.cut") },
              { role: "copy", label: t("desktop.menu.copy") },
              { role: "paste", label: t("desktop.menu.paste") },
              { role: "selectAll", label: t("desktop.menu.selectAll") },
            ],
          },
          { label: t("desktop.menu.go"), submenu: go },
          {
            label: t("desktop.menu.view"),
            submenu: [
              { role: "reload", label: t("desktop.menu.reload") },
              ...(app.isPackaged
                ? []
                : [{ role: "toggleDevTools", label: t("desktop.menu.devTools") } as const]),
              { type: "separator" },
              { role: "resetZoom", label: t("desktop.menu.actualSize") },
              { role: "zoomIn", label: t("desktop.menu.zoomIn") },
              { role: "zoomOut", label: t("desktop.menu.zoomOut") },
              { type: "separator" },
              { role: "togglefullscreen", label: t("desktop.menu.fullScreen") },
            ],
          },
          {
            label: t("desktop.menu.window"),
            submenu: [
              {
                id: "browserWindow",
                label: t("desktop.menu.browserWindow"),
                click: openBrowserWindow,
              },
              { type: "separator" },
              { role: "minimize", label: t("desktop.menu.minimize") },
              { role: "close", label: t("desktop.menu.close") },
              ...(MAC ? [{ role: "front", label: t("desktop.menu.front") } as const] : []),
            ],
          },
        ];
        Menu.setApplicationMenu(Menu.buildFromTemplate(template));
      };

      const drawTray = ({ model, pairing }: TrayView) => {
        const entries: MenuItemConstructorOptions[] =
          pairing === null
            ? []
            : model.entries.map(({ label, target }) => ({
                label: menuLabel(label),
                click: () => {
                  bringForward();
                  send({ _tag: "open", target, pairing });
                },
              }));
        icon.setContextMenu(
          Menu.buildFromTemplate([
            { label: model.summary, enabled: false },
            ...entries,
            ...(model.more === null ? [] : [{ label: model.more, enabled: false }]),
            ...(model.phone === null
              ? []
              : [{ type: "separator" } as const, { label: model.phone, enabled: false }]),
            { type: "separator" },
            { label: language.i18n().t("desktop.menu.show"), click: show },
            { label: language.i18n().t("desktop.menu.quit"), click: quit },
          ]),
        );
        icon.setToolTip(model.summary);
        icon.setImage(trayIcon(model.count > 0, appearance.systemTheme()));
        if (MAC) icon.setTitle(model.count > 0 ? String(model.count) : "");
      };

      applicationMenu();
      const tray = makeTrayState({ i18n: language.i18n(), draw: drawTray });
      // On Windows a click on the tray's icon shows the window; elsewhere it opens its menu.
      icon.on("click", show);

      // A page that loads in the window's main frame replaces the one that
      // reported: what it listed goes with it, until the new page reports.
      const pageReplaced = () => tray.pageReplaced();
      window.webContents.on("did-navigate", pageReplaced);
      const stopFollowingTheme = appearance.onSystemTheme(() => tray.redraw());

      language.onChange(() => {
        applicationMenu();
        tray.language(language.i18n());
      });
      ipcMain.on(IPC_CHANNELS.tray, (event, report: unknown) => {
        const decoded = decodeTray(report);
        if (!fromApp(event) || Option.isNone(decoded)) return;
        tray.report(decoded.value);
      });
      const serveShortcut = (
        { status, change }: ReturnType<typeof holdShortcut>,
        statusChannel: string,
        changeChannel: string,
      ) => {
        ipcMain.handle(statusChannel, (event) => (fromApp(event) ? status() : null));
        ipcMain.handle(changeChannel, (event, request: unknown): Promise<ShortcutChange | null> => {
          const decoded = decodeShortcut(request);
          if (!fromApp(event) || Option.isNone(decoded)) return Promise.resolve(null);
          return runPromise(changing.withPermits(1)(change(decoded.value.accelerator)));
        });
      };
      serveShortcut(quickAccess, IPC_CHANNELS.shortcut, IPC_CHANNELS.setShortcut);
      serveShortcut(onScreen, IPC_CHANNELS.screenShortcut, IPC_CHANNELS.setScreenShortcut);
      return {
        icon,
        pageReplaced,
        stopFollowingTheme,
        followLocalServer: tray.followLocalServer,
        followPhoneAccess: tray.followPhoneAccess,
      };
    }),
    ({ icon, pageReplaced, stopFollowingTheme }) =>
      Effect.sync(() => {
        ipcMain.removeAllListeners(IPC_CHANNELS.tray);
        ipcMain.removeHandler(IPC_CHANNELS.shortcut);
        ipcMain.removeHandler(IPC_CHANNELS.setShortcut);
        ipcMain.removeHandler(IPC_CHANNELS.screenShortcut);
        ipcMain.removeHandler(IPC_CHANNELS.setScreenShortcut);
        stopFollowingTheme();
        if (!window.isDestroyed()) window.webContents.off("did-navigate", pageReplaced);
        globalShortcut.unregisterAll();
        icon.destroy();
      }),
  );
  yield* localServer.pipe(
    Stream.runForEach((state) => Effect.sync(() => followLocalServer(state))),
    Effect.forkScoped,
  );
  yield* phoneAccess.pipe(
    Stream.runForEach((access) =>
      Effect.sync(() => followPhoneAccess(access.on && access.origins.length > 0)),
    ),
    Effect.forkScoped,
  );
});
