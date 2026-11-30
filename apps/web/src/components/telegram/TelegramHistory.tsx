// SPDX-License-Identifier: AGPL-3.0-or-later
import type { IntentResult } from "@j3-bots/client-runtime";
import { isQuotable, replyInApp, telegramChatUrl } from "@j3-bots/client-runtime/presentation";
import type {
  Bot,
  EntryId,
  EntryTarget,
  MessageEntry,
  MessageQuote,
  PairBotIds,
  RoomId,
  BotId,
  TelegramSummary,
  WorkStep,
} from "@j3-bots/contracts";
import {
  CircleAlertIcon,
  BanIcon,
  CheckIcon,
  ChevronLeftIcon,
  CopyIcon,
  ExternalLinkIcon,
  type LucideIcon,
  ReplyIcon,
  UnlinkIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, type Ref, type RefObject, useEffect, useState } from "react";
import { useI18n } from "../../app/context";
import { writeClipboard } from "../../lib/clipboard";
import { cn } from "../../lib/cn";
import { useConversationView } from "../../shell/conversationView";
import type { ConversationView, ShellIntents } from "../../shell/data";
import { LiveBotAvatar } from "../avatar/mood";
import type { SecretsAccess } from "../secrets/parts";
import { Timeline, type TimelineIntents } from "../Timeline";
import { scrollToEnd, ToLatest } from "../ToLatest";
import { Button } from "../ui/button";
import { Hint } from "../ui/tooltip";
import { TelegramLinkButton } from "./parts";

/** How long Copy shows it copied, in ms. */
const COPIED_FOR = 1500;

/** What the history does: the timeline's intents, and its own over the conversation it shows and its Telegram bot. */
type HistoryIntents = TimelineIntents &
  Pick<ShellIntents, "markRead" | "loadOlder" | "revealEntry" | "telegram">;

interface TelegramHistoryProps {
  readonly bot: Bot;
  /** The bot's Telegram bot as its roster row has it; absent once it is off Telegram. */
  readonly summary: TelegramSummary | undefined;
  readonly view: ConversationView;
  readonly workSteps: (entryId: EntryId) => ReadonlyArray<WorkStep> | null;
  readonly submitting: (entryId: EntryId) => boolean;
  readonly intents: HistoryIntents;
  readonly secrets: SecretsAccess;
  /**
   * Puts a reply to a message of the history in the bot's conversation in the
   * apps; null where the server takes no quotes.
   */
  readonly onReplyInApp: ((quote: MessageQuote) => void) | null;
  readonly onOpenPair: (botIds: PairBotIds, at: EntryId | null) => void;
  readonly onOpenRoom: (roomId: RoomId) => void;
  readonly onOpenBot: (botId: BotId) => void;
  readonly onClose: () => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  readonly headingId?: string;
  /** The pane's own element, which tells whether something lies over it. */
  readonly regionRef?: Ref<HTMLDivElement>;
}

/**
 * A bot's Telegram conversation, to read (decision 0133): the same bubbles,
 * cards, notices and folded work as its conversation in the apps, under a
 * title that says where it is. Nothing is written into it from here: in
 * place of a composer a line says where the person writes to the bot, and
 * each message offers Reply in app, Copy and Open in Telegram. A question or
 * an approval waiting there is answered here as anywhere, and closes there
 * too. What the person sees of it, they have read.
 */
