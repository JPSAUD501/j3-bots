// SPDX-License-Identifier: AGPL-3.0-or-later
import { Network, type NetworkStatus } from "@j3-bots/client-runtime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

// Whether the page's browser has a network, as it says.

const statusNow = (): NetworkStatus => (navigator.onLine ? "online" : "offline");

/** The page's own `online` and `offline` events. */
export const connectivityEvents = Stream.merge(
  Stream.fromEventListener(window, "online"),
  Stream.fromEventListener(window, "offline"),
);

/** The browser's network status, from `navigator.onLine` and its events. */
export const browserNetwork = Network.of({
  status: Effect.sync(statusNow),
  changes: connectivityEvents.pipe(Stream.map(statusNow)),
});
