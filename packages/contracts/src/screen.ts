// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { BotId, EntryId, Label, Language, NonNegativeInt, PositiveInt } from "./base.ts";
import { ComputerSystem } from "./computer.ts";

// The screen link (decision 0192): while a person has a bot on their screen,
// the desktop app keeps a link to their server. The person's requests and
// pictures of the screen go up; the bot's commands come down, one at a time
// as the model writes them. The app runs them, draws them and stops them by
// itself. What the person says aloud is written down as they say it, and goes
// up with the pictures (decision 0195).

/**
 * The screen link's own version, apart from `PROTOCOL_VERSION`: an app and a
 * server that speak different ones close the link.
 */
export const SCREEN_LINK_PROTOCOL_VERSION = 8;

/** How often a screen link says it is there. */
export const SCREEN_PING_SECONDS = 20;

/** How long the server waits without a frame before it takes the link for gone. */
export const SCREEN_SILENCE_SECONDS = 60;

/** The longest side of a picture of the screen, in pixels. */
export const SCREEN_PICTURE_SIDE = 1280;

/** The largest picture of the screen, in bytes. */
export const MAX_SCREEN_PICTURE_BYTES = 2 * 1024 * 1024;

/** What a phrase is recorded at, where nothing hears live: mono, 16-bit, in a WAV file. */
export const SCREEN_SPEECH_RATE = 16_000;

/** The longest phrase recorded, in seconds. */
export const MAX_SCREEN_SPEECH_SECONDS = 60;

/** The largest phrase, in bytes: its sound and the WAV file's header. */
export const MAX_SCREEN_SPEECH_BYTES = MAX_SCREEN_SPEECH_SECONDS * SCREEN_SPEECH_RATE * 2 + 1024;

/** The longest request, typed or spoken, in characters. */
export const MAX_SCREEN_REQUEST_LENGTH = 4_000;

/** The longest end of a live microphone's call (SDP), in characters. */
export const MAX_SCREEN_CALL_LENGTH = 64 * 1024;

/** The most names of what is on the screen the app is given at once. */
export const MAX_SCREEN_NAMES = 200;

/** The longest text a bot types, says or writes on the screen in one command, in characters. */
export const MAX_SCREEN_TEXT_LENGTH = 2_000;

/** The most points of one line a bot draws. */
export const MAX_SCREEN_LINE_POINTS = 200;

/** The longest `wait`, in milliseconds. */
export const MAX_SCREEN_WAIT = 10_000;

/** The longest frame of the link, in characters: a picture or a phrase, as base64, and the words beside it. */
export const SCREEN_FRAME_LENGTH =
  Math.ceil(Math.max(MAX_SCREEN_PICTURE_BYTES, MAX_SCREEN_SPEECH_BYTES) / 3) * 4 + 128 * 1024;

/** One request of a run, which the app names. */
export const ScreenRequestId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
).pipe(Schema.brand("ScreenRequestId"));
export type ScreenRequestId = typeof ScreenRequestId.Type;

/** One reply of the model, counted on its link: each look at the screen is answered by one. */
export const ScreenReplyId = PositiveInt.pipe(Schema.brand("ScreenReplyId"));
export type ScreenReplyId = typeof ScreenReplyId.Type;

/** One command, counted on its link. */
export const ScreenCommandId = PositiveInt.pipe(Schema.brand("ScreenCommandId"));
export type ScreenCommandId = typeof ScreenCommandId.Type;

const Pixel = NonNegativeInt.check(Schema.isLessThanOrEqualTo(SCREEN_PICTURE_SIDE));

/** A point on the picture the reply looked at, in its pixels from the top left. */
export const ScreenPoint = Schema.Struct({ x: Pixel, y: Pixel });
export type ScreenPoint = typeof ScreenPoint.Type;

/** A rectangle on a picture, its corners included. */
export const ScreenArea = Schema.Struct({ from: ScreenPoint, to: ScreenPoint });
export type ScreenArea = typeof ScreenArea.Type;

/**
 * One thing a bot draws over the screen, between points of the given kind: a
 * `path` through them, whose end may be an arrow's; an `oval` or a `rect` that
 * fills an area; or a line of `text` around its middle.
 */
