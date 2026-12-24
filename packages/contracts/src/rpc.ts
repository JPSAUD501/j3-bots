// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { AttachmentOffsets, BotFile, MessageAttachments } from "./attachment.ts";
import { SkillRpcs } from "./skill.ts";
import { TailscaleRpcs } from "./tailscale.ts";
import { BookmarkRpcs } from "./bookmark.ts";
import { TabGroupRpcs } from "./tabGroup.ts";
import { BotAppRpcs } from "./botApp.ts";
import { Pins, PinsVersion } from "./pin.ts";
import { MessageSearchRpcs } from "./search.ts";
import { ThemeRpcs } from "./theme.ts";
import { VoiceRpcs } from "./voice.ts";
import {
  AttachmentId,
  BotId,
  CommandId,
  ConnectorId,
  DeviceId,
  EffortLevel,
  EntryId,
  EntryOrder,
  Label,
  Language,
  ModelId,
  NonNegativeInt,
  ProviderId,
  RoomId,
  RoutineId,
  RoutineRunId,
  SectionId,
  Sequence,
} from "./base.ts";
import { AvatarChoice, Bot, ModelChoice, PermissionMode, Profile } from "./bot.ts";
import {
  BrowserFormOffer,
  BrowserLoginOffer,
  BrowserSignIns,
  BrowserSite,
  BrowserTabRef,
  BrowserTabs,
  BrowserWebAddress,
  SharedBrowserTabs,
} from "./browser.ts";
import {
  CommandLine,
  Connector,
  ConnectorFieldValues,
  ConnectorGrant,
  ConnectorListing,
  ConnectorListingDetails,
  ConnectorPrompt,
  ConnectorSource,
  ListingRef,
  OAuthClientInput,
  PromptArguments,
  SignInCallback,
  SignInRedirect,
  SignInStarted,
} from "./connector.ts";
import {
  ConnectorAppAnswer,
  ConnectorAppContext,
  ConnectorAppContextOutcome,
  ConnectorAppResourceUri,
  ConnectorAppToolName,
  ConnectorAppView,
  ConnectorAppViewId,
} from "./connectorApp.ts";
import { Device, PairingCode } from "./device.ts";
import { ElicitationAnswer } from "./elicitation.ts";
import {
  EngineStatus,
  LaunchArguments,
  MAX_CUSTOM_MODELS,
  MAX_PROVIDER_VARIABLES,
  MAX_USAGE_TURNS,
  ProviderPath,
  ProviderVariableChange,
  UsageTurn,
} from "./engineStatus.ts";
import {
  ApprovalDecision,
  BrowserHelpEntry,
  EntryPreview,
  EntryTarget,
  AppTarget,
  ClientVia,
  LookingAt,
  MAX_SECRET_ASK_VALUES,
  ConversationMentions,
  MessagePages,
  QuoteRequests,
  Mentions,
  MessageText,
  PREVIEW_LENGTH,
  QuestionAnswers,
  ReactionEmoji,
  ReceivedEntry,
  SecretRequestAnswer,
  SecretRequestFieldId,
  WorkStep,
} from "./entry.ts";
import { CommandError, Conflict, ConnectorCommandError, NotFound } from "./errors.ts";
import { ServerOrigin } from "./link.ts";
import { LittleOneHistory } from "./littleOneHistory.ts";
import { LittleOneId } from "./work.ts";
import {
  MemoryDocument,
  MemoryFile,
  MemoryPath,
  MemoryRevision,
  MemoryScope,
  MemoryText,
} from "./memory.ts";
import { PairBotIds, PairSeq, TeammateMessage, TeammatePair } from "./pair.ts";
import { ReadingListRpcs } from "./readingList.ts";
import { Room, RoomMembers, RoomName } from "./room.ts";
import {
  OwnTrigger,
  ReadTrigger,
  Routine,
  RoutineAnswer,
  RoutineNotice,
  RoutineInstruction,
  RoutineRun,
} from "./routine.ts";
import {
  HarnessLocation,
  ProviderConnectionOutcome,
  ProviderConnectionRequest,
  ProviderSignInStatus,
  SignInHarness,
} from "./provider.ts";
import {
  AutofillEntry,
  CheckupReport,
  FormKind,
  FormOfferMatch,
  FormSaveOutcome,
  ImportedAddress,
  ImportedCard,
  MAX_IMPORTED_ADDRESSES,
  MAX_IMPORTED_CARDS,
  AddressesImported,
  LoginAccount,
  LoginCandidate,
  LoginMatch,
  MAX_LOGIN_MATCHES,
  LoginOfferMatch,
  LoginSaveOutcome,
  OfferLeak,
  PersonFillOutcome,
  PersonSignInOutcome,
  PersonFormOutcome,
  SavedAddress,
  SavedCard,
  Secret,
  SecretAccess,
  SecretChanges,
  SecretDraft,
  SecretField,
  SecretForYou,
  SecretId,
  SecretName,
  SecretsStatus,
  SecretValue,
  TotpPreview,
} from "./secrets.ts";
import { Section, SectionName } from "./section.ts";
import { Settings, SettingsChange, TimeZone } from "./settings.ts";
import { T3CodeRpcs } from "./t3code.ts";
import { TelegramRpcs, TelegramSummary } from "./telegram.ts";
import { ClientTelemetryEvent, MAX_SENT_TELEMETRY_EVENTS, TelemetryClient } from "./telemetry.ts";
import { BotTemplate, TemplateTooLarge } from "./template.ts";

// ---------------------------------------------------------------------------
// Conventions
//
// Every RPC here runs on the socket at `HTTP_PATHS.rpc`, which is authenticated
// once, at the upgrade, and belongs to one device for its whole life. Revoking
// that device closes the socket. A request that fails unexpectedly fails alone,
// with a generic defect: the socket and its other subscriptions carry on.
//
// Subscriptions (`*.subscribe`) send the current state first and then changes.
// Changes carry whole entities, never deltas: the client upserts by id. Only
// `entries.subscribe` and `routines.subscribe` resume: each frame carries a
// sequence, and a client that passes the last one it applied as `after` gets
// only what changed since, or a snapshot when the server cannot replay that far
// (see `entries.subscribe`). `roster.subscribe` resumes from a version of its
// own, on a server that says so (see there). The engine status is small and
// always starts with a snapshot.
//
// Commands carry a client-generated `commandId`. Sending the same command again
// with the same id has no further effect and returns the first result, so a
// client retries freely after a dropped connection. `secret.provide`,
// `provider.connect`, the secrets' requests and the connector requests that
// carry a value or a sign-in are the exceptions: what they carry must never be
// stored, so they have no receipt (see there).
//
// A client offers sections, a bot's `sectionId` and `entries.markUnread` only
// once a roster snapshot carries `sections`, and `@` in a bot's conversation
// only once it carries `conversationMentions`, Reply and Quote only once it
// carries `quotes`, a comment on a quoted passage only once it carries
// `quoteComments`, to record the screen only once it carries
// `screenRecordings`, writes down a recording's voice only once it carries
// `recordingTranscripts`, offers saved themes only once it carries `themes`,
// bookmarks only once it carries `bookmarks`, the reading list only once
// it carries `readingList`, saved tab groups only once it carries
// `tabGroups`, bot apps only once it
// carries `apps`, the messages a search finds only once it carries
// `messageSearch`, its own words on any bot's question only once it carries
// `freeAnswers`, and the desktop app lets bots use its computer only once it
// carries `computers` (docs/architecture/clients.md,
// "Protocol compatibility").
// ---------------------------------------------------------------------------

const after = { after: Schema.NullOr(Sequence) };
const command = { commandId: CommandId };

export const RosterItem = Schema.Union([
  Schema.TaggedStruct("bot", {
    bot: Bot,
    lastEntry: Schema.NullOr(EntryPreview),
    /**
     * When the last message there was sent (`entryStanding`), in either of the
     * bot's conversations, a run of its routine last asked for a yes, or the
     * bot last came on the operator's screen, which places the row; null while
     * there is none, and the row then stands by when it was created.
     */
    lastActivityAt: Schema.NullOr(Schema.DateTimeUtc),
    /**
     * A bot or J3 Bots wrote something there after the operator's read mark
     * that makes it unread (`entryStanding`).
     */
    unread: Schema.Boolean,
    /**
     * The bot's Telegram conversation, when the bot has a Telegram bot: only
     * from a server whose snapshot carries `telegram`.
     */
    telegram: Schema.optionalKey(TelegramSummary),
  }),
  Schema.TaggedStruct("room", {
    room: Room,
    lastEntry: Schema.NullOr(EntryPreview),
    /**
     * As a bot's: when the last message in the room was sent. A room the
     * operator just formed has its creation here until its team speaks.
     */
    lastActivityAt: Schema.NullOr(Schema.DateTimeUtc),
    unread: Schema.Boolean,
  }),
]);
export type RosterItem = typeof RosterItem.Type;

export const RosterItemKey = Schema.Union([
  Schema.TaggedStruct("bot", { botId: BotId }),
  Schema.TaggedStruct("room", { roomId: RoomId }),
]);
export type RosterItemKey = typeof RosterItemKey.Type;

const HistoryLimit = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }));

/**
 * Where a roster stands (decision 0157): what a frame of `roster.subscribe`
 * is current at, and what a client passes back as `after` to resume. Clients
 * keep it as it is and never read into it.
 */
export const RosterVersion = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(100),
).pipe(Schema.brand("RosterVersion"));
export type RosterVersion = typeof RosterVersion.Type;

/**
 * What a frame that stands for the whole roster says beside its rows: the
 * sections, the Pinned strip, what the server serves, and where the roster
 * stands.
 */
