// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Attachment, Avatar, BotId } from "@j3-bots/contracts";
import { eases, layout, springs } from "@j3-bots/design-tokens";
import { AppWindowIcon } from "lucide-react";
import { Fragment, type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { messageStatus } from "@j3-bots/client-runtime";
import {
  canReact,
  clockTime,
  type GroupPosition,
  lookingAtLine,
  type MentionName,
  type OpeningHold,
  sentQuotesShown,
  type TimelineMessage,
} from "@j3-bots/client-runtime/presentation";
import { useBotProfiles, usePresentation } from "../app/context";
import { deliveryLine, deliveryTicks, type RefusedMentions } from "@j3-bots/client-runtime/wording";
import { tintOf } from "../lib/botTint";
import { cn } from "../lib/cn";
import { play } from "../lib/motion";
import { deferred } from "../lib/deferred";
import { useFocusAfterActions } from "../lib/useFocusAfterActions";
import { FaceOf } from "./avatar/FaceOf";
import { DeliveryTicks } from "./DeliveryTicks";
import { MessageFile } from "./FileCard";
import { VoiceTranscript } from "./VoiceTranscript";
import { MessageText } from "./MessageText";
import { ElsewhereQuote, ReplyButton, SentQuoteComments, SentQuotes } from "./Quotes";
import { type OnReact, ReactButton, ReactionPills, type ReactionView } from "./Reactions";
import { ApplyThemeOffer } from "./ApplyThemeOffer";
import { RecordOffer, type RecordScreen } from "./RecordOffer";
import { type OpenScreen, ScreenOffer } from "./ScreenOffer";
import { SpeakerFace, SpeakerName, speakerGutter } from "./Speaker";
import { VisualCard } from "./VisualCard";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

// A widget is only ever in a bot's Telegram conversation, which most sessions never open.
const WidgetSummaryCard = deferred(() =>
  import("./WidgetSummaryCard").then((card) => card.WidgetSummaryCard),
).Component;

// On the speaker's side, the bottom corner tightens, pointing at who spoke, and so does the top
// corner where a bubble meets the one above it in a group.
export const operatorCorners: Record<GroupPosition, string> = {
  single: "rounded-br-sm",
  first: "rounded-br-sm",
  middle: "rounded-r-sm",
  last: "rounded-r-sm",
};
export const botCorners: Record<GroupPosition, string> = {
  single: "rounded-bl-sm",
  first: "rounded-bl-sm",
  middle: "rounded-l-sm",
  last: "rounded-l-sm",
};

/** A message's bubble, whoever wrote it: its room and its words' size. */
export const bubbleClass =
  "rounded-bubble px-3 py-1.5 text-base pointer-coarse:py-2 pointer-coarse:text-lg";

// A bot's text shows from the top down, a soft edge sweeping over it, at a reading pace: the
// bubble has its full size from the start, so nothing below it moves.
const revealMask = {
  maskImage: "linear-gradient(to bottom, #000 45%, transparent 55%)",
  maskSize: "100% 220%",
  maskRepeat: "no-repeat",
};
/**
 * A bubble's widest beside React and Reply (`--message-action` each, larger on
 * a touch screen, `gap-0.5`, `ms-1.5` from it): never so wide that they stand
 * past the conversation's edge.
 */
const besideActions =
  "max-w-[min(var(--layout-bubble-width),calc(100%-2*var(--message-action)-0.5rem))]";

const revealTime = (text: string) => Math.min(1100, Math.max(320, text.length * 6));

interface MessageBubbleProps {
  /** A message the server has, or one of the operator's still on its way from this device. */
  readonly message: TimelineMessage;
  readonly position: GroupPosition;
  /** It is a room's: the operator's ticks stand for every member it woke. */
  readonly inRoom?: boolean;
  /**
   * In a room, the bot that said it: its name over the first bubble of its
   * group, its face beside the last, by shape only, and a deleted bot's as
   * one. What the bot is doing now is not part of an old message.
   */
  readonly speaker?: BotId | null;
  /**
   * The names the message addressed, each with whose it is, which `@Name`
   * highlights; `everyone` for every member.
   */
  readonly mentionable?: ReadonlyArray<MentionName>;
  readonly onOpenAttachment: (attachment: Attachment) => void;
  /** Sends again a message that failed, or that this device could not send. */
  readonly onRetry: () => void;
  /** Takes a message this device could not send out of the conversation. */
  readonly onDiscard?: () => void;
  /** A retry is on its way: Send again takes no second one. */
  readonly submitting?: boolean;
  /**
   * What the message mentions that the server refused it for, by name: said
   * in place of the refusal. Send again then sends it without them.
   */
  readonly refusedMentions?: RefusedMentions | null;
  /** What Send again says when it sends somewhere else than the message did, as without them. */
  readonly retryLabel?: string;
  /** The bot whose color a bot's bubble takes; the neutral bubble when it is not known. */
  readonly tint?: Avatar | null;
  /**
   * It just arrived at the end of the conversation: it settles into place, the
   * operator's flying from the composer, `flyFrom`, and a bot's text revealing.
   */
  readonly arriving?: boolean;
  readonly flyFrom?: RefObject<HTMLElement | null>;
  /** What holds the bot's hello back, which a message the server says waits behind it waits for. */
  readonly openingHold?: OpeningHold | null;
  /**
   * Sets the operator's reaction on the message, or takes it off. Without it,
   * where the operator takes no part, its reactions only show; on a message
   * from a server that has no reactions, there are none.
   */
  readonly onReact?: OnReact;
  /** The reaction bar shown open from the start, as the gallery does. */
  readonly reactionView?: ReactionView;
  /**
   * Reply: quotes the message whole in the draft. Without it, as on a server
   * that takes no quotes or where the operator cannot write, it offers none.
   * `full` when the draft quotes all a message can.
   */
  readonly reply?: { readonly onReply: () => void; readonly full: boolean };
  /** The message lit as the source of a quote, still, as the gallery shows it. */
  readonly sourceLit?: boolean;
  /**
   * Where a bot's offer to record the screen leads, which shows under its
   * message. Without it, as where the operator cannot write, it shows none.
   */
  readonly recordScreen?: RecordScreen;
  /**
   * Where a bot's offer to do something on the person's screen leads, which
   * shows under its message. Without it, it shows none.
   */
  readonly openScreen?: OpenScreen;
  /**
   * What the operator can do with a message of a conversation they only read
   * here, in place of React and Reply: a bar under it that shows while the
   * pointer is on the message or focus is in it.
   */
  readonly readOnlyActions?: ReactNode;
}

/** One message: the operator's on the right and dark, a bot's on the left in a tint of its color. */
export function MessageBubble({
  message,
  position,
  inRoom = false,
  speaker = null,
  mentionable,
  onOpenAttachment,
  onRetry,
  onDiscard,
  submitting = false,
  refusedMentions = null,
  retryLabel,
  tint = null,
  arriving = false,
  flyFrom,
  openingHold = null,
  onReact,
  reactionView,
  reply,
  sourceLit = false,
  recordScreen,
  openScreen,
  readOnlyActions,
}: MessageBubbleProps) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const bots = useBotProfiles();
  const speakerProfile = speaker === null ? null : (bots.get(speaker)?.profile ?? null);
  const speakerName = speaker === null ? null : (speakerProfile?.name ?? t("bot.unknown"));
  const fromOperator = message._tag === "outgoing" || message.author._tag === "operator";
  const startsGroup = position === "single" || position === "first";
  const time = clockTime(message.createdAt, ctx);
  // Where the operator placed each file in the text. A message without text, or
  // kept before files were placed, shows its files after it.
  const placed =
    message.text !== "" && message.attachmentOffsets?.length === message.attachments.length
      ? message.attachmentOffsets
      : null;
  // A message on the server that carries its reactions takes them; one still on this device none.
  const reactions =
    message._tag === "message" && canReact(message) ? (message.reactions ?? []) : null;
  const reacting = reactions !== null && onReact !== undefined ? { reactions, onReact } : null;
  const quotes = message.quotes ?? [];
  // Passages placed in the text stand there (decision 0118); the reply, and quotes kept before
  // places were, above it. A message without text places none.
  const shownQuotes = message.text === "" ? { placed: [], above: quotes } : sentQuotesShown(quotes);
  // The pages it asks about stand where the operator put them (decision 0123), text or none.
  const pages = message.pages ?? [];
  // What a message from Telegram relays of others (decision 0133).
  const forwardedFrom = message._tag === "message" ? message.forwardedFrom : undefined;
  const repliesElsewhere = message._tag === "message" ? message.repliesElsewhere : undefined;
  // Only a bot offers, and only what this version knows.
  const recording =
    message._tag === "message" &&
    message.author._tag === "bot" &&
    message.offer?.kind === "record-screen"
      ? (recordScreen ?? null)
      : null;
  const goal = message._tag === "message" ? (message.offer?.goal?.trim() ?? "") : "";
  const onScreen =
    message._tag === "message" &&
    message.author._tag === "bot" &&
    message.offer?.kind === "use-screen" &&
    openScreen !== undefined
      ? {
          botId: message.author.botId,
          asks: goal === "" ? null : { text: goal, offer: message.id },
          screen: openScreen,
        }
      : null;
  const offeredTheme =
    message._tag === "message" &&
    message.author._tag === "bot" &&
    message.offer?.kind === "apply-theme"
      ? (message.offer.themeId ?? null)
      : null;
  const status = messageStatus(message);
  const failed = status._tag === "failed" || status._tag === "not-sent";
  // The device could not record what the server answered: a problem, though nothing to retry.
  const troubled = failed || status._tag === "unrecorded";
  const deliveryText = deliveryLine(status, { submitting, refusedMentions, openingHold }, ctx);
  const ticks = fromOperator ? deliveryTicks(status, submitting) : null;
  const hasWords =
    message.text !== "" || quotes.length > 0 || pages.length > 0 || repliesElsewhere !== undefined;
  // At the end of the message, as a messaging app has them: in its bubble when nothing follows
  // the bubble, else on the line under its files.
  const ticksInBubble =
    ticks !== null && hasWords && (placed !== null || message.attachments.length === 0);
  const ticksUnder = ticks !== null && !ticksInBubble;
  // Sent again, Send again goes; focus that was on it moves to the message, which stays whatever
  // its delivery line then says, even nothing.
  const { target, actions } = useFocusAfterActions<HTMLDivElement>(failed);
  const bubbleRef = useRef<HTMLDivElement>(null);
  // Only on mount: a message arrives once.
  const arrival = useRef(arriving);
  useLayoutEffect(() => {
    const row = target.current;
    if (!arrival.current || row === null) return;
    // Once: the server's entry takes the message over without what it flew from.
    arrival.current = false;
    const bubble = bubbleRef.current;
    const from = fromOperator ? (flyFrom?.current ?? null) : null;
    if (bubble !== null && from !== null) {
      // From where it was typed to where it lands, shrunk a little on the way.
      const start = from.getBoundingClientRect();
      const end = bubble.getBoundingClientRect();
      const dx = start.left + start.width - (end.left + end.width);
      const dy = start.top - end.top;
      play(
        bubble,
        [
          { transform: `translate(${dx}px, ${dy}px) scale(0.72)`, opacity: 0.7 },
          { transform: "none", opacity: 1 },
        ],
        springs.pop,
      );
      return;
    }
    play(
      row,
      [
        { opacity: 0, transform: "translateY(12px) scale(0.94)" },
        { opacity: 1, transform: "none" },
      ],
      springs.soft,
    );
    if (bubble !== null && !fromOperator) {
      const reveal = bubble.firstElementChild;
      if (reveal !== null) {
        play(
          reveal,
          [
            { ...revealMask, maskPosition: "0 100%" },
            { ...revealMask, maskPosition: "0 0" },
          ],
          { duration: revealTime(message.text), easing: eases.out },
        );
      }
    }
  }, [target, fromOperator, flyFrom, message.text]);
  return (
    // A reply or a quote that went to it lights the whole row (`lightSource`). Its focus ring
    // shows only to a keyboard: a click or a tap that brought it here leaves the tint alone.
    <div
      ref={target}
      tabIndex={-1}
      data-slot="message"
      data-author={fromOperator ? "operator" : "bot"}
      data-quote-target=""
      {...(sourceLit ? { "data-quote-source": "still" } : {})}
      className={cn(
        "group/message relative flex flex-col gap-1 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        fromOperator ? "origin-bottom-right items-end" : "origin-bottom-left items-start",
        startsGroup ? "mt-2" : "mt-0.5",
        speaker !== null && speakerGutter,
      )}
    >
      {speaker !== null && speakerName !== null && (
        <SpeakerName
          position={position}
          name={speakerName}
          title={speakerProfile?.title ?? ""}
          botId={speaker}
        />
      )}
      {speaker !== null && (
        <SpeakerFace position={position} botId={speaker}>
          <FaceOf botId={speaker} size={layout.speakerFace.pointer} />
        </SpeakerFace>
      )}
      {message._tag === "message" && message.visual !== undefined && (
        <VisualCard visual={message.visual} />
      )}
      {/* The bubble's width is set here, so Reply and React can stand just outside it, in room it
          leaves them: a narrow column, as quick access is, scrolls no wider for them. */}
      <div
        className={cn(
          "relative flex flex-col gap-1 empty:hidden",
          reacting !== null || reply !== undefined
            ? besideActions
            : "max-w-(--layout-bubble-width)",
          fromOperator ? "items-end" : "items-start",
        )}
      >
        {forwardedFrom !== undefined && (
          <p className="px-1 text-2xs text-muted-foreground">
            {forwardedFrom.name === ""
              ? t("message.forwarded")
              : t("message.forwardedFrom", { name: forwardedFrom.name })}
          </p>
        )}
        {hasWords && (
          <div
            ref={bubbleRef}
            data-slot="bubble"
            title={time}
            className={cn(
              "max-w-full",
              bubbleClass,
              fromOperator
                ? [
                    "origin-bottom-right bg-bubble-operator text-bubble-operator-foreground",
                    operatorCorners[position],
                  ]
                : [
                    tintOf(tint),
                    "bg-(--tint-bubble) text-bubble-bot-foreground",
                    botCorners[position],
                  ],
            )}
          >
            {/* One child, so a bot's text reveals with what it quotes. The operator's ticks end
                its last line when they fit there, else take a line of their own at its end. */}
            <div
              className={cn(
                ticksInBubble && "flex flex-wrap items-end justify-end gap-x-2 gap-y-0.5",
              )}
            >
              <div className="flex min-w-0 flex-col gap-1.5">
                {repliesElsewhere !== undefined && <ElsewhereQuote reply={repliesElsewhere} />}
                {shownQuotes.above.length > 0 && <SentQuotes quotes={shownQuotes.above} />}
                {(message.text !== "" || pages.length > 0) && (
                  <MessageText
                    text={message.text}
                    mentionable={mentionable ?? []}
                    quoted={shownQuotes.placed}
                    paged={pages}
                    {...(message._tag === "message" ? { quoteId: message.id } : {})}
                    {...(placed === null
                      ? {}
                      : {
                          placed: {
                            files: message.attachments,
                            offsets: placed,
                            onOpen: onOpenAttachment,
                          },
                        })}
                  />
                )}
                <SentQuoteComments quotes={shownQuotes.placed} />
              </div>
              {ticks !== null && ticksInBubble && (
                <DeliveryTicks
                  ticks={ticks}
                  room={inRoom}
                  className="mb-1 -me-0.5 pointer-coarse:mb-1.5"
                />
              )}
            </div>
          </div>
        )}
        {/* Files placed in the text stand there; others follow it. */}
        {placed === null &&
          message.attachments.map((attachment) => (
            <Fragment key={attachment.id}>
              <MessageFile attachment={attachment} onOpen={() => onOpenAttachment(attachment)} />
              {attachment.transcript !== undefined && (
                <VoiceTranscript transcript={attachment.transcript} />
              )}
            </Fragment>
          ))}
        {/* The widget it drew in Telegram, under its words there too. */}
        {message._tag === "message" && message.widget !== undefined && (
          <WidgetSummaryCard widget={message.widget} />
        )}
        {(reacting !== null || reply !== undefined) && (
          // Beside the bubble's last line: before the operator's, after a bot's, React nearest.
          <div
            className={cn(
              "absolute bottom-0.5 flex items-center gap-0.5",
              fromOperator ? "end-full me-1.5 flex-row-reverse" : "start-full ms-1.5",
            )}
          >
            {reacting !== null && (
              <ReactButton
                {...reacting}
                fromOperator={fromOperator}
                {...(reactionView === undefined ? {} : { defaultView: reactionView })}
              />
            )}
            {reply !== undefined && <ReplyButton {...reply} />}
          </div>
        )}
      </div>
      {readOnlyActions !== undefined && (
        // Over the top of what follows, so showing it moves nothing; kept in reach of the
        // keyboard, and shown as focus comes into it.
        <div
          className={cn(
            "pointer-events-none absolute top-full z-10 -mt-1 flex opacity-0 transition-opacity duration-(--duration-fast) ease-out group-focus-within/message:pointer-events-auto group-focus-within/message:opacity-100 group-hover/message:pointer-events-auto group-hover/message:opacity-100",
            fromOperator ? "end-0" : "start-0",
          )}
        >
          <div className="flex items-center gap-0.5 rounded-pill border border-border bg-popover p-0.5 text-popover-foreground shadow-raised">
            {readOnlyActions}
          </div>
        </div>
      )}
      {recording !== null && <RecordOffer recording={recording} />}
      {onScreen !== null && <ScreenOffer {...onScreen} />}
      {offeredTheme !== null && <ApplyThemeOffer themeId={offeredTheme} />}
      {reactions !== null && (
        <ReactionPills
          reactions={reactions}
          fromOperator={fromOperator}
          {...(onReact === undefined ? {} : { onReact })}
        />
      )}
      {fromOperator && message.lookingAt !== undefined && (
        // The window the operator wrote it over, from quick access, which went with it.
        <p className="flex max-w-(--layout-bubble-width) min-w-0 items-center gap-1 pe-1 text-2xs text-muted-foreground">
          <Icon icon={AppWindowIcon} size="xs" />
          <span className="truncate" title={lookingAtLine(message.lookingAt)}>
            {t("message.lookingAt", { window: lookingAtLine(message.lookingAt) })}
          </span>
        </p>
      )}
      {fromOperator && (
        // What the operator's message's ticks cannot say: why it waits behind the bot's hello, or
        // did not go. Its text is a live region from the moment the message is queued, so a change
        // to it, such as a failure, is announced once, and Send again is not read as part of it.
        // Empty, with no ticks of a message that has no bubble, it takes no room.
        <div
          className={cn(
            "flex max-w-(--layout-bubble-width) flex-wrap items-center justify-end gap-x-1 text-end text-2xs",
            deliveryText === null && !ticksUnder && "absolute",
          )}
        >
          <span
            role="status"
            className={cn(
              troubled && !submitting ? "text-blocked" : "text-muted-foreground",
              // Its end padding sets the text on the line Send again's text ends on.
              !failed && "pe-1",
            )}
          >
            {deliveryText}
          </span>
          {failed && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 border-0 px-1 text-2xs"
              aria-disabled={submitting}
              onClick={() => {
                if (!submitting) onRetry();
              }}
              {...actions}
            >
              {retryLabel ?? t("message.retry")}
            </Button>
          )}
          {status._tag === "not-sent" && onDiscard && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 border-0 px-1 text-2xs"
              onClick={onDiscard}
              {...actions}
            >
              {t("message.discard")}
            </Button>
          )}
          {ticks !== null && ticksUnder && (
            <DeliveryTicks ticks={ticks} room={inRoom} className="me-1 text-foreground" />
          )}
        </div>
      )}
    </div>
  );
}
