// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenSpot } from "@j3-bots/desktop-bridge/screen";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { screen } from "electron";
import { across, type Rectangle, shareOf } from "../geometry.ts";
import { NOTHING_AHEAD, type ScreenSystem } from "../system.ts";
import { type GnomeScreen, openGnomeScreen } from "./gnome.ts";

// GNOME under Wayland as a `ScreenSystem` (decision 0193): the desktop's portal
// gives the pictures and the hands of the screen the person shares, and the
// run's windows, which stand on X11 (`overlay/`), move to that screen. The two
// measure the desktop apart, so a spot of one is turned into the other's here.

/**
 * How long until the portal's dialog is up, which it tells no app: at once
 * the first time, and with the person's leave from before only when it no
 * longer holds, as the portal then mostly opens within two seconds.
 */
const ASKS_AFTER = { first: Duration.millis(800), again: Duration.seconds(4) };

export const gnomeSystem = (options: {
  /** The app's desktop entry, by which the portal keeps what the person allowed. */
  readonly entry: string;
  /** What the portal gave for the person's leave, so that it asks them only once. */
  readonly grant: Effect.Effect<string | null>;
  readonly keepGrant: (grant: string) => void;
}): ScreenSystem => {
  /** The screen in reach, and where the run's windows have it. */
  let reached: { readonly gnome: GnomeScreen; readonly bounds: Effect.Effect<Rectangle> } | null =
    null;
  return {
    acts: true,
    escapeStops: false,
    ownInPictures: true,
    needs: () => [],
    allow: () => undefined,
    ...NOTHING_AHEAD,
    pointer: Effect.suspend(() => {
      const at = reached?.gnome.pointer() ?? null;
      if (reached === null || at === null) return Effect.succeed(null);
      const { monitor } = reached.gnome;
      return Effect.map(reached.bounds, (bounds) => {
        const { x, y } = across(at, monitor, bounds);
        return { x: x + bounds.x, y: y + bounds.y };
      });
    }),
    reach: Effect.fn("screen.reachGnome")(
      function* ({ windows, person, asks, lost }) {
        const token = yield* options.grant;
        const asksAfter = token === null ? ASKS_AFTER.first : ASKS_AFTER.again;
        const asking = yield* Effect.sleep(asksAfter).pipe(
          Effect.andThen(Effect.sync(asks)),
          Effect.forkScoped,
        );
        const gnome = yield* openGnomeScreen({
          entry: options.entry,
          token,
          keepToken: options.keepGrant,
          person,
          own: Effect.gen(function* () {
            const { draws } = yield* windows.barNow;
            if (draws === null) return null;
            const { x, y, width, height } = yield* windows.screen;
            return {
              x: (draws.x - x) / width,
              y: (draws.y - y) / height,
              width: draws.width / width,
              height: draws.height / height,
            };
          }),
          lost: () => lost("capture"),
        }).pipe(Effect.ensuring(Fiber.interrupt(asking)));
        const { monitor } = gnome;
        const displays = screen.getAllDisplays().map(({ bounds }) => bounds);
        yield* windows.standOn(shareOf(monitor, displays));
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            reached = { gnome, bounds: windows.screen };
          }),
          () =>
            Effect.sync(() => {
              reached = null;
            }),
        );
        return {
          hands: gnome.hands,
          look: gnome.look,
          same: (at: ScreenSpot) =>
            Effect.flatMap(windows.screen, (bounds) => gnome.same(across(at, bounds, monitor))),
          systemPoint: (at: ScreenSpot, bounds: Rectangle) => across(at, bounds, monitor),
        };
      },
      Effect.catch(({ reason }) =>
        reason === "declined"
          ? Effect.succeed("declined" as const)
          : Effect.logWarning("GNOME gave no screen to a bot").pipe(Effect.as("capture" as const)),
      ),
    ),
  };
};
