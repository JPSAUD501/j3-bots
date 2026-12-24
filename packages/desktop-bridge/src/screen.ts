// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  Avatar,
  BotId,
  DeviceId,
  EntryId,
  Label,
  Language,
  MAX_SCREEN_CALL_LENGTH,
  MAX_SCREEN_PICTURE_BYTES,
  MAX_SCREEN_REQUEST_LENGTH,
  MAX_SCREEN_SPEECH_BYTES,
  SCREEN_PICTURE_SIDE,
  ScreenHearing,
  ScreenListenId,
  ScreenPen,
  ScreenRequestFailure,
  ScreenWords,
  screenShape,
} from "@j3-bots/contracts";
import * as Schema from "effect/Schema";

// A bot on the person's screen (decision 0192): the two windows the app shows
// while one is, each the web client's own page. The bar, at `SCREEN_BAR_PATH`,
// is where the person asks, hears back and stops; it also holds the screen's
// and the microphone's streams, whose pictures and sound it hands to the main
// process. The marks, at `SCREEN_MARKS_PATH`, cover the whole screen, let
// every click through, and draw what the bot shows. The main process decides
// everything either of them shows.

/** The bot on the screen, as its bar shows it. */
export const ScreenBot = Schema.Struct({ id: BotId, name: Label, avatar: Avatar });
export type ScreenBot = typeof ScreenBot.Type;

/**
 * The bot the global shortcut puts on the screen: the primary one of the
 * server the main window shows, under its `pairing`. Null while there is
 * none, or the server serves no screen link.
 */
export const ScreenHome = Schema.NullOr(Schema.Struct({ bot: ScreenBot, pairing: DeviceId }));
export type ScreenHome = typeof ScreenHome.Type;

/**
 * What the bot is to do on the screen: what it offered in the message `offer`
 * and the person pressed, or, with none, what they wrote themselves.
 */
export const ScreenAsks = Schema.Struct({
  text: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_SCREEN_REQUEST_LENGTH)),
  offer: Schema.NullOr(EntryId),
});
export type ScreenAsks = typeof ScreenAsks.Type;

/** Puts a bot on the screen, from any page of the app, at what it is asked to do there, if anything. */
export const ScreenOpen = Schema.Struct({
  bot: ScreenBot,
  pairing: DeviceId,
  asks: Schema.NullOr(ScreenAsks),
});
export type ScreenOpen = typeof ScreenOpen.Type;

/** Whether the bot began on what a `ScreenOpen` asked for. False too with nothing asked. */
export const ScreenTaken = Schema.Boolean;

/** A macOS permission a run needs that the person has not given: seeing the screen, using it. */
export const ScreenPermission = Schema.Literals(["screen", "control"]);
export type ScreenPermission = typeof ScreenPermission.Type;

/**
 * Why there is no run, or a request did not end well: why the server's
 * request failed (`ScreenRequestFailure`), or
 *
 * - `offline`: the server is out of reach, or the link dropped.
 * - `insecure`: the server is reached without encryption over a network,
 *   which pictures of the screen never cross.
 * - `no-account`: no AI account can run a bot on the screen.
 * - `chosen-account`: the one the person chose for it cannot now.
 * - `capture`: the system gave no picture of the screen.
 * - `control`: the mouse and the keyboard went out of reach during the run, or
 *   were not ready in time for it.
 * - `declined`: the person did not let the bot in when GNOME asked them,
 *   or shared the screen only to be seen, which its dialog starts at.
 * - `private`: a private window of J3 Browser shows.
 * - `update`: the app and the server are of versions that do not match.
 * - `bot`: the bot is gone.
 */
export const ScreenProblem = Schema.Union([
  ScreenRequestFailure,
  Schema.Literals([
    "offline",
    "insecure",
    "no-account",
    "chosen-account",
    "capture",
    "control",
    "declined",
    "private",
    "update",
    "bot",
  ]),
]);
export type ScreenProblem = typeof ScreenProblem.Type;

