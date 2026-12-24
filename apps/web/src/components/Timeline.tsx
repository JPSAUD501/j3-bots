// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  ApprovalDecision,
  Attachment,
  Bot,
  BotId,
  BrowserHelpEntry,
  CommandId,
  ConnectorAuthEntry,
  ConversationMention,
  ElicitationAnswer,
  EntryId,
  ListingRef,
  MessageEntry,
  MessageQuote,
  NoticeEntry,
  QuestionAnswers,
  ReactionEmoji,
  Room,
  RoomId,
  RoutineId,
  WorkImageId,
  WorkStep,
} from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import * as DateTime from "effect/DateTime";
import { InfoIcon } from "lucide-react";
import {
  memo,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type IntentFailure,
  type IntentResult,
  messageStatus,
  type OutgoingMessage,
  type Readdressing,
  type Revealed,
  type RoutineCardCommand,
} from "@j3-bots/client-runtime";
import {
  type CardEntry,
  conversationMentionables,
  type EventLine as LineOfEvents,
  isQuotable,
  type QuotableMessage,
  takesReply,
  replyTo,
  conversationMentionNames,
  mentionLabel,
  latestOfLine,
  mentionedNames,
  mentionedWhoLeft,
  namedNoLonger,
  noticeSettingsBot,
  type OpeningHold,
  type OwnAppClient,
  type OwnAppSetup,
  saidDuring,
  type SecretRequestValues,
  type TimelineItem,
  trackTrigger,
} from "@j3-bots/client-runtime/presentation";
import { useBotProfiles, useBots, useI18n, usePresentation, useRooms } from "../app/context";
import { type RefusedMentions, resendLabel } from "@j3-bots/client-runtime/wording";
import { cn } from "../lib/cn";
import { reducedMotion } from "../lib/motion";
import { ApprovalCard } from "./ApprovalCard";
import { ConnectorAuthCard } from "./connectors/ConnectorCards";
import { ConnectorAskCard } from "./connectors/ConnectorAskCard";
import { ConnectorInputCard } from "./connectors/ConnectorInputCard";
import { AnsweringLine } from "./AnsweringLine";
import { RoomWork } from "./RoomWork";
import { EventLine, type OpenPair } from "./EventLine";
import { OpenMention } from "./MentionChip";
import { MessageBubble } from "./MessageBubble";
import { NeedsUpdateLine, NoticeLine } from "./NoticeLine";
import { QuestionCard } from "./QuestionCard";
import { QuoteOnSelection } from "./QuoteOnSelection";
import { type GoToQuote, lightSource, OpenQuote } from "./Quotes";
import type { RecordScreen } from "./RecordOffer";
import type { OpenScreen } from "./ScreenOffer";
import { RoutineTrack } from "./RoutineTrack";
import { BrowserHelpCard } from "./BrowserHelpCard";
import { SecretAskCard } from "./SecretAskCard";
import { SecretRequestCard } from "./SecretRequestCard";
import { SettledCard } from "./SettledCard";
import { type ConnectorAppAccess, ConnectorAppBlock } from "./ConnectorAppCard";
import type { BotAppAccess } from "./apps/access";
import { AppDeleteCard } from "./apps/AppDeleteCard";
import { ExtensionAskCard } from "./ExtensionAskCard";
import { botAppBlock } from "./apps/deferred";
import { askAccessOf, type SecretsAccess } from "./secrets/parts";
import { TimeDivider } from "./TimeDivider";
import { type TurnBot, WorkFold } from "./WorkFold";
import { Icon } from "./ui/icon";

/** What the operator can do from a timeline. Each is an intent; the client runtime carries it out. */
const BotAppBlock = botAppBlock.Component;

