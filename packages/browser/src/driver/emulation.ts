// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserHostError, BrowserViewArea } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import type * as Semaphore from "effect/Semaphore";
import type { CDPSession } from "playwright-core";
import { hostErrorOf } from "./errors.ts";

/**
 * The size a page has of its own, which it goes back to once no viewer's
 * area is emulated: a fixed one, in CSS pixels, or the size of the view it
 * is drawn in.
 */
export type OwnViewport =
  | {
      readonly kind: "fixed";
      readonly width: number;
      readonly height: number;
      readonly scale: number;
    }
  | { readonly kind: "view" };

/**
 * Lays the page out at a viewer's area (`tab.emulate`): its size, its scale,
 * and touch for a person who touches the screen, as DevTools' device mode
 * does, so a tap they give arrives as a touch. The browser stays the same
 * Chrome on the same system: what sites read of it does not change. With
 * null, the page has its own size again. One change at a time, under `lock`.
 */
export const makeEmulation = (options: {
  readonly cdp: CDPSession;
  readonly own: OwnViewport;
  readonly lock: Semaphore.Semaphore;
}) => {
  const { cdp, own, lock } = options;
  const send = (run: () => Promise<unknown>) =>
    Effect.tryPromise({ try: run, catch: hostErrorOf }).pipe(Effect.asVoid);
  const touch = (on: boolean) =>
    Effect.andThen(
      send(() =>
        cdp.send(
          "Emulation.setTouchEmulationEnabled",
          on ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
        ),
      ),
      send(() =>
        cdp.send(
          "Emulation.setEmitTouchEventsForMouse",
          on ? { enabled: true, configuration: "mobile" } : { enabled: false },
        ),
      ),
    );
  return (view: BrowserViewArea | null): Effect.Effect<void, BrowserHostError> =>
    lock.withPermits(1)(
      view === null
        ? Effect.andThen(
            own.kind === "view"
              ? send(() => cdp.send("Emulation.clearDeviceMetricsOverride"))
              : send(() =>
                  cdp.send("Emulation.setDeviceMetricsOverride", {
                    width: own.width,
                    height: own.height,
                    deviceScaleFactor: own.scale,
                    mobile: false,
                  }),
                ),
            touch(false),
          )
        : Effect.andThen(
            send(() =>
              cdp.send("Emulation.setDeviceMetricsOverride", {
                width: view.width,
                height: view.height,
                deviceScaleFactor: view.scale,
                mobile: view.touch,
              }),
            ),
            touch(view.touch),
          ),
    );
};
