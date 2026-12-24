// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  isScreenAct,
  type ScreenAct,
  type ScreenArea,
  type ScreenClientFrame,
  type ScreenCommand,
  type ScreenCommandFailure,
  type ScreenCommandId,
  type ScreenNames,
  type ScreenOutcome,
  type ScreenPicture,
  type ScreenPoint,
  type ScreenReplyId,
  type ScreenRequestId,
  type ScreenServerFrame,
  type ScreenWish,
} from "@j3-bots/contracts";
import { pointer, speechShows } from "@j3-bots/design-tokens";
import {
  SCREEN_STROKE_MS,
  type ScreenBarSaid,
  type ScreenMark,
  type ScreenPart,
  type ScreenProblem,
  type ScreenSpot,
  type ScreenStroke,
} from "@j3-bots/desktop-bridge/screen";
import {
  ARRIVES_MS,
  GRIP_MS,
  glideBetween,
  travelBetween,
} from "@j3-bots/desktop-bridge/screenTravel";
import { PATCH_SIDE } from "@j3-bots/desktop-bridge/screenLikeness";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import { pixelOf, type Size, spotOf } from "./geometry.ts";
import type { Hands, HandsAct, PersonInput, SystemPoint } from "./hands/hands.ts";
import { type Heard, makeJudging } from "./judging.ts";
import { makeTalk, type Stretch } from "./talk.ts";
import {
  aimedAt,
  carefulOf,
  isAmong,
  merged,
  type Place,
  type Placed,
  type ThingsPort,
} from "./things.ts";
import { openingPhase, problemPhase, type RunView } from "./view.ts";
import { wordsOf } from "./words.ts";

// A bot on this screen, over one link (decision 0192). The server only writes
// commands: here they are done one at a time, in order, and here is every
// rule about when one is not. The person comes first: what they press or type
// interrupts the bot, which waits until they stop and then looks again rather
// than go on with a plan made for another screen. A mouse they only move
// changes nothing it planned: the act waits until their hand rests.
//
// The bot has a pointer of its own, which is only drawn: the hands borrow the
// person's for the instant of an act (decision 0194). So before each act at a
// point, the drawn one travels there, and the person has that long to see
// where it goes, to hold it off with their own mouse, or to stop it.
//
// What they say aloud reaches the bot as they say it (decision 0195):
// `talk.ts` says when it is worth asking with. What the words mean for what is
// on the screen comes sooner, from the bot's own model beside it
// (`judging.ts`): a yes or a no to its question, one press of a thing whose
// place is known, which the app then does itself, or that they take back what
// they asked for, which stops the bot there. Nothing else holds it up.
//
// What the run needs of the app comes as `RunPorts`, so all of it runs in a
// test without a screen.

/** How long the person must leave the mouse and the keyboard alone before the bot goes on. */
const QUIET = Duration.seconds(1);
/**
 * How long a mouse they only moved must rest before the bot borrows the
 * pointer: a hand stops for less than this between getting somewhere and pressing.
 */
const HAND_RESTS = Duration.millis(400);
/** How often the hands are asked whether the person still holds a button or a key. */
const HELD_AGAIN = Duration.millis(100);
/** How often it is asked again whether the person stopped, while a recording is written down. */
const STOPPED_AGAIN = Duration.millis(100);
/** How often it is asked again whether what they said is judged, for an act that waits for that. */
const JUDGED_AGAIN = Duration.millis(30);
/** How many answers in a row a newly said name may cut short: the next one is let finish. */
const MOST_CUTS = 2;
/** How long at least between two glances at the screen because the person begins to speak, in ms. */
const GLANCES_APART = 3_000;
/** How long what changed of the marks may still show the old in a picture of the screen, in ms. */
const MARKS_FADE = 250;
/** How long marks at rest stay once the person may be at what they point at, in ms. */
const MARKS_LINGER = 10_000;
/** How long the person has what a note says before the bot acts on it, once all of it shows, in ms. */
const TOLD_FIRST = 700;
/** How long a note takes to be read, in ms: it stays that long after an act, and no longer. */
const readingTime = (words: number) => Math.min(4_000, 500 + words * 250);

/** Why a look gave no picture. */
export type NoPicture = Extract<ScreenProblem, "capture" | "private">;

/** The screen as it is now. */
export interface Seen {
  /** Before the run says where its own pointer is on it. The very one given last while the screen still is as in it. */
  readonly picture: Omit<ScreenPicture, "own">;
  /** Where the person's pointer is on it. */
  readonly pointer: ScreenPoint | null;
}

/** The same, once the run did. */
interface Sight {
  readonly picture: ScreenPicture;
  readonly pointer: ScreenPoint | null;
}

export interface RunPorts {
  readonly say: (frame: ScreenClientFrame) => Effect.Effect<void>;
  /** This computer's hands; null where the bot can only show things. */
  readonly hands: Hands | null;
  /** The screen's logical size now. */
  readonly screen: () => Size;
  /** A picture of the screen, once it holds still with `settled`, or why there is none. */
  readonly look: (settled: boolean) => Effect.Effect<Seen | NoPicture>;
  /** Whether the screen around `at` still looks as in the last picture. */
  readonly same: (at: ScreenSpot) => Effect.Effect<boolean>;
  /** What the app in use says can be pressed; null where the system is not asked. */
  readonly things: ThingsPort | null;
  readonly systemPoint: (at: ScreenSpot) => SystemPoint;
  /** Whether the bar is at one of `spots`: what it asks there is the person's to answer. */
  readonly barAt: (spots: ReadonlyArray<ScreenSpot>) => Effect.Effect<boolean>;
  /** Whether the bar has the keys. */
  readonly barKeys: Effect.Effect<boolean>;
  /**
   * Moves the bar off `spots`, and answers whether it had to; with none, puts
   * it back in its place.
   */
  readonly makeRoom: (spots: ReadonlyArray<ScreenSpot>) => Effect.Effect<boolean>;
  /** Gives the keys back to the app the person was in, when the bar has them. */
  readonly giveKeysBack: Effect.Effect<void>;
  /** Whether anything can be drawn over the screen here. */
  readonly draws: boolean;
  /** Whether the app's own bar and marks are in the pictures: the system cannot leave them out. */
  readonly ownInPictures: boolean;
  readonly show: (view: RunView) => void;
  /** A request did not end well: `asked` may be asked again. */
  readonly unfinished: (asked: Asked) => void;
  /** The person has no more for the bot here: it goes, as when they close its bar. */
  readonly leave: () => void;
  /** What the person said until now asks for nothing, nor does what of it nothing heard yet. */
  readonly unsaid: () => void;
}

/** What the person asked, other than aloud: in their words, or the offer of the bot's they pressed. */
export type Asked = Omit<Extract<ScreenWish, { readonly _tag: "written" }>, "_tag">;

/** What the person says, as the bar's page hears it. */
export type Spoken =
  | {
      readonly _tag: "begins";
      /** The words come as they are said, and not a recording at a time. */
      readonly live: boolean;
    }
  | Extract<ScreenBarSaid, { readonly _tag: "piece" | "voiced" }>
  /** A recording, as long as this and this many ms old, is on its way to the server. */
  | { readonly _tag: "recorded"; readonly seconds: number; readonly behind: number }
  /** The microphone is off: only the last words said may still come, and then it `ends`. */
  | { readonly _tag: "mutes" }
  | { readonly _tag: "ends" };

export interface ScreenRun {
  /** Takes a frame of the server's, in order. */
  readonly heard: (frame: ScreenServerFrame) => void;
  /** Takes what the person did with their own mouse and keyboard, other than on the bar. */
  readonly person: (input: PersonInput) => void;
  /** Whether the bot is at an act at a point, for which it has, or is about to have, the pointer. */
  readonly pointing: () => boolean;
  /** Asks the bot for `asked`, in place of what it is at. Before the link is ready, it waits for that. */
  readonly ask: (asked: Asked) => void;
  /** Takes what the person says aloud, which asks by itself. */
  readonly spoken: (spoken: Spoken) => void;
  readonly answer: (yes: boolean) => void;
  /** The person did the step the bot showed them. */
  readonly did: () => void;
  /** Whether the person writes on the bar. */
  readonly typing: (on: boolean) => void;
  readonly dismiss: () => void;
  readonly stop: () => void;
  /** The screen went out of the person's sight: it stops, sees nothing and heard nothing. */
  readonly away: () => void;
  /** Ends what runs because of `problem`; the server is told nothing. */
  readonly fail: (problem: ScreenProblem) => void;
}

type Of<Type extends ScreenServerFrame["type"]> = Extract<
  ScreenServerFrame,
  { readonly type: Type }
>;
type Frame =
  | Of<"reply">
  | Of<"words">
  | Of<"frame">
  | Of<"aim">
  | Of<"command">
  | Of<"reply-end">
  /** The person said something, or stopped: the course has it looked at. */
  | { readonly type: "spoke" };