export interface TimelineIntents {
  readonly answerQuestion: (entryId: EntryId, answers: QuestionAnswers) => void;
  readonly dismissQuestion: (entryId: EntryId) => void;
  readonly decideApproval: (entryId: EntryId, decision: ApprovalDecision) => void;
  readonly provideSecret: (entryId: EntryId, answer: SecretRequestValues) => void;
  readonly declineSecret: (entryId: EntryId) => void;
  /** The operator did the step a bot asked for in its browser, or could not. */
  readonly answerBrowserHelp: (entryId: EntryId, outcome: "done" | "declined") => void;
  /**
   * Opens where the operator does the step `card` asks for: the bot's browser
   * on the card's tab, or on its front tab once that one closed.
   */
  readonly openBrowserHelp: (card: BrowserHelpEntry) => void;
  /** Declines a bot's ask for a secret; saving one goes to the secrets themselves. */
  readonly declineSecretAsk: (entryId: EntryId) => void;
  readonly retryNotice: (entryId: EntryId) => void;
  readonly retryMessage: (entryId: EntryId) => void;
  /** Sets the operator's reaction on a message, or takes it off with `null`. */
  readonly react: (entryId: EntryId, emoji: ReactionEmoji | null) => void;
  /**
   * Sends again a message this device could not send, addressed as
   * `readdressing` says in place of its own when given.
   */
  readonly resendMessage: (commandId: CommandId, readdressing?: Readdressing) => void;
  /** Takes a message this device could not send out of the conversation. */
  readonly discardMessage: (commandId: CommandId) => void;
  /** A fold opened: its steps are worth reading until it closes. */
  readonly openWorkFold: (entryId: EntryId) => void;
  readonly closeWorkFold: (entryId: EntryId) => void;
  readonly openAttachment: (attachment: Attachment) => void;
  /** Shows large an image a step of a bot's work looked at. */
  readonly openWorkImage: (id: WorkImageId) => void;
  readonly openRoutine: (routineId: RoutineId) => void;
  /**
   * The operator's yes or no to a routine's run, its Try again, or its Stop,
   * on the run's card; `name` is the routine's, which a failure names.
   */
  readonly routineCard: (entryId: EntryId, name: string, command: RoutineCardCommand) => void;
  readonly openConversation: (botId: BotId) => void;
  /** Opens the bot's details at its settings, which a notice names (`noticeSettingsBot`). */
  readonly openBotSettings: (botId: BotId) => void;
  /** Opens the connector's page with its sign-in started. */
  readonly signInConnector: (entry: ConnectorAuthEntry) => void;
  /** The operator's answer to a connector's request, for its server only. */
  readonly answerConnectorInput: (entryId: EntryId, answer: ElicitationAnswer) => void;
  /** Opens the page a connector's server asked the operator to open. */
  readonly openConnectorPage: (url: string) => void;
  /** An own app's setup, for a bot's ask to add a gallery entry that signs in with one. */
  readonly connectorAskSetup: (listing: ListingRef) => Promise<IntentResult<OwnAppSetup>>;
  /** The operator's yes to a bot's ask to add a connector, with their app's client when it takes one. */
  readonly allowConnectorAsk: (entryId: EntryId, client: OwnAppClient | null) => void;
  readonly declineConnectorAsk: (entryId: EntryId) => void;
  /** The apps connectors' tools opened, which the bots' replies show. */
  readonly connectorApp: ConnectorAppAccess;
  /** The apps bots made, which the bots' replies show, and their versions a line opens. */
  readonly botApps: BotAppAccess;
  /** The operator's answer to a bot's ask to delete an app: delete it, or keep it. */
  readonly answerAppDelete: (entryId: EntryId, remove: boolean) => void;
  /** The person's yes or no on a bot's ask to add or remove an extension. */
  readonly answerExtension: (entryId: EntryId, yes: boolean) => void;
}

/**
 * Reply and Quote (decision 0094), which add to the draft of the conversation
 * shown, where the server takes quotes and the operator can write there.
 */
export interface QuoteDrafting {
  /** What the draft quotes now. */
  readonly drafted: ReadonlyArray<MessageQuote>;
  /** Adds a reply or a passage to the draft, and takes the operator to the composer. */
  readonly quote: (quote: MessageQuote) => void;
  /** The server takes the operator's comment on a passage (decision 0106). */
  readonly comments: boolean;
}

/** What a timeline does with quotes. */
interface TimelineQuotes {
  /** Reads back until the quoted message `entryId` is held, which a card then goes to. */
  readonly reveal: (entryId: EntryId) => Promise<Revealed>;
  /** Null where Reply and Quote are not offered. */
  readonly drafting: QuoteDrafting | null;
}

