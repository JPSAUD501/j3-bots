// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenSpot } from "@j3-bots/desktop-bridge/screen";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import { type BrowserWindow, screen } from "electron";
import { connectX, extensionOf, queryExtension, request, type XServer } from "../x11.ts";
import { contains, type Rectangle } from "./geometry.ts";

// The bar's window is larger than the bar, so that it need not change its
// size with it: here a press beyond the bar goes through to the app below.

export interface BarPresses {
  /** What of the window takes a press from now on, by its top left corner; null for all of it. */
  readonly take: (areas: ReadonlyArray<Rectangle> | null) => void;
  /** The bot is about to press at some place of the window that the bar leaves free. */
  readonly giveWay: () => void;
}

/** How often it is asked where the pointer is: more often than one gets to the bar and presses it. */
const LOOKS = Duration.millis(30);

/** How long the X server has to answer. */
const ASK_FOR = 500;

/** ShapeRectangles of the SHAPE extension: `window` takes a press in `areas` alone, in the screen's own pixels. */
const takePresses = (shape: number, window: number, areas: ReadonlyArray<Rectangle>): Uint8Array =>
  request(shape, 1, 4 + areas.length * 2, (view) => {
    // Set, for input: what is drawn of the window stays as it is.
    view.setUint8(5, 2);
    view.setUint32(8, window, true);
    for (const [index, { x, y, width, height }] of areas.entries()) {
      const at = 16 + index * 8;
      view.setInt16(at, Math.round(x), true);
      view.setInt16(at + 2, Math.round(y), true);
      view.setUint16(at + 4, Math.round(width), true);
      view.setUint16(at + 6, Math.round(height), true);
    }
  });

/** Tells the X server where a window takes a press; false when it did not take that. */
type Shapes = (window: number, areas: ReadonlyArray<Rectangle>) => Effect.Effect<boolean>;

const shapesOf = Effect.fnUntraced(function* (server: XServer) {
  const x = yield* connectX({ ...server, timeoutMs: ASK_FOR });
  const found = x === null ? null : yield* x.ask(queryExtension("SHAPE"));
  const shape = found === null ? null : extensionOf(found);
  if (x === null || shape === null) return null;
  const tell: Shapes = (window, areas) => x.tell([takePresses(shape, window, areas)]);
  return tell;
});

/**
 * On X11, where a window has a shape for presses apart from the one it is
 * drawn in, which the app asks the server for itself: Electron gives a window
 * the latter alone, whose new room shows black until it is drawn in. Null when
 * the server does not take it, and `lost` is called when it no longer does.
 */
export const shapedPresses = Effect.fnUntraced(function* (server: XServer) {
  const runFork = Effect.runForkWith(yield* Effect.context<Scope.Scope>());
  let shapes = yield* shapesOf(server);
  if (shapes === null) return null;
  return (window: BrowserWindow, lost: () => void): BarPresses => {
    const id = window.getNativeWindowHandle().readUInt32LE(0);
    let wanted: ReadonlyArray<Rectangle> = [];
    let has: typeof wanted | null = null;
    let telling = false;
    /** Whether the server took `areas`, on a new connection where the one there is went quiet. */
    const told = Effect.fnUntraced(function* (areas: ReadonlyArray<Rectangle>) {
      if (shapes !== null && (yield* shapes(id, areas))) return true;
      if (window.isDestroyed()) return false;
      shapes = yield* shapesOf(server);
      return shapes !== null && (yield* shapes(id, areas));
    });
    /** One at a time, up to what is wanted by then. */
    const tell = Effect.gen(function* () {
      while (!window.isDestroyed()) {
        const next = wanted;
        if (Equal.equals(next, has)) return;
        if (!(yield* told(next))) {
          if (!window.isDestroyed()) lost();
          return;
        }
        has = next;
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          telling = false;
        }),
      ),
    );
    return {
      take: (areas) => {
        if (window.isDestroyed()) return;
        const bounds = window.getBounds();
        const { scaleFactor } = screen.getDisplayMatching(bounds);
        wanted = (areas ?? [{ x: 0, y: 0, width: bounds.width, height: bounds.height }]).map(
          (area) => ({
            x: area.x * scaleFactor,
            y: area.y * scaleFactor,
            width: area.width * scaleFactor,
            height: area.height * scaleFactor,
          }),
        );
        if (telling) return;
        telling = true;
        runFork(tell);
      },
      giveWay: () => {},
    };
  };
});

/**
 * On Windows and macOS, where a window takes every press on it or none: none
 * but while the pointer is on the bar. `pointed` is called as it comes and
 * goes: the page is not told of a pointer that came to rest there before the
 * window took any, and may not be of one that left once it takes none.
 */
export const pointedPresses = Effect.fnUntraced(function* (
  window: BrowserWindow,
  pointed: (over: boolean) => void,
) {
  let takes: ReadonlyArray<Rectangle> | null = [];
  let on = false;
  /** Where the pointer rested as the bot was about to press: until the person moves it, it is the bot's. */
  let gaveWayAt: ScreenSpot | null = null;
  const set = (next: boolean) => {
    if (next === on) return;
    on = next;
    window.setIgnoreMouseEvents(!next);
    pointed(next);
  };
  const look = () => {
    if (window.isDestroyed()) return;
    const at = screen.getCursorScreenPoint();
    if (gaveWayAt !== null && gaveWayAt.x === at.x && gaveWayAt.y === at.y) return set(false);
    gaveWayAt = null;
    const { x, y } = window.getBounds();
    const inside = { x: at.x - x, y: at.y - y };
    set(takes === null || takes.some((area) => contains(area, inside)));
  };
  window.setIgnoreMouseEvents(true);
  yield* Effect.sync(look).pipe(Effect.repeat(Schedule.spaced(LOOKS)), Effect.forkScoped);
  return {
    take: (areas) => {
      takes = areas;
      look();
    },
    giveWay: () => {
      gaveWayAt = screen.getCursorScreenPoint();
      look();
    },
  } satisfies BarPresses;
});