/** How commands ended, as a look tells it. */
type ScreenOutcomes = Extract<ScreenClientFrame, { readonly type: "looked" }>["outcomes"];

/** One request, from the first look to its end. */
interface Request {
  readonly id: ScreenRequestId;
  /** What the person wrote or pressed; null for what they say aloud, which `talk` has. */
  readonly written: Asked | null;
  /** What the server said for it, which waits for its turn. */
  readonly frames: Queue.Queue<Frame>;
  /**
   * Whether anything shows of it: from the start for one in writing, and from
   * the bot's first command for one said aloud, which may be no request at all.
   */
  shows: boolean;
  /**
   * What is pressed for it before the bot is asked, as that is all they asked
   * for; null for nothing, or no more, as they went on to say something else.
   */
  press: Place | null;
  /** What was so pressed, until the bot does something about it. */
  pressed: Place | null;
  /** Whether the rest of it is the bot's: it began to do something, or the press came to nothing. */
  answered: boolean;
  /** The bot said it waits for the person to say more. */
  listens: boolean;
  /** What they said took a question of the bot's off the screen, and the bot was not told yet. */
  unanswered: boolean;
}

/** An act under way, which the person's own input ends, or a word of theirs that takes it back. */
interface Doing {
  readonly points: boolean;
  /** What it does is where the pointer is: a mere move of the mouse ends it too. */
  readonly yields: boolean;
  /** Half a text is no easier to take back than all of it: only the person's own input ends this. */
  readonly writes: boolean;
  readonly stopped: Deferred.Deferred<"person" | "said">;
}

/** Where an act goes, on the picture. */
const pointsOf = (act: ScreenAct): ReadonlyArray<ScreenPoint> => {
  switch (act._tag) {
    case "click":
    case "move":
    case "scroll":
      return [act.at];
    case "drag":
      return [act.from, act.to];
    case "key":
    case "type":
    case "erase":
      return [];
  }
};

/**
 * How long what was found at a place is taken to be there still: past that,
 * as while what they say is judged, the page may have moved.
 */
const CHECK_HOLDS_MS = 400;

/** A drawn thing on the picture, where it is on the screen. */
const shapeAt = (
  shape: Extract<ScreenCommand, { readonly _tag: "draw" }>["shape"],
  spot: (point: ScreenPoint) => ScreenSpot,
): ScreenStroke["shape"] => {
  switch (shape._tag) {
    case "path":
      return { ...shape, points: shape.points.map(spot) };
    case "text":
      return { ...shape, at: spot(shape.at) };
    case "oval":
    case "rect":
      return { ...shape, area: { from: spot(shape.area.from), to: spot(shape.area.to) } };
  }
};

/** The keys that move the page under what is drawn on it. */
const PAGING: ReadonlySet<string> = new Set(["pageup", "pagedown", "home", "end"]);

/** Whether what is drawn over the screen is no longer where it belongs once `act` is done. */
const movesPage = (act: ScreenAct): boolean =>
  act._tag === "scroll" || act._tag === "drag" || (act._tag === "key" && PAGING.has(act.key));

/** Whether `act` writes, or takes back what the bot wrote: once begun, it is done whole. */
const writes = (act: ScreenAct): boolean => act._tag === "type" || act._tag === "erase";

/**
 * What is easily undone, and so waits for nothing that was just said. Text
 * is, by an `erase`: it is Enter that sends it.
 */
const isPlain = (act: ScreenAct): boolean =>
  act._tag === "move" ||
  act._tag === "scroll" ||
  writes(act) ||
  (act._tag === "click" && act.button === "left" && act.times === 1 && act.held.length === 0);

const samePart = (one: ScreenPart, other: ScreenPart): boolean =>
  one.from.x === other.from.x &&
  one.from.y === other.from.y &&
  one.to.x === other.to.x &&
  one.to.y === other.to.y;

/**
 * How many times a bot's own pointer has set off, and clicked. Counted across
 * the runs: the page tells one from another by it.
 */
let departures = 0;
let clicks = 0;

/** How far from a point the arrow may be and still change what is compared around it. */
const ARROW_REACH = PATCH_SIDE / 2 + pointer.box;
const near = (one: ScreenSpot, other: ScreenSpot): boolean =>
  Math.abs(one.x - other.x) < ARROW_REACH && Math.abs(one.y - other.y) < ARROW_REACH;

const notDone = (reason: ScreenCommandFailure): ScreenOutcome => ({ _tag: "not-done", reason });
const DONE: ScreenOutcome = { _tag: "done" };