const rosterWhole = {
  sections: Schema.optionalKey(Schema.Array(Section)),
  /**
   * The Pinned strip, first to last, from a server that orders it
   * (decision 0132): bots, rooms and apps together. `Bot.pinned` and
   * `Room.pinned` say the same of each, for a client that predates it;
   * a client that has `pins` draws the strip in this order.
   */
  pins: Schema.optionalKey(Pins),
  /** The strip's version, with `pins`: what `pins.arrange` names. */
  pinsVersion: Schema.optionalKey(PinsVersion),
  /**
   * Always `true` from a server that takes `message.send`'s
   * `conversationMentions`; a client offers `@` in a bot's
   * conversation only then.
   */
  conversationMentions: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that takes `message.send`'s `quotes`;
   * a client offers Reply and Quote only then.
   */
  quotes: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that takes a comment on a quoted
   * passage (`QuoteRequest`'s `comment`); a client offers one only
   * then.
   */
  quoteComments: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that takes `message.send`'s `pages`
   * (decision 0123); a client puts a page the operator asks about in
   * the draft as a chip only then, and as its address otherwise.
   */
  pages: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that takes screen recordings at
   * `HTTP_PATHS.recordingUploads`; a client offers to record the
   * screen only then.
   */
  screenRecordings: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server whose voice socket takes `start`'s
   * `transcript` (`VoiceClientFrame`); the desktop app writes down a
   * screen recording's voice through it only then.
   */
  recordingTranscripts: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that serves the computer link
   * (`HTTP_PATHS.computerLink`, decision 0143); the desktop app offers
   * to let bots use its computer only then.
   */
  computers: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that serves the screen link
   * (`HTTP_PATHS.screenLink`, decision 0192); the desktop app offers to
   * have a bot on the screen only then.
   */
  screenRuns: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that serves `ThemeRpcs` and takes
   * `say`'s theme offer; a client offers saved themes, the server's
   * default and Create from colors only then.
   */
  themes: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that takes `room.form`, `room.join` and
   * `room.undoJoin`; a client offers to form a room by dropping a bot on
   * another, or on a room, only then.
   */
  formsRooms: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that runs J3 Bots' own browsers
   * (decision 0110): it serves `browser.subscribeAll`, `browser.open`
   * and `browser.close`, names the bot of each pointer, and takes page
   * input with no `take` first. A client shows every tab, offers to
   * open and close them, and lets the page be used by touching it only
   * then.
   */
  sharedBrowser: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that serves `browser.hold`; the desktop app
   * offers Wait for me, Now and Continue in its browser only then.
   */
  browserHolds: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that keeps the person's bookmarks
   * (decision 0113) and serves `BookmarkRpcs`; a client shows and
   * changes bookmarks only then.
   */
  bookmarks: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that keeps the reading list (decision
   * 0168) and serves `ReadingListRpcs`; a client shows it only then.
   */
  readingList: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that keeps the person's saved tab groups
   * (decision 0174) and serves `TabGroupRpcs`; a client saves a group and
   * shows the saved ones only then.
   */
  tabGroups: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that keeps bot apps (decision 0131)
   * and serves `BotAppRpcs`; a client shows apps, their Pinned tiles
   * and the Apps page only then.
   */
  apps: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that serves `secrets.matchLogins`; a
   * client tells a login it would bring in from one already saved
   * only then.
   */
  loginMatches: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that connects the person's own T3 Code
   * (decision 0116): it serves `T3CodeRpcs` and takes
   * `connectors.subscribe`'s `withLoopback`. A client sends that
   * payload only then, since an older server's `connectors.subscribe`
   * takes none and refuses one.
   */
  t3Code: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that saves and fills the person's
   * logins from a desktop's browser (decision 0114): it serves
   * `secrets.matchOffer`, `secrets.saveFromTab`, `secrets.accountsForTab`
   * and `secrets.fillTab`,
   * and keeps whether a login is for the person. A client offers to
   * save and fill logins, and the "for you" switch, only then.
   */
  personLogins: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that signs in with the person's saved login
   * where a site asks over HTTP in a desktop's browser (decision 0162): it
   * serves `secrets.signInTab`. A client offers the person's logins in the
   * sign-in only then.
   */
  siteSignIns: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that runs Password Checkup (decision
   * 0176): it serves `secrets.checkup`, `secrets.runCheckup` and
   * `secrets.checkOffer`. A client shows the checkup, and warns after a
   * sign-in with a leaked password, only then.
   */
  passwordCheckup: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that keeps addresses (decision 0144):
   * it lists them to a client that asks (`secrets.list` with
   * `withAddresses`), serves `secrets.revealAddress`,
   * `secrets.autofillForTab`, `secrets.fillFormTab`,
   * `secrets.matchFormOffer` and `secrets.saveFormFromTab`, and gives
   * bots `fill_form`. A client shows addresses only then.
   */
  addresses: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that keeps cards (decision 0146): it
   * lists them to a client that asks (`secrets.list` with
   * `withCards`), serves `secrets.revealCard` and
   * `secrets.importCards`, and takes `card` wherever a form's kind
   * goes. A client shows cards only then.
   */
  cards: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that has Telegram as a channel
   * (decision 0133): it serves `TelegramRpcs`, carries a bot's
   * `telegram` summary, and serves a bot's Telegram conversation as an
   * `EntryTarget` of its own. A client shows Telegram, and asks for a
   * `telegram` target, only then.
   */
  telegram: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that searches the words of messages
   * (decision 0153) and serves `messages.search`; a client offers the
   * messages a search finds only then, and otherwise searches the
   * names it holds alone.
   */
  messageSearch: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Always `true` from a server that takes a typed answer to every
   * `ask` question, beside a choice or instead of one, whatever the
   * question's `acceptsText` says. A client offers the operator's own
   * words on such a card only then; on an `engine` question it still
   * follows `acceptsText`, which says whether the harness takes them.
   */
  freeAnswers: Schema.optionalKey(Schema.Literal(true)),
  /**
   * The version this frame is current at, from a server that resumes the
   * roster (`ServerInfo.rosterResume`): a client that keeps the rows as of
   * this frame passes it as `after`.
   */
  version: Schema.optionalKey(RosterVersion),
};

/**
 * Everything the roster holds, as the server sends it first, with what the
 * server serves beside it. A client may keep the latest on the device and
 * show it until the next one arrives.
 */
export const RosterSnapshot = Schema.TaggedStruct("snapshot", {
  items: Schema.Array(RosterItem),
  ...rosterWhole,
});
export type RosterSnapshot = typeof RosterSnapshot.Type;

/**
 * The roster resumed from a version the client holds (decision 0157): the
 * rows of every bot and room that changed since, as they are now, and those
 * gone since, with everything else a snapshot says, whole. Applied to the
 * rows the client held at that version, it makes the roster a snapshot would
 * give.
 */
export const RosterResumed = Schema.TaggedStruct("resumed", {
  upsert: Schema.Array(RosterItem),
  remove: Schema.Array(RosterItemKey),
  ...rosterWhole,
  version: RosterVersion,
});
export type RosterResumed = typeof RosterResumed.Type;

/**
 * Who the operator has, and what each is doing. `sections` are every section,
 * in the operator's order: always in a snapshot from a server that has them,
 * and in a change only when the sections themselves changed, replacing the
 * ones the client holds. A section's bots change as upserted bots. `pins` is
 * the Pinned strip in its order, sent the same way: in every snapshot from a
 * server that has it, and in a change only when the strip changed.
 *
 * A server whose `ServerInfo` says `rosterResume` sends with each frame the
 * `version` it is current at, and takes the last one a client applied as
 * `after`: it then starts with `resumed` in place of the snapshot, or with a
 * snapshot when it cannot resume from that version (its run has ended since,
 * as a restart ends it). A client sends a payload only to such a server: an
 * older one takes none.
 */
export const RosterRpcs = RpcGroup.make(
  Rpc.make("roster.subscribe", {
    payload: Schema.NullishOr(Schema.Struct({ after: Schema.optionalKey(RosterVersion) })),
    success: Schema.Union([
      RosterSnapshot,
      RosterResumed,
      Schema.TaggedStruct("changed", {
        upsert: Schema.Array(RosterItem),
        remove: Schema.Array(RosterItemKey),
        sections: Schema.optionalKey(Schema.Array(Section)),
        /** The whole Pinned strip again, only when it changed, with its version. */
        pins: Schema.optionalKey(Pins),
        pinsVersion: Schema.optionalKey(PinsVersion),
        /** The version the roster stands at with this change applied, as a snapshot's. */
        version: Schema.optionalKey(RosterVersion),
      }),
    ]),
    stream: true,
  }),
  /**
   * Sets the Pinned strip, first to last, as the operator arranged it: what
   * it leaves out is unpinned. Something hidden or an archived app is left
   * out of it, and something that no longer exists refuses the whole order
   * (`Invalid("pins")`). `version` is the strip's version the order was made
   * from; once the strip has changed since, nothing changes
   * (`Conflict("pins-stale")`), and the client arranges it again from the
   * strip as it is now. Only a server whose roster snapshot carries
   * `pins` serves it.
   */
  Rpc.make("pins.arrange", {
    payload: { ...command, pins: Pins, version: PinsVersion },
    error: CommandError,
  }),
);

/** A conversation or a room: what was said, what is running, what is asked. */
export const EntryRpcs = RpcGroup.make(
  /**
   * The snapshot holds the most recent entries, sorted by `order`; older ones are
   * read with `entries.history`. Its `sequence` is the watermark it was read at:
   * every change after it follows as `changed`, and nothing at or before it
   * does, so a client applies frames in order and never double-counts.
   *
   * With `after`, the server sends only the changes after that sequence when it
   * still has them and there are at most a few hundred. Otherwise it sends a
   * snapshot instead, which replaces everything the client holds for the target:
   * the client drops its entries and re-reads history as the operator scrolls.
   *
   * The stream fails with `NotFound` if the bot or room is deleted.
   */
  Rpc.make("entries.subscribe", {
    payload: { target: EntryTarget, ...after },
    success: Schema.Union([
      Schema.TaggedStruct("snapshot", {
        sequence: Sequence,
        entries: Schema.Array(ReceivedEntry),
        hasOlder: Schema.Boolean,
      }),
      Schema.TaggedStruct("changed", { sequence: Sequence, upsert: Schema.Array(ReceivedEntry) }),
    ]),
    error: NotFound,
    stream: true,
  }),
  /** Entries before `before`, oldest first, for scrolling back. */
  Rpc.make("entries.history", {
    payload: { target: EntryTarget, before: EntryOrder, limit: HistoryLimit },
    success: Schema.Struct({ entries: Schema.Array(ReceivedEntry), hasOlder: Schema.Boolean }),
    error: NotFound,
  }),
  /**
   * The steps of a work fold while the operator has it open: every step so far,
   * then each step as it is added or changes (upsert by id). The stream ends
   * once the fold's turn has finished and its last step was sent.
   */
  Rpc.make("entries.workSteps", {
    payload: { entryId: EntryId },
    success: Schema.Union([
      Schema.TaggedStruct("snapshot", { steps: Schema.Array(WorkStep) }),
      Schema.TaggedStruct("step", { step: WorkStep }),
    ]),
    error: NotFound,
    stream: true,
  }),
  /**
   * A little one's history while the operator has it open (decision 0140):
   * the history as it stands, then again whenever it changes while the little
   * one works. The stream ends once it ended and the history the server saved
   * then was sent. `NotFound` for a little one with no `opens`.
   */
  Rpc.make("work.littleOne", {
    payload: { littleOneId: LittleOneId },
    success: LittleOneHistory,
    error: NotFound,
    stream: true,
  }),
  /** Everything up to `through` has been read. Moving the mark backwards is ignored. */
  Rpc.make("entries.markRead", {
    payload: { target: EntryTarget, through: EntryOrder },
    error: NotFound,
  }),
  /**
   * Makes the target unread again: the read mark moves back to just before
   * the last entry a bot or J3 Bots wrote, so that entry and everything after
   * it read as new, and the next `entries.markRead` past it clears it. A
   * target with no such entry stays as it is. Calling it again changes
   * nothing more. A command, unlike `entries.markRead`: it moves the mark
   * back, so a retry of one already applied must not undo a read made since.
   */
  Rpc.make("entries.markUnread", {
    payload: { ...command, target: EntryTarget },
    error: CommandError,
  }),
  /**
   * Returns the new message entry. `attachments` are uploaded first with
   * `POST /attachments`. `mentions` only applies in a room, and names
   * members only; leaving it out wakes every member, as `bots` with no ids
   * does. `conversationMentions` only applies in a bot's conversation, and
   * names the operator's other bots and the active rooms that bot is a
   * member of; it wakes nobody but that bot. A mention that breaks either
   * rule fails with `Invalid("mentions")`, writing nothing. Fails with `Invalid("attachment")`, writing nothing, when
   * the files break a limit of the engine that runs the bot: an empty file, an
   * inline image (`INLINE_IMAGE_MEDIA_TYPES`) over `MAX_INLINE_IMAGE_SIZE`, or
   * inline images over `MAX_INLINE_IMAGES_SIZE` together. Fails with
   * `Invalid("message-length")`, writing nothing, when the message as the bot
   * would read it is too long for that engine to take in one message. Fails
   * with `Invalid("quotes")`, writing nothing, for a quote of anything but a
   * message of the same conversation or room, a passage not in its text, the
   * same quote twice, more than one reply, or a comment on a reply. Fails
   * with `Conflict("room-archived")` in an archived room. The target is never
   * a bot's Telegram conversation, which the person writes in in Telegram.
   */
  Rpc.make("message.send", {
    payload: {
      ...command,
      target: AppTarget,
      text: MessageText,
      attachments: MessageAttachments,
      /**
       * Where the operator placed each file in `text` (`AttachmentOffsets`).
       * Left out, the files follow the text. Offsets that do not fit the
       * text and the files fail with `Invalid("attachment")`.
       */
      attachmentOffsets: Schema.optionalKey(AttachmentOffsets),
      mentions: Schema.optionalKey(Mentions),
      /**
       * Offered only once the roster snapshot carries
       * `conversationMentions`: a server that predates them ignores it.
       */
      conversationMentions: Schema.optionalKey(ConversationMentions),
      /**
       * The window the operator was looking at, from quick access: the
       * message keeps it, and its bot reads it beside the message, marked as
       * what it is. A server that predates it ignores it.
       */
      lookingAt: Schema.optionalKey(LookingAt),
      /**
       * Where in J3 Bots the person sent it from (decision 0152), which its
       * bot reads beside it. The device is the server's to say: the one this
       * socket belongs to. A server that predates it ignores it.
       */
      via: Schema.optionalKey(ClientVia),
      /**
       * The messages it quotes (decision 0094), each of the same
       * conversation or room: at most one whole, as a reply, and passages,
       * each found word for word in its message's text. Offered only once
       * the roster snapshot carries `quotes`: a server that predates them
       * ignores it.
       */
      quotes: Schema.optionalKey(QuoteRequests),
      /**
       * The pages of J3 Bots' browser it asks its bot about, each placed in
       * `text` (decision 0123). Only in a bot's conversation: in a room, or
       * with places that do not fit the text, it fails with
       * `Invalid("pages")`. Offered only once the roster snapshot carries
       * `pages`: a server that predates them ignores it.
       */
      pages: Schema.optionalKey(MessagePages),
    },
    success: EntryId,
    error: CommandError,
  }),
  /**
   * Resolves a question, approval, browser help or save-login card everywhere.
   * Answering or dismissing an `ask` question wakes the bot with the answer;
   * answering an `engine` question or an approval lets the turn that raised it
   * continue. An `engine` question takes no dismissal: it fails with
   * `Invalid("not-dismissible")`, leaving the card open. When the engine
   * refuses an answer it was sent, the card closes as `refused`, and the turn
   * waits for a Stop. Fails with `Invalid("answer-length")`, leaving the card
   * open, when the answer to an `ask` question as the bot would read it is too
   * long for the engine that runs the bot to take in one message.
   *
   * A browser help card is answered `done` or `declined`: the server gives
   * every tab of the bot a device holds back to the bot, then wakes it with
   * the outcome, so a client need not release the tab first. Fails with
   * `Conflict("card-closed")` once the card has closed, by another device's
   * answer or by expiring.
   *
   * A bot's ask to delete an app (`bot-app-delete`) takes `bot-app-delete`,
   * which deletes it, or a dismissal, which keeps it; either wakes the bot
   * to say so.
   *
   * A bot's ask to add or remove an extension (`browser-extension`) takes
   * `browser-extension`, which adds or removes it in the operator's
   * browsers, or a dismissal, which leaves them as they are; either wakes
   * the bot to say so.
   *
   * A bot's ask for a secret (`secret-ask`) takes only a dismissal, its
   * Decline, which closes it as declined and wakes the bot to say so; it is
   * saved with `secrets.add`, or `secrets.addFromAsk` for one with `values`.
   *
   * A connector's request for input is answered `connector-input`: the
   * answer goes to the connector's server only, never to the bot, and the
   * call that asked goes on with it. An accepted form must answer its fields
   * (`answersFields`), or it fails with `Invalid("connector-input")`, leaving
   * the card open. Fails with `Conflict("card-closed")` once the call that
   * asked ended.
   */
  Rpc.make("card.answer", {
    payload: {
      ...command,
      entryId: EntryId,
      answer: Schema.Union([
        Schema.TaggedStruct("question", { answers: QuestionAnswers }),
        Schema.TaggedStruct("dismiss", {}),
        Schema.TaggedStruct("approval", { decision: ApprovalDecision }),
        Schema.TaggedStruct("browser-help", { outcome: Schema.Literals(["done", "declined"]) }),
        Schema.TaggedStruct("connector-input", { answer: ElicitationAnswer }),
        /**
         * The operator's yes to a bot's `bot-app-delete`: the app, its
         * versions and its records are deleted. Their no is `dismiss`.
         */
        Schema.TaggedStruct("bot-app-delete", {}),
        /**
         * The operator's yes to a bot's `browser-extension`: the extension
         * is added to their browsers, or removed from them. Their no is
         * `dismiss`.
         */
        Schema.TaggedStruct("browser-extension", {}),
        /**
         * The operator's yes to a bot's `connector-ask`: with the client they
         * registered for an own app, null for an address in their own network.
         * The secret goes to the server's secrets only, never to a receipt or
         * the bot.
         */
        Schema.TaggedStruct("connector-ask", {
          client: Schema.NullOr(
            Schema.Struct({
              clientId: OAuthClientInput.fields.clientId,
              clientSecret: OAuthClientInput.fields.clientSecret,
            }),
          ),
        }),
      ]),
    },
    error: CommandError,
  }),
  /**
   * Answers a secret request. The values go straight to the engine and are
   * not stored, logged or kept in a receipt.
   *
   * A request for one value takes `provide`; one with `fields` takes
   * `provide-fields`, with a value for each of its fields and no other. A
   * request with one field also takes `provide`, as a client before 0.12.0
   * sends it. Any other answer fails with `Invalid("answer")`, leaving the
   * card open.
   *
   * Success means this call's answer is the one the engine took. When the
   * card had closed another way, or the engine's reply was lost and a retry
   * found the card closed, it fails with `Conflict("card-closed")`: the card
   * shows how it resolved, which may be this answer, another device's, or
   * `expired`.
   */
  Rpc.make("secret.provide", {
    payload: {
      entryId: EntryId,
      answer: SecretRequestAnswer,
    },
    error: CommandError,
  }),
  /** Runs again what a retryable notice says failed. */
  Rpc.make("notice.retry", {
    payload: { ...command, entryId: EntryId },
    error: CommandError,
  }),
  /**
   * Sends again a message whose delivery `failed`, to the recipients it
   * failed for, as new deliveries; the message is `pending` again. Fails with
   * `Conflict("not-retryable")` when its delivery is not `failed`.
   */
  Rpc.make("message.retry", {
    payload: { ...command, entryId: EntryId },
    error: CommandError,
  }),
  /**
   * Sets the operator's reaction on a message, any author's, replacing the
   * one they had there; `null` takes it off. It sets a state, so sending it
   * again changes nothing more, and it takes no command id. A reaction on a
   * bot's message reaches that bot as a light signal, a few seconds later,
   * with whatever the operator left there by then
   * (`docs/architecture/server.md`, Reactions).
   *
   * New in 0.13.0, within protocol 11: a client calls it only on a message
   * that carries `reactions`, which a server that has it always sends. Fails
   * with `Invalid("reaction")` when `emoji` is not one emoji or the entry is
   * not a message, with `NotFound("entry")` for an entry that does not exist,
   * and with `Conflict("room-archived")` in an archived room.
   */
  Rpc.make("message.react", {
    payload: { entryId: EntryId, emoji: Schema.NullOr(ReactionEmoji) },
    error: CommandError,
  }),
);

const ProfileChanges = Schema.Struct({
  name: Schema.optionalKey(Profile.fields.name),
  title: Schema.optionalKey(Profile.fields.title),
  avatar: Schema.optionalKey(AvatarChoice),
  job: Schema.optionalKey(Profile.fields.job),
});
/** The profile fields `bot.update` changes. Fields left out keep their value. */
export type ProfileChanges = typeof ProfileChanges.Type;

export const BotRpcs = RpcGroup.make(
  /**
   * Fields left out take the server's defaults: a free avatar, and a model of
   * the first ready provider, or with none ready, of one still to connect.
   */
  Rpc.make("bot.create", {
    payload: {
      ...command,
      name: Profile.fields.name,
      title: Schema.optionalKey(Profile.fields.title),
      avatar: Schema.optionalKey(AvatarChoice),
      job: Schema.optionalKey(Profile.fields.job),
      model: Schema.optionalKey(ModelChoice),
      /**
       * A level the engine reports for `model` (`Bot.effort`); the default
       * when left out, and for a bot created without a model. A server that
       * predates it creates the bot at the default.
       */
      effort: Schema.optionalKey(Schema.NullOr(EffortLevel)),
      /**
       * Fast mode (`Bot.fast`), for a `model` that has it; off when left out.
       * A server that predates it creates the bot without it.
       */
      fast: Schema.optionalKey(Schema.Boolean),
      permissionMode: Schema.optionalKey(PermissionMode),
      primary: Schema.optionalKey(Schema.Boolean),
      /** Creates it hidden (`Bot.hidden`); visible when left out. */
      hidden: Schema.optionalKey(Schema.Boolean),
    },
    success: Bot,
    error: CommandError,
  }),
  /**
   * Succeeds once the change is saved. A new model, effort or permission mode
   * reaches the bot's working session before its next turn: until the engine
   * has it, the bot takes no new work, and the server keeps trying while the
   * engine is unavailable. A turn already running keeps the settings it
   * started with, and background work still running holds the change, which a
   * `settings-held` notice says and the bot's `settingsHeld` shows; a Stop
   * ends both. Turning the browser on or off reaches it the same way: from
   * its next turn.
   *
   * A new model the bot's effort is not a level of, with no effort given,
   * takes the bot back to the default effort (null). `Invalid("model")`: the
   * model, or the effort or fast mode asked of it, is not one the engine
   * offers now.
   */
  Rpc.make("bot.update", {
    payload: {
      ...command,
      botId: BotId,
      profile: Schema.optionalKey(ProfileChanges),
      model: Schema.optionalKey(ModelChoice),
      /**
       * A level the engine reports for the bot's model, the new one when
       * `model` changes it, or null for the harness's own default (`Bot.effort`).
       */
      effort: Schema.optionalKey(Schema.NullOr(EffortLevel)),
      /**
       * Fast mode (`Bot.fast`), for the bot's model, the new one when `model`
       * changes it. A new model without fast mode, with `fast` left out,
       * turns it off. A server that predates it ignores it.
       */
      fast: Schema.optionalKey(Schema.Boolean),
      permissionMode: Schema.optionalKey(PermissionMode),
      /**
       * Making a bot primary makes the one that was primary before not, in the
       * same transaction: there is never a moment with two.
       */
      primary: Schema.optionalKey(Schema.Boolean),
      pinned: Schema.optionalKey(Schema.Boolean),
      /** The operator's choice, which no bot can change afterwards (decision 0050). */
      hidden: Schema.optionalKey(Schema.Boolean),
      /** Lets the bot use the browser (`Bot.browser`), or stops it. */
      browser: Schema.optionalKey(Schema.Boolean),
      /** Moves the bot into a section, or out of its section with null. */
      sectionId: Schema.optionalKey(Schema.NullOr(SectionId)),
    },
    success: Bot,
    error: CommandError,
  }),
  /**
   * Ends the bot's running work and cancels the messages and wakes it has not
   * received yet. What was already done stays done.
   */
  Rpc.make("bot.stop", { payload: { ...command, botId: BotId }, error: CommandError }),
  /**
   * Stop, for an AI that ignores it (`Bot.forceStop`): stops the bot as
   * `bot.stop` does, then has the engine end the AI's program for each of its
   * sessions whose AI did not confirm a Stop, which ends the turn there.
   * What the program already did stays done. Once no AI ignores a Stop, as
   * when the turn ended meanwhile, it is the Stop alone.
   */
  Rpc.make("bot.forceStop", { payload: { ...command, botId: BotId }, error: CommandError }),
  /**
   * Resets the bot's working context: stops any work it has running, then
   * starts it on a new session that carries nothing over from the old one, not
   * even a digest of the conversation. Conversation, memory, routines and
   * files stay.
   */
  Rpc.make("bot.freshStart", { payload: { ...command, botId: BotId }, error: CommandError }),
  /**
   * Removes the bot, its conversation, memory and routines. What it said in rooms
   * stays, shown as from a deleted bot. A room left with fewer than two
   * members is archived.
   */
  Rpc.make("bot.delete", {
    payload: { ...command, botId: BotId, deleteFiles: Schema.Boolean },
    error: CommandError,
  }),
  /**
   * The bot as a template another J3 Bots can create a bot from: its profile
   * and job, its model and permission mode, the `SKILL.md` of each skill in
   * its workspace and its routines but one-time ones, built from those alone
   * (`BotTemplate`). The job, the skills and the routines' instructions go
   * as written, whatever they hold. The bot's memory, conversation and files,
   * and everything else of this machine, stay out. A skill whose folder or
   * `SKILL.md` is a link, or not what it should be, or whose name or text
   * breaks the template's limits, stays out too; so do skills and routines
   * past the limits. Fails with `TemplateTooLarge` when the file would be
   * over the size any J3 Bots reads.
   */
  Rpc.make("bot.template", {
    payload: { botId: BotId },
    success: BotTemplate,
    error: Schema.Union([NotFound, TemplateTooLarge]),
  }),
  /**
   * Creates a bot from a template the operator has seen in full, as
   * `bot.create` creates one, with the template's skills in its workspace and
   * its routines, every one of them paused. The template is untrusted: it
   * reaches nothing but the new bot, which is never made primary. `model`
   * left out takes the template's where the engine offers it, and the
   * server's default otherwise; `permissionMode` left out takes the
   * template's unless that model's default (`defaultPermissionMode`) allows
   * less (`templatePermissionMode`). Fails with `Invalid("schedule")`,
   * creating nothing, when a routine's schedule is one the server refuses.
   */
  Rpc.make("bot.createFromTemplate", {
    payload: {
      ...command,
      template: BotTemplate,
      model: Schema.optionalKey(ModelChoice),
      /** As `bot.create`'s, for `model`; ignored without one. */
      effort: Schema.optionalKey(Schema.NullOr(EffortLevel)),
      /** As `bot.create`'s, for `model`; ignored without one. */
      fast: Schema.optionalKey(Schema.Boolean),
      permissionMode: Schema.optionalKey(PermissionMode),
      /** Creates it hidden (`Bot.hidden`); visible when left out. */
      hidden: Schema.optionalKey(Schema.Boolean),
    },
    success: Bot,
    error: CommandError,
  }),
  /** Files the bot delivered, newest first, before `before`. */
  Rpc.make("bot.files", {
    payload: { botId: BotId, before: Schema.NullOr(AttachmentId), limit: HistoryLimit },
    success: Schema.Struct({ files: Schema.Array(BotFile), hasOlder: Schema.Boolean }),
    error: NotFound,
  }),
);

/**
 * The roster's sections. Each command's change reaches every client through
 * `roster.subscribe`.
 */
export const SectionRpcs = RpcGroup.make(
  /** Adds a section after the others, and moves `botId` into it when given. */
  Rpc.make("section.create", {
    payload: {
      ...command,
      /**
       * The id the client shows it by before the answer. A server that
       * predates it, or that has a section by that id, gives it another.
       */
      sectionId: Schema.optionalKey(SectionId),
      name: SectionName,
      botId: Schema.optionalKey(BotId),
    },
    success: Section,
    error: CommandError,
  }),
  /**
   * Renames the section, and with `before` moves it: before that section, or
   * after every other one with null.
   */
  Rpc.make("section.update", {
    payload: {
      ...command,
      sectionId: SectionId,
      name: Schema.optionalKey(SectionName),
      before: Schema.optionalKey(Schema.NullOr(SectionId)),
    },
    success: Section,
    error: CommandError,
  }),
  /** Deletes the section. Its bots stay, in no section. */
  Rpc.make("section.delete", {
    payload: { ...command, sectionId: SectionId },
    error: CommandError,
  }),
);

export const RoomRpcs = RpcGroup.make(
  Rpc.make("room.create", {
    payload: {
      ...command,
      name: RoomName,
      members: RoomMembers,
      /** Creates it hidden (`Room.hidden`); visible when left out. */
      hidden: Schema.optionalKey(Schema.Boolean),
    },
    success: Room,
    error: CommandError,
  }),
  /**
   * `archived: true` archives the room: its pending wakes are cancelled, its
   * running work is stopped as `bot.stop` stops it, and its open `ask` cards
   * expire. An archived room takes only `pinned`, `hidden` and
   * `archived: false`, and fails with `Conflict("room-archived")` for
   * anything else; unarchiving needs two to six members, which the same
   * update may give. `hidden` is the operator's choice, which no bot can
   * change afterwards (decision 0050).
   */
  Rpc.make("room.update", {
    payload: {
      ...command,
      roomId: RoomId,
      name: Schema.optionalKey(RoomName),
      members: Schema.optionalKey(RoomMembers),
      pinned: Schema.optionalKey(Schema.Boolean),
      hidden: Schema.optionalKey(Schema.Boolean),
      archived: Schema.optionalKey(Schema.Boolean),
    },
    success: Room,
    error: CommandError,
  }),
  Rpc.make("room.delete", { payload: { ...command, roomId: RoomId }, error: CommandError }),
  /**
   * The operator's gesture of dropping a bot on another: a room as
   * `room.create` makes one, named `name` until its members agree on a name of
   * their own, which then builds its team (`Room.formation`). Its members are
   * woken `ROOM_UNDO_SECONDS` later, so a `room.delete` before then costs them
   * nothing. Only from a server whose roster says `formsRooms`.
   */
  Rpc.make("room.form", {
    payload: { ...command, name: RoomName, members: RoomMembers },
    success: Room,
    error: CommandError,
  }),
  /**
   * The operator's gesture of dropping a bot on a room: `botId` joins it, a
   * room of bots only too, and the room shows a `member-joined` notice. The bot
   * is woken `ROOM_UNDO_SECONDS` later to say what it brings. Fails with
   * `Invalid("room-members")` for a bot already in it or a room that holds
   * `MAX_ROOM_MEMBERS`, and with `Conflict("room-archived")` in an archived
   * room. Only from a server whose roster says `formsRooms`.
   */
  Rpc.make("room.join", {
    payload: { ...command, roomId: RoomId, botId: BotId },
    success: Room,
    error: CommandError,
  }),
  /**
   * Undo of a `room.join`: the bot leaves the room as if it had never joined,
   * its notice with it. Fails with `Conflict("undo-passed")` once the bot was
   * woken to introduce itself, and with `NotFound` for a bot that did not join
   * it with `room.join`.
   */
  Rpc.make("room.undoJoin", {
    payload: { ...command, roomId: RoomId, botId: BotId },
    success: Room,
    error: CommandError,
  }),
  /**
   * Stops the work addressed to the room, as `bot.stop` stops a bot's: each
   * member's running or waiting turn for it, and background work those turns
   * left running, end, and its waiting wakes are cancelled. It never ends a
   * member's turn for another audience: it waits for that turn to end. The
   * room stays active and its cards stay open. Fails with
   * `Conflict("room-archived")` in an archived room, whose work its archiving
   * already stopped.
   */
  Rpc.make("room.stop", { payload: { ...command, roomId: RoomId }, error: CommandError }),
  /**
   * Stop, for a member's AI that ignores the room's (`Room.forceStop`): stops
   * the room's work as `room.stop` does, then has the engine end the AI's
   * program wherever it ignores a Stop of the room's work. Fails as
   * `room.stop` does. Once no AI ignores one, it is the Stop alone.
   */
  Rpc.make("room.forceStop", { payload: { ...command, roomId: RoomId }, error: CommandError }),
);

/**
 * Teammate conversations: the messages each pair of bots sent each other, which
 * the operator reads and never writes into. They travel beside the roster,
 * not in it: a pair has no read mark, pin or section. Neither subscription
 * resumes; each starts with a snapshot.
 */
export const TeammatePairRpcs = RpcGroup.make(
  /**
   * Every pair of bots that sent each other a message, latest message first,
   * then each pair as a new message or a change of its latest one moves it
   * (upsert by `botIds`), and each pair that no longer has any (once both its
   * bots are deleted). A pair with one deleted bot stays: the survivor still
   * reads it. Hiding a bot hides nothing here; clients decide where a pair
   * with a hidden or deleted bot shows.
   */
  Rpc.make("pairs.subscribe", {
    success: Schema.Union([
      Schema.TaggedStruct("snapshot", { pairs: Schema.Array(TeammatePair) }),
      Schema.TaggedStruct("changed", {
        upsert: Schema.Array(TeammatePair),
        remove: Schema.Array(PairBotIds),
      }),
    ]),
    stream: true,
  }),
  /**
   * A pair's messages before `before`, or its latest without it, oldest
   * first, for scrolling back. A pair with no messages has none: it is not
   * an error.
   */
  Rpc.make("pairs.history", {
    payload: { botIds: PairBotIds, before: Schema.optionalKey(PairSeq), limit: HistoryLimit },
    success: Schema.Struct({ messages: Schema.Array(TeammateMessage), hasOlder: Schema.Boolean }),
  }),
  /**
   * An open teammate conversation: its latest messages, oldest first, then
   * each message as it is sent or its state changes (upsert by `seq`). A
   * snapshot may come again, when too much changed at once to send as
   * changes; it replaces what the client holds, as for `entries.subscribe`.
   */
  Rpc.make("pairs.messages.subscribe", {
    payload: { botIds: PairBotIds },
    success: Schema.Union([
      Schema.TaggedStruct("snapshot", {
        messages: Schema.Array(TeammateMessage),
        hasOlder: Schema.Boolean,
      }),
      Schema.TaggedStruct("changed", { upsert: Schema.Array(TeammateMessage) }),
    ]),
    stream: true,
  }),
);

export const RoutineRpcs = RpcGroup.make(
  /**
   * Resumes with `after` like `entries.subscribe`. `triggers` names the
   * triggers the client reads beyond J3 Bots' own (`READ_TRIGGERS`), and
   * `withEvents`, from a client of 0.13.0 to 0.18.0, a connector's event
   * alone. A routine whose trigger the client does not name, as none from a
   * client built before 0.13.0, whose triggers are a closed set, is left out,
   * and one that becomes one is sent as removed. A server built before
   * ignores a field it does not know, and has no such routine.
   */
  Rpc.make("routines.subscribe", {
    payload: {
      botId: BotId,
      ...after,
      withEvents: Schema.optionalKey(Schema.Boolean),
      triggers: Schema.optionalKey(Schema.Array(ReadTrigger)),
    },
    success: Schema.Union([
      Schema.TaggedStruct("snapshot", { sequence: Sequence, routines: Schema.Array(Routine) }),
      Schema.TaggedStruct("changed", {
        sequence: Sequence,
        upsert: Schema.Array(Routine),
        remove: Schema.Array(RoutineId),
      }),
    ]),
    error: NotFound,
    stream: true,
  }),
  /** Runs, newest first, before `before`. */
  Rpc.make("routine.runs", {
    payload: {
      routineId: RoutineId,
      before: Schema.NullOr(RoutineRunId),
      limit: HistoryLimit,
    },
    success: Schema.Struct({ runs: Schema.Array(RoutineRun), hasOlder: Schema.Boolean }),
    error: NotFound,
  }),
  Rpc.make("routine.create", {
    payload: {
      ...command,
      botId: BotId,
      name: Routine.fields.name,
      instruction: RoutineInstruction,
      /** A client sets J3 Bots' own triggers only: a connector's event is the bot's to choose. */
      trigger: OwnTrigger,
    },
    success: Routine,
    error: CommandError,
  }),
  Rpc.make("routine.update", {
    payload: {
      ...command,
      routineId: RoutineId,
      name: Schema.optionalKey(Routine.fields.name),
      instruction: Schema.optionalKey(RoutineInstruction),
      /** As `routine.create`'s: a connector's event is the bot's to set. */
      trigger: Schema.optionalKey(OwnTrigger),
      enabled: Schema.optionalKey(Schema.Boolean),
    },
    success: Routine,
    error: CommandError,
  }),
  /** Runs the routine now, as a test. Skipped if a run is still going. */
  Rpc.make("routine.run", { payload: { ...command, routineId: RoutineId }, error: CommandError }),
  Rpc.make("routine.delete", {
    payload: { ...command, routineId: RoutineId },
    error: CommandError,
  }),
  /**
   * Answers the yes a run waits for (decision 0080). A run no longer
   * waiting, or waiting at another yes than `step` names, fails
   * `Conflict("card-closed")`.
   */
  Rpc.make("routine.answer", {
    payload: {
      ...command,
      runId: RoutineRunId,
      /**
       * The yes's place in the run's steps, as the card showed it, so an
       * answer to one yes never closes a later one. Absent from a client
       * that predates it, whose answer goes to the yes the run waits for.
       */
      step: Schema.optionalKey(NonNegativeInt),
      choice: RoutineAnswer.fields.choice,
      note: RoutineAnswer.fields.note,
    },
    error: CommandError,
  }),
  /**
   * Resumes a failed run from the step it failed at, keeping what the steps
   * before reported. A run that is not `retryable` fails
   * `Conflict("not-retryable")`.
   */
  Rpc.make("routine.retry", {
    payload: { ...command, runId: RoutineRunId },
    error: CommandError,
  }),
  /** Ends a run that is going, as a Stop of its owner ends it. A run already over fails `Conflict("card-closed")`. */
  Rpc.make("routine.stopRun", {
    payload: { ...command, runId: RoutineRunId },
    error: CommandError,
  }),
);

export const MemoryRpcs = RpcGroup.make(
  Rpc.make("memory.list", {
    payload: { scope: MemoryScope },
    success: Schema.Array(MemoryFile),
    error: NotFound,
  }),
  Rpc.make("memory.read", {
    payload: { scope: MemoryScope, path: MemoryPath },
    success: MemoryDocument,
    error: NotFound,
  }),
  /**
   * Replaces a file's text. Fails with `Conflict("stale-revision")` if the file
   * changed since `revision` was read; `revision: null` creates a new file.
   * Fails with `Conflict("private-location")`, writing nothing, when the
   * scope's folder has been linked out of the server's private data.
   */
  Rpc.make("memory.write", {
    payload: {
      ...command,
      scope: MemoryScope,
      path: MemoryPath,
      text: MemoryText,
      revision: Schema.NullOr(MemoryRevision),
    },
    success: MemoryDocument,
    error: CommandError,
  }),
);

export const EngineRpcs = RpcGroup.make(
  /** The current status, then every change. */
  Rpc.make("engine.subscribe", { success: EngineStatus, stream: true }),
  /**
   * Has the engine check the provider again now, as after the operator
   * installed its harness or fixed what made its check fail, instead of at
   * its next periodic check, minutes away. It answers once the check ended;
   * what it found follows on `engine.subscribe`.
   * `NotFound("provider")` for a provider the server does not have, and
   * `Conflict("engine-unavailable")` when the engine cannot take it now. A
   * client asks it only under a provider whose `reason` the server reports.
   */
  Rpc.make("engine.recheckProvider", {
    payload: { providerId: ProviderId },
    error: Schema.Union([NotFound, Conflict]),
  }),
  /**
   * Has the engine update the provider's harness to the newer version it
   * knows of, the way the harness's maker updates it, as T3 Code's own
   * Update does. It answers once the update has started; how it goes
   * follows on `engine.subscribe`, as the provider's `update`. Sessions that
   * open meanwhile wait for it; one already open is not stopped.
   * `NotFound("provider")` for a provider the server does not have,
   * `Conflict("provider-not-updatable")` when its `version` cannot be
   * updated, and `Conflict("engine-unavailable")` when the engine cannot
   * take it now. A client asks it only under a provider whose `version` the
   * server reports.
   */
  Rpc.make("engine.updateProvider", {
    payload: { providerId: ProviderId },
    error: Schema.Union([NotFound, Conflict]),
  }),
  /**
   * Adds another account of a harness, as a second Claude Code for a second
   * Claude plan: a provider of its own, with a home of its own and no
   * sign-in, which the operator then signs in (`provider.signIn` with its
   * id). It answers with its id once saved; the engine takes it while it
   * runs, or at its next start. Only from a server that reports providers'
   * `setup`, and only from the operator: no bot tool reaches it.
   */
  Rpc.make("engine.addProvider", {
    payload: { ...command, harness: SignInHarness, name: Label },
    success: ProviderId,
    error: CommandError,
  }),
  /**
   * Changes what the operator can change of a provider (`ProviderSetup`) and
   * its name; fields left out keep their value. The engine rebuilds the
   * provider for a change of anything but its name, which ends what its bots
   * run there, so a client asks only once the operator saved. Bots on a
   * provider turned off wait for it, and say so. `NotFound("provider")` for
   * a provider the server does not have, or that cannot be set up.
   * `variables` (`ProviderVariableChange`) and `customModels` replace the
   * whole list, and are sent only to a server whose `ProviderSetup` carries
   * them: an older one would take the rest of the change and drop them.
   * `Invalid("provider-variable")` for a variable named twice, one J3 Bots
   * sets itself for the harness, or one kept (`value: null`) the account
   * does not have.
   */
  Rpc.make("engine.setUpProvider", {
    payload: {
      ...command,
      providerId: ProviderId,
      name: Schema.optionalKey(Label),
      enabled: Schema.optionalKey(Schema.Boolean),
      binaryPath: Schema.optionalKey(Schema.NullOr(ProviderPath)),
      launchArguments: Schema.optionalKey(LaunchArguments),
      variables: Schema.optionalKey(
        Schema.Array(ProviderVariableChange).check(Schema.isMaxLength(MAX_PROVIDER_VARIABLES)),
      ),
      customModels: Schema.optionalKey(
        Schema.Array(ModelId).check(Schema.isMaxLength(MAX_CUSTOM_MODELS)),
      ),
    },
    error: CommandError,
  }),
  /**
   * Removes a provider the operator added, and its home, with the account
   * signed in there. Its bots keep their model, which names a provider that
   * is gone: each says so, and waits for the operator to choose another.
   * `Conflict("provider-not-removable")` for the first of a harness,
   * which can only be turned off.
   */
  Rpc.make("engine.removeProvider", {
    payload: { ...command, providerId: ProviderId },
    error: CommandError,
  }),
  /**
   * Turns that started in the `USAGE_PERIOD` before `readAt`, the moment the
   * server read them, newest first, at most `limit`.
   */
  Rpc.make("usage.turns", {
    payload: {
      limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_USAGE_TURNS })),
    },
    success: Schema.Struct({
      turns: Schema.Array(UsageTurn),
      readAt: Schema.DateTimeUtc,
      hasMore: Schema.Boolean,
    }),
  }),
);