/** A point on the screen, in its logical pixels from its top left. */
export const ScreenSpot = Schema.Struct({ x: Schema.Finite, y: Schema.Finite });
export type ScreenSpot = typeof ScreenSpot.Type;

/** A part of the screen, from its top left corner to its bottom right one. */
export const ScreenPart = Schema.Struct({ from: ScreenSpot, to: ScreenSpot });
export type ScreenPart = typeof ScreenPart.Type;

const About = { told: Schema.NullOr(Label), about: Schema.NullOr(ScreenPart) };

/**
 * What the bar shows, one at a time:
 *
 * - `consent`: the first time, what the bot will see and use, the
 *   permissions macOS still `needs`, and what `hears` the person, null until
 *   known.
 * - `opening`: the run is being readied. The person may already write, and
 *   what they asked for then waits for it (`asked`). With `asks`, GNOME asks
 *   them meanwhile, in a dialog of its own, to share the screen.
 * - `ready`: waits for a request; the last one finished.
 * - `working`: `doing` is what the bot is at, in its own words, once it said.
 * - `waiting`: the person uses the computer; the bot goes on once they stop.
 * - `yours`: the bot showed the person a step, and goes on once they say it is
 *   done.
 * - `asking`: the bot asks, and only the person's own click or key answers.
 * - `stopped`: the person stopped it.
 * - `problem`: `again` says whether asking again may work.
 *
 * For a step or a question `about` a part of the screen, the bar leaves its
 * place and stands beside the frame around that, with the words the bot had
 * for it (`told`). With no room for it there, the app names no part.
 */
export const ScreenPhase = Schema.Union([
  Schema.TaggedStruct("consent", {
    needs: Schema.Array(ScreenPermission),
    hears: Schema.NullOr(ScreenHearing),
  }),
  Schema.TaggedStruct("opening", { asks: Schema.Boolean, asked: Schema.Boolean }),
  Schema.TaggedStruct("ready", {}),
  Schema.TaggedStruct("working", { doing: Schema.NullOr(Label) }),
  Schema.TaggedStruct("waiting", {}),
  Schema.TaggedStruct("yours", About),
  Schema.TaggedStruct("asking", { text: Label, ...About }),
  Schema.TaggedStruct("stopped", {}),
  Schema.TaggedStruct("problem", { problem: ScreenProblem, again: Schema.Boolean }),
]);
export type ScreenPhase = typeof ScreenPhase.Type;

/** The room the bar's page leaves around a question that stands beside what it is about, in px. */
export const SCREEN_QUESTION_MARGIN = 16;

/**
 * Where a question or a step about a part of the screen stands: the side of the frame
 * around that part, and where on the window its beak is, which touches the
 * frame: from its left for one below or above, from its top otherwise.
 */
export const ScreenBeside = Schema.Struct({
  side: Schema.Literals(["below", "above", "right", "left"]),
  beak: Schema.Finite,
});
export type ScreenBeside = typeof ScreenBeside.Type;

/**
 * The widest the bar is, with what hangs under it, and the room its page
 * leaves around it in its window for its corners and its shadow, in px: at
 * each side, and under it.
 */
export const SCREEN_BAR = { widest: 420, side: 16, foot: 20 } as const;

/**
 * How the bar stands in its window, which is larger than it and stays so
 * while the bar grows and shrinks.
 */
export const ScreenBarStand = Schema.Struct({
  /** Whether it hangs from the edge of the screen, or lies free of it. */
  hangs: Schema.Boolean,
  /**
   * Where the middle of its top edge is: across from the window's middle, and
   * down from its top. The page keeps the bar whole in the window, so one
   * that stands at an end of it grows away from there.
   */
  at: ScreenSpot,
  /**
   * The system itself drags the window, by the parts the page marks for it,
   * and the page is told of no pointer over those: Wayland, where no app
   * places its own window.
   */
  systemDrags: Schema.Boolean,
});
export type ScreenBarStand = typeof ScreenBarStand.Type;

