// SPDX-License-Identifier: AGPL-3.0-or-later
import { avatarShapeNames, botColors, temperamentLevels } from "@j3-bots/design-tokens/names";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  BotId,
  EffortLevel,
  EntryId,
  Label,
  ModelId,
  OpenLiterals,
  ProviderId,
  SectionId,
} from "./base.ts";
import { UsageLimitKind } from "./engineStatus.ts";
import { ActivityKind, BrowserStepAction, StepSkill, StepTool } from "./work.ts";

const Token = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32));

/**
 * A bot's avatar as the server sends it: two design tokens the clients render.
 * They are any token, so a client older than the server still decodes a shape
 * or color it does not know, and draws its fallback (`resolveAvatar`).
 */
export const Avatar = Schema.Struct({
  shape: Token,
  color: Token,
});
export type Avatar = typeof Avatar.Type;

/** An avatar as the operator or a bot chooses it: a shape and a color this version has. */
export const AvatarChoice = Schema.Struct({
  shape: Schema.Literals(avatarShapeNames),
  color: Schema.Literals(botColors),
});
export type AvatarChoice = typeof AvatarChoice.Type;

/**
 * How a bot carries itself in its avatar (decision 0189): a level on each
 * axis, which the bot sets itself from its job. Nobody else chooses it.
 */
export const Temperament = Schema.Struct({
  energy: Schema.Literals(temperamentLevels),
  curiosity: Schema.Literals(temperamentLevels),
  warmth: Schema.Literals(temperamentLevels),
});
export type Temperament = typeof Temperament.Type;

/**
 * What last happened to a bot that its avatar shows (decision 0189), read
 * from its turns in its conversation and its rooms: never from a client's
 * guess, so a mood is never shown without the event behind it.
 */
export const BotMoment = Schema.Struct({
  /** Its last turn that has ended, when it ended well; null otherwise. */
  finished: Schema.NullOr(
    Schema.Struct({
      at: Schema.DateTimeUtc,
      /** The operator asked for it: a message or an answer of theirs woke it. */
      asked: Schema.Boolean,
      /** How long the turn ran, in seconds, when it worked; 0 when it only answered. */
      worked: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
      /** How many turns with work it has ended well, this one among them. */
      count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    }),
  ),
  /** When it set off again after a turn that failed; null when its last turn did not follow one. */
  recovered: Schema.NullOr(Schema.DateTimeUtc),
});
export type BotMoment = typeof BotMoment.Type;

/** The longest text each profile field takes. */
export const PROFILE_LIMITS = { name: 40, title: 40, job: 2_000 } as const;

export const Profile = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(PROFILE_LIMITS.name)),
  /** Short role, such as "Research". Empty when the operator gave none. */
  title: Schema.String.check(Schema.isMaxLength(PROFILE_LIMITS.title)),
  avatar: Avatar,
  /** What the bot is for and where its limits are, in plain language. */
  job: Schema.String.check(Schema.isMaxLength(PROFILE_LIMITS.job)),
});
export type Profile = typeof Profile.Type;

export const ModelChoice = Schema.Struct({
  providerId: ProviderId,
  modelId: ModelId,
});
export type ModelChoice = typeof ModelChoice.Type;

/** How much a bot may do without asking. */
export const PermissionMode = Schema.Literals([
  "supervised",
  "auto-accept-edits",
  "auto",
  "full-access",
]);
export type PermissionMode = typeof PermissionMode.Type;

/** Why a turn could not run or continue. */
export const FailureClass = Schema.Literals([
  /** The provider's usage window is exhausted until a reset time. */
  "usage-limit",
  /** The provider refused or failed the request. */
  "provider-error",
  /** The provider rejected the credentials or a permission check: its account is signed out. */
  "permission-error",
  /** The provider's service could not be reached, after the engine's own retries. */
  "unreachable",
  /** The engine could not be reached or restarted mid-turn. */
  "engine-unavailable",
  /** The bot's working context could not be resumed. */
  "session-lost",
  /**
   * A Stop that does not cover the work ended it before it reached the bot: a
   * room's archival or deletion, or a stop from the engine's own console.
   */
  "stopped",
  "unknown",
]);
export type FailureClass = typeof FailureClass.Type;

/**
 * A failure class as a client receives it: one added after this build reads
 * as `unknown`, a failure the client words without naming it. The server
 * writes and stores only a `FailureClass`.
 */
export const ReceivedFailureClass = OpenLiterals(FailureClass.literals);

/** The most text `FailureDetails` holds. */
export const MAX_FAILURE_DETAILS = 2_000;

/**
 * What the engine said of a failure, in its own technical words (an error's
 * class, code and message), scrubbed of secrets. Never the words a client
 * leads with: they show it only behind "Details".
 */
export const FailureDetails = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_FAILURE_DETAILS),
);

const since = { since: Schema.DateTimeUtc };
/**
 * Set by the server when the turn has shown no activity for long enough that it
 * may be stuck. Clients show it; they never derive it from their own timers.
 */