export const SettingsRpcs = RpcGroup.make(
  Rpc.make("settings.get", { success: Settings }),
  /**
   * The settings now, then each change, whoever made it: a device, or a bot
   * the operator told what to call them. A server older than this RPC
   * answers it with a defect, which a client passes over: it then reads them
   * with `settings.get` as before.
   */
  Rpc.make("settings.subscribe", { success: Settings, stream: true }),
  /** Fields left out keep their value. Returns the settings as saved. */
  Rpc.make("settings.update", {
    payload: { ...command, ...SettingsChange.fields },
    success: Settings,
    error: CommandError,
  }),
  /**
   * This device's time zone, which every client gives when its socket opens.
   * Until the operator chooses a time zone, the first device to give one sets
   * the operator's; after that it changes nothing. A zone the server does not
   * know is passed over. A server older than this RPC answers it with a
   * defect, which a client passes over too: it relies on nothing here.
   */
  Rpc.make("settings.deviceTimeZone", { payload: { timeZone: TimeZone } }),
  /**
   * Signs J3 Bots' browser out of every site, everywhere: deletes every
   * cookie and every site's storage of the shared sign-ins, on the server and
   * on each desktop, at once on those connected and before anything else on
   * one that connects later. Open tabs stay open, signed out. A server older
   * than this RPC answers it with a defect.
   */
  Rpc.make("browser.signOut", { error: Conflict }),
  /**
   * The sites the person is signed in to (`BrowserSignIns`), now, then again
   * on every change. A server older than this RPC answers it with a defect,
   * and a client then shows no list.
   */
  Rpc.make("browser.signIns", { success: BrowserSignIns, stream: true }),
  /**
   * Signs out of one site everywhere, as `browser.signOut` does for all:
   * the cookies of the site and of its subdomains, and their storage. A site
   * the person is not signed in to signs out of nothing. A server older than
   * this RPC answers it with a defect.
   */
  Rpc.make("browser.signOutSite", { payload: { site: BrowserSite }, error: Conflict }),
);