interface TimelineProps {
  /**
   * The conversation's rows (`buildTimeline`): entries oldest first, then the
   * operator's messages still on their way.
   */
  readonly rows: ReadonlyArray<TimelineItem>;
  /**
   * In a room, the room as it is now: rooms show who said each message and
   * whom it addressed, a message refused for mentioning a member who left
   * says so, and where Send again sends it, and the end says who is answering.
   * Null in a bot's conversation, which has one speaker.
   */
  readonly room: Room | null;
  readonly workSteps: (entryId: EntryId) => ReadonlyArray<WorkStep> | null;
  /** Whether the operator's answer to a card is still on its way. */
  readonly submitting: (entryId: EntryId) => boolean;
  /**
   * Whether the server takes the operator's own words on every `ask` question
   * (`ShellData.freeAnswers`). Left out where no card is answered, as in a
   * read-only history.
   */
  readonly freeAnswers?: boolean;
  /** What holds the bot's hello back, which the operator's messages behind it wait for (`openingHeld`). */
  readonly openingHold?: OpeningHold | null;
  readonly intents: TimelineIntents;
  /** The operator's secrets, which a bot's ask for one saves to. */
  readonly secrets: SecretsAccess;
  /** The rows that just arrived at the end, by key: they settle into place as they mount. */
  readonly arrived?: ReadonlySet<string>;
  /** Where the operator's messages fly from as they arrive: the composer's field. */
  readonly flyFrom?: RefObject<HTMLElement | null>;
  /**
   * In a bot's conversation, the bot: the row of its turn under way says
   * what it is doing (`withLiveTurn`). Null in a room.
   */
  readonly turnBot?: TurnBot | null;
  /** Opens the teammate conversation a line of teammate messages leads to, at that message. */
  readonly onOpenPair: OpenPair;
  /** Opens the room a line of a bot's team, or a mention, names. */
  readonly onOpenRoom: (roomId: RoomId) => void;
  /** Opens the conversation of the bot a mention names. */
  readonly onOpenBot: (botId: BotId) => void;
  readonly quotes: TimelineQuotes;
  /**
   * Where a bot's offer to record the screen leads here (`recordScreenIn`);
   * null where the operator cannot write, which shows no offer.
   */
  readonly recordScreen: RecordScreen | null;
  /** Where a bot's offer to do something on the screen leads here (`openScreenWith`); null as for `recordScreen`. */
  readonly openScreen: OpenScreen | null;
  /**
   * A conversation the operator reads here and writes in elsewhere, as a
   * bot's Telegram conversation (decision 0133): its messages take no
   * reaction, and offer `actions` in place of React and Reply; `cardNote`
   * stands under each question and approval that waits on the operator.
   */
  readonly readOnly?: ReadOnlyTimeline;
  /**
   * A message to bring into view once the timeline holds what was read of
   * its conversation, as a quote's card does: the message a search found,
   * opened from the search (decision 0153). Null for none.
   */
  readonly openAt?: EntryId | null;
}

/** What a timeline the operator only reads offers on its messages and cards. */
interface ReadOnlyTimeline {
  readonly actions: (message: MessageEntry) => ReactNode;
  readonly cardNote: string;
  /** What stands under a message, always shown: that it did not reach where it was sent. */
  readonly under?: (message: MessageEntry) => ReactNode;
}

/** A question or an approval that waits on the operator's answer. */
const awaitsAnswer = (entry: CardEntry): boolean =>
  (entry._tag === "question" || entry._tag === "approval") && entry.status._tag === "pending";

/**
 * Every entry of a conversation or room, oldest first: bubbles, cards, folds
 * and notices, and a line for each of a kind this version does not know.
 */
