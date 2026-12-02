// SPDX-License-Identifier: AGPL-3.0-or-later
import { ClientPlace } from "@j3-bots/client-runtime";
import type { ClientVia } from "@j3-bots/contracts";
import * as Layer from "effect/Layer";
import type { Desktop } from "./desktop";

/**
 * Where in J3 Bots this window is: a browser tab is the web client; in the
 * desktop app, its quick access or its main window.
 */
export const placeOf = (desktop: Desktop | null): ClientVia =>
  desktop === null
    ? "web"
    : window.location.pathname.startsWith("/quick")
      ? "quick-access"
      : "desktop";

/** What each message this window sends says of where it was sent from (decision 0152). */
export const placeLayer = (desktop: Desktop | null) =>
  Layer.succeed(ClientPlace, { via: placeOf(desktop) });