/**
 * Usage data (decision 0099). A client calls these only on a server whose
 * settings carry `telemetry`, which is how a server says it has them.
 */
export const TelemetryRpcs = RpcGroup.make(
  /**
   * What this socket's client is, which every client gives when its socket
   * opens: the server adds it to the events this socket's requests cause.
   */
  Rpc.make("telemetry.hello", { payload: { client: TelemetryClient } }),
  /** Something a client saw the operator do that the server cannot see. Passed over while it is off. */
  Rpc.make("telemetry.record", { payload: { event: ClientTelemetryEvent } }),
  /**
   * The newest events sent, exactly as they left, newest first, each as the
   * JSON text that was sent. Only on a server whose settings carry
   * `telemetry.diagnostics`.
   */
  Rpc.make("telemetry.sentText", {
    success: Schema.Array(Schema.String).check(Schema.isMaxLength(MAX_SENT_TELEMETRY_EVENTS)),
  }),
  /**
   * The same from an older server, and for an older client, which reads each
   * event by a schema of its own: only the events all of them know
   * (`isFirstEvent`).
   */
  Rpc.make("telemetry.sent", {
    success: Schema.Array(Schema.JsonObject).check(Schema.isMaxLength(MAX_SENT_TELEMETRY_EVENTS)),
  }),
);