export function Timeline({
  rows,
  room,
  workSteps,
  submitting,
  freeAnswers = false,
  openingHold = null,
  intents,
  secrets,
  arrived,
  flyFrom,
  turnBot = null,
  onOpenPair,
  onOpenRoom,
  onOpenBot,
  quotes,
  recordScreen,
  openScreen,
  readOnly,
  openAt = null,
}: TimelineProps) {
  const bots = useBots();
  const rooms = useRooms();
  const i18n = useI18n();
  const nameOf = (botId: BotId) => bots.get(botId)?.profile.name;
  const nameOfNamed = (named: ConversationMention) =>
    named._tag === "bot" ? nameOf(named.botId) : rooms.get(named.roomId)?.name;

  // The messages that can be quoted, by id, for a selection of their text.
  const quotable = new Map<string, QuotableMessage>();
  for (const item of rows) {
    if (item.kind === "message" && item.message._tag === "message" && isQuotable(item.message)) {
      quotable.set(item.message.id, item.message);
    }
  }
  const { drafting } = quotes;
  // A reply replaces the draft's own, and takes no room when every quote is a passage.
  const replyFull = drafting !== null && !takesReply(drafting.drafted);

  // What the rows do reads the timeline as it was last drawn, when they do it: the same functions
  // from one draw to the next, so a row whose entry did not change is not drawn again when only
  // what is around it did, as a letter typed in the composer or another entry arriving.
  const conversationBot = turnBot?.bot.id ?? null;
  const latest = useRef({ intents, quotes, onOpenPair, onOpenRoom, onOpenBot, conversationBot });
  useLayoutEffect(() => {
    latest.current = { intents, quotes, onOpenPair, onOpenRoom, onOpenBot, conversationBot };
  }, [intents, quotes, onOpenPair, onOpenRoom, onOpenBot, conversationBot]);
  const [act] = useState<RowActs>(() => ({
    intents: () => latest.current.intents,
    quote: (quote) => latest.current.quotes.drafting?.quote(quote),
    openPair: (pair, at) => latest.current.onOpenPair(pair, at),
    openRoom: (roomId) => latest.current.onOpenRoom(roomId),
    settingsBot: (notice) => noticeSettingsBot(notice, latest.current.conversationBot),
  }));
  const [openMention] = useState(
    () => (named: ConversationMention) =>
      named._tag === "bot"
        ? latest.current.onOpenBot(named.botId)
        : latest.current.onOpenRoom(named.roomId),
  );

  // A quote's card reads back to its message, then brings it into view, once its row is drawn,
  // and lights it.
  const own = useRef<HTMLDivElement>(null);
  const [goingTo, setGoingTo] = useState<EntryId | null>(null);
  const [goToQuote] = useState<GoToQuote>(
    () => (entryId: EntryId) =>
      latest.current.quotes.reveal(entryId).then((revealed) => {
        if (revealed === "shown") setGoingTo(entryId);
        return revealed;
      }),
  );
  const goingToRow =
    goingTo !== null &&
    rows.some(
      (item) =>
        item.kind === "message" && item.message._tag === "message" && item.message.id === goingTo,
    )
      ? goingTo
      : null;
  // Opened at a message: read back to it as a quote's card does.
  useEffect(() => {
    if (openAt !== null) void goToQuote(openAt);
  }, [openAt, goToQuote]);
  useLayoutEffect(() => {
    if (goingToRow === null) return;
    const row = own.current?.querySelector(`[data-seen-id="${CSS.escape(goingToRow)}"]`);
    if (row === null || row === undefined) return;
    row.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    // Focus goes with the eye, for a keyboard and a screen reader; its ring shows only where the
    // browser shows one for the keyboard (`:focus-visible`), never after a click or a tap.
    const bubble = row.firstElementChild;
    if (bubble instanceof HTMLElement) bubble.focus({ preventScroll: true });
    lightSource(row);
    setGoingTo(null);
  }, [goingToRow]);

  // In a room of bots only, and where the operator only reads, their part is to read.
  const reacts = room?.botsOnly !== true && readOnly === undefined;
  const inRoom = room?.id ?? null;

  return (
    <OpenMention value={openMention}>
      <OpenQuote value={goToQuote}>
        <div ref={own} data-slot="timeline" className="flex flex-col">
          {rows.map((item, index) => {
            const shared = { act, inRoom, reacts, readOnly, flyFrom } as const;
            const arriving = arrived?.has(item.key) === true;
            switch (item.kind) {
              case "work": {
                const { fold } = item;
                return (
                  <TimelineRow
                    key={item.key}
                    item={item}
                    arriving={arriving}
                    {...shared}
                    saidAt={saidDuring(rows, index)}
                    steps={fold === null ? null : workSteps(fold.id)}
                    live={item.live ? turnBot : null}
                  />
                );
              }
              case "app":
                return (
                  <TimelineRow
                    key={item.key}
                    item={item}
                    arriving={arriving}
                    {...shared}
                    connectorApp={intents.connectorApp}
                  />
                );
              case "bot-app":
                return (
                  <TimelineRow
                    key={item.key}
                    item={item}
                    arriving={arriving}
                    {...shared}
                    botApps={intents.botApps}
                  />
                );
              case "card":
                return (
                  <TimelineRow
                    key={item.key}
                    item={item}
                    arriving={arriving}
                    {...shared}
                    submitting={submitting(item.entry.id)}
                    {...(item.entry._tag === "question" ? { freeAnswers } : {})}
                    {...(item.entry._tag === "secret-ask" ? { secrets } : {})}
                  />
                );
              case "message": {
                const { message } = item;
                const status = messageStatus(message);
                const offers =
                  message._tag === "message" && message.author._tag === "bot"
                    ? message.offer?.kind
                    : undefined;
                return (
                  <TimelineRow
                    key={item.key}
                    item={item}
                    arriving={arriving}
                    {...shared}
                    {...(message._tag === "message" ? { submitting: submitting(message.id) } : {})}
                    {...(drafting !== null && message._tag === "message" && isQuotable(message)
                      ? { replyFull }
                      : {})}
                    {...(message._tag === "message" && status._tag === "queued"
                      ? { openingHold }
                      : {})}
                    {...(offers === "record-screen" && recordScreen !== null
                      ? { recordScreen }
                      : {})}
                    {...(offers === "use-screen" && openScreen !== null ? { openScreen } : {})}
                    {...(message._tag === "outgoing" && status._tag === "not-sent"
                      ? {
                          refusal: refusalOf(
                            message,
                            status.failure,
                            room,
                            bots,
                            rooms,
                            nameOf,
                            nameOfNamed,
                            i18n,
                          ),
                        }
                      : {})}
                  />
                );
              }
              default:
                return <TimelineRow key={item.key} item={item} arriving={arriving} {...shared} />;
            }
          })}
          {room !== null && <RoomWork room={room} />}
          {room !== null && <AnsweringLine room={room} />}
          {drafting !== null && (
            <QuoteOnSelection
              scope={own}
              messageOf={(id) => quotable.get(id)}
              drafted={drafting.drafted}
              comments={drafting.comments}
              onQuote={drafting.quote}
            />
          )}
        </div>
      </OpenQuote>
    </OpenMention>
  );
}