export function TelegramHistory({
  bot,
  summary,
  view,
  workSteps,
  submitting,
  intents,
  secrets,
  onReplyInApp,
  onOpenPair,
  onOpenRoom,
  onOpenBot,
  onClose,
  headingRef,
  headingId,
  regionRef,
}: TelegramHistoryProps) {
  const { t } = useI18n();
  const { name } = bot.profile;
  const target: EntryTarget = { _tag: "telegram", botId: bot.id };
  const chat = summary === undefined ? null : telegramChatUrl(summary.username);
  const [timeline, setTimeline] = useState<HTMLDivElement | null>(null);
  // The bot's state is its own, not one conversation's: no turn under way shows here.
  const { rows, arrived, end } = useConversationView({
    selectionKey: `telegram:${bot.id}`,
    target,
    view,
    bot: null,
    timeline,
    markRead: intents.markRead,
  });
  // Nothing reaches the bot there now; what was said stays readable here.
  const stopped: { readonly Icon: LucideIcon; readonly text: string } | null =
    summary?.blocked === true
      ? { Icon: BanIcon, text: t("telegram.history.blocked", { name }) }
      : summary?.state === "token-revoked"
        ? { Icon: UnlinkIcon, text: t("telegram.history.revoked") }
        : null;
  const empty = view.phase === "ready" && view.items.length === 0;
  // The bot's messages Telegram refused, which the person can have sent again.
  const undelivered = new Set<EntryId>(summary?.undelivered ?? []);
  const under = (message: MessageEntry): ReactNode =>
    undelivered.has(message.id) ? (
      <NotReached onRetry={() => intents.telegram.retryDelivery(bot.id, message.id)} />
    ) : null;
  const actions = (message: MessageEntry): ReactNode => (
    <>
      {onReplyInApp !== null && isQuotable(message) && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2"
          onClick={() => onReplyInApp(replyInApp(message))}
        >
          <ReplyIcon aria-hidden className="size-3.5" />
          {t("telegram.replyInApp")}
        </Button>
      )}
      {message.text !== "" && <CopyButton text={message.text} />}
      {chat !== null && (
        <Hint label={t("telegram.history.openInTelegram")} side="bottom">
          <Button
            variant="ghost-muted"
            size="icon-sm"
            className="size-7"
            aria-label={t("telegram.history.openInTelegram")}
            render={<a href={chat} target="_blank" rel="noreferrer" />}
          >
            <ExternalLinkIcon aria-hidden className="size-3.5" />
          </Button>
        </Hint>
      )}
    </>
  );

  return (
    <div ref={regionRef} data-slot="telegram-history" className="flex h-full min-h-0 flex-col">
      <header className="window-row flex h-14 shrink-0 items-center gap-1 border-b border-border window-px-2">
        <Button
          variant="ghost"
          size="icon"
          className="@tablet:hidden"
          onClick={onClose}
          aria-label={t("telegram.history.close")}
        >
          <ChevronLeftIcon className="rtl:-scale-x-100" />
        </Button>
        <div className="flex min-w-0 flex-col px-2">
          <h2
            ref={headingRef}
            id={headingId}
            tabIndex={-1}
            className="truncate text-sm font-medium outline-none"
          >
            {t("telegram.history.title", { name })}
          </h2>
          {summary !== undefined && (
            <span className="truncate text-2xs text-muted-foreground">@{summary.username}</span>
          )}
        </div>
        <span className="ms-auto flex shrink-0 items-center gap-1">
          {/* Its words are in the footer; here, where the title needs the room, its icon. */}
          {chat !== null && (
            <Hint label={t("telegram.history.openInTelegram")} side="bottom">
              <Button
                variant="ghost-muted"
                size="icon"
                aria-label={t("telegram.history.openInTelegram")}
                render={<a href={chat} target="_blank" rel="noreferrer" />}
              >
                <ExternalLinkIcon />
              </Button>
            </Hint>
          )}
          <Button
            variant="ghost-muted"
            size="icon"
            className="hidden @tablet:inline-flex"
            onClick={onClose}
            aria-label={t("telegram.history.close")}
          >
            <XIcon />
          </Button>
        </span>
      </header>
      {stopped !== null && (
        <p className="flex shrink-0 items-start gap-2 bg-blocked-surface px-4 py-2.5 text-xs text-blocked">
          <stopped.Icon aria-hidden className="mt-px size-3.5 shrink-0" />
          {stopped.text}
        </p>
      )}
      {empty ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-y-auto px-6 text-center [--avatar-cutout:var(--background)]">
          <LiveBotAvatar bot={bot} size={96} />
          <p className="display-type text-xl text-balance">{t("telegram.history.empty")}</p>
          <p className="max-w-xs text-sm text-pretty text-muted-foreground">
            {t("telegram.history.opening", { name })}
          </p>
          {chat !== null && (
            <TelegramLinkButton href={chat} variant="outline">
              {t("telegram.history.openInTelegram")}
            </TelegramLinkButton>
          )}
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={setTimeline}
            className="conversation-open flex min-h-0 flex-1 flex-col-reverse overflow-y-auto [overflow-anchor:auto]"
          >
            <div className="flex w-full flex-col px-3 py-4 @tablet:px-4">
              {view.phase === "ready" && !view.hasOlder && (
                <div className="flex flex-col items-center gap-1 px-4 pt-2 pb-4 text-center [--avatar-cutout:var(--background)]">
                  <LiveBotAvatar bot={bot} size={40} />
                  <p className="mt-1 text-sm font-medium">
                    {t("telegram.history.title", { name })}
                  </p>
                  <p className="max-w-xs text-xs text-pretty text-muted-foreground">
                    {t("telegram.history.opening", { name })}
                  </p>
                </div>
              )}
              {view.hasOlder && (
                <div className="flex justify-center pb-2">
                  <Button
                    variant="ghost-muted"
                    size="sm"
                    aria-disabled={view.loadingOlder}
                    onClick={() => {
                      if (!view.loadingOlder) intents.loadOlder(target);
                    }}
                  >
                    {view.loadingOlder ? t("timeline.loadingOlder") : t("timeline.loadOlder")}
                  </Button>
                </div>
              )}
              <Timeline
                rows={rows}
                room={null}
                workSteps={workSteps}
                submitting={submitting}
                intents={intents}
                secrets={secrets}
                arrived={arrived}
                onOpenPair={onOpenPair}
                onOpenRoom={onOpenRoom}
                onOpenBot={onOpenBot}
                quotes={{
                  reveal: (entryId) => intents.revealEntry(target, entryId),
                  drafting: null,
                }}
                recordScreen={null}
                readOnly={{ actions, cardNote: t("telegram.history.cardBoth"), under }}
              />
            </div>
          </div>
          <ToLatest end={end} onPress={() => scrollToEnd(timeline)} waiting={null} />
        </div>
      )}
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border px-4 pt-2.5 pb-[max(--spacing(2.5),env(safe-area-inset-bottom))]">
        <p className="text-xs text-muted-foreground">{t("telegram.history.readOnly", { name })}</p>
        {chat !== null && !empty && (
          <TelegramLinkButton href={chat} variant="ghost" className="-me-2">
            {t("telegram.history.openInTelegram")}
          </TelegramLinkButton>
        )}
      </footer>
    </div>
  );
}