/**
 * The entries a bot adds that notify: what it says to the operator and the
 * cards that wait on the operator. Each kind shows on an Android phone in a
 * notification channel of its own, whose id is the kind, so the operator can
 * mute or silence one kind alone.
 */
export const NotificationKind = Schema.Literals([
  "message",
  "question",
  "approval",
  "secret-request",
  "browser-help",
  /** A connector a bot called, or added, needs the operator to sign in. */
  "connector",
]);
export type NotificationKind = typeof NotificationKind.Type;

/**
 * Which connector card a `connector` notification is about: a connector a bot
 * called or added that needs a sign-in, or a connector's server asking the
 * operator something. Each is worded apart.
 */
export const ConnectorNotice = Schema.Literals(["sign-in", "input"]);
export type ConnectorNotice = typeof ConnectorNotice.Type;

/** An entry worth the operator's attention, added where no connected client has it in view. */
export const Notification = Schema.Struct({
  target: AppTarget,
  entryId: EntryId,
  /** The bot that wrote it. The operator's own entries never notify. */
  botId: BotId,
  kind: NotificationKind,
  /**
   * The entry's place in its conversation or room: what `entries.markRead`
   * takes, so a reply or Mark as read from the notification reads up to the
   * entry it showed and never past it. Absent from a server that predates
   * it, where a client offers neither.
   */
  order: Schema.optionalKey(EntryOrder),
  /**
   * The first line of the entry's text, at most `PREVIEW_LENGTH` characters:
   * the message, the question or the action. Null when the operator does not
   * allow previews, or when the entry has no text of its own, and always for
   * a `browser-help` notification, whose card's note is the bot's own words
   * and could quote a sign-in link or a code: `browserHelp` stands for it.
   */
  preview: Schema.NullOr(Schema.String.check(Schema.isMaxLength(PREVIEW_LENGTH))),
  /** For a `connector` notification, which card made it; null for every other kind. */
  connector: Schema.NullOr(ConnectorNotice).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /**
   * A `browser-help` notification's preview, in fixed words: why the bot
   * asks and the site its tab is on, never its note. Null when the operator
   * does not allow previews, for every other kind, and from a server that
   * predates it.
   */
  browserHelp: Schema.NullOr(
    Schema.Struct({ reason: BrowserHelpEntry.fields.reason, site: BrowserHelpEntry.fields.site }),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /**
   * A run of a routine with several steps that needs the operator (decision
   * 0080), always a `question`: its routine's name, and why, in fixed words.
   * For the yes it waits for, the preview is what the yes asks; for a step
   * it failed at, it names that step's bot. Absent for every other
   * notification, and from a server that predates steps.
   */
  routine: Schema.optionalKey(RoutineNotice),
});
export type Notification = typeof Notification.Type;

/**
 * A pairing code, and the origins the server listens at as another device
 * reaches it, best first, as `j3-bots pair` lists them: what a pairing link
 * (`PairingLink`) can carry. Empty when the server knows none, as over HTTPS
 * with a certificate that names no host, and from a server older than
 * `origins`, which answers without it at the same protocol version.
 */
export const PairingStarted = Schema.Struct({
  code: PairingCode,
  expiresAt: Schema.DateTimeUtc,
  origins: Schema.Array(ServerOrigin).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
export type PairingStarted = typeof PairingStarted.Type;

export const ClientRpcs = RpcGroup.make(
  /**
   * What the operator is looking at on this socket. The server notifies about
   * entries in a target no connected client has in view.
   */
  Rpc.make("client.view", { payload: { target: Schema.NullOr(EntryTarget) } }),
  /** Notifications for this socket to show. Live only: missed ones are not replayed. */
  Rpc.make("notifications.subscribe", { success: Notification, stream: true }),
  Rpc.make("devices.list", { success: Schema.Array(Device) }),
  /** A code a new client can pair with, shown on this one. */
  Rpc.make("pairing.start", { success: PairingStarted }),
  /**
   * Closes that device's sockets, its phone's link among them, at once,
   * refuses its token from now on and drops the notifications kept for it.
   */
  Rpc.make("device.revoke", {
    payload: { ...command, deviceId: DeviceId },
    error: NotFound,
  }),
);

/**
 * Setting up the providers from a client, as `j3-bots provider` does on the
 * server's machine. A sign-in opens a page that returns to the harness on the
 * server's machine, so a client offers it only where it runs the server
 * itself: the desktop app hosting it (docs/architecture/engine.md, "Signing
 * in from the app"). A client calls them only on a server it runs itself,
 * of its own release, and shows the command to run instead when one fails
 * with a defect.
 */
export const ProviderRpcs = RpcGroup.make(
  /** Where the server finds each harness, looked up again on every call. */
  Rpc.make("provider.harnesses", { success: Schema.Array(HarnessLocation) }),
  /**
   * Follows the harness's own sign-in, run without a terminal for J3 Bots'
   * home for it: where it stands, then each change, ending once it ended.
   * With `start`, one starts unless one is under way, from this client or
   * another, which it follows instead. Without, it follows the one under way,
   * or answers how the last one ended, or nothing when there was none: what
   * a client asks again on a new socket, so a sign-in that ended meanwhile
   * is not run a second time. A sign-in keeps running while no client
   * follows it, until it ends, is cancelled or times out.
   */
  Rpc.make("provider.signIn", {
    payload: {
      harness: SignInHarness,
      start: Schema.Boolean,
      /**
       * The provider to sign in, one of `harness`'s, from a server that
       * reports providers' `setup`; the first of `harness` when left out. A
       * client sends it to an older server for no other provider.
       */
      providerId: Schema.optionalKey(ProviderId),
    },
    success: ProviderSignInStatus,
    stream: true,
  }),
  /** Stops the harness's sign-in under way, if any. Its home is as it was. */
  Rpc.make("provider.cancelSignIn", {
    payload: { harness: SignInHarness, providerId: Schema.optionalKey(ProviderId) },
  }),
  /**
   * Connects Claude Code and Codex to an endpoint, as `j3-bots provider
   * connect` does, restarting the engine. It has no command id: a receipt
   * would keep the key. Sending it again stores the same connection again.
   */
  Rpc.make("provider.connect", {
    payload: ProviderConnectionRequest,
    success: ProviderConnectionOutcome,
  }),
  /**
   * Installs J3 Bots' own copy of the harness, or brings it to the version
   * the publisher lists as latest, in the background: what it does follows
   * on `engine.subscribe`, in the provider's `copy`. Answers once it started,
   * or at once when one is under way already. A client sends it only under a
   * provider that carries `copy`.
   * `Conflict("harness-not-installable")` when J3 Bots installs no copy of
   * it here: the server runs the one the operator installed, or
   * J3 Bots has no build of it for the server's system. No command id: doing
   * it again does nothing more.
   */
  Rpc.make("provider.installHarness", {
    payload: { harness: SignInHarness },
    error: CommandError,
  }),
  /**
   * Stops the install or update of the harness under way, if any, before it
   * switches: the provider keeps the copy it had, or none.
   */
  Rpc.make("provider.cancelHarnessInstall", { payload: { harness: SignInHarness } }),
);

export const BrowserRpcs = RpcGroup.make(
  /**
   * The tabs the bot is on, then the whole list again on every change: a tab
   * opened, closed, moved, navigated or loaded, or taken or given back by a
   * person. Small, and always starts afresh. A tab's picture and control are
   * on the media socket (`HTTP_PATHS.browser`). Before J3 Bots ran its own
   * browsers (no `sharedBrowser` in the roster), the tabs the bot opened in
   * the engine's browser.
   */
  Rpc.make("browser.subscribe", {
    payload: { botId: BotId },
    success: BrowserTabs,
    error: NotFound,
    stream: true,
  }),
  /**
   * Every tab, the person's own and private ones included, then the whole
   * list again on every change: a tab opened, closed, moved, navigated or
   * loaded, a bot coming onto it or acting on it, a hold taken or ended.
   * Small, and always starts afresh. Only on a server whose roster carries
   * `sharedBrowser`.
   */
  Rpc.make("browser.subscribeAll", { success: SharedBrowserTabs, stream: true }),
  /**
   * Opens a tab for the person, where a new tab opens (on the desktop they
   * used last, else on the server), at `url` or blank. A `Conflict` says why
   * no tab opened: no browser can take it now (`browser-unavailable`,
   * `browser-app-only`, `browser-full`), or the one that took it could not
   * open the page (`browser-page-timeout`, `browser-page-failed`,
   * `browser-address-refused`), and the tab is gone again. A page that
   * loads with an error, as an address whose name does not resolve, opens
   * the tab on the browser's error page. Only on a server whose roster
   * carries `sharedBrowser`.
   */
  Rpc.make("browser.open", {
    payload: { ...command, url: Schema.optionalKey(BrowserWebAddress) },
    success: Schema.Struct({ ref: BrowserTabRef }),
    error: CommandError,
  }),
  /**
   * Closes a tab, for the person. The bots that were on it learn it at
   * their next call. Only on a server whose roster carries `sharedBrowser`.
   */
  Rpc.make("browser.close", {
    payload: { ...command, ref: BrowserTabRef },
    error: CommandError,
  }),
  /**
   * With `wait`, "Wait for me": the bots wait on a tab until the person says
   * they may go on. Without, they may: it gives the tab back to them now, ending
   * this device's use of the page, or a "Wait for me" asked from any device. What
   * a viewer's `take`, and `release` with `continue`, do, for a device that shows
   * the page itself. Changes nothing else while a person on another device holds
   * the tab, which the list of tabs says. Safe to repeat.
   * Only on a server whose roster carries `browserHolds`.
   */
  Rpc.make("browser.hold", {
    payload: { ref: BrowserTabRef, wait: Schema.Boolean },
    error: NotFound,
  }),
);

/**
 * Secrets: what the operator types for bots to use without reading them
 * (docs/architecture/server.md, "Secrets"). Any paired client may read and
 * change them. None of these requests has a command id, since a receipt
 * would keep what it carries; each is safe to send again instead:
 * `secrets.add` names the secret it makes. No value they carry or answer is
 * stored outside the secrets' file, logged or kept in an error. Every request
 * but `secrets.status` fails with `Conflict("secrets-unavailable")` while the
 * state is not `ready`. A value that cannot be opened or read back fails with
 * `Conflict("secrets-damaged")`.
 */
export const SecretsRpcs = RpcGroup.make(
  /** The secrets' state now, then each change. */
  Rpc.make("secrets.status", { success: SecretsStatus, stream: true }),
  /**
   * Every secret, by name, without its values. Addresses only with
   * `withAddresses`, which a client sends once the roster says `addresses`,
   * and cards only with `withCards`, once it says `cards`: a client before
   * them cannot read the kind, and an older server's `secrets.list` takes no
   * payload.
   */
  Rpc.make("secrets.list", {
    payload: Schema.NullishOr(
      Schema.Struct({
        withAddresses: Schema.optionalKey(Schema.Boolean),
        withCards: Schema.optionalKey(Schema.Boolean),
      }),
    ),
    success: Schema.Array(Secret),
    error: CommandError,
  }),
  /**
   * One value of a secret, for the operator to see. The server records when
   * it was shown and on which device, never the value. Fails with
   * `NotFound("secret")` for a field the secret does not have.
   */
  Rpc.make("secrets.reveal", {
    payload: { id: SecretId, field: SecretField },
    success: Schema.Redacted(Schema.String),
    error: CommandError,
  }),
  /**
   * An address's values, for the operator to see and change, recorded as
   * `secrets.reveal` records a value (field `address`). Fails with
   * `NotFound("secret")` for a secret that is no address.
   */
  Rpc.make("secrets.revealAddress", {
    payload: { id: SecretId },
    success: SavedAddress,
    error: CommandError,
  }),
  /**
   * A card's values, for the operator to see and change, recorded as
   * `secrets.reveal` records a value (field `card`). Fails with
   * `NotFound("secret")` for a secret that is no card.
   */
  Rpc.make("secrets.revealCard", {
    payload: { id: SecretId },
    success: SavedCard,
    error: CommandError,
  }),
  /**
   * How each of `logins` stands against the saved logins, in the order given,
   * as a passwords file brought in from another browser is reviewed. The
   * server compares the values itself: none is answered, and none counts as
   * shown. Served when the roster says `loginMatches`.
   */
  Rpc.make("secrets.matchLogins", {
    payload: {
      logins: Schema.Array(LoginCandidate).check(Schema.isMaxLength(MAX_LOGIN_MATCHES)),
    },
    success: Schema.Array(LoginMatch),
    error: CommandError,
  }),
  /**
   * Adds a secret as `id`, under `name`, usable by the bots of `access`.
   * With `request`, it answers that bot's `secret-ask` card, which closes as
   * saved and wakes the bot with the reference; the card's name and kind are
   * the secret's, and its bot may use it whatever `access` says. When `id` is
   * added already, nothing changes and the secret is returned as it is, so a
   * retry adds nothing. Fails with `Conflict("secret-name-taken")` for a name
   * another secret has, and with `Invalid("totp")` when `totp` is not a
   * one-time code setup.
   */
  Rpc.make("secrets.add", {
    payload: {
      id: SecretId,
      name: SecretName,
      draft: SecretDraft,
      access: SecretAccess,
      /** A login for the person too (decision 0114); refused with `Invalid("secret-kind")` on a single value. */
      forYou: SecretForYou,
      request: Schema.NullOr(EntryId),
    },
    success: Secret,
    error: CommandError,
  }),
  /**
   * Answers a bot's `secret-ask` card that asks for several values
   * (`values`): each value is added as a single value under the name the
   * card gives it, as `id`, usable by the bots of `access` and always by the
   * bot that asked. The card closes as saved once every one is added, and
   * wakes the bot with their references. Every value must be given, and only
   * those: else `Invalid("answer")`, and nothing is added. A name another
   * secret took since the ask fails with `Conflict("secret-name-taken")`;
   * values added before it stay added. Sent again, under any ids, the
   * values added already are returned as they are.
   */
  Rpc.make("secrets.addFromAsk", {
    payload: {
      request: EntryId,
      access: SecretAccess,
      values: Schema.Array(
        Schema.Struct({ field: SecretRequestFieldId, id: SecretId, value: SecretValue }),
      ).check(Schema.isMaxLength(MAX_SECRET_ASK_VALUES)),
    },
    success: Schema.Array(Secret),
    error: CommandError,
  }),
  /**
   * Changes a secret's name or values. Fails with `Invalid("secret-kind")`
   * for a login's field on a single value or the other way round. A bot that
   * named it by its old name no longer finds it.
   */
  Rpc.make("secrets.update", {
    payload: { id: SecretId, changes: SecretChanges },
    success: Secret,
    error: CommandError,
  }),
  /** Deletes the secret. Deleting one already gone succeeds. */
  Rpc.make("secrets.delete", { payload: { id: SecretId }, error: CommandError }),
  /** Replaces which bots may use the secret. */
  Rpc.make("secrets.setAccess", {
    payload: { id: SecretId, access: SecretAccess },
    success: Secret,
    error: CommandError,
  }),
  /**
   * Whether the person's own browser fills the login or the address for
   * them (decisions 0114 and 0144), apart from which bots may use it. Fails
   * with `Invalid("secret-kind")` for a single value.
   */
  Rpc.make("secrets.setForYou", {
    payload: { id: SecretId, forYou: Schema.Boolean },
    success: Secret,
    error: CommandError,
  }),
  /**
   * Saves the login the person sent in a tab of this desktop's browser and
   * chose to save, which the app offered as `offer` (decision 0114). The
   * server takes its values from the tab's host, never from the caller, and
   * saves it for the person under the exact origin of the page it was sent
   * from, as `id`, usable by no bot. A login for that origin with the same
   * user name gets the new password instead (`updated`), or nothing when it
   * has that password (`unchanged`); either is for the person from then on.
   * When `id` is saved already, nothing changes, so a retry saves nothing.
   * Fails with `NotFound("browser-tab")` when the tab is not on the caller's
   * desktop, or the offer is gone: taken, dismissed or expired.
   */
  /**
   * How a login the person sent in a tab of this desktop's browser, which
   * the app offers to save as `offer`, stands against the saved logins
   * (decision 0114). The server takes the values from the app and compares
   * them as `secrets.matchLogins` does; it keeps none, records no reveal and
   * answers no value. The offer stays. Fails as `secrets.saveFromTab` does.
   */
  Rpc.make("secrets.matchOffer", {
    payload: { tab: BrowserTabRef, offer: BrowserLoginOffer },
    success: LoginOfferMatch,
    error: CommandError,
  }),
  Rpc.make("secrets.saveFromTab", {
    payload: { id: SecretId, tab: BrowserTabRef, offer: BrowserLoginOffer },
    success: Schema.Struct({ outcome: LoginSaveOutcome, secret: Secret }),
    error: CommandError,
  }),
  /**
   * Whether the password of the login the person sent in a tab of this
   * desktop's browser, which the app offers as `offer`, was found in a data
   * breach (decision 0176), for the app to warn them as Chrome does. The
   * server takes the values from the app, as `secrets.matchOffer` does, and
   * asks the leaked passwords service with the first five hex digits of the
   * password's SHA-1 alone. A saved login of that site with that user name
   * and password keeps the result. `unknown` when the service could not be
   * asked, or the person turned leak detection off
   * (`Settings.passwordLeakDetection`), when nothing is sent. The offer stays. Fails as `secrets.saveFromTab` does. Served when
   * the roster says `passwordCheckup`.
   */
  Rpc.make("secrets.checkOffer", {
    payload: { tab: BrowserTabRef, offer: BrowserLoginOffer },
    success: OfferLeak,
    error: CommandError,
  }),
  /**
   * The logins for the person on the page a tab of this desktop's browser
   * has committed (decision 0114), each with its user name, for the key in
   * the address bar to name them by their accounts. The server opens no
   * password and records no reveal: the user name is the person's own, shown
   * in their own browser, as the offer to save one shows it. Empty for a page
   * no login is filled on. Fails with `NotFound("browser-tab")` for a tab not
   * on the caller's desktop.
   */
  Rpc.make("secrets.accountsForTab", {
    payload: { tab: BrowserTabRef },
    success: Schema.Array(LoginAccount),
    error: CommandError,
  }),
  /**
   * Fills a login for the person into a tab of this desktop's browser
   * (decision 0114). The server checks that the login is for the person and
   * that the tab's page is at one of its origins, takes the tab for the
   * person on this device, as their own use of it does, and has the host put
   * the values into the page's sign-in fields. Nothing is sent: the person
   * does that. Fails with `NotFound("secret")` for a login that is not for
   * the person, and `NotFound("browser-tab")` for a tab not on the caller's
   * desktop.
   */
  Rpc.make("secrets.fillTab", {
    payload: { id: SecretId, tab: BrowserTabRef },
    success: PersonFillOutcome,
    error: CommandError,
  }),
  /**
   * Signs in for the person with a saved login where a site asks for a user
   * name and password over HTTP in a tab of this desktop's browser (decision
   * 0162). The server checks that the login is for the person and that the
   * site the tab asks for is one of its origins, takes the tab for the
   * person on this device, and has the host answer the site with it. Fails
   * with `NotFound("secret")` for a login that is not for the person, and
   * `NotFound("browser-tab")` for a tab not on the caller's desktop. Served
   * when the roster says `siteSignIns`.
   */
  Rpc.make("secrets.signInTab", {
    payload: { id: SecretId, tab: BrowserTabRef },
    success: PersonSignInOutcome,
    error: CommandError,
  }),
  /**
   * The saved addresses for the person (decision 0144) that a form of
   * `kind` on a tab of this desktop's browser can be filled with, each named
   * by a line of its own values, for the list under the field the person
   * asks from. Opens nothing else and records no reveal. Empty for a page
   * nothing is filled on. Fails with `NotFound("browser-tab")` for a tab not
   * on the caller's desktop. Served when the roster says `addresses`.
   */
  Rpc.make("secrets.autofillForTab", {
    payload: { tab: BrowserTabRef, kind: FormKind },
    success: Schema.Array(AutofillEntry),
    error: CommandError,
  }),
  /**
   * Fills a saved address for the person into the form of the field they
   * asked from, in a tab of this desktop's browser (decision 0144). The
   * server checks that the address is for the person and that no bot it
   * does not allow is on the tab, takes the tab for the person as their own
   * use of it does, and has the host fill the form's fields. Nothing is
   * sent. Fails with `NotFound("secret")` for an address not for the
   * person, and `NotFound("browser-tab")` for a tab not on the caller's
   * desktop.
   */
  Rpc.make("secrets.fillFormTab", {
    payload: { id: SecretId, tab: BrowserTabRef },
    success: PersonFormOutcome,
    error: CommandError,
  }),
  /**
   * How an address the person sent in a form of this desktop's browser,
   * which the app offers to save as `offer`, stands against the saved ones
   * (decision 0144). The server takes the values from the app and compares
   * them; it keeps none and answers no value. The offer stays. Fails as
   * `secrets.saveFormFromTab` does.
   */
  Rpc.make("secrets.matchFormOffer", {
    payload: { tab: BrowserTabRef, offer: BrowserFormOffer },
    success: FormOfferMatch,
    error: CommandError,
  }),
  /**
   * Saves the address the person sent in a form of this desktop's browser
   * and chose to save, which the app offered as `offer` (decision 0144). The
   * server takes its values from the tab's host, never from the caller, and
   * saves it for the person, as `id`, usable by no bot; one saved already
   * with the same values is left as it is (`unchanged`), and becomes for the
   * person. When `id` is saved already, nothing changes, so a retry saves
   * nothing. Fails with `NotFound("browser-tab")` when the tab is not on the
   * caller's desktop, or the offer is gone.
   */
  Rpc.make("secrets.saveFormFromTab", {
    payload: { id: SecretId, tab: BrowserTabRef, offer: BrowserFormOffer },
    success: Schema.Struct({ outcome: FormSaveOutcome, secret: Secret }),
    error: CommandError,
  }),
  /**
   * Saves addresses the person brought in from another browser on their
   * computer, each as its `id`, for the person and usable by no bot, as
   * `secrets.saveFormFromTab` saves one (decision 0144). One a saved address
   * holds already is not saved again, and that one becomes for the person;
   * an `id` saved already changes nothing, so a retry saves nothing twice.
   */
  Rpc.make("secrets.importAddresses", {
    payload: {
      addresses: Schema.Array(ImportedAddress).check(Schema.isMaxLength(MAX_IMPORTED_ADDRESSES)),
    },
    success: AddressesImported,
    error: CommandError,
  }),
  /**
   * Saves cards the person's Settings brought in from another browser, for
   * them and no bot, as `secrets.importAddresses` saves addresses: a card
   * saved already, by its number, is kept once.
   */
  Rpc.make("secrets.importCards", {
    payload: { cards: Schema.Array(ImportedCard).check(Schema.isMaxLength(MAX_IMPORTED_CARDS)) },
    success: AddressesImported,
    error: CommandError,
  }),
  /**
   * Password Checkup over every login (decision 0176): whether its password
   * was found in a data breach when last checked, whether it is weak, and
   * whether a login of another site has the same one. The server measures
   * and compares the passwords itself and asks nothing over the network: no
   * value is answered and none counts as shown. Served when the roster says
   * `passwordCheckup`.
   */
  Rpc.make("secrets.checkup", { success: CheckupReport, error: CommandError }),
  /**
   * Checks every login's password against the leaked passwords service now,
   * keeps each result, and answers as `secrets.checkup` does. Only the first
   * five hex digits of each password's SHA-1 leave the server. A login the
   * service could not be asked about has no `leak`. While leak detection is
   * off (`Settings.passwordLeakDetection`), nothing is sent and no login has
   * a `leak`.
   */
  Rpc.make("secrets.runCheckup", { success: CheckupReport, error: CommandError }),
  /**
   * A login's one-time code now, so the operator can check it against the
   * site's. Fails with `NotFound("secret")` for a secret without one.
   */
  Rpc.make("secrets.totpPreview", {
    payload: { id: SecretId },
    success: TotpPreview,
    error: CommandError,
  }),
);

/** What `connectors.subscribe` sends: every connector, then each change. */
export const ConnectorsEvent = Schema.Union([
  Schema.TaggedStruct("snapshot", { connectors: Schema.Array(Connector) }),
  Schema.TaggedStruct("changed", {
    upsert: Schema.Array(Connector),
    remove: Schema.Array(ConnectorId),
  }),
]);
export type ConnectorsEvent = typeof ConnectorsEvent.Type;

/**
 * Connectors (docs/architecture/server.md, "Connectors"): the gallery to find
 * them in, and the operator's own, which every paired client may add, sign in
 * to, share among bots and remove.
 *
 * Nothing a connector holds leaves the server: a token, a key, a header's
 * value, a sign-in's code or `state`. What a client sends of them travels
 * redacted, and the requests that carry one (`connector.add`,
 * `connector.update`, `connector.beginSignIn`, `connector.completeSignIn`)
 * have no command id, since a receipt would keep it; each is safe to send
 * again instead. A request that needs a connector's secrets fails with the
 * secrets' conflict while they are not `ready` (`secrets.status`).
 */
export const ConnectorRpcs = RpcGroup.make(
  /** The curated list, in the client's language: what the gallery features. */
  Rpc.make("connectors.list", {
    payload: { language: Language },
    success: Schema.Array(ConnectorListing),
  }),
  /**
   * The curated entries that match, then the MCP Registry's, best first.
   * Without `all`, only those J3 Bots can connect from any client: no
   * `unsupported` and no `command` listing. When the registry does not answer
   * in time, `registry` says so and the curated matches come alone.
   */
  Rpc.make("connectors.search", {
    payload: {
      query: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
      language: Language,
      all: Schema.Boolean,
    },
    success: Schema.Struct({
      listings: Schema.Array(ConnectorListing),
      registry: Schema.Literals(["answered", "unavailable"]),
    }),
  }),
  /**
   * One gallery entry's page: what it does, what Connect asks for and, when
   * its server lists them openly, its tools. `NotFound("connector-listing")`
   * when there is no such entry; `Conflict("registry-unavailable")` when the
   * registry does not answer for one of its own.
   */
  Rpc.make("connectors.get", {
    payload: { ref: ListingRef, language: Language },
    success: ConnectorListingDetails,
    error: CommandError,
  }),
  /**
   * The operator's connectors, then each one again on every change: a status,
   * a grant, a tool list or a review. Small, and always starts afresh. A
   * connector shows how it is reached only as `displayTransport` words it.
   * `withLoopback` says the client reads a connector reached over plain HTTP
   * on the server's own machine (`ConnectorOrigin`), the person's T3 Code:
   * without it, as from a client built before 0.17.0 that sends `null`, the
   * server leaves such a connector out. A server built before 0.17.0 takes
   * only `null`, so a client sends the payload only to a server whose roster
   * snapshot says `t3Code`.
   */
  Rpc.make("connectors.subscribe", {
    payload: Schema.NullishOr(Schema.Struct({ withLoopback: Schema.optionalKey(Schema.Boolean) })),
    success: ConnectorsEvent,
    stream: true,
  }),
  /**
   * Adds the connector as `id`, its secrets to the secrets' file, and lists its tools
   * when it needs no sign-in; one that does is added as `needs-sign-in`, and
   * `connector.beginSignIn` follows. When `id` is added already, nothing
   * changes and the connector is returned as it is, so a retry adds nothing.
   * `grant` left out gives it to every bot. The connector records the
   * operator as who added it. Fails with `Conflict("private-network")` for an
   * address in the operator's own network without `privateNetwork`,
   * `Invalid("connector-fields")` for a form's values that do not fit it, or
   * a command's environment that names a variable twice,
   * `Invalid("command-unpinned")` for a command that runs a package at no
   * exact version, and `Invalid("connector-unsupported")` for an entry J3
   * Bots cannot connect. A command connector's process starts when it is
   * first used, which may be at once, to list its tools.
   * The connector returned, like every one after it, shows the address only
   * as its origin and the command only as its program (`displayTransport`):
   * the rest, which can carry a key, stays with the secrets. A reference to
   * one of the operator's secrets (`${secret:<name>}`) in a header, an
   * argument or a variable must name one every bot of `grant` may use, or it
   * fails with `SecretRefused`, as one in the address does.
   */
  Rpc.make("connector.add", {
    payload: {
      id: ConnectorId,
      source: ConnectorSource,
      grant: Schema.optionalKey(ConnectorGrant),
    },
    success: Connector,
    error: ConnectorCommandError,
  }),
  /**
   * Renames the connector, or replaces the values its form took, such as a
   * token the service refused, or a command connector's environment values:
   * fields left out keep their value, and so does each value `values` does
   * not name. A variable that decides which code runs (`codeVariable`) is
   * part of the command line, so `values` naming one fails with
   * `Invalid("connector-fields")`: its new value comes with `command`.
   * `command` replaces a command connector's whole command line
   * and environment, which the client sends only once the operator confirmed
   * it as for an add: its process, if it runs, stops, and the next use runs
   * the new one, whose tools wait on the operator's review where they differ.
   * It fails with `Invalid("connector-unsupported")` for a connector that is
   * not run by command, and as `connector.add` does for its command and for
   * a secret its values name.
   */
  Rpc.make("connector.update", {
    payload: {
      connectorId: ConnectorId,
      name: Schema.optionalKey(Connector.fields.name),
      values: Schema.optionalKey(ConnectorFieldValues),
      command: Schema.optionalKey(CommandLine),
    },
    success: Connector,
    error: ConnectorCommandError,
  }),
  /**
   * Removes the connector: bots lose its tools at once, its sign-in is
   * revoked at the service when the service offers that, and its secrets
   * are deleted. The operator's account at the service is not changed.
   * Removing one already gone succeeds.
   */
  Rpc.make("connector.remove", {
    payload: { ...command, connectorId: ConnectorId },
    error: CommandError,
  }),
  /**
   * Replaces which bots may use the connector. A bot that gains it gets its
   * tools from its next model call. It fails with `SecretRefused` when a bot
   * of `grant` may not use a secret the connector's settings name.
   */
  Rpc.make("connector.setBots", {
    payload: { ...command, connectorId: ConnectorId, grant: ConnectorGrant },
    success: Connector,
    error: ConnectorCommandError,
  }),
  /**
   * Starts a sign-in for the connector, which this device opens in the system
   * browser; it returns to the server or to this device as `redirect` says.
   * The sign-in is this device's alone and lasts ten minutes; another starts
   * a new one. Fails with `Conflict("no-server-redirect")` for `server` where
   * the server cannot be returned to, `Conflict("sign-in-unsupported")` or
   * `Conflict("registration-refused")` when the service does not sign in as
   * J3 Bots requires, `Conflict("sign-in-unreachable")` when it does not
   * answer, and `Invalid` for a connector that signs in no other way
   * than its form.
   */
  Rpc.make("connector.beginSignIn", {
    payload: { connectorId: ConnectorId, redirect: SignInRedirect },
    success: SignInStarted,
    error: CommandError,
  }),
  /**
   * Finishes a `relay` or `paste` sign-in with the address the browser
   * returned to, which only the device that began it may send. Success means
   * the connector is signed in; its status follows on `connectors.subscribe`.
   * Fails with `Invalid("sign-in-url")` for an address this sign-in does not
   * expect, `NotFound("sign-in")` for one that ended or expired, and
   * `Conflict("sign-in-refused")` when the service refused it, and
   * `Conflict("sign-in-unreachable")` when its token endpoint did not answer.
   */
  Rpc.make("connector.completeSignIn", {
    payload: { url: SignInCallback },
    error: CommandError,
  }),
  /**
   * The prompts of the connectors `botId` may use that are connected, for the
   * composer's `/` menu in that bot's conversation. A connector whose server
   * could not list them now is left out. Fails with `NotFound("bot")`.
   */
  Rpc.make("connector.prompts", {
    payload: { botId: BotId },
    success: Schema.Array(ConnectorPrompt),
    error: CommandError,
  }),
  /**
   * The prompt rendered by its server with the arguments the operator gave,
   * as text: the client puts it in the composer, where the operator reads it
   * and sends it as their own message. Its server wrote it, so it is never
   * sent unseen. Fails with `NotFound("connector")` for a connector `botId`
   * may not use, `Invalid("prompt-arguments")` for a required argument
   * missing or one the prompt does not take, and
   * `Conflict("connector-unavailable")` when its server did not render it.
   */
  Rpc.make("connector.renderPrompt", {
    payload: {
      botId: BotId,
      connectorId: ConnectorId,
      name: ConnectorPrompt.fields.name,
      arguments: PromptArguments,
    },
    success: Schema.Struct({ text: Schema.String, cut: Schema.Boolean }),
    error: CommandError,
  }),
);

/**
 * A connector's app, which a bot's reply shows (`ConnectorAppEntry`, and
 * `WorkFoldEntry.apps` before 0.14.0): its document, and what the app asks
 * of its connector while a client draws it (decisions 0048 and 0093). Each
 * request goes out as the bot whose call opened the app, through that bot's
 * own session with the connector, checked as the bot's own calls are; a
 * client asks the operator first when a call answers `needs-allow`.
 */
export const ConnectorAppRpcs = RpcGroup.make(
  /** The app, ready to draw. `NotFound("connector-app")` once its conversation's work is gone. */
  Rpc.make("connectorApp.open", {
    payload: { viewId: ConnectorAppViewId },
    success: ConnectorAppView,
    error: NotFound,
  }),
  /**
   * A `tools/call` the app asked for: a tool of its own connector whose
   * `visibility` includes `app`. `allowed` says the operator pressed Allow
   * for the tool in the app's card; without it the call runs only while the
   * bot is in full access, and is refused `needs-allow` otherwise. The answer
   * is the connector's, or why it was not passed on.
   */
  Rpc.make("connectorApp.callTool", {
    payload: {
      viewId: ConnectorAppViewId,
      name: ConnectorAppToolName,
      arguments: Schema.JsonObject,
      allowed: Schema.Boolean,
    },
    success: ConnectorAppAnswer,
    error: NotFound,
  }),
  /** A `resources/read` the app asked for, of its own connector. */
  Rpc.make("connectorApp.readResource", {
    payload: { viewId: ConnectorAppViewId, uri: ConnectorAppResourceUri },
    success: ConnectorAppAnswer,
    error: NotFound,
  }),
  /**
   * What the app sets as context for its bot (`ui/update-model-context`):
   * it replaces what the same app set before, and the bot reads it, framed
   * as the connector's data, in its next turn where the app is shown. It
   * wakes nobody. Refused `gone` once the bot no longer has the connector.
   * Offered only against a view that carries `modelContext`.
   */
  Rpc.make("connectorApp.setContext", {
    payload: { viewId: ConnectorAppViewId, context: ConnectorAppContext },
    success: ConnectorAppContextOutcome,
    error: NotFound,
  }),
);

/** Every RPC a paired client can make, on the socket at `HTTP_PATHS.rpc`. */
export const J3Rpcs = RosterRpcs.merge(
  EntryRpcs,
  BotRpcs,
  SectionRpcs,
  RoomRpcs,
  TeammatePairRpcs,
  RoutineRpcs,
  MemoryRpcs,
  EngineRpcs,
  SettingsRpcs,
  TelemetryRpcs,
  ClientRpcs,
  ProviderRpcs,
  BrowserRpcs,
  SecretsRpcs,
  ConnectorRpcs,
  ConnectorAppRpcs,
  T3CodeRpcs,
  TelegramRpcs,
  SkillRpcs,
  VoiceRpcs,
  ThemeRpcs,
  BookmarkRpcs,
  ReadingListRpcs,
  TabGroupRpcs,
  BotAppRpcs,
  TailscaleRpcs,
  MessageSearchRpcs,
);
