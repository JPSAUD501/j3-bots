// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot, EngineStatus } from "@j3-bots/contracts";
import { writingFirstMessage } from "@j3-bots/client-runtime/presentation";
import { useFirstMessageWait } from "@j3-bots/client-runtime/react";
import { useI18n } from "../app/context";
import type { ConversationView } from "./data";

/**
 * A bot's first message, wherever its conversation shows: whether the bot is
 * writing it (`writingFirstMessage`), which its conversation shows rather
 * than tells, and while the composer waits for it, what the composer says
 * in place of taking the operator's words (`useFirstMessageWait`). Null
 * `bot` in a room.
 */
export function useFirstMessage(
  bot: Bot | null,
  view: ConversationView | null,
  engine: EngineStatus | null,
): { readonly writing: boolean; readonly paused: string | null } {
  const { t } = useI18n();
  const writing =
    bot !== null && view?.phase === "ready" && writingFirstMessage(bot, view.items, engine);
  const waits = useFirstMessageWait(bot, writing);
  return {
    writing,
    paused: waits && bot !== null ? t("composer.firstMessage", { name: bot.profile.name }) : null,
  };
}
