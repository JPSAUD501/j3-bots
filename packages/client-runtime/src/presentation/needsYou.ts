// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineStatus, TelegramHub } from "@j3-bots/contracts";
import { providerGate } from "./engine.ts";

// Whether something in Settings waits on the operator, which its page's row in the list marks.

/**
 * Whether the AI accounts wait on the operator: the engine cannot run, or
 * it runs and no provider can run a bot. An engine on its way up, and a
 * provider still being checked, wait on nothing the operator can do; nor does
 * one provider left out while another runs the bots.
 */
export const providersNeedYou = (engine: EngineStatus | null): boolean => {
  if (engine === null) return false;
  switch (engine.state._tag) {
    case "starting":
      return false;
    case "unavailable":
    case "incompatible":
      return true;
    case "ready": {
      const gate = providerGate(engine)._tag;
      return gate === "connect" || gate === "unavailable";
    }
  }
};

/**
 * Whether the Telegram hub waits on the operator: its token was revoked, or
 * something else reads its messages, and a new token fixes either. Telegram
 * not answering mends by itself; each bot's Telegram bot is fixed from its
 * details.
 */
export const hubNeedsYou = (hub: TelegramHub | null): boolean =>
  hub !== null && (hub.state === "token-revoked" || hub.state === "conflict");