export const screenShape = <Point extends Schema.Top>(point: Point) => {
  const area = Schema.Struct({ from: point, to: point });
  return Schema.Union([
    Schema.TaggedStruct("path", {
      points: Schema.Array(point).check(
        Schema.isMinLength(2),
        Schema.isMaxLength(MAX_SCREEN_LINE_POINTS),
      ),
      smooth: Schema.Boolean,
      arrow: Schema.Boolean,
      filled: Schema.Boolean,
    }),
    Schema.TaggedStruct("oval", { area, filled: Schema.Boolean }),
    Schema.TaggedStruct("rect", { area, filled: Schema.Boolean }),
    Schema.TaggedStruct("text", { at: point, text: Label }),
  ]);
};

/** How a drawn thing looks: its color, null for the bot's own, and how thick its line or how large its words. */
export const ScreenPen = Schema.Struct({
  color: Schema.NullOr(Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/))),
  weight: Schema.Literals(["thin", "normal", "thick"]),
});
export type ScreenPen = typeof ScreenPen.Type;

/** Words on the screen: one line or several, never empty. */
export const ScreenWords = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_SCREEN_TEXT_LENGTH),
);

/** What a person asked, in their words. */
const asked = Schema.Trim.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_SCREEN_REQUEST_LENGTH),
);

/** The keys held while another is pressed. `meta` is the Windows key, and Command on a Mac. */
export const SCREEN_MODIFIERS = ["ctrl", "alt", "shift", "meta"] as const;
export const ScreenModifier = Schema.Literals(SCREEN_MODIFIERS);
export type ScreenModifier = typeof ScreenModifier.Type;

/** The keys with a name. Any other key is the one character it writes. */
export const SCREEN_NAMED_KEYS = [
  "enter",
  "tab",
  "escape",
  "space",
  "backspace",
  "delete",
  "insert",
  "home",
  "end",
  "pageup",
  "pagedown",
  "up",
  "down",
  "left",
  "right",
  "f1",
  "f2",
  "f3",
  "f4",
  "f5",
  "f6",
  "f7",
  "f8",
  "f9",
  "f10",
  "f11",
  "f12",
] as const;
export const ScreenNamedKey = Schema.Literals(SCREEN_NAMED_KEYS);
export type ScreenNamedKey = typeof ScreenNamedKey.Type;