/**
 * Under a bot's message Telegram refused: that it did not reach Telegram,
 * and Try again, which asks the server to send it once more. It goes once
 * the server says so; while asking, the button waits.
 */
function NotReached({ onRetry }: { readonly onRetry: () => Promise<IntentResult> }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  return (
    <p className="mt-1 flex items-center gap-1.5 px-1 text-xs text-blocked">
      <CircleAlertIcon aria-hidden className="size-3.5 shrink-0" />
      {t("telegram.history.notReached")}
      <Button
        variant="ghost"
        size="sm"
        className="h-6 px-1.5 text-xs"
        aria-disabled={asking}
        onClick={() => {
          if (asking) return;
          setAsking(true);
          void onRetry().finally(() => setAsking(false));
        }}
      >
        {t("telegram.history.sendAgain")}
      </Button>
    </p>
  );
}

/** Copies a message's text, and says for a moment that it did, or that it could not. */
function CopyButton({ text }: { readonly text: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = window.setTimeout(() => setCopied(null), COPIED_FOR);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const label = copied === false ? t("telegram.copyFailed") : t("telegram.copy");
  return (
    <Hint label={label} side="bottom">
      <Button
        variant="ghost-muted"
        size="icon-sm"
        className={cn("size-7", copied === false && "text-blocked")}
        aria-label={t("telegram.copy")}
        onClick={() => void writeClipboard(text).then(setCopied)}
      >
        {copied === true ? (
          <CheckIcon aria-hidden className="size-3.5" />
        ) : (
          <CopyIcon aria-hidden className="size-3.5" />
        )}
        <span role="status" className="sr-only">
          {copied === false ? t("telegram.copyFailed") : ""}
        </span>
      </Button>
    </Hint>
  );
}