/** What a row does, through the timeline's props as they are when it does it. */
interface RowActs {
  readonly intents: () => TimelineIntents;
  /** Adds `quote` to the draft, where Reply and Quote are offered. */
  readonly quote: (quote: MessageQuote) => void;
  readonly openPair: OpenPair;
  readonly openRoom: (roomId: RoomId) => void;
  /** The bot whose settings a notice leads to, in this timeline's conversation (`noticeSettingsBot`). */
  readonly settingsBot: (notice: NoticeEntry["notice"]) => BotId | null;
}

/**
 * What a message this device could not send says of the mentions the server
 * refused it for, and where Send again sends it instead; null when it was
 * refused for something else.
 */
interface Refusal {
  readonly mentions: RefusedMentions;
  readonly retryLabel?: string;
  readonly readdressing: Readdressing;
}

function refusalOf(
  message: OutgoingMessage,
  failure: IntentFailure,
  room: Room | null,
  bots: ReadonlyMap<BotId, Bot>,
  rooms: ReadonlyMap<RoomId, Room>,
  nameOf: (botId: BotId) => string | undefined,
  nameOfNamed: (named: ConversationMention) => string | undefined,
  i18n: I18n,
): Refusal | null {
  const { t } = i18n;
  const { target } = message;
  if (room !== null) {
    const left = mentionedWhoLeft(failure, message.mentions, room.members);
    if (left === null) return null;
    // A member who left is named as the operator picked it, which the message keeps.
    const labelOf = (botId: BotId) =>
      message.labels.find((label) => "botId" in label && label.botId === botId)?.label ??
      nameOf(botId) ??
      t("bot.unknown");
    return {
      mentions: { _tag: "left-room", names: left.left.map(labelOf) },
      retryLabel: resendLabel(left.without, nameOf, i18n),
      readdressing: { mentions: left.without },
    };
  }
  // Refused in a bot's conversation for what it mentions: Retry leaves out what `@` no longer
  // offers there, as a room archived since the pick.
  if (target._tag !== "conversation") return null;
  const noLonger = namedNoLonger(
    failure,
    message.conversationMentions,
    conversationMentionables(target.botId, [...bots.values()], [...rooms.values()]),
  );
  if (noLonger === null) return null;
  return {
    mentions: {
      _tag: "not-mentionable",
      names: noLonger.gone.map(
        (of) =>
          mentionLabel(of, message.labels, nameOfNamed) ??
          t(of._tag === "bot" ? "bot.unknown" : "room.unknown"),
      ),
    },
    readdressing: noLonger.without,
  };
}

interface RowProps {
  readonly item: TimelineItem;
  readonly arriving: boolean;
  readonly act: RowActs;
  /** The room the timeline shows; null in a bot's conversation. */
  readonly inRoom: RoomId | null;
  /** Whether the operator reacts to messages here. */
  readonly reacts: boolean;
  readonly readOnly: ReadOnlyTimeline | undefined;
  readonly flyFrom: RefObject<HTMLElement | null> | undefined;
  /** Whether the operator's answer to the row's entry is on its way. */
  readonly submitting?: boolean;
  /** Whether a question card takes the operator's own words (`ShellData.freeAnswers`). */
  readonly freeAnswers?: boolean;
  /** Reply is offered on the message: whether the draft quotes all a message can. */
  readonly replyFull?: boolean;
  readonly openingHold?: OpeningHold | null;
  readonly recordScreen?: RecordScreen;
  readonly openScreen?: OpenScreen;
  readonly refusal?: Refusal | null;
  readonly secrets?: SecretsAccess;
  readonly connectorApp?: ConnectorAppAccess;
  readonly botApps?: BotAppAccess;
  /** A turn's row: when the bot said what it said during the turn (`saidDuring`). */
  readonly saidAt?: ReadonlyArray<number>;
  readonly steps?: ReadonlyArray<WorkStep> | null;
  readonly live?: TurnBot | null;
}

/**
 * One row of a timeline. It is drawn again only when what it shows changed:
 * its entry, its place in a group, or what the timeline offers on it.
 */