/** A key: one with a name, or the one lowercase letter, digit or sign it writes without modifiers. */
export const ScreenKey = Schema.Union([
  ScreenNamedKey,
  Schema.String.check(Schema.isPattern(/^[a-z0-9`\-=[\]\\;',./]$/)),
]);
export type ScreenKey = typeof ScreenKey.Type;

const held = Schema.Array(ScreenModifier).check(Schema.isMaxLength(SCREEN_MODIFIERS.length));

/** What a command that uses the mouse or the keyboard does. */
export const ScreenAct = Schema.Union([
  /** `target`: the name the model gave what it clicks, which goes beside the bot's own pointer. */
  Schema.TaggedStruct("click", {
    at: ScreenPoint,
    button: Schema.Literals(["left", "right", "middle"]),
    times: Schema.Literals([1, 2, 3]),
    held,
    target: Schema.NullOr(Label),
  }),
  Schema.TaggedStruct("move", { at: ScreenPoint }),
  Schema.TaggedStruct("drag", { from: ScreenPoint, to: ScreenPoint }),
  /** `steps`: the wheel's own. */
  Schema.TaggedStruct("scroll", {
    at: ScreenPoint,
    direction: Schema.Literals(["up", "down", "left", "right"]),
    steps: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })),
  }),
  Schema.TaggedStruct("key", { held, key: ScreenKey }),
  /** Typed as it is, one line: `enter` is a key of its own. */
  Schema.TaggedStruct("type", { text: ScreenWords }),
  /** Takes back the end of what the bot itself typed last, which `text` must be. */
  Schema.TaggedStruct("erase", { text: ScreenWords }),
]);
export type ScreenAct = typeof ScreenAct.Type;

/**
 * One command of a bot on the screen. An act uses the mouse or the keyboard;
 * the others show something, or wait:
 *
 * - `doing`: what the bot is at, in a few words, on the bar.
 * - `box`: a frame around an area, with words beside it when it has some.
 * - `draw`: a line, a shape or words over the screen, which stay with those
 *   drawn before until a `clear`, or until the person uses the screen.
 * - `clear`: takes all of these off.
 * - `say`: words about nothing on the screen, under the bar.
 * - `ask`: a question only the person's own click or key on it answers.
 * - `wait-user`: until the person says a step the bot showed them is done.
 * - `done`: the request is finished, with its last words when it has some;
 *   with `leaves`, the person has no more for the bot there, which goes.
 *
 * An `ask` or a `wait-user` right after a `box` is about what that is around.
 */
export const ScreenCommand = Schema.Union([
  ...ScreenAct.members,
  Schema.TaggedStruct("wait", {
    ms: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_SCREEN_WAIT })),
  }),
  Schema.TaggedStruct("doing", { text: Label }),
  Schema.TaggedStruct("box", { area: ScreenArea, text: Schema.NullOr(Label) }),
  Schema.TaggedStruct("draw", { shape: screenShape(ScreenPoint), pen: ScreenPen }),
  Schema.TaggedStruct("clear", {}),
  Schema.TaggedStruct("say", { text: ScreenWords }),
  Schema.TaggedStruct("ask", { text: Label }),
  Schema.TaggedStruct("wait-user", {}),
  Schema.TaggedStruct("done", { text: Schema.NullOr(ScreenWords), leaves: Schema.Boolean }),
]);
export type ScreenCommand = typeof ScreenCommand.Type;

const ACTS: ReadonlySet<string> = new Set(
  ScreenAct.members.map((member) => member.fields._tag.schema.literal),
);

/** Whether `command` uses the mouse or the keyboard. */
export const isScreenAct = (command: ScreenCommand): command is ScreenAct => ACTS.has(command._tag);

/**
 * Why a command was not done:
 *
 * - `person`: the person used the mouse or the keyboard, which come first.
 * - `changed`: what is under the target changed since the picture.
 * - `own-bar`: the bar is there, where a click would be the bot answering
 *   its own question.
 * - `password`: a password field has the keys.
 * - `protected`: the window runs with more rights than the app, which the
 *   system keeps input from.
 * - `said`: the person took back what they had said, or said more, after what
 *   the reply knew of.
 * - `not-typed`: an `erase` of what is not the end of what the bot typed last,
 *   as far as the app knows: anything done in between may have moved the caret.
 * - `no-control`: the app can only show things on this computer.
 * - `stopped`: the person stopped the bot, or asked for something else, in the
 *   middle of it.
 * - `skipped`: a command before it in the reply was not done.
 * - `failed`: the system did not take it.
 */
export const ScreenCommandFailure = Schema.Literals([
  "person",
  "changed",
  "own-bar",
  "password",
  "protected",
  "said",
  "not-typed",
  "no-control",
  "stopped",
  "skipped",
  "failed",
]);
export type ScreenCommandFailure = typeof ScreenCommandFailure.Type;

/** How a command ended: done, an `ask` answered, or not done. */
export const ScreenOutcome = Schema.Union([
  Schema.TaggedStruct("done", {}),
  Schema.TaggedStruct("answered", { yes: Schema.Boolean }),
  Schema.TaggedStruct("not-done", { reason: ScreenCommandFailure }),
]);
export type ScreenOutcome = typeof ScreenOutcome.Type;

/** A picture of the screen, and what the model is told of it in words. */
export const ScreenPicture = Schema.Struct({
  width: Pixel.check(Schema.isGreaterThan(0)),
  height: Pixel.check(Schema.isGreaterThan(0)),
  jpeg: Schema.Uint8ArrayFromBase64.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_SCREEN_PICTURE_BYTES),
  ),
  /** Where the bot's own pointer rests, when the picture shows it (decision 0194). */
  own: Schema.NullOr(ScreenPoint),
  /** What the app's own bar and balloon cover, when they are on this screen. */
  bar: Schema.NullOr(ScreenArea),
});
export type ScreenPicture = typeof ScreenPicture.Type;

/**
 * What the person said aloud since the request began, written down by ear:
 * whole so far, its latest words where it is longer than that. `over` once
 * they stopped; until then it ends wherever they are, and may yet be taken
 * back. `since` is the end of it that came once a question of the bot's
 * showed, which it took off the screen, empty for none; null with no such
 * question.
 */
export const ScreenSaid = Schema.Struct({
  text: asked,
  over: Schema.Boolean,
  since: Schema.NullOr(Schema.String.check(Schema.isMaxLength(MAX_SCREEN_REQUEST_LENGTH))),
});
export type ScreenSaid = typeof ScreenSaid.Type;

/**
 * What the person asked: in writing, or by pressing what the bot offered in the
 * message `offer`, or aloud, which they may still be at.
 */
export const ScreenWish = Schema.Union([
  Schema.TaggedStruct("written", { text: asked, offer: Schema.NullOr(EntryId) }),
  Schema.TaggedStruct("said", ScreenSaid.fields),
]);
export type ScreenWish = typeof ScreenWish.Type;

/**
 * The app's own number of each time it has the person heard, counting up: what
 * the server says of a time before is not taken for this one.
 */
export const ScreenListenId = PositiveInt.pipe(Schema.brand("ScreenListenId"));
export type ScreenListenId = typeof ScreenListenId.Type;

/** One end of a live microphone's call, between the bar's page and the service that hears it (SDP). */
const ScreenCall = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_SCREEN_CALL_LENGTH),
);

/**
 * What is on a picture to press, by the names a person would say: where, or
 * null for what one plain click is not to do unasked.
 */
export const ScreenNames = Schema.Array(
  Schema.Struct({ name: Label, at: Schema.NullOr(ScreenPoint) }),
).check(Schema.isMaxLength(MAX_SCREEN_NAMES));
export type ScreenNames = typeof ScreenNames.Type;

/** The app's own number of each time it asks what the person's words mean, counting up. */
export const ScreenHeardId = PositiveInt.pipe(Schema.brand("ScreenHeardId"));
export type ScreenHeardId = typeof ScreenHeardId.Type;

/** How many of them the server judges at once. */
export const SCREEN_JUDGES = 2;

const Words = Schema.String.check(Schema.isMaxLength(MAX_SCREEN_REQUEST_LENGTH));

/**
 * What is on the screen as the person says something, which their words are
 * judged by: a `question` of the bot's or a `step` it left to them, with the
 * words beside it (`told`) and what they had said `before` it showed, untold;
 * what the bot is `busy` with, in the words it was `asked` in; or `free`, the
 * app having `pressed` something for them just before, or the bot `leaving`.
 */
export const ScreenMoment = Schema.Union([
  Schema.TaggedStruct("question", { text: Label, told: Schema.NullOr(Label), before: Words }),
  Schema.TaggedStruct("step", { told: Schema.NullOr(Label), before: Words }),
  Schema.TaggedStruct("busy", { asked: Words }),
  Schema.TaggedStruct("free", { pressed: Schema.NullOr(Label), leaving: Schema.Boolean }),
]);
export type ScreenMoment = typeof ScreenMoment.Type;

/**
 * What the words mean then: a `yes` or a `no` to what waits for one; one
 * `press` of the `nth` of the names, first of all; a `stop` to what they had
 * asked; anything `other`; or nothing yet, for which to `wait`. `unknown` is no
 * judgement: the model gave none in time, and they may mean any of these.
 */
export const ScreenMeaning = Schema.Union([
  Schema.TaggedStruct("yes", {}),
  Schema.TaggedStruct("no", {}),
  Schema.TaggedStruct("press", { nth: NonNegativeInt }),
  Schema.TaggedStruct("stop", {}),
  Schema.TaggedStruct("other", {}),
  Schema.TaggedStruct("wait", {}),
  Schema.TaggedStruct("unknown", {}),
]);
export type ScreenMeaning = typeof ScreenMeaning.Type;

/** The screen as it is now. */
const look = {
  /** Null while it still is as in the last picture sent on the link. */
  picture: Schema.NullOr(ScreenPicture),
  /**
   * Where the person's pointer is on that picture, when it is on this screen
   * and the bot has not borrowed it.
   */
  pointer: Schema.NullOr(ScreenPoint),
  /** Whether anything the bot drew is over it, which the picture may not show. */
  drawn: Schema.Boolean,
};

/** How each command ended since the last look. */
const outcomes = Schema.Array(Schema.Struct({ id: ScreenCommandId, outcome: ScreenOutcome }));

/**
 * What the app says on a screen link, as JSON text (`HTTP_PATHS.screenLink`).
 *
 * `hello` comes first, once: the bot on the screen, the system, whether the
 * app can use the mouse and the keyboard here (`acts`) or only show things,
 * and whether it can draw over the screen (`draws`) or only write under its
 * bar. The app also opens a link on which the person has not `agreed` to
 * anything: the first time, to name the AI account to them, and later ahead of
 * a run. The server answers it as any other and readies what a run would wait
 * for, but tells the model nothing and begins no run on it. `request` is what the person asks, with the
 * screen as it is now; it takes the place of one still running. With `pressed`,
 * the app has begun it: it pressed that, one of the `names` it was given, and the
 * screen is as that left it. `looked` is a
 * look at the screen for the reply it names: how its commands ended, and the
 * screen after them. It answers a `reply-end` that waits for one, or comes
 * sooner, once a command was not done or the person said something the reply
 * is to know of: the server then cuts the reply short, whose commands still on
 * their way run nothing. `person` says the person used the computer
 * meanwhile, `said` what they said aloud, null for nothing new. `outcomes`
 * holds the commands since the last look, in order; one the app never saw is
 * left out. `answered` says at once what the person answered to an
 * `ask`, whose outcome a later look may never tell. `stop` ends the request
 * that runs.
 *
 * `listen` offers the server a live microphone's call, in the `language` the
 * app shows, and takes the place of one there is; `unlisten` ends it.
 * `phrase` is a recording of what the person just said, where nothing hears
 * live. Both name the time they are of by its `id`. `hears` says that the
 * microphone is on, however it is heard: the server readies what judges the
 * words. `glance` is the screen while the person may speak and nothing runs:
 * the model sees it before there are words, and the server says its `names`.
 * `heard` asks what the words `said` mean at that `moment`: `names` are what can
 * be pressed, null when they are those of the last one, and no more than
 * `SCREEN_JUDGES` are left unanswered at once.
 *
 * `ping` every `SCREEN_PING_SECONDS`. `bye` before the app closes the link.
 *
 * The server passes over a frame it does not know.
 */
export const ScreenClientFrame = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("hello"),
    protocol: PositiveInt,
    botId: BotId,
    system: ComputerSystem,
    agreed: Schema.Boolean,
    acts: Schema.Boolean,
    draws: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("request"),
    id: ScreenRequestId,
    wish: ScreenWish,
    pressed: Schema.NullOr(Schema.Struct({ name: Label, at: ScreenPoint })),
    outcomes,
    ...look,
  }),
  Schema.Struct({
    type: Schema.Literal("looked"),
    reply: ScreenReplyId,
    outcomes,
    person: Schema.Boolean,
    said: Schema.NullOr(ScreenSaid),
    ...look,
  }),
  Schema.Struct({
    type: Schema.Literal("answered"),
    id: ScreenCommandId,
    yes: Schema.Boolean,
  }),
  Schema.Struct({ type: Schema.Literal("stop") }),
  Schema.Struct({
    type: Schema.Literal("listen"),
    id: ScreenListenId,
    offer: ScreenCall,
    language: Language,
  }),
  Schema.Struct({ type: Schema.Literal("unlisten") }),
  Schema.Struct({
    type: Schema.Literal("phrase"),
    id: ScreenListenId,
    wav: Schema.Uint8ArrayFromBase64.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_SCREEN_SPEECH_BYTES),
    ),
  }),
  Schema.Struct({ type: Schema.Literal("hears") }),
  Schema.Struct({ type: Schema.Literal("glance"), ...look }),
  Schema.Struct({
    type: Schema.Literal("heard"),
    id: ScreenHeardId,
    said: Words,
    moment: ScreenMoment,
    names: Schema.NullOr(Schema.Array(Label).check(Schema.isMaxLength(MAX_SCREEN_NAMES))),
  }),
  Schema.Struct({ type: Schema.Literal("ping") }),
  Schema.Struct({ type: Schema.Literal("bye") }),
]);
export type ScreenClientFrame = typeof ScreenClientFrame.Type;

/**
 * Why a request ended without being finished:
 *
 * - `limit`: the account's plan has no allowance left now.
 * - `signed-out`: the account must be signed in to again.
 * - `model`: the account does not offer the model a run uses.
 * - `too-long`: it took more looks than one request may.
 * - `unavailable`: anything else, as the provider not answering.
 */
export const ScreenRequestFailure = Schema.Literals([
  "limit",
  "signed-out",
  "model",
  "too-long",
  "unavailable",
]);
export type ScreenRequestFailure = typeof ScreenRequestFailure.Type;

/**
 * What hears the person, by its name: `live`, an AI account, as they speak
 * and over a call of its own, and `phrases`, a recording at a time, for when
 * no call can be had. With neither, they write.
 */
export const ScreenHearing = Schema.Struct({
  live: Schema.NullOr(Label),
  phrases: Schema.NullOr(Label),
});
export type ScreenHearing = typeof ScreenHearing.Type;

/**
 * What the server says on a screen link, as JSON text.
 *
 * `ready` answers the `hello`: the AI account the run uses, by its name, and
 * what could hear the person now. It comes again when the run moves to another
 * account, the one before having no allowance left or being signed out, and
 * when something else could hear them. `refused` in
 * its place when no account can (`no-account`), or the one the person chose
 * cannot (`chosen-account`), and at any time once the bot is gone (`bot`):
 * nothing else is answered on such a link, which is the app's to close.
 *
 * `listening` answers a call, with the `account` that took it. `deaf` ends one,
 * refuses it, or says why a recording could not be written down. `phrase` is
 * what a recording said: one for each, in order, empty when it held no words
 * or could not be written down. `names` are the ones on the `picture` of that
 * number, counting those the app sent, all of them so far, and come again as
 * there are more. `judged` answers each `heard`.
 *
 * `reply` starts one. `words` is the text so far of a `say` or a `done` still
 * being written, `frame` the area of a `box` whose words are, and `aim` where
 * a `click` goes whose name is: the `command` of the same id follows, unless
 * the reply breaks off. `command` is one to run, in order. `reply-end` closes
 * the reply and says what is `next`: a `look` at the screen; `words`, a look
 * once the person said more or stopped speaking; or `nothing`, the request
 * being finished. `failed` ends a request that is not. `halt`: the bot was
 * stopped from another client, so the app stops as if the person had. `pong`
 * answers each `ping`.
 *
 * The app passes over a frame it does not know.
 */
export const ScreenServerFrame = Schema.Union([
  Schema.Struct({ type: Schema.Literal("ready"), account: Label, hears: ScreenHearing }),
  Schema.Struct({
    type: Schema.Literal("refused"),
    reason: Schema.Literals(["no-account", "chosen-account", "bot"]),
  }),
  Schema.Struct({
    type: Schema.Literal("listening"),
    id: ScreenListenId,
    account: Label,
    answer: ScreenCall,
  }),
  Schema.Struct({
    type: Schema.Literal("deaf"),
    id: ScreenListenId,
    reason: ScreenRequestFailure,
  }),
  Schema.Struct({
    type: Schema.Literal("phrase"),
    id: ScreenListenId,
    text: Schema.String.check(Schema.isMaxLength(MAX_SCREEN_REQUEST_LENGTH)),
  }),
  Schema.Struct({
    type: Schema.Literal("names"),
    picture: PositiveInt,
    names: ScreenNames,
    /** Whether these are all of them, or more are still being read. */
    whole: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("judged"),
    id: ScreenHeardId,
    meaning: ScreenMeaning,
  }),
  Schema.Struct({
    type: Schema.Literal("reply"),
    request: ScreenRequestId,
    reply: ScreenReplyId,
  }),
  Schema.Struct({
    type: Schema.Literal("words"),
    reply: ScreenReplyId,
    id: ScreenCommandId,
    text: ScreenWords,
  }),
  Schema.Struct({
    type: Schema.Literal("frame"),
    reply: ScreenReplyId,
    id: ScreenCommandId,
    area: ScreenArea,
  }),
  Schema.Struct({
    type: Schema.Literal("aim"),
    reply: ScreenReplyId,
    id: ScreenCommandId,
    at: ScreenPoint,
  }),
  Schema.Struct({
    type: Schema.Literal("command"),
    reply: ScreenReplyId,
    id: ScreenCommandId,
    command: ScreenCommand,
  }),
  Schema.Struct({
    type: Schema.Literal("reply-end"),
    reply: ScreenReplyId,
    next: Schema.Literals(["look", "words", "nothing"]),
  }),
  Schema.Struct({
    type: Schema.Literal("failed"),
    request: ScreenRequestId,
    reason: ScreenRequestFailure,
  }),
  Schema.Struct({ type: Schema.Literal("halt") }),
  Schema.Struct({ type: Schema.Literal("pong") }),
]);
export type ScreenServerFrame = typeof ScreenServerFrame.Type;

/**
 * Why the server closes a screen link: `revoked`, the device was revoked;
 * `version`, the link speaks another `SCREEN_LINK_PROTOCOL_VERSION`;
 * `replaced`, the same device opened another; `silent`, nothing came for
 * `SCREEN_SILENCE_SECONDS`; `invalid`, the first frame was not a `hello`.
 */
export const SCREEN_CLOSE_CODES = {
  revoked: 4401,
  version: 4426,
  replaced: 4409,
  silent: 4408,
  invalid: 1008,
} as const;