const stalled = { stalled: Schema.Boolean };

/**
 * Set by the server while it holds the bot's next message for a moment
 * before posting it, as a person types one: between the messages of a bot's
 * first contact. Clients show the bot typing. False from a server that
 * predates it.
 */
const typing = {
  typing: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
};

/**
 * Set by the server while the turn's AI has failed and the engine is trying it
 * again on its own. Clients say so in place of what the bot is doing: a retry
 * that succeeds leaves no trace, and one that gives up ends the turn as
 * failed. False from a server that predates it.
 */
const retrying = {
  retrying: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
};

/**
 * Only while the turn is a routine's, which runs in a session of its own
 * beside the bot's conversation: the newest message it said there, or null
 * before its first. A client tells by it whether the bot may yet add to what
 * it said last. Absent from every other turn, and from a server that
 * predates it.
 */
const routine = {
  routine: Schema.optionalKey(Schema.Struct({ said: Schema.NullOr(EntryId) })),
};

/** A count of little ones, never negative. */
const LittleOneCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/**
 * How many little ones its turns that have ended still have at work: work a
 * turn handed off goes on after the bot's reply (decision 0095). Only when
 * there are some; absent from a server that predates it, which a client reads
 * as none.
 */
const handedOff = { littleOnes: Schema.optionalKey(LittleOneCount) };

/**
 * What the bot is doing. A bot is in exactly one state. Whether it has said
 * something the operator has not read is not a state: it is the roster item's
 * `unread`, and a client shows an idle bot with unread entries as done.
 */
export const BotState = Schema.Union([
  Schema.TaggedStruct("idle", { ...handedOff }),
  /** A turn started and no visible work has happened yet. */
  Schema.TaggedStruct("thinking", {
    ...since,
    ...stalled,
    ...typing,
    ...retrying,
    ...routine,
    ...handedOff,
  }),
  /** A turn is running tools. */
  Schema.TaggedStruct("working", {
    ...since,
    ...stalled,
    ...typing,
    ...retrying,
    ...routine,
    /**
     * The label of the step it is on (`WorkStep.label`): a command, a path,
     * a tool's name. A client says what the bot is doing in plain words from
     * `activityKind` and `tool`, never the raw command or path; it reads
     * this only for a tool J3 Bots cannot name, whose label is the tool's
     * readable name. A client that predates `activityKind` shows it as is.
     */
    activity: Schema.NullOr(Label),
    /** The kind of the step it is on (`WorkStep.kind`), while one runs. */
    activityKind: ActivityKind,
    /**
     * The tool it is using, when J3 Bots names it: clients say that in place
     * of `activity`, which then carries an English phrase for older clients.
     */
    tool: StepTool,
    /** For a `connector-skill` step, the skill it loads, for clients to name in place of `activity`. */
    skill: Schema.optionalKey(StepSkill),
    /**
     * For a `browser` step, what it does on the page (`StepBrowser.action`),
     * for clients to say in plain words, "Clicking on the page", in place of
     * only that it uses the browser. Absent from a server that predates it.
     */
    browserAction: Schema.optionalKey(OpenLiterals(BrowserStepAction.literals)),
    /**
     * How many of its little ones work now (`LittleOnes.working`), in
     * whichever audience its turn speaks to, with those its turns that have
     * ended still have at work: a count only, which says nothing of the
     * work. Zero from a server that predates it.
     */
    littleOnes: LittleOneCount.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
  }),
  /** The bot asked a question or needs an approval: the card awaiting the operator. */
  Schema.TaggedStruct("waiting", {
    entryId: EntryId,
    /**
     * When the turn that waits on the card started (an approval the engine
     * holds it on); null while the bot waits between turns, on a card it
     * asked, and from a server that predates it.
     */
    since: Schema.NullOr(Schema.DateTimeUtc).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(null)),
    ),
    ...handedOff,
  }),
  /** The turn cannot continue. */
  Schema.TaggedStruct("blocked", {
    /** Open: the server builds a bot's state and never reads one back. */
    failure: ReceivedFailureClass,
    /** When a usage limit resets, if the provider said. */
    retryAt: Schema.NullOr(Schema.DateTimeUtc),
    /**
     * For a usage limit, which of the provider's limits `retryAt` is the
     * reset of, when the engine says (`UsageLimitKind`). Absent otherwise,
     * and from a server older than it, at the same protocol version; an
     * older client ignores it.
     */
    limit: Schema.optionalKey(UsageLimitKind),
    ...handedOff,
  }),
]);
export type BotState = typeof BotState.Type;

/**
 * The longest suggested reply a client takes, in UTF-16 units. The server
 * offers shorter ones (`offerableText`); one up to 0.29 offered guesses this long.
 */
export const MAX_SUGGESTED_REPLY_LENGTH = 300;

/** The words of a suggested reply, on one line. */
export const SuggestedReplyText = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_SUGGESTED_REPLY_LENGTH),
);

