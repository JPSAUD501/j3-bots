// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenPermission, ScreenProblem, ScreenSpot } from "@j3-bots/desktop-bridge/screen";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { desktopCapturer, screen, shell, systemPreferences } from "electron";
import type { XServer } from "../x11.ts";
import type { Rectangle } from "./geometry.ts";
import type { Hands, OpenHands, PersonInput, SystemPoint } from "./hands/hands.ts";
import { openMacHands } from "./hands/mac.ts";
import { makeWindowsHands } from "./hands/windows.ts";
import { openX11Hands, x11Pointer } from "./hands/x11.ts";
import type { Looked, ScreenWindows } from "./windows.ts";

// How a bot sees and uses the screen on each system (decisions 0192 and
// 0193), behind one interface.

/** The screen in reach of a run: what sees it, and what uses it. */
export interface Reach {
  /** Null when this system gives the app no hands. */
  readonly hands: Hands | null;
  readonly look: (settled: boolean) => Effect.Effect<Looked | null>;
  readonly same: (at: ScreenSpot) => Effect.Effect<boolean>;
  /** A spot of the screen at `bounds`, as the hands take it. */
  readonly systemPoint: (at: ScreenSpot, bounds: Rectangle) => SystemPoint;
}

/** Why the screen is out of reach: the person said no to the system's own question, or it cannot. */
type NoReach = Extract<ScreenProblem, "capture" | "control" | "declined">;

export interface ScreenSystem {
  /** Whether a bot can use the mouse and the keyboard here. */
  readonly acts: boolean;
  /** Whether Esc pressed twice is heard wherever the keys are. */
  readonly escapeStops: boolean;
  /** Whether the app's own bar and marks are in the pictures. */
  readonly ownInPictures: boolean;
  /** What the person still has to allow in the system's settings. */
  readonly needs: () => ReadonlyArray<ScreenPermission>;
  readonly allow: (permission: ScreenPermission) => void;
  /** Where the pointer is on the desktop; null where the system does not say. */
  readonly pointer: Effect.Effect<ScreenSpot | null>;
  /** Reaches the screen until the scope closes, or says why it does not. */
  readonly reach: (options: {
    readonly windows: ScreenWindows;
    readonly person: (input: PersonInput) => void;
    /** The system is asking the person, in a dialog of its own. */
    readonly asks: () => void;
    /** The screen, or the mouse and the keyboard, are out of reach from now on. */
    readonly lost: (what: Extract<ScreenProblem, "capture" | "control">) => void;
  }) => Effect.Effect<Reach | NoReach, never, Scope.Scope>;
  /** Readies what takes long to open, ahead of every run from now on, and lets go of it. */
  readonly prepare: Effect.Effect<void>;
  readonly unprepare: Effect.Effect<void>;
}

/** The hands as they open; null where the bot can only point, or `late`. */
const handsOrWhy = (opening: ReturnType<OpenHands>) =>
  opening.pipe(
    Effect.catchTags({
      HandsLate: () =>
        Effect.logWarning("The mouse and the keyboard were not ready in time").pipe(
          Effect.as("late" as const),
        ),
      HandsRefused: (error) =>
        Effect.logWarning("The mouse and the keyboard are out of reach", error).pipe(
          Effect.as(null),
        ),
    }),
  );

/** The bar's page as the eyes, and `openHands`, when there is one, as the hands. */
const pageReach =
  (openHands: OpenHands | null, systemPoint: Reach["systemPoint"]): ScreenSystem["reach"] =>
  ({ windows, person, lost }) =>
    Effect.gen(function* () {
      const { eyes } = windows;
      if (eyes === null) return "capture";
      const [seen, hands] = yield* Effect.all(
        [
          eyes.watch,
          openHands === null
            ? Effect.succeed(null)
            : handsOrWhy(openHands(person, () => lost("control"))),
        ],
        { concurrency: 2 },
      );
      if (!seen) return "capture";
      // Not to be taken for a computer where the bot only points: asking again may open them.
      if (hands === "late") return "control";
      return {
        hands,
        look: eyes.look,
        same: eyes.same,
        systemPoint,
      };
    });

/** Windows and X11 place input by a screen's own pixels, counted from the first screen's corner. */
const physicalPoint: Reach["systemPoint"] = ({ x, y }, bounds) => {
  const { scaleFactor } = screen.getDisplayMatching(bounds);
  const corner = screen.dipToScreenPoint({ x: bounds.x, y: bounds.y });
  return {
    x: Math.floor(corner.x + x * scaleFactor),
    y: Math.floor(corner.y + y * scaleFactor),
  };
};

const NOTHING_NEEDED = { needs: () => [], allow: () => undefined };
/** For a system where all there is to open opens at once. */
export const NOTHING_AHEAD = { prepare: Effect.void, unprepare: Effect.void };

const electronPointer = Effect.sync(() => screen.getCursorScreenPoint());

const windowsSystem = (): ScreenSystem => {
  const { open, prepare, unprepare } = makeWindowsHands();
  return {
    acts: true,
    escapeStops: true,
    ownInPictures: false,
    ...NOTHING_NEEDED,
    pointer: electronPointer,
    reach: pageReach(open, physicalPoint),
    prepare,
    unprepare,
  };
};

const x11System = (server: XServer | null): ScreenSystem => ({
  acts: server !== null,
  escapeStops: server !== null,
  ownInPictures: true,
  ...NOTHING_NEEDED,
  pointer:
    server === null
      ? Effect.succeed(null)
      : Effect.map(x11Pointer(server), (at) => (at === null ? null : screen.screenToDipPoint(at))),
  reach: pageReach(server === null ? null : openX11Hands(server), physicalPoint),
  ...NOTHING_AHEAD,
});

/** Where System Settings gives macOS's permissions. */
const MAC_SETTINGS = {
  screen: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  control: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
} as const;

const macSystem: ScreenSystem = {
  acts: true,
  escapeStops: true,
  // Newer versions of macOS leave no window out of a capture (**Assumed**).
  ownInPictures: true,
  needs: () => [
    ...(systemPreferences.getMediaAccessStatus("screen") === "granted" ? [] : ["screen" as const]),
    ...(systemPreferences.isTrustedAccessibilityClient(false) ? [] : ["control" as const]),
  ],
  allow: (permission) => {
    // Asking once lists the app there, for the person to find.
    if (permission === "control") systemPreferences.isTrustedAccessibilityClient(true);
    else {
      void desktopCapturer
        .getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } })
        .catch(() => []);
    }
    void shell.openExternal(MAC_SETTINGS[permission]);
  },
  pointer: electronPointer,
  reach: pageReach(openMacHands, ({ x, y }, bounds) => ({ x: x + bounds.x, y: y + bounds.y })),
  ...NOTHING_AHEAD,
};

/** A Wayland desktop that lets no app use the mouse: the bot sees and points. */
const waylandSystem: ScreenSystem = {
  acts: false,
  escapeStops: false,
  ownInPictures: true,
  ...NOTHING_NEEDED,
  pointer: Effect.succeed(null),
  reach: pageReach(null, physicalPoint),
  ...NOTHING_AHEAD,
};

/** What this system lets a bot do with the screen. `server` is X11's, when the app knows it. */
export const screenSystemHere = (here: {
  readonly platform: NodeJS.Platform;
  readonly wayland: boolean;
  readonly server: XServer | null;
}): ScreenSystem => {
  if (here.platform === "win32") return windowsSystem();
  if (here.platform === "darwin") return macSystem;
  return here.wayland ? waylandSystem : x11System(here.server);
};