const TimelineRow = memo(function TimelineRow({
  item,
  arriving,
  act,
  inRoom,
  reacts,
  readOnly,
  flyFrom,
  submitting = false,
  freeAnswers = false,
  replyFull,
  openingHold = null,
  recordScreen,
  openScreen,
  refusal = null,
  secrets,
  connectorApp,
  botApps,
  saidAt = [],
  steps = null,
  live = null,
}: RowProps) {
  const ctx = usePresentation();
  const profiles = useBotProfiles();
  // What is not a message settles in as it mounts; a message moves itself.
  const settles = cn(arriving && "arrive origin-bottom-left");
  switch (item.kind) {
    case "divider":
      return (
        <div className={settles}>
          <TimeDivider at={item.at} />
        </div>
      );
    case "work": {
      const { fold } = item;
      return (
        <div
          {...(fold === null ? {} : { "data-seen-id": fold.id })}
          className={cn(arriving && "arrive-pop origin-left")}
        >
          <WorkFold
            fold={fold}
            live={live}
            saidAt={saidAt}
            steps={steps}
            onOpenImage={(id) => act.intents().openWorkImage(id)}
            onOpenChange={(open) => {
              if (fold === null) return;
              if (open) act.intents().openWorkFold(fold.id);
              else act.intents().closeWorkFold(fold.id);
            }}
          />
        </div>
      );
    }
    case "app":
      return (
        <div data-seen-id={item.id} className={settles}>
          {connectorApp !== undefined && <ConnectorAppBlock app={item.app} access={connectorApp} />}
        </div>
      );
    case "bot-app": {
      const { entry } = item;
      return (
        <div data-seen-id={entry.id} className={settles}>
          {botApps !== undefined && (
            <BotAppBlock app={entry.app} madeBy={entry.author.botId} access={botApps} />
          )}
        </div>
      );
    }
    case "event":
      return (
        <div data-seen-id={latestOfLine(item.line).id} className={settles}>
          <EventLine
            line={item.line}
            room={inRoom}
            onOpenRoutine={(routineId) => act.intents().openRoutine(routineId)}
            onOpenPair={act.openPair}
            onOpenRoom={act.openRoom}
            onOpenAppVersions={(appId) =>
              act.intents().botApps.show({ _tag: "app", appId, versions: true })
            }
          />
        </div>
      );
    case "unknown":
      return (
        <div data-seen-id={item.id} className={settles}>
          <NeedsUpdateLine />
        </div>
      );
    case "message": {
      const { message } = item;
      // A room message highlights only whom it addressed, and one in a bot's conversation what
      // it mentions, by the names they were picked by when known: the server's entry keeps no
      // names picked, so what it mentions goes by its name now.
      const nameOf = (botId: BotId) => ctx.botName(botId) ?? undefined;
      const labels = message._tag === "outgoing" ? message.labels : [];
      const mentionable =
        inRoom === null
          ? conversationMentionNames(message.conversationMentions, labels, (named) =>
              named._tag === "bot"
                ? nameOf(named.botId)
                : (ctx.roomName(named.roomId) ?? undefined),
            )
          : mentionedNames(message.mentions, labels, nameOf);
      // One element, under one key, from Send to the server's entry, so nothing in the bubble
      // loses focus when the entry arrives; the entry id it gains then makes it count toward the
      // read mark.
      if (message._tag === "outgoing") {
        return (
          <div>
            <MessageBubble
              message={message}
              position={item.position}
              inRoom={inRoom !== null}
              arriving={arriving}
              {...(flyFrom === undefined ? {} : { flyFrom })}
              mentionable={mentionable}
              onOpenAttachment={(attachment) => act.intents().openAttachment(attachment)}
              onRetry={() =>
                refusal === null
                  ? act.intents().resendMessage(message.commandId)
                  : act.intents().resendMessage(message.commandId, refusal.readdressing)
              }
              onDiscard={() => act.intents().discardMessage(message.commandId)}
              {...(refusal === null
                ? {}
                : {
                    refusedMentions: refusal.mentions,
                    ...(refusal.retryLabel === undefined ? {} : { retryLabel: refusal.retryLabel }),
                  })}
            />
          </div>
        );
      }
      const { author } = message;
      return (
        <div data-seen-id={message.id}>
          <MessageBubble
            message={message}
            position={item.position}
            inRoom={inRoom !== null}
            arriving={arriving}
            tint={
              author._tag === "bot" ? (profiles.get(author.botId)?.profile.avatar ?? null) : null
            }
            speaker={inRoom === null || author._tag !== "bot" ? null : author.botId}
            mentionable={mentionable}
            onOpenAttachment={(attachment) => act.intents().openAttachment(attachment)}
            onRetry={() => act.intents().retryMessage(message.id)}
            {...(reacts
              ? {
                  onReact: (emoji: ReactionEmoji | null) => act.intents().react(message.id, emoji),
                }
              : {})}
            {...(replyFull === undefined || !isQuotable(message)
              ? {}
              : { reply: { onReply: () => act.quote(replyTo(message)), full: replyFull } })}
            {...(recordScreen === undefined ? {} : { recordScreen })}
            {...(openScreen === undefined ? {} : { openScreen })}
            {...(readOnly === undefined ? {} : { readOnlyActions: readOnly.actions(message) })}
            submitting={submitting}
            openingHold={openingHold}
          />
          {readOnly?.under?.(message)}
        </div>
      );
    }
    case "card": {
      const { entry } = item;
      return (
        <SettledCard entry={entry} className={settles}>
          <Card
            entry={entry}
            submitting={submitting}
            freeAnswers={freeAnswers}
            act={act.intents}
            settingsBot={act.settingsBot}
            secrets={secrets}
          />
          {readOnly !== undefined && awaitsAnswer(entry) && (
            <p className="mt-1.5 flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
              <Icon icon={InfoIcon} size="sm" />
              {readOnly.cardNote}
            </p>
          )}
        </SettledCard>
      );
    }
  }
}, sameRowProps);

