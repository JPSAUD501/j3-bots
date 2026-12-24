// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ConnectionState } from "@j3-bots/client-runtime";
import type { I18n } from "@j3-bots/i18n";

/**
 * What every window of the app says of the connection while the server is out
 * of reach; null while it is up, or where a screen of its own says more.
 */
export function connectionText(
  state: ConnectionState,
  /** Whether a connection has been made since the page loaded. */
  everConnected: boolean,
  t: I18n["t"],
): string | null {
  switch (state._tag) {
    case "offline":
      return t("connection.offline");
    case "connecting":
      return everConnected ? t("connection.reconnecting") : null;
    case "waiting":
      return state.reason === "dropped" ? t("connection.lost") : t("connection.unreachable");
    case "starting":
    case "background":
    case "connected":
    case "unpaired":
    case "incompatible":
    case "storage-failed":
      return null;
  }
}
