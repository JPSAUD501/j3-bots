// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Draft, type J3Client, targetKey } from "@j3-bots/client-runtime";
import { type BotId, MAX_SCREEN_REQUEST_LENGTH } from "@j3-bots/contracts";
import type { ScreenAsks } from "@j3-bots/desktop-bridge/screen";
import type { OpenBot } from "../components/ScreenOffer";

/** What `draft` asks for on the screen: its words alone, so nothing of it is left behind. */
function asksOf(draft: Draft | undefined): ScreenAsks | null {
  if (draft === undefined || draft.sending) return null;
  if (draft.files.length > 0 || draft.quotes.length > 0 || draft.pages.length > 0) return null;
  const text = draft.text.trim();
  return text === "" || text.length > MAX_SCREEN_REQUEST_LENGTH ? null : { text, offer: null };
}

/**
 * Puts a bot on the screen from its composer, at what is written there when
 * the screen can take it. The draft goes only once the bot has begun on it:
 * refused, or not let in, or changed meanwhile, it stays.
 */
export const takeToScreen =
  (j3: Pick<J3Client, "drafts" | "setDraftText">, open: OpenBot) =>
  (botId: BotId): void => {
    const target = { _tag: "conversation", botId } as const;
    const draftNow = () => j3.drafts.get().get(targetKey(target));
    const asks = asksOf(draftNow());
    void open(botId, asks).then((taken) => {
      if (taken && asks !== null && asksOf(draftNow())?.text === asks.text) {
        j3.setDraftText(target, "");
      }
    });
  };