/** What the bar shows now, whole each time it changes. */
export const ScreenBar = Schema.Struct({
  bot: ScreenBot,
  phase: ScreenPhase,
  /**
   * Where the window stands for a question or a step about a part of the screen. Null
   * otherwise, and until the page said the size of it, which it shows only then.
   */
  beside: Schema.NullOr(ScreenBeside),
  stand: ScreenBarStand,
  /** What the bot said last about nothing on the screen; `writing` while its words still come. */
  balloon: Schema.NullOr(Schema.Struct({ text: ScreenWords, writing: Schema.Boolean })),
  /** What hears the person, by its name; null while nothing can, the run not being there. */
  hears: Schema.NullOr(ScreenHearing),
  /** Whether the bot can use the mouse and the keyboard here, or only show things. */
  acts: Schema.Boolean,
  /** The AI account pictures go to, by its name; null until known. */
  account: Schema.NullOr(Label),
  /** Whether Esc pressed twice stops the bot here. */
  escapeStops: Schema.Boolean,
  /** The system's source for the screen the bar takes pictures of; null while it takes none. */
  source: Schema.NullOr(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256))),
});
export type ScreenBar = typeof ScreenBar.Type;

const LookId = Schema.Int.check(Schema.isGreaterThan(0));

/** One end of the call to the live voice (SDP). */
const Call = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_SCREEN_CALL_LENGTH));

/**
 * What the main process tells the bar's page of its microphone:
 *
 * - `hush`: the screen went out of the person's sight, or the bot is leaving
 *   it: it goes off.
 * - `unsaid`: the bot was stopped. What they said until now, and nothing heard
 *   yet, is heard no more; the microphone stays as it is.
 * - `listening`: the live voice's end of the call the page offered, and the
 *   account it is on, by its name.
 * - `worded`: there were words in a recording.
 * - `deaf`: there is no call, or it ended, or a recording was not written
 *   down.
 *
 * But for the first two, each names the `listen` it is about by its `id`.
 */
export const ScreenEarsCue = Schema.Union([
  Schema.TaggedStruct("hush", {}),
  Schema.TaggedStruct("unsaid", {}),
  Schema.TaggedStruct("listening", { id: ScreenListenId, account: Label, answer: Call }),
  Schema.TaggedStruct("worded", { id: ScreenListenId }),
  Schema.TaggedStruct("deaf", { id: ScreenListenId, reason: ScreenRequestFailure }),
]);
export type ScreenEarsCue = typeof ScreenEarsCue.Type;

/**
 * What the main process asks of the bar's page, beside those:
 *
 * - `look`: a picture of the screen. `settled` waits for the screen to
 *   change and then hold still, for a moment at most; without it, the screen
 *   as it is now. What the bar itself does is no change of the screen's:
 *   `window` is where its window is on it, null where that is not known. The
 *   page answers with a `ScreenLooked` of the same id.
 * - `same`: whether the screen around a point of the last picture the page
 *   gave still looks as it did there. Answered with a `ScreenSame`.
 * - `focus`: the person pressed the shortcut: the field takes the keys.
 * - `left`: the pointer is off the bar, which a window that lets presses
 *   through may not be told by the system.
 * - `leave`: the bar goes, and its window right after.
 */
export const ScreenBarCue = Schema.Union([
  Schema.TaggedStruct("look", {
    id: LookId,
    settled: Schema.Boolean,
    window: Schema.NullOr(ScreenSpot),
  }),
  Schema.TaggedStruct("same", { id: LookId, at: ScreenSpot }),
  Schema.TaggedStruct("focus", {}),
  Schema.TaggedStruct("pointed", { over: Schema.Boolean }),
  Schema.TaggedStruct("leave", {}),
  ...ScreenEarsCue.members,
]);
export type ScreenBarCue = typeof ScreenBarCue.Type;

