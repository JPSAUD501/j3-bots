// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bot, EntryOrder, EntryTarget } from "@j3-bots/contracts";
import { useEffect, useMemo, useRef } from "react";
import {
  arrivalCounts,
  buildTimeline,
  liveTurn,
  readThrough,
  withLiveTurn,
} from "@j3-bots/client-runtime/presentation";
import { useArrivals, useConversationEnd } from "@j3-bots/client-runtime/react";
import { holdAvatars } from "../components/avatar/ticker";
import { scrollToEnd, useScrollFollow } from "../components/ToLatest";
import { useCardPlace } from "../lib/useCardPlace";
import { useSeenEntries } from "../lib/useSeenEntries";
import type { ConversationView } from "./data";

/**
 * A conversation as its timeline shows it, wherever that is: its rows, with
 * the turn under way of the bot it belongs to; what just arrived at its end,
 * which settles in and is counted while the operator reads above it; the view
 * following that end; what the operator can see of it marked as read; and the
 * card the bot waits on, with where it is.
 */
export function useConversationView({
  selectionKey,
  target,
  view,
  bot,
  timeline,
  markRead,
}: {
  /** Which conversation this is; null while none shows. */
  readonly selectionKey: string | null;
  readonly target: EntryTarget | null;
  readonly view: ConversationView | null;
  /** In a bot's conversation, the bot: its turn under way shows in the timeline, once. */
  readonly bot: Bot | null;
  /** The element that scrolls the timeline, once it is mounted. */
  readonly timeline: HTMLElement | null;
  readonly markRead: (target: EntryTarget, through: EntryOrder) => void;
}) {
  const items = view?.items ?? null;
  useStillWhileOpening(selectionKey, view !== null && view.phase !== "loading");
  // What the operator can see of the open conversation, they have read.
  useSeenEntries(timeline, (ids) => {
    if (target === null || items === null) return;
    const order = readThrough(
      items.map((i) => (i._tag !== "outgoing" && ids.has(i.id) ? i.order : null)),
    );
    if (order !== null) markRead(target, order);
  });
  const turn = useMemo(() => (bot === null ? null : liveTurn(bot)), [bot]);
  const rows = useMemo(() => withLiveTurn(buildTimeline(items ?? []), turn), [items, turn]);
  const folds = useMemo(
    () => (items ?? []).flatMap((entry) => (entry._tag === "work-fold" ? [entry] : [])),
    [items],
  );
  const arrived = useArrivals(
    selectionKey,
    rows.map((row) => row.key),
    view?.phase === "ready",
  );
  const end = useConversationEnd(selectionKey, arrived, arrivalCounts(rows, arrived), () =>
    scrollToEnd(timeline),
  );
  useScrollFollow(timeline, end.follow);
  // The card the conversation's bot waits on, and where it is.
  const waitingOn = bot?.state._tag === "waiting" ? bot.state.entryId : null;
  const waitingPlace = useCardPlace(timeline, waitingOn);
  return { rows, folds, arrived, end, waitingOn, waitingPlace };
}

/**
 * Holds the page's avatars still while the conversation `selectionKey` opens
 * (`holdAvatars`): from when it is chosen until its entries are drawn
 * (`drawn`) and the browser has a moment to spare, so the frames that would
 * have moved the roster's faces go to the conversation.
 */
function useStillWhileOpening(selectionKey: string | null, drawn: boolean) {
  // The conversation that last finished opening, so reading it again later holds nothing.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (selectionKey === null) {
      opened.current = null;
      return;
    }
    if (opened.current === selectionKey) return;
    const release = holdAvatars();
    if (!drawn) return release;
    const done = () => {
      opened.current = selectionKey;
      release();
    };
    // Safari has no idle callback.
    if (typeof window.requestIdleCallback === "function") {
      const idle = window.requestIdleCallback(done, { timeout: 1500 });
      return () => {
        window.cancelIdleCallback(idle);
        release();
      };
    }
    const timer = window.setTimeout(done, 300);
    return () => {
      window.clearTimeout(timer);
      release();
    };
  }, [selectionKey, drawn]);
}
