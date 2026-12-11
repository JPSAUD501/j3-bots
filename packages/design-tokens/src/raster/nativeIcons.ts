// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The icons that native builds read as files, which `scripts/generate.ts`
 * writes under `generated/icons`: electron-builder's for the desktop
 * packages (a set of PNGs for Linux, an icon file for Windows, a plate for
 * macOS, and J3 Browser's for Windows and Linux), and Expo's for the phone's
 * launcher icon, splash screen and notification icon. The web app draws its
 * own as it builds, with the same `renderAppIcon`.
 */
import { iconArt } from "../appIconArt.ts";
import { botPalette } from "../botPalette.ts";
import { browserIconArt } from "../browserIconArt.ts";
import { hexColor } from "../color.ts";
import { colors } from "../tokens.ts";
import { desktopIcon, macIcon, masked, renderAppIcon, rounded, type AppIcon } from "./appIcon.ts";
import { icoFile } from "./ico.ts";

/**
 * Android's adaptive icon is two 108 dp layers of which a mask shows the
 * middle 72 dp, and no more than the middle 66 dp for sure. The plate's
 * square is the 72 dp a mask shows: the faces and the lights, as the large
 * drawing places them, then keep inside that 66 dp circle, while the bodies
 * run on to the bottom of the layer, so whatever the mask's shape the pair
 * comes in over its bottom edge. The plate's shading runs past the mask for
 * a launcher that moves the layers.
 */
const ADAPTIVE_WIDTH = masked(66 / 108);
/**
 * Android's splash screen shows its image in a 288 dp square, masked to a
 * 192 dp circle when the image has no background of its own: the plate,
 * corner to corner, stays inside it.
 */
const SPLASH_WIDTH = 0.5;

/**
 * Android's status bar draws a notification's icon in a 24 dp square, from
 * its alpha alone, with the art in the 20 dp inside it: the pair alone spans
 * that, its eyes and smiles cut out. At 96 px it is the large drawing.
 */
const NOTIFICATION_WIDTH = 20 / 24;
/** The notification icon's side: 24 dp at Android's densest screens, which Expo scales down from. */
const NOTIFICATION_SIZE = 96;

/** The side of an image a build scales down from. */
const SOURCE = 1024;

/** The sizes of the Linux icon set. */
const DESKTOP_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024] as const;

/** The sizes in the Windows icon file: those Windows draws, up to the largest it holds. */
const WINDOWS_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256] as const;

/**
 * J3 Browser's icon for Linux: its desktop entry's action names it by path,
 * and a launcher scales it down.
 */
const BROWSER_LINUX_SIZE = 256;

const png = (icon: AppIcon) => () => renderAppIcon(icon);

/** Each file by its path under `generated/icons`, with what writes it. */
export const nativeIconFiles: ReadonlyArray<
  readonly [path: string, body: () => string | Uint8Array]
> = [
  ...DESKTOP_SIZES.map((size) => [`desktop/${size}x${size}.png`, png(desktopIcon(size))] as const),
  [
    "desktop.ico",
    () => icoFile(WINDOWS_SIZES.map((size) => ({ size, png: renderAppIcon(desktopIcon(size)) }))),
  ],
  ["mac.png", png(macIcon(SOURCE))],
  // J3 Browser, the app's browser started from the system on its own: Windows
  // reads its icon file for the Start menu entry, the taskbar's pin and the
  // jump list, and Linux its PNG for the desktop entry's action. macOS has
  // no place for it, and the phone no J3 Browser.
  [
    "browser.ico",
    () =>
      icoFile(
        WINDOWS_SIZES.map((size) => ({
          size,
          png: renderAppIcon(desktopIcon(size), browserIconArt),
        })),
      ),
  ],
  ["browser.png", () => renderAppIcon(desktopIcon(BROWSER_LINUX_SIZE), browserIconArt)],
  // iOS, and Android's launcher before adaptive icons, cut a square's corners themselves.
  ["square.png", png({ size: SOURCE, plate: { kind: "square" }, framing: "plate", width: 1 })],
  // iOS draws its dark icon's background itself: the pair alone, in its colors.
  ["square-dark.png", png({ size: SOURCE, plate: { kind: "none" }, framing: "plate", width: 1 })],
  [
    "square-tinted.png",
    png({
      size: SOURCE,
      plate: { kind: "none" },
      framing: "plate",
      width: 1,
      mark: "silhouette",
    }),
  ],
  // The adaptive icon's three layers: the plate, the pair over it, and the pair a launcher tints.
  [
    "adaptive-background.png",
    png({
      size: SOURCE,
      plate: { kind: "square" },
      framing: "plate",
      width: ADAPTIVE_WIDTH,
      mark: "none",
    }),
  ],
  [
    "adaptive-foreground.png",
    png({ size: SOURCE, plate: { kind: "none" }, framing: "plate", width: ADAPTIVE_WIDTH }),
  ],
  [
    "adaptive-monochrome.png",
    png({
      size: SOURCE,
      plate: { kind: "none" },
      framing: "plate",
      width: ADAPTIVE_WIDTH,
      mark: "silhouette",
    }),
  ],
  [
    "notification.png",
    png({
      size: NOTIFICATION_SIZE,
      plate: { kind: "none" },
      framing: "pair",
      width: NOTIFICATION_WIDTH,
      mark: "silhouette",
    }),
  ],
  // The icon on its plate, on either theme's canvas: the plate's edge is what the pair comes in over.
  ["splash.png", png(rounded(SOURCE, (1 - SPLASH_WIDTH) / 2))],
  // Colors as native configurations take them: the canvas, for the splash
  // screen's background; the accent, for what the system draws in the app's
  // own color (a dialog's buttons, a text cursor); and the iris of the bot
  // in front, which tints a notification's icon.
  [
    "colors.json",
    () => {
      const themed = (role: "background" | "accent") => ({
        light: hexColor(colors[role].light),
        dark: hexColor(colors[role].dark),
      });
      return `${JSON.stringify(
        {
          canvas: themed("background"),
          accent: themed("accent"),
          iconTint: hexColor(botPalette[iconArt.pair.front.color].dark),
        },
        null,
        2,
      )}\n`;
    },
  ],
];