const Side = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: SCREEN_PICTURE_SIDE }));

/** A picture of the screen, or null when the page has none to give. */
export const ScreenLooked = Schema.Struct({
  id: LookId,
  picture: Schema.NullOr(
    Schema.Struct({
      width: Side,
      height: Side,
      jpeg: Schema.Uint8Array.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(MAX_SCREEN_PICTURE_BYTES),
      ),
    }),
  ),
});
export type ScreenLooked = typeof ScreenLooked.Type;

export const ScreenSame = Schema.Struct({ id: LookId, same: Schema.Boolean });
export type ScreenSame = typeof ScreenSame.Type;

const Pixels = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2_000 }));

/**
 * A part of what the bar shows, by the size it has and how far its middle is
 * from where the bar hangs: its buttons may come out to one side of that.
 */
export const ScreenBarPart = Schema.Struct({ aside: Schema.Int, width: Pixels, height: Pixels });
export type ScreenBarPart = typeof ScreenBarPart.Type;

/**
 * What the person did on the bar, or the page has to say:
 *
 * - `wanted`: the page is loaded and asks for the `ScreenBar`.
 * - `agree`: the first time, that the bot may; `allow` opens where macOS
 *   gives a permission.
 * - `write`: a request.
 * - `listen`: the microphone is open, in the `language` the page shows, with
 *   the call it `offer`s the live voice, or null where recordings are written
 *   down instead. Its `id` counts up. `mute`: the microphone is off, and the
 *   last words may still come. `unlisten`: nothing hears it any more.
 * - `piece`: the next of what the live voice heard, as it comes, often a part
 *   of a word. `phrase`: a recording of what the person just said, as a WAV
 *   file (`SCREEN_SPEECH_RATE`), with the `id` of its `listen`. `voiced`: they speak right now, which is
 *   known sooner than any word, or have words still to come. What they said
 *   before something heard them is heard late: each says how far `behind` that is, in ms.
 * - `answer`: to the bot's question; `did`: the step it showed is done.
 * - `stop`: the bot, not the run; `again`: the last request once more;
 *   `close`: the run.
 * - `typing`: whether the person writes on the bar, while which the bot uses
 *   nothing.
 * - `dismiss`: the balloon.
 * - `drag`: the person has hold of the bar at this place of its window, or let
 *   go of it with null: the app moves it with their pointer.
 * - `size`: what the page needs, in logical pixels, before it draws there: the
 *   window lets every press beyond it through. `under` is what hangs under
 *   the bar, null with nothing there. `beside` says it is for a question or a step that
 *   stands beside what it is about.
 * - `blind`: the page lost the screen's stream.
 */
export const ScreenBarSaid = Schema.Union([
  Schema.TaggedStruct("wanted", {}),
  Schema.TaggedStruct("agree", {}),
  Schema.TaggedStruct("allow", { permission: ScreenPermission }),
  Schema.TaggedStruct("write", {
    text: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_SCREEN_REQUEST_LENGTH)),
  }),
  Schema.TaggedStruct("listen", {
    id: ScreenListenId,
    offer: Schema.NullOr(Call),
    language: Language,
  }),
  Schema.TaggedStruct("mute", {}),
  Schema.TaggedStruct("unlisten", {}),
  Schema.TaggedStruct("piece", {
    text: Schema.String.check(Schema.isMaxLength(MAX_SCREEN_REQUEST_LENGTH)),
    behind: Schema.Finite,
  }),
  Schema.TaggedStruct("voiced", { behind: Schema.Finite }),
  Schema.TaggedStruct("phrase", {
    id: ScreenListenId,
    /** How long it is. */
    seconds: Schema.Finite,
    behind: Schema.Finite,
    wav: Schema.Uint8Array.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_SCREEN_SPEECH_BYTES),
    ),
  }),
  Schema.TaggedStruct("answer", { yes: Schema.Boolean }),
  Schema.TaggedStruct("did", {}),
  Schema.TaggedStruct("stop", {}),
  Schema.TaggedStruct("again", {}),
  Schema.TaggedStruct("close", {}),
  Schema.TaggedStruct("typing", { on: Schema.Boolean }),
  Schema.TaggedStruct("dismiss", {}),
  Schema.TaggedStruct("drag", { held: Schema.NullOr(ScreenSpot) }),
  Schema.TaggedStruct("size", {
    bar: ScreenBarPart,
    under: Schema.NullOr(ScreenBarPart),
    beside: Schema.Boolean,
  }),
  Schema.TaggedStruct("blind", {}),
]);
export type ScreenBarSaid = typeof ScreenBarSaid.Type;

