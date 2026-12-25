// SPDX-License-Identifier: AGPL-3.0-or-later
import { targetKey } from "@j3-bots/client-runtime";
import { type BotItem, openingHeld } from "@j3-bots/client-runtime/presentation";
import { heldHelloText } from "@j3-bots/client-runtime/wording";
import type { BotId, EntryId, PairBotIds, RoomId } from "@j3-bots/contracts";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";
import { useI18n, usePresentation } from "../app/context";
import { quoteInComposer } from "../components/Composer";
import { EarlierEntries } from "../components/EarlierEntries";
import { recordScreenIn } from "../components/RecordOffer";
import { openScreenWith } from "../components/ScreenOffer";
import { Timeline } from "../components/Timeline";
import { TimelineScroller } from "../components/TimelineScroller";
import { scrollToEnd, ToLatest } from "../components/ToLatest";
import { useConversationView } from "../shell/conversationView";
import type { QuickAccessData, QuickAccessIntents } from "./QuickAccess";

interface QuickConversationProps {
  readonly item: BotItem;
  readonly data: QuickAccessData;
  readonly intents: QuickAccessIntents;
  readonly shown: boolean;
  /** Each time this changes while it shows, it goes to its end; null while it does not show. */
  readonly askedFor: number | null;
  /** The bot is writing its first message, which its timeline shows. */
  readonly writingFirst: boolean;
  readonly composer: RefObject<HTMLDivElement | null>;
  readonly onOpenPair: (botIds: PairBotIds, at: EntryId | null) => void;
  readonly onOpenRoom: (roomId: RoomId) => void;
  readonly onOpenBot: (botId: BotId) => void;
}

/** One bot's conversation in quick access: one of these for each bot, so what is of one never shows in another. */
export function QuickConversation({
  item,
  data,
  intents,
  shown,
  askedFor,
  writingFirst,
  composer,
  onOpenPair,
  onOpenRoom,
  onOpenBot,
}: QuickConversationProps) {
  const ctx = usePresentation();
  const { t } = useI18n();
  const { bot, lastEntry } = item;
  const { name } = bot.profile;
  const target = { _tag: "conversation", botId: bot.id } as const;
  const view = data.conversation(target);
  // State, not a ref: what watches the timeline follows the element.
  const [timeline, setTimeline] = useState<HTMLDivElement | null>(null);
  const { drawnRows, earlier, reveal, arrived, end, waitingOn, waitingPlace, goToEntry } =
    useConversationView({
      selectionKey: targetKey(target),
      target,
      view,
      bot,
      timeline,
      // Read is what the operator saw: nothing is, on a card that is going out or out of sight.
      markRead: (asked, through) => {
        if (shown) intents.markRead(asked, through);
      },
      loadOlder: intents.loadOlder,
      revealEntry: intents.revealEntry,
    });
  const toCard = waitingPlace === "above" || waitingPlace === "below";
  const toEnd = useEffectEvent(() => timeline?.scrollTo({ top: 0, behavior: "auto" }));
  useEffect(() => {
    if (askedFor !== null) toEnd();
  }, [askedFor]);
  const held = openingHeld(bot, data.engine);

  const empty = view.phase === "ready" && view.items.length === 0 && !writingFirst;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <TimelineScroller
        ref={setTimeline}
        read={view.phase !== "loading"}
        rows={drawnRows.length}
        voices="bot"
        column="p-3"
        className={toCard ? "pb-14" : undefined}
        still
        empty={
          empty ? (
            <p className="flex flex-1 items-center justify-center px-6 text-center text-sm text-pretty text-muted-foreground">
              {held === null ? t("empty.quiet.body", { name }) : heldHelloText(name, held, ctx)}
            </p>
          ) : null
        }
      >
        {earlier !== null && <EarlierEntries scroller={timeline} earlier={earlier} />}
        <Timeline
          rows={drawnRows}
          room={null}
          workSteps={data.workSteps}
          submitting={data.submitting}
          freeAnswers={data.freeAnswers}
          openingHold={held}
          intents={intents}
          secrets={{ view: data.secrets, intents: intents.secrets }}
          arrived={arrived}
          flyFrom={composer}
          turnBot={{ bot, lastEntry }}
          onOpenPair={onOpenPair}
          onOpenRoom={onOpenRoom}
          onOpenBot={onOpenBot}
          quotes={{
            reveal,
            drafting: data.quotes
              ? {
                  drafted: data.draft(target).quotes,
                  quote: (quote) =>
                    quoteInComposer(composer.current, quote, data.draft(target).quotes, (at) =>
                      intents.quoteInDraft(target, quote, at),
                    ),
                  comments: data.quoteComments,
                }
              : null,
          }}
          recordScreen={recordScreenIn(intents.recordScreen, target)}
          openScreen={openScreenWith(intents.openScreen)}
        />
      </TimelineScroller>
      {!empty && (
        <ToLatest
          end={end}
          onPress={() => scrollToEnd(timeline)}
          waiting={
            waitingOn === null
              ? null
              : {
                  place: waitingPlace,
                  onPress: () => goToEntry(waitingOn),
                }
          }
        />
      )}
    </div>
  );
}
