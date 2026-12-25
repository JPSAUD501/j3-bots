// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";

/**
 * One text for each place of Settings. The row or link that opens a place
 * carries it as `data-place`, so focus finds its way back to it.
 */
export const placeKey = ({ page, sub }: SettingsPlace): string => {
  if (sub === null) return page;
  switch (sub._tag) {
    case "account":
      return `${page}/account/${sub.providerId}`;
    case "connector":
      return `${page}/connector/${sub.connectorId}`;
    case "skill":
      return `${page}/skill/${sub.scope._tag === "bot" ? sub.scope.botId : "all-bots"}/${sub.name}`;
    // Whichever list it was opened from: its row there takes focus back.
    case "secret":
      return `${page}/secret/${sub.secretId}`;
    default:
      return `${page}/${sub._tag}`;
  }
};