const MarkId = Schema.Int.check(Schema.isGreaterThan(0));

/**
 * One thing the bot points out on the screen: the frame around a part of it,
 * and the words beside that, null while they are still coming or when it has
 * none.
 */
export const ScreenMark = Schema.Struct({
  id: MarkId,
  part: ScreenPart,
  text: Schema.NullOr(Label),
});
export type ScreenMark = typeof ScreenMark.Type;

/** How long a drawn line takes to come, in ms. */
export const SCREEN_STROKE_MS = 420;

/** One thing the bot drew over the screen. */
export const ScreenStroke = Schema.Struct({
  id: MarkId,
  shape: screenShape(ScreenSpot),
  pen: ScreenPen,
});
export type ScreenStroke = typeof ScreenStroke.Type;

/**
 * The bot's own pointer, which is only drawn (decision 0194): it set off for
 * `to` the `move`th time, in the time `screenTravel.ts` has, and rests there.
 * `from` is where it was, null when it comes from the bar.
 */
export const ScreenCursor = Schema.Struct({
  move: Schema.Int.check(Schema.isGreaterThan(0)),
  from: Schema.NullOr(ScreenSpot),
  to: ScreenSpot,
  /**
   * The name of what it goes there to click, beside it until a moment after it
   * got there, or until the next picture where that would show it.
   */
  label: Schema.NullOr(Label),
  /** It holds the button down, from `from` on. */
  drags: Schema.Boolean,
  /** The last click it did, and which one it was. Kept once it has set off again. */
  clicked: Schema.NullOr(
    Schema.Struct({ nth: Schema.Int.check(Schema.isGreaterThan(0)), at: ScreenSpot }),
  ),
  /** The person uses the computer: the bot waits. */
  away: Schema.Boolean,
});
export type ScreenCursor = typeof ScreenCursor.Type;

/**
 * How much there is to read all over the screen, as the last picture showed
 * it: in each cell of `columns` across it, row after row, from 0 for nothing
 * to 255. A note goes where it hides the least of it.
 */
export const ScreenReading = Schema.Struct({
  columns: Schema.Int.check(Schema.isGreaterThan(0)),
  cells: Schema.Uint8Array.check(Schema.isMinLength(1)),
});
export type ScreenReading = typeof ScreenReading.Type;

/** Everything drawn over the screen now, in the bot's colors; `bar` is what the bar covers. */
export const ScreenMarks = Schema.Struct({
  bot: ScreenBot,
  marks: Schema.Array(ScreenMark),
  /** What it drew, in order: each lies over those before it. */
  drawing: Schema.Array(ScreenStroke),
  /** From the bot's first act at a point until it is stopped, or the person goes on by themselves. */
  cursor: Schema.NullOr(ScreenCursor),
  bar: Schema.NullOr(ScreenPart),
  reading: Schema.NullOr(ScreenReading),
});
export type ScreenMarks = typeof ScreenMarks.Type;

/**
 * Where the marks' page put the words of each mark that has some, by its id:
 * the bar stays off them. All of them, each time one comes or goes.
 */
export const ScreenNotes = Schema.Array(Schema.Struct({ id: MarkId, part: ScreenPart }));
export type ScreenNotes = typeof ScreenNotes.Type;