/** Runs a bot on the screen while the scope lasts, from the link's `ready` on. */
export const makeRun = Effect.fn("screen.makeRun")(function* (ports: RunPorts) {
  const context = yield* Effect.context<never>();
  const scope = yield* Effect.scope;
  const runFork = Effect.runForkWith(context);
  const runSync = Effect.runSyncWith(context);
  const now = () => runSync(Clock.currentTimeMillis);

  let view: RunView = {
    phase: openingPhase(false),
    balloon: null,
    hears: null,
    account: null,
    marks: [],
    drawing: [],
    cursor: null,
  };
  const show = (change: Partial<RunView>) => {
    view = { ...view, ...change };
    ports.show(view);
  };

  let ready = false;
  /** Asked before the link was ready. */
  let early: Asked | null = null;
  let requests = 0;
  let request: Request | null = null;
  /** Whether the bot was asked for it, and told what was said until then. */
  let asked = false;
  /** When the goodbye the bot is to go with will have been read; null while it stays. */
  let goesAt: number | null = null;
  let job: Fiber.Fiber<void> | null = null;

  const talk = makeTalk();
  const judging = makeJudging();
  /** The last judgement a press was begun by: once for each. */
  let servedBy = 0;
  /** The thing they named that the arrow set off for, before it is known what they want of it. */
  let ahead: {
    readonly name: string;
    readonly from: number;
    readonly move: number;
    readonly arrives: number;
  } | null = null;
  /** Whether the person's microphone is on. */
  let hears = false;
  /** Ends once the person has stopped speaking. */
  let stopping: Fiber.Fiber<void> | null = null;
  let glancing: Fiber.Fiber<void> | null = null;
  let glancedAt = Number.NEGATIVE_INFINITY;
  /** Ends when what the person says stops the command under way, unless that is an act: it has its own. */
  let cutIn = Deferred.makeUnsafe<void>();

  /** The last picture that was taken, and the last the server was sent. */
  let taken: { readonly seen: Seen["picture"]; readonly picture: ScreenPicture } | null = null;
  let sent: ScreenPicture | null = null;
  /** How many it was sent, and the one the names it told are on. */
  let pictures = 0;
  let namedOn: ScreenPicture | null = null;
  /** What the app in use said can be pressed, and what the bot named, each on its picture. */
  let read: {
    readonly on: ScreenPicture;
    readonly placed: ReadonlyArray<Placed>;
    readonly whole: boolean;
  } | null = null;
  let told: {
    readonly on: ScreenPicture | null;
    readonly names: ScreenNames;
    readonly whole: boolean;
  } | null = null;
  /** All that is known by name. */
  let known: ScreenNames = [];
  /** Whether what is known by name is all there is. */
  let namesWhole = false;
  /** What the bot named and gave no place, which stays so on the pictures after. */
  let careful: ReadonlySet<string> = new Set();
  let reading: Fiber.Fiber<void> | null = null;

  /** Whether the names told are of the screen as it was last seen, and can be pressed. */
  const isNamed = () => ports.hands !== null && namedOn !== null && namedOn === taken?.picture;

  /** Has all that is known by name of the screen as last seen heard for. */
  const nameAll = () => {
    const on = taken?.picture ?? null;
    const placed = read !== null && read.on === on ? read : null;
    // Of an older picture, names still tell when to ask the bot, and press nothing.
    const named = told !== null && (told.on === on || placed === null) ? told : null;
    if (placed === null && named === null) return;
    known = merged(placed?.placed ?? [], named?.names ?? [], careful);
    namesWhole = placed?.whole === true || named?.whole === true;
    talk.named(known);
    namedOn = placed === null ? (named?.on ?? null) : on;
    // They may have said one before it was known.
    if (hears) spoke();
  };

  /** Asks the app in use what can be pressed on `picture`, which was just taken. */
  const readOn = (picture: ScreenPicture) => {
    reading?.interruptUnsafe();
    if (ports.things === null) return;
    reading = runFork(
      ports.things.on(picture).pipe(
        Effect.map(({ placed, whole }) => {
          // An app that says nothing of itself leaves the names to the bot.
          if (placed.length === 0) return;
          read = { on: picture, placed, whole };
          nameAll();
        }),
      ),
    );
  };

  /** How the commands since the last look ended. */
  let outcomes: Array<ScreenOutcomes[number]> = [];
  /** Whether the person used the computer since the last look. */
  let used = false;
  /**
   * Whether they may have: they `stirred` since the last look. A place is then
   * checked again before it is used, and nothing is typed before that, as the
   * keys may be anywhere.
   */
  let stirred = false;
  /** Whether the pointer is kept over what a `move` was to show, which the bot has not seen yet. */
  let hovers = false;
  /** What the bot typed right before the caret, as far as is known: only that may it erase. */
  let typed = "";
  /** Whether the person may have moved it off that before the look. */
  let uncovered = false;
  /** When they last did anything but move the mouse, and when they last did that, in ms. */
  let lastInput = Number.NEGATIVE_INFINITY;
  let lastMove = Number.NEGATIVE_INFINITY;
  let doing: Doing | null = null;
  let asking: Deferred.Deferred<boolean> | null = null;
  /** Ends once the person says the step they were shown is done. */
  let theirs: Deferred.Deferred<void> | null = null;
  /** Open while the person does not write on the bar. */
  const fieldFree = yield* Latch.make(true);

  const ended = (id: ScreenCommandId, outcome: ScreenOutcome) => {
    outcomes.push({ id, outcome });
  };
  const takeOutcomes = () => {
    const taken = outcomes;
    outcomes = [];
    return taken;
  };

  /** Runs `then` with the bar saying the bot waits, and as it was once it does not. */
  const waitingWhile = <A>(then: Effect.Effect<A>) =>
    Effect.suspend(() => {
      const before = view.phase;
      show({ phase: { _tag: "waiting" } });
      return then.pipe(Effect.tap(() => Effect.sync(() => show({ phase: before }))));
    });

  /** Whether the person holds a button or a key, which no input says while they do. */
  const holds = ports.hands?.holds ?? Effect.succeed(false);
  /** When what they did is over, in ms, if they do no more. */
  const doneAt = () => lastInput + Duration.toMillis(QUIET);
  /** The same for an act that borrows the pointer: their hand rests too. */
  const freeAt = () => Math.max(doneAt(), lastMove + Duration.toMillis(HAND_RESTS));
  /** Until `at`, which what they do puts off, with the bar saying so; answers whether it had to wait. */
  const quiet = Effect.fnUntraced(function* (at: () => number) {
    if (at() <= now() && !(yield* holds)) return false;
    yield* waitingWhile(
      Effect.gen(function* () {
        while (true) {
          const wait = at() - now();
          if (wait > 0) yield* Effect.sleep(Duration.millis(wait));
          else if (yield* holds) yield* Effect.sleep(HELD_AGAIN);
          else return;
        }
      }),
    );
    return true;
  });

  /** Whether an act may have kept the person's pointer, which they then take back. */
  let lent = false;
  /** Ends the loan of the pointer an act kept, as `ends` says. */
  const endLoan = (ends: (hands: Hands) => Effect.Effect<void>) =>
    Effect.suspend(() => {
      if (!lent || ports.hands === null) return Effect.void;
      lent = false;
      return ends(ports.hands);
    });

  /** When what was last drawn over the screen, or taken off it, holds still, in ms. */
  let stillAt = Number.NEGATIVE_INFINITY;
  const changesFor = (ms: number) => {
    stillAt = Math.max(stillAt, now() + ms);
  };
  /** Until a picture shows nothing of the marks on their way, where it shows them. */
  const marksStill = Effect.suspend(() =>
    ports.ownInPictures && stillAt > now()
      ? Effect.sleep(Duration.millis(stillAt - now()))
      : Effect.void,
  );

  /** What takes everything off the screen that the bot drew there. */
  const nothingDrawn = () => {
    if (view.cursor !== null || view.marks.length > 0) changesFor(MARKS_FADE);
    wipe();
    return { marks: [], cursor: null };
  };
  /** Takes off the screen what it drew there, but for its frames and its pointer; whether there was any. */
  const wipe = () => {
    if (view.drawing.length === 0) return false;
    show({ drawing: [] });
    changesFor(MARKS_FADE);
    return true;
  };

  /**
   * Has the bot's own pointer go to `to`, with `label` beside it, or holding
   * the button with `drags`; answers when it is there, in ms.
   */
  const setOff = (
    to: ScreenSpot,
    {
      drags = false,
      label = null,
    }: { readonly drags?: boolean; readonly label?: string | null } = {},
  ): number => {
    if (!ports.draws) return now();
    const from = view.cursor?.to ?? null;
    const glides = from === null ? ARRIVES_MS : glideBetween(from, to);
    const ms = drags && from !== null ? travelBetween(from, to).ms : glides;
    departures += 1;
    const clicked = view.cursor?.clicked ?? null;
    show({ cursor: { move: departures, from, to, label, drags, clicked, away: false } });
    changesFor(ms + (drags ? GRIP_MS : 0));
    return now() + ms;
  };
  /** Whether it is at, or on its way to, `to` because they named what is there. */
  const isAhead = (to: ScreenSpot) =>
    ahead !== null &&
    view.cursor?.move === ahead.move &&
    view.cursor.to.x === to.x &&
    view.cursor.to.y === to.y;
  /** The bot's own pointer is in full again, with `label` beside it. */
  const cursorBack = (label = view.cursor?.label ?? null) => {
    const { cursor } = view;
    if (cursor === null || (label === cursor.label && !cursor.away)) return;
    show({ cursor: { ...cursor, label, away: false } });
    changesFor(MARKS_FADE);
  };
  /** And alone, where a picture that comes next would show it. */
  const cursorRests = () => (ports.ownInPictures ? cursorBack(null) : cursorBack());

  /** The reply whose frames are on the screen: the first of a later one takes their place. */
  let drawnBy: ScreenReplyId | null = null;
  /** When the person has been told what the notes say, and when they have read them, in ms. */
  let toldAt = Number.NEGATIVE_INFINITY;
  let readAt = Number.NEGATIVE_INFINITY;
  /** The frames on their way out by themselves. */
  const leaving = new Set<number>();

  /** The frame around `part`, unless it is on its way out. */
  const frameAt = (part: ScreenPart) =>
    view.marks.find((mark) => samePart(mark.part, part) && !leaving.has(mark.id));
  /** Draws a frame around `part` for `reply`. What is there already is not drawn anew. */
  const drawFrame = (
    reply: ScreenReplyId | null,
    id: ScreenCommandId,
    part: ScreenPart,
    text: string | null,
  ) => {
    const before = frameAt(part);
    const others = view.marks.filter((mark) => drawnBy === reply && !samePart(mark.part, part));
    const wrote = before?.text ?? null;
    // The notes that were there go with their reply, and the time to read them.
    if (drawnBy !== reply && (before === undefined || wrote !== text)) {
      toldAt = Number.NEGATIVE_INFINITY;
      readAt = Number.NEGATIVE_INFINITY;
    }
    drawnBy = reply;
    if (before !== undefined && wrote === text && others.length === view.marks.length - 1) return;
    show({ marks: [...others, { id: before?.id ?? id, part, text }] });
    if (text === null || text === wrote) return;
    const words = text.split(/\s+/).length;
    toldAt = Math.max(toldAt, now() + speechShows(words) + TOLD_FIRST);
    readAt = Math.max(readAt, toldAt, now() + readingTime(words));
  };
  /** Takes the marks `gone` names off the screen. */
  const dropMarks = (gone: (mark: ScreenMark) => boolean) => {
    const marks = view.marks.filter((mark) => !gone(mark));
    if (marks.length === view.marks.length) return;
    show({ marks });
    changesFor(MARKS_FADE);
  };
  /** Takes the frames there are now off the screen in `ms`, whatever comes to join them. */
  const leaveIn = (ms: number) => {
    const going = new Set(view.marks.flatMap(({ id }) => (leaving.has(id) ? [] : [id])));
    if (going.size === 0) return;
    for (const id of going) leaving.add(id);
    runSync(
      Effect.sleep(Duration.millis(Math.max(0, ms))).pipe(
        Effect.andThen(
          Effect.sync(() => {
            for (const id of going) leaving.delete(id);
            dropMarks(({ id }) => going.has(id));
          }),
        ),
        Effect.forkIn(scope),
      ),
    );
  };
  /** The way there after which the bot's own pointer is about to leave by itself. */
  let cursorLeaving: number | null = null;
  /** Takes the bot's own pointer off the screen after a while, unless it goes on from where it is. */
  const cursorLeaves = () => {
    const move = view.cursor?.move ?? null;
    if (move === null || cursorLeaving === move) return;
    cursorLeaving = move;
    runSync(
      Effect.sleep(Duration.millis(MARKS_LINGER)).pipe(
        Effect.andThen(
          Effect.sync(() => {
            if (cursorLeaving === move) cursorLeaving = null;
            if (request?.shows === true || view.cursor?.move !== move) return;
            show({ cursor: null });
            changesFor(MARKS_FADE);
          }),
        ),
        Effect.forkIn(scope),
      ),
    );
  };
  /** The last thing drawn of a drawing about to leave by itself. */
  let drawingLeaving: number | null = null;
  /**
   * Takes what the bot drew off the screen after a while, unless it draws on.
   * Never under a request, spoken ones that do not show yet included: it was told of the drawing.
   */
  const drawingLeaves = () => {
    const last = view.drawing.at(-1)?.id ?? null;
    if (last === null || drawingLeaving === last) return;
    drawingLeaving = last;
    runSync(
      Effect.sleep(Duration.millis(MARKS_LINGER)).pipe(
        Effect.andThen(
          Effect.sync(() => {
            if (drawingLeaving === last) drawingLeaving = null;
            if (request === null && view.drawing.at(-1)?.id === last) wipe();
          }),
        ),
        Effect.forkIn(scope),
      ),
    );
  };
  /** Sees the screen, once nothing the bot drew is on its way there or away. */
  const see = Effect.fn("screen.see")(function* (settled: boolean) {
    if (ports.ownInPictures) dropMarks(({ id }) => leaving.has(id));
    cursorRests();
    yield* marksStill;
    const seen = yield* ports.look(settled);
    if (typeof seen === "string") return seen;
    if (taken?.seen !== seen.picture) {
      const rests = ports.ownInPictures ? (view.cursor?.to ?? null) : null;
      const own = rests === null ? null : pixelOf(rests, seen.picture, ports.screen());
      taken = { seen: seen.picture, picture: { ...seen.picture, own } };
      readOn(taken.picture);
    }
    return { picture: taken.picture, pointer: seen.pointer } satisfies Sight;
  });
  /** What a frame says of `sight`: a picture the server has is not sent again. */
  const look = ({ picture, pointer }: Sight) => {
    const isNew = picture !== sent;
    sent = picture;
    if (isNew) pictures += 1;
    return { picture: isNew ? picture : null, pointer, drawn: view.drawing.length > 0 };
  };

  /**
   * Has the bot see the screen before it is asked for anything, so that it
   * answers sooner: when the person may speak, and with `anew`, as they begin
   * to, if the screen is another one by then.
   */
  const glance = (anew = false) => {
    if (!hears || !ready || request !== null) return;
    glancedAt = now();
    glancing?.interruptUnsafe();
    glancing = runFork(
      Effect.gen(function* () {
        const sight = yield* see(!anew);
        if (typeof sight === "string" || (anew && sight.picture === sent)) return;
        yield* ports.say({ type: "glance", ...look(sight) });
      }),
    );
  };

  /** The microphone is off: the bot sees nothing more between two requests. */
  const unseen = () => {
    hears = false;
    glancing?.interruptUnsafe();
  };

  /** One request's own course: a look, then a reply done and another look, until it is finished. */
  const serve = (current: Request): Effect.Effect<void> =>
    Effect.gen(function* () {
      /** The picture the reply looked at, which its points are on. */
      let picture: ScreenPicture;
      let reply: ScreenReplyId | null = null;
      /** What came and was not done yet, in order. */
      let waiting: Array<Frame> = [];
      let at: ScreenCommandId | null = null;
      /** Whether the next act is the first since the bot last saw the screen. */
      let first = true;
      let acted = false;
      /** Whether marks went up since the picture, where a picture shows them. */
      let marked = false;
      /** Where the bot's own pointer is on the picture, if that shows it. */
      let pictured: ScreenSpot | null = null;
      /** A command of the reply has run. */
      let commanded = false;
      /** What the last look told, for when the server had no more use for it. */
      let given: {
        readonly reply: ScreenReplyId;
        readonly outcomes: ScreenOutcomes;
        readonly told: boolean;
      } | null = null;
      /** How many replies in a row a newly said name cut short. */
      let cuts = 0;
      /** The box of the command before, which a question or a step right after it is about. */
      let pointed: { readonly part: ScreenPart; readonly text: string | null } | null = null;
      /** The command whose words or frame show, and which has not come. */
      let unwritten: ScreenCommandId | null = null;
      /** The click the arrow is already on its way to, and when it is there, in ms. */
      let aimed: { readonly id: ScreenCommandId; readonly arrives: number } | null = null;

      const spot = (point: ScreenPoint) => spotOf(point, picture, ports.screen());
      const partOf = ({ from, to }: ScreenArea): ScreenPart => ({ from: spot(from), to: spot(to) });
      const draw = (id: ScreenCommandId, part: ScreenPart, text: string | null) => {
        drawFrame(reply, id, part, text);
        marked = ports.ownInPictures;
      };

      const seeFor = Effect.fnUntraced(function* (settled: boolean) {
        const sight = yield* see(settled);
        if (typeof sight === "string") return sight;
        pictured = ports.ownInPictures ? (view.cursor?.to ?? null) : null;
        ({ picture } = sight);
        first = true;
        acted = false;
        marked = false;
        return sight;
      });

      /** Has the request show, now that the bot does something about it. */
      const comeForth = Effect.suspend(() => {
        if (current.shows) return Effect.void;
        current.shows = true;
        marked = ports.ownInPictures && view.marks.length > 0;
        begins();
        // The person may be writing there meanwhile.
        return fieldFree.isOpen() ? ports.giveKeysBack : Effect.void;
      });

      /**
       * Whether the arrow may set off before the screen is made ready for an
       * act: where no picture shows it, and nobody is waited for. A mouse that
       * moves holds off the act alone.
       */
      const mayAim = () =>
        ports.hands !== null &&
        !ports.ownInPictures &&
        !used &&
        !stirred &&
        fieldFree.isOpen() &&
        doneAt() <= now();

      /** Whether the arrow came near `at` since the picture, or left it: its own move changed the place. */
      const arrowMoved = (at: ScreenSpot) => {
        const rests = view.cursor?.to ?? null;
        if (!ports.ownInPictures || rests === null || rests === pictured) return false;
        return near(rests, at) || (pictured !== null && near(pictured, at));
      };

      /** Whether the app in use told of a thing named `name` on the picture. */
      const placedHere = (name: string) =>
        read !== null &&
        read.on === picture &&
        read.placed.some((one) => isAmong(name, [one.name]));

      /** `command`, in the middle of the thing it aims at where the app in use tells that. */
      const centred = (command: ScreenCommand): ScreenCommand => {
        if (command._tag !== "click" || command.button !== "left") return command;
        if (command.target === null || read === null || read.on !== picture) return command;
        return { ...command, at: aimedAt(command.at, command.target, read.placed) };
      };

      /** Has the screen ready for `command` at `spots`, or answers why it is not done. */
      const readyAt = Effect.fnUntraced(function* (
        command: ScreenAct,
        target: ScreenSpot,
        spots: ReadonlyArray<ScreenSpot>,
        expected: string | null,
      ) {
        while (true) {
          const waited = yield* quiet(freeAt);
          if (stirred && marked) return notDone("person");
          const unsure = waited || stirred;
          stirred = false;
          const rested = freeAt();
          // They took to the bar's field meanwhile: its keys stay with them.
          if (used || !fieldFree.isOpen()) return notDone("person");
          const moved = yield* ports.makeRoom(spots);
          if (yield* ports.barAt(spots)) return notDone("own-bar");
          // What the bar covered was never seen, where pictures show the bar.
          if (moved && ports.ownInPictures) return notDone("changed");
          cursorRests();
          // Before the bot's own pointer sets off, as a picture may show that too.
          const compares = unsure || (first && !arrowMoved(target));
          if (compares && !marked && command._tag !== "move") {
            yield* marksStill;
            if (!(yield* ports.same(target))) return notDone("changed");
          }
          // The page may have moved since it was read, or have something over the thing.
          if (expected !== null && ports.things !== null) {
            if (!isAmong(expected, yield* ports.things.namesAt(target))) return notDone("changed");
          }
          // Still at rest, after all of that.
          if (freeAt() === rested) return null;
        }
      });

      const act = Effect.fn("screen.act")(function* (
        id: ScreenCommandId | null,
        command: ScreenAct,
      ) {
        const { hands } = ports;
        if (hands === null) return notDone("no-control");
        // The person reads what is about to be done before it is, and all of a
        // note that goes away with it.
        const isOwn = id === null;
        /** Until where they had spoken once the arrow was there: a press by their words alone waits to know what all of that means. */
        let heardTo: number | null = null;
        const isHeld = () => {
          if (!isOwn || current.press === null) return false;
          heardTo ??= heardNow()?.to ?? 0;
          return isUnjudged(heardTo) || pressWaits();
        };
        const untold = (movesPage(command) ? readAt : toldAt) - now();
        if (untold > 0) yield* Effect.sleep(Duration.millis(untold));
        yield* Effect.suspend(() =>
          fieldFree.isOpen() ? Effect.void : waitingWhile(fieldFree.await),
        );
        // Whether they said enough for it is the bot's to judge. What they said since may take it back.
        const since = isPlain(command) ? null : heardNow();
        if (since !== null) {
          judge();
          while (!isJudged(since) && isUnjudged(since.to)) yield* Effect.sleep(JUDGED_AGAIN);
          // The bot is told it, and chooses again.
          if (!isJudged(since)) return notDone("said");
        }
        /** What the app says is there, of what is pressed by its word. */
        const expected =
          isOwn && command._tag === "click" && command.target !== null && placedHere(command.target)
            ? command.target
            : null;
        const spots = pointsOf(command).map(spot);
        const [target] = spots;
        /** What stands beside the arrow on its way. A note says it better, when there is one. */
        const nameOf = () => {
          const noted = view.marks.some(({ text }) => text !== null);
          return command._tag === "click" && !noted ? command.target : null;
        };
        /** Has the arrow set off for `to`; when it is there, in ms. */
        const goTo = (to: ScreenSpot) => setOff(to, { label: nameOf() });
        const clears = () => {
          if (movesPage(command)) dropMarks(() => true);
        };
        let arrives = aimed?.id === id ? aimed.arrives : null;
        if (isOwn && target !== undefined && isAhead(target)) arrives = ahead?.arrives ?? null;
        aimed = null;
        if (command._tag === "erase" && !typed.endsWith(command.text)) return notDone("not-typed");
        if (target === undefined) {
          if (stirred || used || !fieldFree.isOpen()) return notDone("person");
          yield* ports.giveKeysBack;
          if (yield* ports.barKeys) return notDone("own-bar");
          cursorBack();
          clears();
        } else {
          if (arrives !== null) cursorBack(nameOf());
          else if (mayAim()) arrives = goTo(target);
          while (true) {
            const refused = yield* readyAt(command, target, spots, expected);
            if (refused !== null) return refused;
            clears();
            const checkedAt = now();
            const rested = lastMove;
            arrives ??= goTo(target);
            while (true) {
              const left = arrives - now();
              if (left > 0) yield* Effect.sleep(Duration.millis(left));
              else if (isHeld()) yield* Effect.sleep(JUDGED_AGAIN);
              else break;
            }
            const isChecked = now() - checkedAt <= CHECK_HOLDS_MS;
            // With the arrow on it in the pictures, the place cannot be compared again.
            if (lastMove === rested && (isChecked || ports.ownInPictures)) break;
            if (lastMove !== rested && ports.ownInPictures) {
              used = true;
              return notDone("person");
            }
          }
        }
        const stopped = yield* Deferred.make<"person" | "said">();
        let played = false;
        const does = Effect.gen(function* () {
          if (target !== undefined) {
            lent = true;
            hovers = false;
          }
          if (command._tag === "drag") setOff(spot(command.to), { drags: true });
          yield* hands.act(handsAct(command), () => {
            played = true;
          });
        });
        const outcome = yield* Effect.suspend(() => {
          if (used || stirred || !fieldFree.isOpen()) return Effect.succeed(notDone("person"));
          if (talk.takenBack() || (isOwn && current.press === null)) {
            return Effect.succeed(notDone("said"));
          }
          const yields = command._tag === "drag" || command._tag === "move";
          doing = { points: target !== undefined, yields, writes: writes(command), stopped };
          const before = typed;
          // Whatever stops it halfway, what is before the caret is not known then.
          if (command._tag !== "move" && command._tag !== "scroll") typed = "";
          return Effect.raceFirst(
            does.pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  if (command._tag === "type") typed = before + command.text;
                  if (command._tag === "erase") typed = before.slice(0, -command.text.length);
                }),
              ),
              Effect.as(DONE),
              Effect.catch(({ reason }) => Effect.succeed(notDone(reason))),
            ),
            Effect.map(Deferred.await(stopped), notDone),
          );
        }).pipe(
          // The person may come as the pointer goes back: what was to be done is, by then.
          Effect.map((end) => (played ? DONE : end)),
          Effect.ensuring(
            Effect.sync(() => {
              doing = null;
            }),
          ),
        );
        acted = true;
        if (outcome._tag !== "done") {
          // Nothing was dragged: the hands let go where it began.
          if (view.cursor?.drags === true && target !== undefined) {
            departures += 1;
            const back = { move: departures, from: target, to: target, drags: false };
            show({ cursor: { ...view.cursor, ...back } });
            changesFor(MARKS_FADE);
          }
          return outcome;
        }
        if (command._tag === "move") hovers = true;
        else {
          first = false;
          leaveIn(readAt - now());
        }
        if (view.cursor !== null && command._tag === "drag") {
          show({ cursor: { ...view.cursor, drags: false } });
          changesFor(MARKS_FADE);
        }
        if (view.cursor !== null && command._tag === "click") {
          clicks += 1;
          show({ cursor: { ...view.cursor, clicked: { nth: clicks, at: view.cursor.to } } });
          changesFor(pointer.ring);
        }
        return outcome;
      });

      const handsAct = (command: ScreenAct): HandsAct => {
        const system = (point: ScreenPoint) => ports.systemPoint(spot(point));
        switch (command._tag) {
          case "click": {
            const { button, times, held } = command;
            return { _tag: "click", at: system(command.at), button, times, held };
          }
          case "move":
            return { _tag: "move", to: system(command.at) };
          case "drag": {
            const from = spot(command.from);
            const to = spot(command.to);
            return {
              _tag: "drag",
              from: ports.systemPoint(from),
              to: ports.systemPoint(to),
              ms: travelBetween(from, to).ms,
            };
          }
          case "scroll": {
            const { direction, steps } = command;
            return { _tag: "scroll", at: system(command.at), direction, steps };
          }
          case "key":
          case "type":
          case "erase":
            return command;
        }
      };

      /**
       * Shows a phase only the person ends, beside the box before it when
       * there is one: what that said is the bar's to show then, and the
       * frame goes once they have.
       */
      const beside = Effect.fn("screen.beside")(function* <A>(
        id: ScreenCommandId,
        phaseOf: (about: {
          readonly told: string | null;
          readonly about: ScreenPart | null;
        }) => RunView["phase"],
        ended: Deferred.Deferred<A>,
      ) {
        const before = view.phase;
        const part = pointed?.part ?? null;
        const told = pointed?.text ?? null;
        if (part !== null) draw(id, part, null);
        show({ phase: phaseOf({ told, about: part }) });
        talk.asked(now());
        // What they said just before may change what it is about.
        spoke();
        const end = yield* Deferred.await(ended);
        show({ phase: before });
        if (part !== null) {
          dropMarks((mark) => samePart(mark.part, part));
          // Those that stay went up since the picture; the one that went is off the screen again.
          marked = ports.ownInPictures && drawnBy === reply && view.marks.length > 0;
        }
        return end;
      });

      const ask = Effect.fn("screen.ask")(function* (
        id: ScreenCommandId,
        { text }: Extract<ScreenCommand, { readonly _tag: "ask" }>,
      ) {
        const answer = yield* Deferred.make<boolean>();
        asking = answer;
        const yes = yield* beside(id, (about) => ({ _tag: "asking", text, ...about }), answer);
        asking = null;
        first = true;
        yield* ports.say({ type: "answered", id, yes });
        return yes;
      });

      /** Until the person says they did the step the bot showed them. */
      const waitUser = Effect.fn("screen.waitUser")(function* (id: ScreenCommandId) {
        const did = yield* Deferred.make<void>();
        theirs = did;
        yield* beside(id, (about) => ({ _tag: "yours", ...about }), did);
        theirs = null;
        // Whatever they did it with, the screen is another one.
        used = true;
        typed = "";
      });

      /** Until what the person says stops the command under way. */
      const untilCutIn = Effect.suspend(() => Deferred.await(cutIn)).pipe(
        Effect.map(() => {
          const { phase } = view;
          if (phase._tag === "asking") current.unanswered = true;
          asking = null;
          theirs = null;
          if (phase._tag === "waiting" || phase._tag === "asking" || phase._tag === "yours") {
            const about = "about" in phase ? phase.about : null;
            if (about !== null) dropMarks(({ part }) => samePart(part, about));
            show({ phase: { _tag: "working", doing: null } });
          }
          return notDone("said");
        }),
      );

      /** Does one command, and answers whether the reply `goes-on` after it, or the bot looks again, at once with `said`. */
      const run = Effect.fn("screen.run")(function* (id: ScreenCommandId, command: ScreenCommand) {
        const does = Effect.gen(function* () {
          if (isScreenAct(command)) return yield* act(id, command);
          switch (command._tag) {
            case "wait":
              yield* Effect.sleep(Duration.millis(command.ms));
              // Whatever it waited for is another screen.
              acted = true;
              return DONE;
            case "doing":
              show({ phase: { _tag: "working", doing: command.text } });
              return DONE;
            case "say":
              show({ balloon: { text: command.text, writing: false } });
              return DONE;
            case "done":
              if (command.text !== null) {
                show({ balloon: { text: command.text, writing: false } });
              }
              if (command.leaves) {
                goesAt = now() + readingTime(command.text?.split(/\s+/).length ?? 0);
              }
              return DONE;
            case "box":
              if (ports.draws && used) {
                // The person has used the screen it is about: a frame may be around anything by now.
                if (command.text === null) return notDone("person");
                show({ balloon: { text: command.text, writing: false } });
                dropMarks((mark) => mark.id === id);
              } else if (ports.draws) {
                const part = partOf(command.area);
                draw(id, part, command.text);
                pointed = { part, text: command.text };
              } else if (command.text === null) return notDone("failed");
              else show({ balloon: { text: command.text, writing: false } });
              return DONE;
            case "draw": {
              if (used) return notDone("person");
              if (!ports.draws) return notDone("failed");
              const { pen } = command;
              const shape = shapeAt(command.shape, spot);
              show({ drawing: [...view.drawing, { id, shape, pen }] });
              changesFor(SCREEN_STROKE_MS);
              marked = ports.ownInPictures;
              return DONE;
            }
            case "clear":
              if (wipe()) marked = ports.ownInPictures;
              return DONE;
            case "wait-user":
              if (used) return notDone("person");
              yield* waitUser(id);
              return DONE;
            case "ask":
              if (used) return notDone("person");
              return { _tag: "answered", yes: yield* ask(id, command) } as const;
          }
        });
        const outcome: ScreenOutcome = yield* Effect.raceFirst(does, untilCutIn);
        ended(id, outcome);
        if (command._tag !== "box") pointed = null;
        // The person's step made another screen, whatever it was.
        if (outcome._tag === "not-done" && outcome.reason === "said") return "said";
        if (command._tag === "wait-user") return "looks";
        // What changes nothing holds nothing up: a reply may end the request with it undone.
        if (outcome._tag === "not-done") {
          const matters = isScreenAct(command) || command._tag === "ask";
          return matters && command._tag !== "move" ? "looks" : "goes-on";
        }
        // Agreed to about a screen the person has since used: the bot looks at it first.
        return outcome._tag !== "answered" || (outcome.yes && !used) ? "goes-on" : "looks";
      });

      /** Takes back what showed of a line the bot never finished. */
      const forgetUnwritten = () => {
        const id = unwritten;
        if (id === null) return;
        unwritten = null;
        if (view.balloon?.writing === true) show({ balloon: null });
        dropMarks((mark) => mark.id === id);
      };

      /** The commands that came and will not be done. */
      const skipRest = () => {
        for (const frame of waiting) {
          if (frame.type === "command" && frame.reply === reply)
            ended(frame.id, notDone("skipped"));
        }
        waiting = [];
      };

      /**
       * Gives the reply its look; why not, when there is no picture to give.
       * One the person's words are the reason of waits for nothing.
       */
      const giveLook = Effect.fn("screen.giveLook")(function* (
        answered: ScreenReplyId,
        spoken = false,
      ) {
        if (!spoken) yield* quiet(doneAt);
        goesAt = null;
        // Theirs is another screen now.
        if (used) dropMarks(() => true);
        const person = used || uncovered;
        const settled = acted || person || stirred;
        used = false;
        stirred = false;
        uncovered = false;
        const sight = yield* seeFor(settled);
        if (typeof sight === "string") return sight;
        hovers = false;
        reply = null;
        current.listens = false;
        commanded = false;
        const said = talk.tell(now(), current.unanswered);
        current.unanswered = false;
        cutIn = Deferred.makeUnsafe();
        given = { reply: answered, outcomes: takeOutcomes(), told: said !== null };
        yield* ports.say({
          type: "looked",
          reply: answered,
          outcomes: given.outcomes,
          person,
          said,
          ...look(sight),
        });
        return null;
      });

      /** Whether what the person said is a reason to look again now, in the middle of a reply. */
      const cutsShort = () => {
        const acts = commanded || waiting.some(({ type }) => type === "command");
        const stage = current.listens ? "listening" : acts ? "acting" : "thinking";
        if (!talk.asks(stage, now())) return false;
        if (current.listens || talk.takenBack()) return true;
        cuts += 1;
        return cuts <= MOST_CUTS;
      };

      /** Presses what they asked for and nothing else, while the screen there is as when it was named. */
      const pressFirst = Effect.fn("screen.pressFirst")(function* (place: Place) {
        const { name, at } = place;
        if (namedOn === null || !isNamed()) return;
        picture = namedOn;
        pictured = ports.ownInPictures ? (view.cursor?.to ?? null) : null;
        yield* comeForth;
        // What was drawn for the request before goes first, and the place is compared then.
        marked = false;
        const click = { button: "left", times: 1, held: [], target: name } as const;
        const outcome = yield* act(null, { _tag: "click", at, ...click });
        if (outcome._tag === "done") current.pressed = place;
        // What stopped it is on the screen, and the bot is to see that.
        else if (outcome._tag !== "not-done" || outcome.reason !== "said") current.answered = true;
      });

      const course = Effect.gen(function* () {
        // Until now they were asking: that holds nothing up. One who speaks may be at the mouse all the same.
        used = false;
        stirred = false;
        hovers = false;
        uncovered = false;
        const { id, written } = current;
        if (written !== null) {
          lastInput = Number.NEGATIVE_INFINITY;
          lastMove = Number.NEGATIVE_INFINITY;
        }
        if (current.press !== null) yield* pressFirst(current.press);
        // What they say from here on stops nothing the bot itself does.
        current.press = null;
        const sight = yield* seeFor(current.pressed !== null);
        if (typeof sight === "string") return sight;
        asked = true;
        // What they say beside what they wrote is told with the next look.
        const said = written === null ? talk.tell(now(), false) : null;
        cutIn = Deferred.makeUnsafe();
        if (written === null && said === null) return null;
        yield* ports.say({
          type: "request",
          id,
          wish:
            written === null && said !== null
              ? { _tag: "said", ...said }
              : { _tag: "written", text: "", offer: null, ...written },
          pressed: current.pressed,
          outcomes: takeOutcomes(),
          ...look(sight),
        });
        while (true) {
          waiting.push(...(yield* Queue.clear(current.frames)));
          if (reply !== null && cutsShort()) {
            skipRest();
            const unseen = yield* giveLook(reply, true);
            if (unseen !== null) return unseen;
          }
          if (waiting.length === 0) waiting = [...(yield* Queue.takeAll(current.frames))];
          const frame = waiting.shift();
          if (frame === undefined || frame.type === "spoke") continue;
          if (frame.type === "reply") {
            // Begun anew by the server, which the look that answers it had not reached.
            if (frame.reply === given?.reply) continue;
            forgetUnwritten();
            reply = frame.reply;
            pointed = null;
            // It counts its commands on from the last that came: this may be another's number.
            aimed = null;
            continue;
          }
          // It had ended the request before the look that cut it short got
          // there: what that look told is for the request after this one.
          if (
            reply === null &&
            given !== null &&
            frame.type === "reply-end" &&
            frame.next === "nothing"
          ) {
            outcomes.unshift(...given.outcomes);
            if (given.told) talk.untell();
            forgetUnwritten();
            return null;
          }
          // Of a reply already answered by a look.
          if (reply === null || frame.reply !== reply) continue;
          if (frame.type !== "reply-end") {
            if (frame.type === "command" || current.pressed === null) current.answered = true;
            yield* comeForth;
          }
          switch (frame.type) {
            case "words":
              // Only the newest of a text still being written is worth showing.
              if (!waiting.some((next) => "id" in next && next.id === frame.id)) {
                unwritten = frame.id;
                show({ balloon: { text: frame.text, writing: true } });
              }
              break;
            case "frame":
              if (ports.draws && !used) {
                unwritten = frame.id;
                const part = partOf(frame.area);
                draw(frame.id, part, frameAt(part)?.text ?? null);
              }
              break;
            case "aim":
              // The command itself is here already.
              if (waiting.some((next) => next.type === "command" && next.id === frame.id)) break;
              if (mayAim()) aimed = { id: frame.id, arrives: setOff(spot(frame.at)) };
              break;
            case "command": {
              at = frame.id;
              commanded = true;
              current.pressed = null;
              cuts = 0;
              if (unwritten === at) unwritten = null;
              const command = centred(frame.command);
              // The arrow left for where the bot first said.
              if (
                aimed?.id === frame.id &&
                command._tag === "click" &&
                frame.command._tag === "click" &&
                command.at !== frame.command.at
              ) {
                aimed = { id: frame.id, arrives: setOff(spot(command.at)) };
              }
              const then = yield* run(frame.id, command);
              at = null;
              if (then === "goes-on") break;
              waiting.push(...(yield* Queue.clear(current.frames)));
              skipRest();
              const unseen = yield* giveLook(reply, then === "said");
              if (unseen !== null) return unseen;
              break;
            }
            case "reply-end": {
              forgetUnwritten();
              cuts = 0;
              if (frame.next === "nothing") return null;
              if (frame.next === "words") {
                current.listens = true;
                break;
              }
              const unseen = yield* giveLook(reply);
              if (unseen !== null) return unseen;
              break;
            }
          }
        }
      }).pipe(
        Effect.onInterrupt(() =>
          Effect.gen(function* () {
            // Told with the next request: what was cut short may be half done.
            if (at !== null) ended(at, notDone("stopped"));
            waiting.push(...(yield* Queue.clear(current.frames)));
            skipRest();
          }),
        ),
      );

      const problem = yield* course;
      if (problem === null) {
        request = null;
        // What they said since is asked for next.
        talk.next();
        if (!current.shows) {
          // They named the thing and wanted nothing of it.
          if (view.cursor !== null && view.cursor.move === ahead?.move) {
            show({ cursor: null });
            changesFor(MARKS_FADE);
          }
          return;
        }
        show({ phase: { _tag: "ready" } });
        cursorBack(null);
        yield* ports.makeRoom([]);
      } else {
        yield* ports.say({ type: "stop" });
        fails(problem);
      }
    });

  /** Ends the request there is, and shows `phase`. */
  const cut = (phase: RunView["phase"]) => {
    goesAt = null;
    const before = request;
    request = null;
    asking = null;
    theirs = null;
    early = null;
    job?.interruptUnsafe();
    // What never showed may have asked for nothing: it is not to be asked again.
    if (before?.shows === true && phase._tag === "problem") {
      const asked = before.written ?? { text: talk.words(), offer: null };
      if (asked.text !== "") ports.unfinished(asked);
    }
    talk.clear();
    // Nor is there anything to say was stopped.
    if (before?.shows === false && phase._tag === "stopped") return;
    const balloon = view.balloon === null ? null : { ...view.balloon, writing: false };
    show({ phase, balloon, ...nothingDrawn() });
    runFork(ports.makeRoom([]));
  };

  /** Ends the request there is because of `problem`. */
  const fails = (problem: ScreenProblem) => {
    if (request?.shows !== false) {
      cut(problemPhase(problem));
      return;
    }
    // Someone who did ask is told why; what the bot drew before stays.
    cut({ _tag: "stopped" });
    show({ phase: problemPhase(problem, false) });
  };

  /**
   * Has the bot go once its goodbye was read, unless they are asking for more:
   * words still on their way are waited for, and those that ask for nothing
   * do not keep it. Answers whether it goes.
   */
  const goes = Effect.gen(function* () {
    const again = Duration.toMillis(STOPPED_AGAIN);
    if (request !== null) return false;
    while (goesAt !== null) {
      const reads = goesAt - now();
      if (reads > 0 || talk.speaking(now()) || judging.waits(judging.last(), now())) {
        yield* Effect.sleep(Duration.millis(Math.max(reads, talk.restsAt() - now(), again)));
        continue;
      }
      spoke();
      if (request !== null || goesAt === null) return false;
      goesAt = null;
      if (!fieldFree.isOpen()) return false;
      ports.leave();
      return true;
    }
    return false;
  });

  /** Has the bar and the screen show that the bot is at a request. */
  const begins = () => {
    goesAt = null;
    toldAt = Number.NEGATIVE_INFINITY;
    readAt = Number.NEGATIVE_INFINITY;
    if (view.marks.length > 0) changesFor(MARKS_FADE);
    // In one: shown once more, the phase of the request before would say this one is over.
    show({ phase: { _tag: "working", doing: null }, balloon: null, marks: [] });
  };

  /**
   * Starts a request: `written`, or what the person says aloud, for which
   * nothing shows yet, unless `press` is all it is so far.
   */
  const start = (written: Asked | null, press: Place | null = null) => {
    requests += 1;
    glancing?.interruptUnsafe();
    const before = job;
    // The one before lets go of the mouse and the keyboard first.
    before?.interruptUnsafe();
    const current: Request = {
      // The link names its own requests: counted, none repeats.
      id: `r${requests}` as ScreenRequestId,
      written,
      frames: runSync(Queue.unbounded<Frame>()),
      shows: written !== null,
      press,
      pressed: null,
      answered: false,
      listens: false,
      unanswered: false,
    };
    request = current;
    asked = false;
    asking = null;
    theirs = null;
    if (written === null) talk.renew();
    else {
      talk.clear();
      begins();
    }
    job = runFork(
      Effect.gen(function* () {
        if (before !== null) yield* Effect.uninterruptible(Fiber.await(before));
        if (written !== null) yield* ports.giveKeysBack;
        yield* serve(current).pipe(Effect.ensuring(endLoan(({ giveBack }) => giveBack)));
        if (request !== null) return;
        spoke();
        if (!(yield* goes)) glance();
      }),
    );
  };

  /** The thing named `name`, when it is known where that is on the screen as it is. */
  const placeOf = (name: string): Place | null => {
    if (!ready || !isNamed()) return null;
    const thing = known.find((one) => isAmong(name, [one.name]));
    return thing === undefined || thing.at === null ? null : { name: thing.name, at: thing.at };
  };

  /**
   * What the person said and what is on the screen for it, to be judged; null
   * while what it means changes nothing the bot does.
   */
  const heardNow = (): Heard | null => {
    const heardAt = (
      { text, from, to }: Stretch,
      moment: Heard["moment"],
      pointed: string | null = null,
    ): Heard => ({
      key: JSON.stringify([
        moment._tag === "free" ? [moment._tag, pointed] : moment,
        from,
        // The mark that ends what they said often comes after it, and changes nothing unless it asks.
        text.includes("?"),
        wordsOf(text),
      ]),
      from,
      to,
      said: text,
      moment,
      names: known,
      pointed,
    });
    const { phase } = view;
    if (phase._tag === "asking" || phase._tag === "yours") {
      const answer = talk.answer();
      if (answer === null) return null;
      const { before } = answer;
      const { told } = phase;
      return heardAt(
        answer,
        phase._tag === "asking"
          ? { _tag: "question", text: phase.text, told, before }
          : { _tag: "step", told, before },
      );
    }
    if (request !== null && (request.written !== null || request.answered)) {
      // It is about to be asked with all of it.
      if (request.listens) return null;
      const said = talk.said("since");
      const asked = request.written?.text ?? talk.told();
      return said === null ? null : heardAt(said, { _tag: "busy", asked });
    }
    const pressed = request?.pressed ?? null;
    // Until the bot is told of that press, what is new is not known apart from it.
    if (!ready || (pressed !== null && !asked)) return null;
    const said = talk.said(pressed === null ? "all" : "since");
    if (said === null) return null;
    const pointed = talk.pointed(said.text);
    // What they asked for or named already, they may take back.
    const isAt =
      goesAt !== null || (request?.press ?? null) !== null || (talk.told() !== "" && talk.fresh());
    if (!isAt && (pointed === null || !isNamed())) return null;
    const moment = {
      _tag: "free",
      pressed: pressed?.name ?? null,
      leaving: goesAt !== null,
    } as const;
    return heardAt(said, moment, pointed?.words);
  };

  /** What the words that may ask for a press were judged to mean; null when none were, or not these. */
  const meant = () => {
    const verdict = judging.newest();
    const heard = heardNow();
    return heard?.moment._tag === "free" &&
      verdict?.moment._tag === "free" &&
      verdict.from === heard.from &&
      verdict.id > servedBy
      ? { ...verdict, isAll: verdict.key === heard.key }
      : null;
  };
  /** Whether something they said until `to` is still being judged. */
  const isUnjudged = (to: number) =>
    (judging.newest()?.to ?? 0) < to && judging.waits(judging.last(), now());
  /** Whether the model said what `heard` means, or something they said since. */
  const isJudged = (heard: Heard) => {
    const verdict = judging.newest();
    return (
      verdict !== null &&
      verdict.meaning !== "unknown" &&
      (verdict.key === heard.key || verdict.to >= heard.to)
    );
  };
  /** Whether what they went on to say leaves what the app is to press unclear. */
  const pressWaits = () => meant()?.meaning === "wait";

  /** Has the arrow set off, once, for the thing they just named: where they mean it, that hides the time it takes to know. */
  const aimAhead = (heard: Heard) => {
    if (heard.moment._tag !== "free" || (request?.press ?? null) !== null) return;
    if (!ports.draws || ports.ownInPictures || !fieldFree.isOpen() || doneAt() > now()) return;
    const named = talk.pointed(heard.said)?.thing ?? null;
    const place = named === null ? null : placeOf(named.name);
    if (place === null || namedOn === null || place.name === heard.moment.pressed) return;
    if (ahead?.name === place.name && ahead.from === heard.from) return;
    const arrives = setOff(spotOf(place.at, namedOn, ports.screen()));
    ahead = { name: place.name, from: heard.from, move: departures, arrives };
    cursorLeaves();
  };

  /** Has what they said judged, unless it is being, or was. */
  const judge = () => {
    const heard = heardNow();
    if (heard === null) return;
    aimAhead(heard);
    const frame = judging.ask(heard, now());
    if (frame !== null) runFork(ports.say(frame));
  };

  /**
   * Takes what they said for the answer to what waits for one, once it is all
   * they say; when it is none, the bot is to know of it first. Answers whether
   * there is nothing more to do about it for now.
   */
  const answers = (): boolean => {
    const verdict = judging.newest();
    if (verdict === null || verdict.key !== heardNow()?.key) return false;
    const { meaning, said } = verdict;
    // What they said before it showed answers nothing.
    if (meaning === "wait" || (said === "" && meaning !== "other")) return false;
    const left = talk.sureAt() - now();
    if (left > 0) {
      // With a recording still to be written down, that has it looked at again.
      if (Number.isFinite(left)) spokeIn(left);
      return true;
    }
    if (asking !== null && (meaning === "yes" || meaning === "no")) {
      talk.settle();
      Deferred.doneUnsafe(asking, Effect.succeed(meaning === "yes"));
    } else if (theirs !== null && meaning === "yes") {
      talk.settle();
      Deferred.doneUnsafe(theirs, Effect.void);
    } else Deferred.doneUnsafe(cutIn, Effect.void);
    return true;
  };

  /** What they are found to want pressed, unless it is about to be; what is, and they want no more, is given up. */
  const pressMeant = (): Place | null => {
    const verdict = meant();
    if (verdict === null) return null;
    const { id, meaning, name, isAll } = verdict;
    const speaks = talk.speaking(now());
    if (name !== null) {
      // The start of a longer name, which is not known yet.
      if (!namesWhole && speaks) return null;
      const place = placeOf(name);
      if (place !== null) {
        servedBy = id;
        return request?.press?.name === place.name ? null : place;
      }
    } else if (meaning === "wait" && (speaks || !isAll)) return null;
    if (request === null || request.press === null) return null;
    // They want something else, which is for the bot.
    request.press = null;
    if (doing !== null) Deferred.doneUnsafe(doing.stopped, Effect.succeed("said"));
    return null;
  };

  /** Has what was said looked at now, and again once the person stops. */
  const spoke = () => {
    stopping?.interruptUnsafe();
    stopping = null;
    judge();
    if ((asking !== null || theirs !== null) && answers()) return;
    const press = pressMeant();
    if (press !== null) {
      // The next request begins with these words.
      if (request !== null && request.pressed !== null) talk.next();
      start(null, press);
    } else if (request !== null) {
      if (talk.takenBack()) {
        if (doing === null) Deferred.doneUnsafe(cutIn, Effect.void);
        else if (!doing.writes) Deferred.doneUnsafe(doing.stopped, Effect.succeed("said"));
      }
      Queue.offerUnsafe(request.frames, { type: "spoke" });
    } else if (ready && talk.asks("idle", now())) start(null);
    const rests = talk.restsAt() - now();
    if (rests > 0) spokeIn(rests);
  };
  const spokeIn = (ms: number) => {
    stopping = runFork(Effect.sleep(Duration.millis(ms)).pipe(Effect.andThen(Effect.sync(spoke))));
  };

  /** The person is at what the bot was at: it lets go. */
  const stopDoing = ({ stopped }: Doing) => {
    used = true;
    Deferred.doneUnsafe(stopped, Effect.succeed("person"));
  };

  /** Has what was said until now ask for nothing. */
  const unsay = () => {
    stopping?.interruptUnsafe();
    stopping = null;
    talk.void(now());
    ports.unsaid();
  };
  const stop = () => {
    unsay();
    if (request !== null) {
      runFork(ports.say({ type: "stop" }));
      cut({ _tag: "stopped" });
      glance();
    } else if (early !== null) {
      early = null;
      show({ phase: openingPhase(false) });
    }
  };

  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => {
      for (const fiber of [stopping, glancing, reading]) fiber?.interruptUnsafe();
      if (job === null) return Effect.void;
      job.interruptUnsafe();
      return Fiber.await(job).pipe(Effect.asVoid);
    }),
  );

  return {
    heard: (frame) => {
      switch (frame.type) {
        case "ready": {
          ready = true;
          show({ hears: frame.hears, account: frame.account });
          const asked = early;
          early = null;
          if (asked !== null) start(asked);
          else if (view.phase._tag === "opening") show({ phase: { _tag: "ready" } });
          return;
        }
        case "refused":
          cut(problemPhase(frame.reason));
          return;
        case "phrase":
          talk.phrase(frame.text);
          spoke();
          return;
        case "judged": {
          const verdict = judging.judged(frame.id, frame.meaning);
          if (verdict === null) return;
          const { meaning, moment, to } = verdict;
          if (meaning === "stop") {
            if (moment._tag === "free" && moment.leaving) goesAt = null;
            talk.takeBack(to);
          }
          spoke();
          return;
        }
        case "names":
          careful = carefulOf(careful, frame.names);
          told = {
            on: frame.picture === pictures ? sent : null,
            names: frame.names,
            whole: frame.whole,
          };
          nameAll();
          return;
        case "reply":
          if (frame.request === request?.id) Queue.offerUnsafe(request.frames, frame);
          return;
        case "words":
        case "frame":
        case "aim":
        case "command":
        case "reply-end":
          if (request !== null) Queue.offerUnsafe(request.frames, frame);
          return;
        case "failed":
          if (frame.request === request?.id) fails(frame.reason);
          return;
        case "halt":
          unsay();
          if (request !== null) cut({ _tag: "stopped" });
          return;
        // The bar's page has the call, and says when nothing hears it any more.
        case "listening":
        case "deaf":
        case "pong":
          return;
      }
    },
    person: (input) => {
      if (input === "escaped") {
        stop();
        return;
      }
      if (input === "moved") lastMove = now();
      else lastInput = now();
      if (input === "used") used = true;
      if (input === "stirred") stirred = true;
      if (input !== "moved") typed = "";
      // What is under it may be another thing by now.
      if (input === "used") wipe();
      // What it pointed at has served: the person is at it now.
      if (request?.shows !== true) {
        if (input === "used" && (view.marks.length > 0 || view.cursor !== null)) {
          show(nothingDrawn());
        }
        if (input === "stirred") {
          leaveIn(MARKS_LINGER);
          cursorLeaves();
          // It may have been a press, and nothing here will ever say so.
          if (ports.hands?.tellsPresses === false) drawingLeaves();
        }
      }
      // Moving the mouse holds up nothing the bot is at, but for what goes where the mouse goes.
      const holdsUp = input !== "moved" || doing === null || doing.yields;
      if (view.cursor?.away === false && holdsUp) {
        show({ cursor: { ...view.cursor, away: true } });
      }
      if (hovers) {
        hovers = false;
        uncovered = true;
      }
      // Once an act that runs has ended: a press is where the pointer is now, and what they moved is theirs.
      runFork(endLoan(({ giveBack, leave }) => (input === "moved" ? giveBack : leave)));
      if (doing !== null && holdsUp) stopDoing(doing);
    },
    pointing: () => doing?.points === true,
    ask: (asked) => {
      // Asking ends the writing.
      fieldFree.openUnsafe();
      if (ready) start(asked);
      else {
        early = asked;
        show({ phase: openingPhase(true) });
      }
    },
    spoken: (spoken) => {
      switch (spoken._tag) {
        case "begins":
          hears = true;
          talk.begin(spoken.live);
          runFork(ports.say({ type: "hears" }));
          glance();
          return;
        case "piece":
          talk.piece(spoken.text, now(), spoken.behind);
          break;
        case "voiced":
          if (!talk.speaking(now()) && now() - glancedAt > GLANCES_APART) glance(true);
          talk.voiced(now(), spoken.behind);
          break;
        case "recorded":
          talk.recorded(now() - spoken.behind - spoken.seconds * 1_000);
          break;
        case "mutes":
          unseen();
          return;
        case "ends":
          unseen();
          talk.end();
          break;
      }
      spoke();
    },
    answer: (yes) => {
      if (asking !== null) Deferred.doneUnsafe(asking, Effect.succeed(yes));
    },
    did: () => {
      if (theirs !== null) Deferred.doneUnsafe(theirs, Effect.void);
    },
    typing: (on) => {
      if (on) {
        fieldFree.closeUnsafe();
        typed = "";
        // The bar has the keys now, and what the bot was at may be typing.
        if (doing !== null) stopDoing(doing);
        return;
      }
      if (fieldFree.isOpen()) return;
      // Where the keys went, or what the person did meanwhile, is not known.
      lastInput = now();
      used = true;
      fieldFree.openUnsafe();
    },
    // While it works, what is drawn is the bot's to take away.
    dismiss: () => {
      show({ balloon: null, ...(request?.shows !== true && { marks: [] }) });
      if (request === null) wipe();
    },
    stop,
    away: () => {
      unseen();
      stop();
    },
    fail: (problem) => {
      ready = false;
      cut(problemPhase(problem));
      show({ hears: null });
    },
  } satisfies ScreenRun;
});
