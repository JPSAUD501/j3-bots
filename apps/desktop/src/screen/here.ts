// SPDX-License-Identifier: AGPL-3.0-or-later
import { PAGES_LOOK_KEYS } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { app, type BrowserWindow } from "electron";
import { ownEntry } from "../linkHandler.ts";
import { APP_ORIGIN, fromApp, SCHEME } from "../pages.ts";
import { runningAppImage } from "../restart.ts";
import { DesktopSettings } from "../settings.ts";
import type { XServer } from "../x11.ts";
import { gnomeScreenHere } from "./gnome/gnome.ts";
import { gnomeSystem } from "./gnome/system.ts";
import { serveOverlay } from "./overlay/client.ts";
import { PagesLook } from "./overlay/protocol.ts";
import type { ScreenHere } from "./serve.ts";
import { screenSystemHere } from "./system.ts";
import { serveWindows, type WindowsOptions } from "./windows.ts";

// Which way this computer lets a bot on its screen (decision 0193). Under
// Wayland it takes asking the desktop, so it is found out the first time it is
// needed, and once.

/** Reads the `PagesLook` in the main window's page. */
const READ_LOOK = `Object.fromEntries(${JSON.stringify(Object.values(PAGES_LOOK_KEYS))}
  .map((key) => [key, localStorage.getItem(key)]))`;
const decodeLook = Schema.decodeUnknownOption(PagesLook);

/** The deb's own desktop entry (`linux.executableName` in electron-builder.yml). */
const DEB_ENTRY = "j3-bots";

/** Whether an X server runs beside Wayland's, which the overlay stands on. */
const besideX = (): boolean => Boolean(process.env["DISPLAY"]);

export const serve = Effect.fn("desktop.screenHere")(function* (
  options: Pick<WindowsOptions, "preload" | "transparent" | "solidBackground"> & {
    /** The window whose page keeps how the app's pages look. */
    readonly main: BrowserWindow;
    readonly wayland: boolean;
    /** X11's server, when the app knows it. */
    readonly server: XServer | null;
  },
) {
  const settings = yield* DesktopSettings;
  const { main, preload, transparent, solidBackground, wayland, server } = options;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const windows = yield* serveWindows({
    appOrigin: APP_ORIGIN,
    preload,
    fromApp,
    transparent,
    places: !wayland,
    // Wayland puts a window where it likes, under the others too.
    draws: transparent && !wayland,
    server,
    solidBackground,
  });
  const system = screenSystemHere({ platform: process.platform, wayland, server });
  const own: ScreenHere = {
    system,
    openWindows: windows.open,
    prepare: Effect.andThen(windows.prepare, system.prepare),
  };

  const overlay = yield* serveOverlay({
    look: Effect.promise(() =>
      main.webContents.executeJavaScript(READ_LOOK).then(
        (kept: unknown) => Option.getOrElse(decodeLook(kept), () => ({})),
        () => ({}),
      ),
    ).pipe(Effect.timeoutOrElse({ duration: "1 second", orElse: () => Effect.succeed({}) })),
  });
  const onGnome: ScreenHere = {
    system: gnomeSystem({
      entry: app.isPackaged && runningAppImage === null ? DEB_ENTRY : ownEntry(SCHEME),
      grant: Effect.map(settings.get, ({ screenGrant }) => screenGrant),
      keepGrant: (screenGrant) => {
        runFork(
          settings
            .update((current) => ({ ...current, screenGrant }))
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning("Keeping GNOME's leave to use the screen failed", error),
              ),
            ),
        );
      },
    }),
    openWindows: (near, heard) =>
      overlay
        .open(heard)
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning(
              "The bar stands on Wayland: its own process did not start",
              error,
            ).pipe(Effect.andThen(windows.open(near, heard))),
          ),
        ),
    prepare: overlay.prepare,
  };
  const here = yield* Effect.cached(
    wayland && besideX()
      ? Effect.map(gnomeScreenHere, (gnome) => (gnome ? onGnome : own))
      : Effect.succeed(own),
  );

  return {
    here,
    unprepare: Effect.all([windows.unprepare, system.unprepare, overlay.end], { discard: true }),
    capturesScreens: windows.capturesScreens,
    owns: windows.owns,
  };
});
