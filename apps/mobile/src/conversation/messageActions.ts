// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QuotableMessage } from "@j3-bots/client-runtime/presentation";
import { createContext, use } from "react";
import type { MessageAction } from "./Reactions.tsx";

/**
 * What a conversation does with one of its messages besides reacting: what a
 * long press on it offers, and what a swipe toward the reading direction does.
 * A bot's or room's conversation replies and quotes; a bot's Telegram
 * conversation, which the apps only read, takes a message over to the app.
 */
export interface MessageActions {
  /** What the message's menu offers, in order; none where nothing. */
  readonly menu: (message: QuotableMessage) => ReadonlyArray<MessageAction>;
  /**
   * What a swipe does, which the menu offers too, so a screen reader reaches
   * it there; null where a swipe does nothing.
   */
  readonly swipe: ((message: QuotableMessage) => void) | null;
}

export const MessageActionsContext = createContext<MessageActions | null>(null);

/** What this conversation does with its messages. */
export const useMessageActions = (): MessageActions => {
  const actions = use(MessageActionsContext);
  if (actions === null) throw new Error("useMessageActions needs a conversation above it.");
  return actions;
};