/** `keys`, which must name every key of `T`: a key left out fails to type. */
const everyKey =
  <T,>() =>
  <const K extends ReadonlyArray<keyof T>>(
    keys: K & ([Exclude<keyof T, K[number]>] extends [never] ? unknown : never),
  ): K =>
    keys;

/** Every prop of a row, which `sameRowProps` compares. */
const ROW_PROPS = everyKey<RowProps>()([
  "item",
  "arriving",
  "act",
  "inRoom",
  "reacts",
  "readOnly",
  "flyFrom",
  "submitting",
  "freeAnswers",
  "replyFull",
  "openingHold",
  "recordScreen",
  "openScreen",
  "refusal",
  "secrets",
  "connectorApp",
  "botApps",
  "saidAt",
  "steps",
  "live",
]);

/** Whether a row would draw the same: the same entries in the same place, offered the same. */
function sameRowProps(before: RowProps, after: RowProps): boolean {
  for (const key of ROW_PROPS) {
    if (key === "item") {
      if (!sameItem(before.item, after.item)) return false;
    } else if (key === "saidAt") {
      if (!sameNumbers(before.saidAt ?? [], after.saidAt ?? [])) return false;
    } else if (!Object.is(before[key], after[key])) return false;
  }
  return true;
}

const sameNumbers = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) =>
  a.length === b.length && a.every((n, i) => n === b[i]);

/**
 * Whether two rows show the same: each row is made afresh whenever the
 * conversation's rows are, but what it holds comes from entries the
 * conversation keeps until they change.
 */
function sameItem(a: TimelineItem, b: TimelineItem): boolean {
  if (a === b) return true;
  if (a.key !== b.key) return false;
  switch (a.kind) {
    case "divider":
      return b.kind === "divider" && DateTime.toEpochMillis(a.at) === DateTime.toEpochMillis(b.at);
    case "message":
      return b.kind === "message" && a.message === b.message && a.position === b.position;
    case "card":
      return b.kind === "card" && a.entry === b.entry;
    case "event":
      return b.kind === "event" && sameLine(a.line, b.line);
    case "work":
      return b.kind === "work" && a.fold === b.fold && a.live === b.live;
    case "app":
      return b.kind === "app" && a.app === b.app && a.id === b.id && a.order === b.order;
    case "bot-app":
      return b.kind === "bot-app" && a.entry === b.entry;
    case "unknown":
      return b.kind === "unknown" && a.id === b.id && a.order === b.order;
  }
}

const sameEntries = <T,>(a: ReadonlyArray<T>, b: ReadonlyArray<T>) =>
  a.length === b.length && a.every((entry, i) => entry === b[i]);

/** Whether two lines tell the same entries: a joined line is made afresh each time. */
function sameLine(a: LineOfEvents, b: LineOfEvents): boolean {
  if (a === b) return true;
  if (a._tag === "teammates")
    return b._tag === "teammates" && sameEntries(a.run.entries, b.run.entries);
  if (a._tag === "routines") return b._tag === "routines" && sameEntries(a.changes, b.changes);
  if (a._tag === "screen-runs") return b._tag === "screen-runs" && sameEntries(a.runs, b.runs);
  return b._tag === a._tag && "entry" in b && a.entry === b.entry;
}

/** What opens the settings a notice names, or null for a notice that names none. */
const settingsOpener = (botId: BotId | null, act: () => TimelineIntents) =>
  botId === null ? null : () => act().openBotSettings(botId);

