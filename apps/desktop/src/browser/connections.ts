// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SecureDns } from "@j3-bots/desktop-bridge";
import type { ConfigureHostResolverOptions } from "electron";

// How the app looks names up (decision 0161), as Chrome's "Use secure DNS"
// sets it: Chromium's own resolver, which Electron configures for the whole
// app (`app.configureHostResolver`, **Read** in Electron 44's `app`
// documentation), the app's own connection to its server included.

/**
 * Electron's resolver for `secureDns`. Every mode names its services, none
 * but the one chosen, so a service chosen before is never kept.
 */
export const hostResolverOf = (secureDns: SecureDns): ConfigureHostResolverOptions => {
  switch (secureDns._tag) {
    case "off":
      return { secureDnsMode: "off", secureDnsServers: [] };
    case "automatic":
      return { secureDnsMode: "automatic", secureDnsServers: [] };
    case "service":
      return { secureDnsMode: "secure", secureDnsServers: [secureDns.template] };
  }
};

/** Whether `a` and `b` look names up the same way. */
export const sameSecureDns = (a: SecureDns, b: SecureDns): boolean =>
  a._tag === b._tag &&
  (a._tag !== "service" || (b._tag === "service" && a.template === b.template));