/**
 * A message the operator might send next in a conversation or room, offered
 * in the empty composer while the bot's message `after` is the last thing
 * said there. Never sent by itself: taking it puts its text in the composer.
 */
export const SuggestedReply = Schema.Struct({
  text: SuggestedReplyText,
  after: EntryId,
});
export type SuggestedReply = typeof SuggestedReply.Type;

/**
 * Who made a bot: the operator, or one of their bots with `create_bot`,
 * which only does so at the operator's request.
 */
export const BotMaker = Schema.Struct({
  /** Open: a client says nothing of a maker it does not know. */
  by: OpenLiterals(["operator", "bot"]),
  /** The bot that made it, while that bot exists; null for the operator's. */
  botId: Schema.NullOr(BotId),
});
export type BotMaker = typeof BotMaker.Type;

export const Bot = Schema.Struct({
  id: BotId,
  profile: Profile,
  /**
   * How it carries itself, as it set it from its job (decision 0189); null
   * until it has, and after its job changes until it sets it again, when it
   * shows the middle of every axis. Null from a server that predates it.
   */
  temperament: Schema.NullOr(Temperament).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** What last happened to it that its avatar shows. Null from a server that predates it. */
  moment: Schema.NullOr(BotMoment).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /**
   * Who made it, for its card to say (decision 0102). Absent when the server
   * does not know: for a bot made before it kept that, and from a server
   * that predates it.
   */
  madeBy: Schema.optionalKey(BotMaker),
  model: ModelChoice,
  /**
   * How much the bot's AI thinks before it acts: one of the levels the engine
   * reports for its model (`ProviderStatus.models`), or null for the
   * harness's own default, for which nothing is sent. A level its model does
   * not offer now runs as the default, and never fails a turn. Only the
   * operator chooses it. Null from a server that predates it.
   */
  effort: Schema.NullOr(EffortLevel).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /**
   * The bot's AI runs in its harness's fast mode, for a model that has one
   * (`ProviderModel.fast`): it answers sooner and spends more of the plan.
   * A move to a model without it turns it off in the same save; a model that
   * stops offering it later runs at its usual speed meanwhile. False from a
   * server that predates it.
   */
  fast: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  permissionMode: PermissionMode,
  /** The operator's default contact. At most one bot is primary. */
  primary: Schema.Boolean,
  pinned: Schema.Boolean,
  /**
   * Kept out of the roster, among the hidden conversations: still running,
   * notifying and reachable. The operator sets it, and so may a bot, for one
   * it made or as the primary bot, unless the operator chose (decision 0050).
   */
  hidden: Schema.Boolean,
  /**
   * The bot may use a web browser on the server's computer, signed in to
   * every site the operator signed in to there. On for a new bot; the
   * operator turns it off per bot (decision 0109). False from a server that
   * predates it.
   */
  browser: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * The roster section the bot is in, or null for none. Null from a server
   * that predates sections, whose roster sends no `sections`.
   */
  sectionId: Schema.NullOr(SectionId).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  state: BotState,
  /**
   * A change of the bot's model or permission mode waits for background work
   * still running in its session, which applying it would end. The bot takes
   * no new work meanwhile; a Stop ends the work, and the change applies then.
   * Clients offer the Stop while it is true, whatever the state.
   */
  settingsHeld: Schema.Boolean,
  /**
   * The engine asked the bot's AI to stop, and the AI has not confirmed it in
   * time: it ignores the Stop. Clients offer Force stop in place of Stop while
   * it is true, whatever the state, since the work it ignores may have
   * outlived its turn (`bot.forceStop`). False from a server that predates it.
   */
  forceStop: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * A Stop of the bot was taken, and the work it stops has not all ended.
   * False once the bot is at work that Stop does not end, which a new one
   * would. Clients say so in place of the Stop while there is still something
   * to stop. False from a server that predates it.
   */
  stopping: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * The bot is at a request on a person's own screen (decision 0192), beside
   * its turns: its state does not say so. Clients offer the Stop while it is
   * true, whatever the state. False from a server that predates it.
   */
  onScreen: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * The bot's opening, the first turn in which it speaks first, is still to
   * come or under way. While it is, its roster row says the bot is getting
   * ready, whatever its state between turns. False from a server that
   * predates it.
   */
  opening: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * The bot's opening has started: its first turn has gone to the engine,
   * rather than waiting for its provider, a usage limit or the turn of the bot
   * that made it. While it has and the turn runs, the bot is writing its first
   * message, which clients hold the operator's composer for until it lands.
   * Never true while `opening` is false. False from a server that predates it.
   */
  openingStarted: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * The harness's guess at what the operator will answer the bot's last
   * message in its conversation, for a message that brings no suggestion of
   * its own (`MessageEntry.suggestedReply`). Null when there is none, and
   * from a server that predates it.
   */
  suggestedReply: Schema.NullOr(SuggestedReply).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  createdAt: Schema.DateTimeUtc,
});
export type Bot = typeof Bot.Type;
