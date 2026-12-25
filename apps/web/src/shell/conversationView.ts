// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Revealed } from "@j3-bots/client-runtime";
import type { Bot, EntryId, EntryOrder, EntryTarget } from "@j3-bots/contracts";
import { useEffect, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import {
  arrivalCounts,
  buildTimeline,
  liveTurn,
  readThrough,
  withLiveTurn,
} from "@j3-bots/client-runtime/presentation";
import { useArrivals, useConversationEnd } from "@j3-bots/client-runtime/react";
import { holdAvatars } from "../components/avatar/ticker";
import type { Earlier } from "../components/EarlierEntries";
import { scrollToEnd, useScrollFollow } from "../components/ToLatest";
import { noteDrawn } from "../lib/moments";
import { useCardPlace } from "../lib/useCardPlace";
import { useSeenEntries } from "../lib/useSeenEntries";
import type { ConversationView } from "./data";
import { holdsEntry, useDrawnRows } from "./drawnRows";
import { rememberedFrom, useScrollMemory } from "./scrollMemory";

/**
 * A conversation as its timeline shows it, wherever that is: its rows, with
 * the turn under way of the bot it belongs to, and those of them it draws
 * (`useDrawnRows`), with what comes before them; what just arrived at its
 * end, which settles in and is counted while the operator reads above it; the
 * view following that end, or where the operator left it scrolled up; what
 * the operator can see of it marked as read; and the card the bot waits on,
 * with where it is and the way to it.
 */
export function useConversationView({
  selectionKey,
  target,
  view,
  bot,
  timeline,
  markRead,
  loadOlder,
  revealEntry,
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
  readonly loadOlder: (target: EntryTarget) => void;
  /** Loads the conversation back to the entry, as a quote's card asks. */
  readonly revealEntry: (target: EntryTarget, entryId: EntryId) => Promise<Revealed>;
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
  const loading = view?.phase === "loading";
  // Alone, a turn under way would stand where the conversation it ends is still to be read.
  const turn = useMemo(() => (bot === null || loading ? null : liveTurn(bot)), [bot, loading]);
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
  // Back in a conversation left a moment ago, the operator reads where they left it: drawn from
  // where it was then, and scrolled there.
  const drawn = useDrawnRows(
    selectionKey,
    rows,
    selectionKey === null ? null : rememberedFrom(selectionKey),
  );
  useScrollMemory(timeline, selectionKey, view?.phase === "ready" && rows.length > 0, drawn.edge);
  const hasOlder = view?.hasOlder === true;
  const loadingOlder = view?.loadingOlder === true;
  // Sent before the conversation is read, a message shows alone, under a line that the rest is coming.
  const unread = loading && rows.length > 0;
  const earlier: Earlier | null =
    drawn.earlier || hasOlder || unread
      ? {
          edge: drawn.edge,
          loading: unread || (!drawn.earlier && loadingOlder),
          show: () => {
            if (drawn.earlier) drawn.drawEarlier();
            else if (target !== null && !loadingOlder) loadOlder(target);
          },
        }
      : null;
  /** Loads the conversation back to `entryId` and draws it, for the timeline to bring into view. */
  const reveal = async (entryId: EntryId): Promise<Revealed> => {
    if (target === null) return "missing";
    const revealed = await revealEntry(target, entryId);
    if (revealed === "shown") drawn.drawEntry(entryId);
    return revealed;
  };
  // The card the conversation's bot waits on, and where it is: above while it is loaded but not
  // drawn, since only rows above those drawn are not.
  const waitingOn = bot?.state._tag === "waiting" ? bot.state.entryId : null;
  const placeDrawn = useCardPlace(timeline, waitingOn);
  const waitingAbove =
    waitingOn !== null &&
    drawn.earlier &&
    !drawn.rows.some((row) => holdsEntry(row, waitingOn)) &&
    rows.some((row) => holdsEntry(row, waitingOn));
  const waitingPlace = waitingAbove ? "above" : placeDrawn;
  /** Brings the card of `entryId` into view, drawing it first, and gives it focus. */
  const goToEntry = (entryId: EntryId) => {
    flushSync(() => drawn.drawEntry(entryId));
    const card = timeline?.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(entryId)}"]`);
    card?.scrollIntoView({ block: "center" });
    card?.focus({ preventScroll: true });
  };
  return {
    rows,
    drawnRows: drawn.rows,
    earlier,
    reveal,
    folds,
    arrived,
    end,
    waitingOn,
    waitingPlace,
    goToEntry,
  };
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
  // The conversation that had to be read before anything of it could be drawn.
  const awaited = useRef<string | null>(null);
  useEffect(() => {
    if (selectionKey === null) {
      opened.current = null;
      return;
    }
    if (opened.current === selectionKey) return;
    const release = holdAvatars();
    if (!drawn) {
      awaited.current = selectionKey;
      return release;
    }
    const cold = awaited.current === selectionKey;
    noteDrawn((at) => ({ _tag: "conversation", key: selectionKey, at, cold }));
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