/** One card or notice: what the bot asks of the operator, or something that stopped. */
function Card({
  entry,
  submitting,
  freeAnswers,
  act,
  settingsBot,
  secrets,
}: {
  entry: CardEntry;
  /** Whether the operator's answer to it is on its way. */
  submitting: boolean;
  /** Whether a question takes the operator's own words (`ShellData.freeAnswers`). */
  freeAnswers: boolean;
  /** What the operator can do from the timeline, as it is when they do it. */
  act: () => TimelineIntents;
  settingsBot: RowActs["settingsBot"];
  /** The operator's secrets, for a bot's ask for one. */
  secrets: SecretsAccess | undefined;
}) {
  switch (entry._tag) {
    case "question":
      return (
        <QuestionCard
          entry={entry}
          onAnswer={(answers) => act().answerQuestion(entry.id, answers)}
          onDismiss={() => act().dismissQuestion(entry.id)}
          submitting={submitting}
          freeAnswers={freeAnswers}
        />
      );
    case "approval":
      return (
        <ApprovalCard
          entry={entry}
          onDecide={(decision) => act().decideApproval(entry.id, decision)}
          submitting={submitting}
        />
      );
    case "secret-request":
      return (
        <SecretRequestCard
          entry={entry}
          onProvide={(answer) => act().provideSecret(entry.id, answer)}
          onDecline={() => act().declineSecret(entry.id)}
          submitting={submitting}
        />
      );
    case "browser-help":
      return (
        <BrowserHelpCard
          entry={entry}
          onOpen={() => act().openBrowserHelp(entry)}
          onDone={() => act().answerBrowserHelp(entry.id, "done")}
          onDecline={() => act().answerBrowserHelp(entry.id, "declined")}
          submitting={submitting}
        />
      );
    case "secret-ask":
      return (
        secrets !== undefined && (
          <SecretAskCard
            entry={entry}
            secrets={askAccessOf(secrets)}
            onDecline={() => act().declineSecretAsk(entry.id)}
            submitting={submitting}
          />
        )
      );
    case "connector-auth":
      return <ConnectorAuthCard entry={entry} onSignIn={() => act().signInConnector(entry)} />;
    case "connector-input":
      return (
        <ConnectorInputCard
          entry={entry}
          onAnswer={(answer) => act().answerConnectorInput(entry.id, answer)}
          onOpenPage={(url) => act().openConnectorPage(url)}
          submitting={submitting}
        />
      );
    case "connector-ask":
      return (
        <ConnectorAskCard
          entry={entry}
          setup={(listing) => act().connectorAskSetup(listing)}
          onAllow={(client) => act().allowConnectorAsk(entry.id, client)}
          onDecline={() => act().declineConnectorAsk(entry.id)}
          onOpenPage={(url) => act().openConnectorPage(url)}
          submitting={submitting}
        />
      );
    case "bot-app-delete":
      return (
        <AppDeleteCard
          entry={entry}
          onDelete={() => act().answerAppDelete(entry.id, true)}
          onKeep={() => act().answerAppDelete(entry.id, false)}
          submitting={submitting}
        />
      );
    case "browser-extension":
      return (
        <ExtensionAskCard
          entry={entry}
          onAnswer={(yes) => act().answerExtension(entry.id, yes)}
          submitting={submitting}
        />
      );
    case "routine-change":
    case "event-routine-change":
    case "watch-routine-change":
      return (
        <RoutineTrack
          entryId={entry.id}
          name={entry.name}
          trigger={
            entry._tag === "event-routine-change"
              ? trackTrigger(entry.trigger, entry.connector)
              : entry.trigger
          }
          owner={entry.author._tag === "bot" ? entry.author.botId : null}
          steps={entry.steps}
          run={null}
        />
      );
    case "routine-run":
    case "event-routine-run":
    case "watch-routine-run": {
      const { run } = entry;
      return (
        <RoutineTrack
          entryId={entry.id}
          name={entry.name}
          trigger={
            entry._tag === "event-routine-run"
              ? trackTrigger(entry.trigger, entry.connector)
              : entry.trigger
          }
          owner={entry.author.botId}
          steps={[]}
          run={run}
          submitting={submitting}
          onAnswer={(step, choice, note) =>
            act().routineCard(entry.id, entry.name, {
              _tag: "answer",
              runId: run.id,
              step,
              choice,
              note,
            })
          }
          onRetry={() => act().routineCard(entry.id, entry.name, { _tag: "retry", runId: run.id })}
          onStop={() => act().routineCard(entry.id, entry.name, { _tag: "stop", runId: run.id })}
        />
      );
    }
    case "notice":
      return (
        <NoticeLine
          entry={entry}
          onOpenSettings={settingsOpener(settingsBot(entry.notice), act)}
          onRetry={() => act().retryNotice(entry.id)}
          onOpenConversation={() => {
            if (entry.notice._tag === "waiting-in-conversation") {
              act().openConversation(entry.notice.botId);
            }
          }}
        />
      );
  }
}
