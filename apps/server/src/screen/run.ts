// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type ComputerSystem,
  type EntryId,
  type ProviderId,
  type ScreenClientFrame,
  type ScreenCommand,
  ScreenCommandId,
  type ScreenOutcome,
  type ScreenPicture,
  type ScreenPoint,
  ScreenReplyId,
  ScreenRequestFailure,
  type ScreenSaid,
  type ScreenServerFrame,
} from "@j3-bots/contracts";
import {
  renderScreenGlance,
  renderScreenLook,
  type ScreenLookInput,
  type ScreenRan,
  type ScreenRecap,
} from "@j3-bots/prompts";
import type { ScreenModel, ScreenSession } from "@j3-bots/screen-models";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { failureTag } from "../logs/failureTag.ts";
import type { ScreenAccount } from "./accounts.ts";
import { orLost } from "./aside.ts";
import { EMPTIES, lineCutter, readLine, soFar, textOf, typedBy, typing } from "./commands.ts";
import { makeJudge } from "./judge.ts";
import { makeNames } from "./names.ts";
import { holdsUp, type ScreenEnd, type ScreenRecord, type ScreenRecords } from "./ScreenRecords.ts";

/** The most looks at the screen one request may take. */
const MAX_LOOKS = 80;

/**
 * How many pictures one conversation with the model holds. Each stays in it,
 * and is read and sent again with every look: at 19,000 tokens the first word
 * took 2.2 s, at 6,000 it took 1.3 s and in a new conversation 0.9 s. Another
 * opens a few before and takes over with what was asked and done, in words.
 */
const PICTURES_PER_SESSION = 6;
const NEXT_SESSION_AT = 4;

/** A text is typed while the model still writes it, whole words at a time and this many characters at least. */
const TYPED_AT_ONCE = 12;

/** How many replies in a row may hold no command at all. */
const MAX_EMPTY_REPLIES = 2;

type Request = Extract<ScreenClientFrame, { readonly type: "request" }>;
type Looked = Extract<ScreenClientFrame, { readonly type: "looked" }>;
type Glance = Extract<ScreenClientFrame, { readonly type: "glance" }>;
type Heard = Extract<ScreenClientFrame, { readonly type: "heard" }>;
type ReplyEnd = Extract<ScreenServerFrame, { readonly type: "reply-end" }>;

/** A look, with the picture it is of: the one sent before it, when it brought none. */
type Look = Looked & { readonly picture: ScreenPicture };

/** Why a request ends unfinished, as the person is told. */
class RequestFailed extends Schema.TaggedError<RequestFailed>()("RequestFailed", {
  reason: ScreenRequestFailure,
  detail: Schema.String,
}) {}

const failed = (reason: ScreenRequestFailure, detail: string) =>
  Effect.fail(new RequestFailed({ reason, detail }));

/** What another account may not run into: this one's plan, sign-in or models. */
const isOfTheAccount = (reason: ScreenRequestFailure): boolean =>
  reason === "limit" || reason === "signed-out" || reason === "model";

/** A line of a reply, or as much of it as has left for the app, by the commands it stands for. */
interface SentLine {
  line: string;
  readonly commands: Array<{ readonly id: ScreenCommandId; readonly command: ScreenCommand }>;
}

/** One conversation with the model. */
interface Seat {
  readonly session: ScreenSession;
  readonly scope: Scope.Closeable;
  /** How many pictures it holds, and the last one the model has read. */
  pictures: number;
  saw: ScreenPicture | null;
  /** It was told what the run is at, as far as it is not the first. */
  told: boolean;
}

/** What a run needs of the rest of the server. */
export interface RunInput {
  /** The accounts it can run on, best first, never empty: it moves on when one cannot answer. */
  readonly accounts: ReadonlyArray<ScreenAccount>;
  /**
   * The accounts it can run on now, read again for each request and glance: the person
   * may have signed in to one, chosen another, or removed the one in use.
   */
  readonly accountsNow: Effect.Effect<ReadonlyArray<ScreenAccount>>;
  /** It moved to this one of them. */
  readonly moved: (account: ScreenAccount) => Effect.Effect<void>;
  readonly instructions: string;
  /** What the bot noted for itself with its offer in this message; null when it noted nothing. */
  readonly briefOf: (offer: EntryId) => Effect.Effect<string | null>;
  readonly system: ComputerSystem;
  /** The name of the bot's color. */
  readonly color: string;
  readonly records: ScreenRecords;
  /** Says a frame to the app; one a link that went away misses is dropped. */
  readonly send: (frame: ScreenServerFrame) => Effect.Effect<void>;
}

/** A bot on one person's screen, from the link's `hello` to its end. */
export interface ScreenRun {
  /** Takes a request, in place of one still running. */
  readonly request: (request: Request) => Effect.Effect<void>;
  /** Takes a look at the screen; one for a reply already answered is passed over. */
  readonly looked: (looked: Looked) => Effect.Effect<void>;
  /** Shows the model the screen while no request runs, and has what is on it named. */
  readonly glance: (glance: Glance) => Effect.Effect<void>;
  /** The person's microphone is on. */
  readonly hears: Effect.Effect<void>;
  /** Says what the person's words mean for what is on the screen as they say them. */
  readonly heard: (heard: Heard) => Effect.Effect<void>;
  /** Takes the person's answer to a question of the request that runs. */
  readonly answered: (id: ScreenCommandId, yes: boolean) => Effect.Effect<void>;
  /** Ends the request that runs, if any. */
  readonly stop: Effect.Effect<void>;
  readonly working: Effect.Effect<boolean>;
  /** The AI account it runs on now. */
  readonly provider: Effect.Effect<ProviderId>;
}

/** A reply the app was told of, and the look at the screen that answers it. */
interface Opened {
  readonly id: ScreenReplyId;
  readonly look: Deferred.Deferred<Look>;
}

/** What one reply came to. */
interface Answer {
  /** A line that is no command, where the reply was cut or that was all it said. */
  readonly unread: string | null;
  /** It said it was done beside commands that still changed something. */
  readonly early: boolean;
  /** So early, but with no word on what the bot had not seen yet: the screen may bear it out by itself. */
  readonly closes: boolean;
  /** It asked the person something. */
  readonly asks: boolean;
  readonly finished: boolean;
  /** The look that cut it short. */
  readonly look: Look | null;
  readonly commanded: boolean;
  /** It waits for the person to say more, or found nothing to do in what they said. */
  readonly listens: boolean;
}

const BROKEN_OFF: Answer = {
  unread: null,
  early: false,
  closes: false,
  asks: false,
  finished: false,
  look: null,
  commanded: true,
  listens: false,
};

const DONE: ScreenOutcome = { _tag: "done" };

/**
 * Whether the screen bears out a reply that ended with `done`: all it did ran,
 * and the screen is another one since. The person's pointer is in the pictures,
 * and where the app's own bar, frames and arrow are too, a picture has a
 * `bar`: any of these alone makes it another, and says nothing.
 */
const bearsOut = (
  { picture, pointer, person, said, outcomes }: Look,
  before: { readonly picture: ScreenPicture; readonly pointer: ScreenPoint | null },
): boolean =>
  picture !== before.picture &&
  picture.bar === null &&
  Equal.equals(pointer, before.pointer) &&
  !person &&
  said === null &&
  outcomes.every(({ outcome }) => outcome._tag === "done");

const NOT_SEEN: ScreenOutcome = { _tag: "not-done", reason: "skipped" };

/**
 * Runs a bot on a person's screen (decision 0192): each picture goes to the
 * model with what became of its last commands, and each line it writes goes
 * to the app the moment it ends. The app runs them and looks again, until the
 * model says it is done. What the model holds of a reply cut short is told
 * apart by what the app says ran.
 *
 * What a person says aloud comes as they say it (decision 0195): the model is
 * asked again with more of it, and answers `listen` for as long as there is
 * nothing to do. Nothing is kept of what asked nothing of it.
 */
export const makeRun = Effect.fn("ScreenRun.make")(function* (input: RunInput) {
  const { records, send, system } = input;
  const [first, ...others] = input.accounts;
  if (first === undefined) return yield* Effect.die("A screen run needs an account");
  /** The one it runs on, and those left to move to. */
  let account = first;
  let left: ReadonlyArray<ScreenAccount> = others;
  /** The best of them when they were last read, which it may have moved on from since. */
  let best = first.provider.id;
  /** The account failed the last request. */
  let failing = false;
  // Closed after the request that runs, which would take the end of its
  // conversation for the model breaking off.
  const seats = yield* Scope.fork(yield* Effect.scope);
  const requests = yield* FiberHandle.make<void, never>();
  const glances = yield* FiberHandle.make<void, never>();
  const names = yield* makeNames(send);
  const judge = yield* makeJudge(send);

  let replies = 0;
  let commands = 0;
  /** The reply whose look is waited for. */
  let open: Opened | null = null;
  /** The last picture that came. */
  let latest: ScreenPicture | null = null;
  /** How many came. */
  let pictures = 0;
  const seen = (picture: ScreenPicture | null) => {
    if (picture === null) return;
    latest = picture;
    pictures += 1;
  };
  /** The commands the app was sent since its last look, by the line that said them. */
  let sent: Array<SentLine> = [];
  /** The lines that drew what is still over the screen, for a conversation that takes over. */
  let drew: Array<string> = [];
  /** The words of the request that runs: more of them come while the person says it. */
  let asked = "";
  /** Whether those are the words of an offer of the bot's, which the person pressed. */
  let offered = false;
  /** What is kept of it; nothing yet of one said aloud that the bot did nothing about. */
  let kept: ScreenRecord | null = null;
  /** The last request was cut short, by a stop or by another: the model was in the middle of it. */
  let cutShort = false;
  /** The requests of this run that ended, in words, for a conversation that takes over. */
  const earlier: Array<ScreenRecap["earlier"][number]> = [];

  const openSeat = Effect.fnUntraced(function* (model: ScreenModel) {
    const scope = yield* Scope.fork(seats);
    const session = yield* model.open(input.instructions).pipe(
      Scope.provide(scope),
      Effect.mapError(({ reason, detail }) => new RequestFailed({ reason, detail })),
      Effect.onExit((exit) => (Exit.isFailure(exit) ? Scope.close(scope, exit) : Effect.void)),
    );
    return { session, scope, pictures: 0, saw: null, told: false } satisfies Seat as Seat;
  });
  const prepare = Effect.suspend(() =>
    openSeat(account.model).pipe(Effect.exit, Effect.forkIn(seats)),
  );

  let seat: Seat | null = null;
  // The first conversation opens with the link, so the first request finds it ready.
  const opening = yield* prepare;
  let next: typeof opening | null = opening;
  /** Whether the person's microphone was on: only what they say aloud is judged. */
  let hears = false;

  const leaveSeat = Effect.gen(function* () {
    if (seat === null) return;
    const { scope } = seat;
    seat = null;
    yield* Effect.forkIn(Scope.close(scope, Exit.void), seats);
  });

  /** Leaves the one readied to take over too: what broke this one off may have ended both. */
  const leaveSeats = Effect.gen(function* () {
    yield* leaveSeat;
    if (next === null) return;
    const prepared = next;
    next = null;
    yield* Fiber.join(prepared).pipe(
      Effect.flatMap((exit) =>
        Exit.isSuccess(exit) ? Scope.close(exit.value.scope, Exit.void) : Effect.void,
      ),
      Effect.forkIn(seats),
    );
  });

  /** The conversation for the next look. */
  const takeSeat = Effect.fn("ScreenRun.takeSeat")(function* () {
    if (seat !== null) {
      if (seat.pictures >= NEXT_SESSION_AT && next === null) next = yield* prepare;
      const waits = next === null ? undefined : next.pollUnsafe();
      if (seat.pictures < PICTURES_PER_SESSION || waits === undefined) return seat;
      yield* leaveSeat;
    }
    // Stays the next one while it opens: a request cut short leaves it to the one after.
    next ??= yield* prepare;
    const opened = yield* Fiber.join(next);
    next = null;
    if (Exit.isFailure(opened)) return yield* opened;
    seat = opened.value;
    return seat;
  });

  /** Goes on with `to`, and leaves what was open on the account before. */
  const goOnWith = Effect.fnUntraced(function* (
    to: ScreenAccount,
    rest: ReadonlyArray<ScreenAccount>,
  ) {
    account = to;
    left = rest;
    yield* leaveSeats;
    if (hears) yield* judge.ready(to);
    yield* input.moved(to);
  });

  /** Moves to the next account; false when none is left. */
  const move = Effect.fn("ScreenRun.move")(function* () {
    const [to, ...rest] = left;
    if (to === undefined) return false;
    yield* goOnWith(to, rest);
    return true;
  });

  /**
   * Takes the accounts there are now, for a new request or a glance. It leaves the one it
   * runs on, and so a conversation that is warm, only for a better one that
   * was not there before, or once it is gone or has failed.
   */
  const readAccounts = (now: ReadonlyArray<ScreenAccount>) =>
    Effect.suspend(() => {
      const [to, ...rest] = now;
      if (to === undefined) return Effect.void;
      const isCurrent = ({ provider }: ScreenAccount) => provider.id === account.provider.id;
      const stays = !failing && now.some(isCurrent) && (to.provider.id === best || isCurrent(to));
      best = to.provider.id;
      failing = false;
      if (!stays) return goOnWith(to, rest);
      left = now.filter((each) => !isCurrent(each));
      return Effect.void;
    });

  /**
   * What became of the commands since the last look, line by line. A text of
   * which only a part was typed is told as two: the model writes on from there.
   */
  const ranSince = ({
    outcomes,
    drawn,
  }: Pick<Look, "outcomes" | "drawn">): ReadonlyArray<ScreenRan> => {
    const ended = new Map(outcomes.map(({ id, outcome }) => [id, outcome]));
    const ran = sent.flatMap(({ line, commands }): ReadonlyArray<ScreenRan> => {
      const outcomeOf = ({ id }: (typeof commands)[number]) => ended.get(id) ?? NOT_SEEN;
      const stopped = commands.findIndex((each) => outcomeOf(each)._tag !== "done");
      const last = commands[stopped];
      if (last === undefined) {
        for (const { command } of commands) {
          if (command._tag === "draw") drew.push(line);
          if (command._tag === "clear") drew = [];
        }
        return [{ line, outcome: DONE }];
      }
      const outcome = outcomeOf(last);
      const textOfAll = (some: typeof commands) => typedBy(some.map(({ command }) => command));
      const typed = textOfAll(commands.slice(0, stopped));
      if (typed === "") return [{ line, outcome }];
      return [
        { line: `${line.slice(0, line.indexOf(":") + 1)} ${typed}`, outcome: DONE },
        { line: `type : ${textOfAll(commands.slice(stopped))}`, outcome },
      ];
    });
    sent = [];
    if (!drawn) drew = [];
    return ran;
  };

  /** What is kept of the request that runs, from here on. */
  const keep = Effect.suspend(() =>
    kept === null
      ? Effect.tap(records.open(asked, offered), (record) => Effect.sync(() => (kept = record)))
      : Effect.succeed(kept),
  ).pipe(Effect.uninterruptible);

  /**
   * What `at` writes in answer to `text`, beside the screen when it has not
   * seen it so. `read` is called once it is known to have read them: one cut
   * short before it wrote anything may never have got them.
   */
  const turnOn = (at: Seat, text: string, picture: ScreenPicture, read = () => {}) => {
    const isNew = at.saw !== picture;
    if (isNew) at.pictures += 1;
    return at.session.turn({ text, picture: isNew ? picture.jpeg : null, speech: null }).pipe(
      orLost,
      Stream.mapError(({ reason, detail }) => new RequestFailed({ reason, detail })),
      Stream.tap(() =>
        Effect.sync(() => {
          at.saw = picture;
          read();
        }),
      ),
    );
  };

  /**
   * One reply of the model to `picture`, which `writes` it: its commands are on their way
   * to the app as they come. A look for it cuts it short, from when it opened.
   */
  const reply = Effect.fn("ScreenRun.reply")(function* (
    request: Request,
    { id, look }: Opened,
    picture: ScreenPicture,
    writes: Stream.Stream<string, RequestFailed>,
  ) {
    yield* send({ type: "reply", request: request.id, reply: id });

    const screen = { system, picture };
    const cutter = lineCutter();
    let acted = false;
    let early = false;
    let closes = false;
    let asks = false;
    let finished = false;
    let commanded = false;
    let listens = false;
    let prose: string | null = null;
    let unread: string | null = null;
    /** What the app was last shown of the line still being written: its words, its frame or where it clicks. */
    let shown = "";
    /** The line still being written, once some of the text it types has left, and how much of that. */
    let ahead: { readonly of: SentLine; typed: number } | null = null;

    /** Has the app do what `line` stands for, or more of it when it is the one that is `of`. */
    const issue = Effect.fnUntraced(function* (
      line: string,
      read: ReadonlyArray<ScreenCommand>,
      of?: SentLine,
    ) {
      const record = yield* keep;
      const at = of ?? { line, commands: [] };
      if (of === undefined) sent.push(at);
      at.line = line;
      for (const command of read) {
        const commandId = ScreenCommandId.make(++commands);
        at.commands.push({ id: commandId, command });
        // The person waits for the one, and nobody for the other.
        yield* Effect.uninterruptible(
          Effect.andThen(
            send({ type: "command", reply: id, id: commandId, command }),
            record.sent(commandId, command),
          ),
        );
      }
      return at;
    });

    /** Types what there is of the text `unfinished` writes, up to its last whole word; false when it writes none. */
    const typeAhead = Effect.fnUntraced(function* (unfinished: string) {
      const types = textOf(unfinished, screen);
      if (types === null) return false;
      if (ahead === null && types.before.length > 0) {
        ahead = { of: yield* issue(unfinished, types.before), typed: 0 };
      }
      const from = ahead?.typed ?? 0;
      const upTo = types.text.search(/\s\S*$/);
      if (upTo - from >= TYPED_AT_ONCE) {
        const left = unfinished.slice(0, unfinished.length - types.text.length + upTo);
        const of = yield* issue(left, typing(types.text.slice(from, upTo)), ahead?.of);
        ahead = { of, typed: upTo };
      }
      if (ahead !== null) {
        acted = true;
        commanded = true;
      }
      return true;
    });

    /** Reads one whole line; false once nothing after it counts. */
    const take = Effect.fnUntraced(function* (line: string) {
      shown = "";
      if (ahead !== null) {
        const { of, typed } = ahead;
        ahead = null;
        const rest = textOf(line, screen)?.text.slice(typed) ?? "";
        yield* issue(line, typed === 0 && rest === "" ? [EMPTIES] : typing(rest), of);
        return true;
      }
      const read = readLine(line, screen);
      switch (read._tag) {
        case "nothing": {
          const words = line.trim();
          if (words !== "" && !words.startsWith("```")) prose ??= words;
          return true;
        }
        case "unread":
          // What follows was written as if it had run.
          if (finished || early) return true;
          unread = line.trim();
          return false;
        case "listen":
          listens = true;
          return true;
        case "commands": {
          if (finished || early) return true;
          commanded = true;
          const [command] = read.commands;
          if (command?._tag === "done") {
            // It has not seen what its own clicks did: it says so after the next look.
            if (acted) {
              early = true;
              closes = command.text === null && !command.leaves;
            } else {
              finished = true;
              yield* issue(line, read.commands);
            }
            return true;
          }
          acted ||= read.commands.some(holdsUp);
          asks ||= command?._tag === "ask";
          yield* issue(line, read.commands);
          return true;
        }
      }
    });

    const showSoFar = Effect.fnUntraced(function* () {
      if (finished || early) return;
      const unfinished = cutter.unfinished();
      if (yield* typeAhead(unfinished)) return;
      const now = soFar(unfinished, screen);
      if (now === null || (acted && /^\s*(?:done|leave)\b/.test(unfinished))) return;
      const told = now._tag === "words" ? now.text : now._tag;
      if (told === shown) return;
      shown = told;
      const written = { reply: id, id: ScreenCommandId.make(commands + 1) };
      switch (now._tag) {
        case "words":
          return yield* send({ type: "words", ...written, text: now.text });
        case "aim":
          return yield* send({ type: "aim", ...written, at: now.at });
        case "frame":
          return yield* send({ type: "frame", ...written, area: now.area });
      }
    });

    const written = writes.pipe(
      Stream.runForEachWhile((piece) =>
        Effect.gen(function* () {
          for (const line of cutter.take(piece)) if (!(yield* take(line))) return false;
          yield* showSoFar();
          return true;
        }),
      ),
      Effect.andThen(Effect.suspend(() => (unread === null ? take(cutter.end()) : Effect.void))),
      // What breaks after the end was said takes nothing from it.
      Effect.catchTag("RequestFailed", (failure) =>
        finished ? Effect.void : Effect.fail(failure),
      ),
      Effect.as<Look | null>(null),
    );
    const cutBy = yield* Effect.raceFirst(written, Deferred.await(look));
    return {
      unread: unread ?? (commanded || listens ? null : prose),
      early,
      closes: closes && cutBy === null,
      asks,
      finished: finished && cutBy === null,
      look: cutBy,
      commanded,
      listens,
    } satisfies Answer;
  });

  const recap = (): ScreenRecap => ({
    earlier: earlier.slice(-8),
    steps: kept?.told().slice(-30) ?? [],
    drew,
  });

  /** Goes on with one request until it is finished. */
  const pursue = Effect.fn("ScreenRun.pursue")(function* (request: Request, instead: boolean) {
    const { wish } = request;
    /** All the person said aloud since it began, and whether the model is yet to be told. */
    let said: ScreenSaid | null = wish._tag === "said" ? wish : null;
    let saidMore = said !== null;
    if (latest === null) return yield* failed("unavailable", "No picture came");
    let picture = latest;
    let { pointer, drawn } = request;
    const offered =
      wish._tag === "said" || wish.offer === null
        ? null
        : { brief: yield* input.briefOf(wish.offer) };
    let ran = ranSince(request);
    let person = false;
    /** The model has read all of that. What it has not goes with the next look too. */
    let read = false;
    let last = { unread: null as string | null, early: false, idle: false };
    let asking = true;
    /** The model has written a command for it, and has asked the person something. */
    let commanded = false;
    let questioned = false;
    let empty = 0;
    let retried = false;
    /** When the model first wrote something for the last look, in ms. */
    let wroteAt: number | null = null;

    /** Shows the model the screen as it is, which it answers. */
    const writes = Effect.gen(function* () {
      const at = yield* takeSeat();
      const fresh = !at.told;
      const text: ScreenLookInput = {
        picture: at.saw === picture ? null : picture,
        pointer,
        drawn,
        request:
          wish._tag === "written" && (asking || fresh)
            ? { text: wish.text, kind: !asking ? "again" : instead ? "instead" : "new", offered }
            : null,
        said:
          said !== null && (saidMore || fresh)
            ? {
                text: said.text,
                over: said.over,
                since: saidMore ? said.since : null,
                kind: wish._tag === "written" ? "during" : asking ? "begins" : "goes-on",
              }
            : null,
        pressed: asking || fresh ? request.pressed : null,
        recap: fresh ? recap() : null,
        ran,
        person,
        ...last,
        color: input.color,
      };
      return turnOn(at, renderScreenLook(text), picture, () => {
        at.told = true;
        read = true;
      }).pipe(
        Stream.tap(() =>
          wroteAt === null
            ? Effect.map(Clock.currentTimeMillis, (now) => void (wroteAt = now))
            : Effect.void,
        ),
      );
    }).pipe(Stream.unwrap);

    /**
     * The model's whole answer to the last look: one that breaks off having
     * said nothing is asked for again, and stays the same reply to the app,
     * whose next look may come any time.
     */
    const answered = Effect.fnUntraced(function* (
      opened: Opened,
    ): Effect.fn.Return<Answer, RequestFailed> {
      const before = commands;
      read = false;
      const answer: Answer | null = yield* reply(request, opened, picture, writes).pipe(
        // Another conversation can go on from here: on another account, or
        // once more on this one.
        Effect.catchTag(
          "RequestFailed",
          Effect.fnUntraced(function* (failure) {
            const { reason, detail } = failure;
            const again = isOfTheAccount(reason)
              ? yield* move()
              : reason === "unavailable" && !retried;
            if (!again) return yield* failure;
            retried ||= reason === "unavailable";
            yield* Effect.logWarning("A screen run's model broke off, and another goes on").pipe(
              Effect.annotateLogs({ reason, detail }),
            );
            yield* leaveSeats;
            return commands === before ? null : BROKEN_OFF;
          }),
        ),
      );
      return answer ?? (yield* answered(opened));
    });

    for (let looks = 1; looks <= MAX_LOOKS; looks++) {
      const opened: Opened = {
        id: ScreenReplyId.make(++replies),
        look: yield* Deferred.make<Look>(),
      };
      open = opened;
      const showed = yield* Clock.currentTimeMillis;
      wroteAt = null;
      const answer = yield* answered(opened);
      const wrote = yield* Clock.currentTimeMillis;
      // All of it was, when the reply is whole.
      const owed = answer.look !== null && !read;
      asking &&= owed;
      const over = said?.over ?? true;
      const cut = answer.look !== null;
      // Nothing to do, though nothing more comes: twice in a row when it was
      // at something, which it may have taken for the end of what they said.
      const idle = !cut && over && answer.listens && !answer.commanded;
      commanded ||= answer.commanded;
      questioned ||= answer.asks;
      // What was pressed for it may have been all of it.
      const pressedOnly = request.pressed !== null && !commanded;
      if (answer.finished || (idle && (kept === null || last.idle || pressedOnly))) {
        return yield* closeReply("nothing");
      }
      empty = cut || answer.commanded || answer.listens ? 0 : empty + 1;
      if (empty > MAX_EMPTY_REPLIES) return yield* failed("unavailable", "No commands came");
      const look = answer.look ?? (yield* nextLook(answer.listens && !over ? "words" : "look"));
      yield* tookTime({
        look: looks,
        firstMs: wroteAt === null ? null : wroteAt - showed,
        wroteMs: wrote - showed,
        appMs: (yield* Clock.currentTimeMillis) - wrote,
        cut,
        outcomes: look.outcomes,
      });
      yield* kept?.ended(look.outcomes) ?? Effect.void;
      // What the person had to be asked about is always looked at.
      if (answer.closes && over && !questioned && bearsOut(look, { picture, pointer })) {
        return yield* closeReply("nothing");
      }
      ({ picture, pointer, drawn } = look);
      ran = [...(owed ? ran : []), ...ranSince(look)];
      person = look.person || (owed && person);
      saidMore = look.said !== null || (owed && saidMore);
      said = look.said ?? said;
      if (wish._tag === "said" && said !== null) {
        asked = said.text;
        yield* kept?.asks(asked) ?? Effect.void;
      }
      if (!owed) last = { unread: answer.unread, early: answer.early, idle };
    }
    // Minutes of talk the bot did nothing about: what is said next is another request.
    if (kept === null) return yield* closeReply("nothing");
    return yield* failed("too-long", "The request took too many looks");
  });

  /** Where the time of a look went, for a request that was slow: numbers alone, and nothing of what it was about. */
  const tookTime = ({
    outcomes,
    ...times
  }: {
    readonly look: number;
    /** From the look to the model's first word, to its last, and from there to the app's next look. */
    readonly firstMs: number | null;
    readonly wroteMs: number;
    readonly appMs: number;
    readonly cut: boolean;
    readonly outcomes: Look["outcomes"];
  }) =>
    Effect.logInfo("A look of a screen run").pipe(
      Effect.annotateLogs({
        ...times,
        commands: outcomes.length,
        notDone: outcomes.flatMap(({ outcome }) =>
          outcome._tag === "not-done" ? [outcome.reason] : [],
        ),
      }),
    );

  const closeReply = (next: ReplyEnd["next"]) =>
    Effect.suspend(() =>
      open === null ? Effect.void : send({ type: "reply-end", reply: open.id, next }),
    );

  /** Waits for a look, now that the reply is whole. */
  const nextLook = Effect.fnUntraced(function* (next: ReplyEnd["next"]) {
    yield* closeReply(next);
    if (open === null) return yield* Effect.die("A reply is open while its look is waited for");
    return yield* Deferred.await(open.look);
  });

  const unfinished = (request: Request, { reason, detail }: RequestFailed) =>
    Effect.logWarning("A screen run's request failed").pipe(
      Effect.annotateLogs({ reason, detail }),
      Effect.andThen(send({ type: "failed", request: request.id, reason })),
    );

  /** One request to its end, which its record always has, whatever ended it. */
  const handle = (request: Request) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        yield* readAccounts(yield* restore(input.accountsNow));
        asked = request.wish.text;
        offered = request.wish._tag === "written" && request.wish.offer !== null;
        if (request.wish._tag === "written" || request.pressed !== null) yield* keep;
        // Likely all of it: the next is asked for on the screen as it is now.
        if (request.pressed !== null && latest !== null) {
          yield* names.of(account, latest, pictures);
        }
        const exit = yield* Effect.exit(restore(pursue(request, cutShort)));
        const record = kept;
        open = null;
        kept = null;
        cutShort = Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause);
        const close = (ended: ScreenEnd, words: string) =>
          Effect.suspend(() => {
            if (record === null) return Effect.void;
            earlier.push({ asked: record.asked, offered, ended: words });
            return record.close(ended);
          });
        if (Exit.isSuccess(exit)) return yield* close("done", "done");
        if (cutShort) {
          // Done by the app, and the model had nothing to add yet.
          if (request.pressed !== null && record !== null && record.told().length === 0) {
            return yield* close("done", "done");
          }
          return yield* close("stopped", "stopped before it was finished");
        }
        const failure = Option.getOrElse(
          Cause.findErrorOption(exit.cause),
          () => new RequestFailed({ reason: "unavailable", detail: failureTag(exit.cause) }),
        );
        const { reason } = failure;
        // The person is told first: what follows is the server's own bookkeeping.
        yield* unfinished(request, failure);
        failing = isOfTheAccount(reason);
        // Signed in again, or with another try, a new conversation goes on.
        if (reason !== "too-long") yield* leaveSeats;
        yield* close("failed", "not finished");
      }),
    ).pipe(
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) =>
          unfinished(
            request,
            new RequestFailed({ reason: "unavailable", detail: failureTag(cause) }),
          ),
      ),
      Effect.withSpan("ScreenRun.handle"),
    );

  /** Has the model see `picture` before anything is asked, which then is answered sooner. */
  const see = Effect.fn("ScreenRun.see")(
    function* (picture: ScreenPicture, pointer: ScreenPoint | null) {
      const at = yield* takeSeat();
      if (at.saw === picture) return;
      const text = renderScreenGlance({ picture, pointer, color: input.color });
      yield* Stream.runDrain(turnOn(at, text, picture));
    },
    Effect.catchTag("RequestFailed", ({ reason, detail }) =>
      // The next request meets it too, and says so.
      Effect.logWarning("A screen run's model did not look ahead").pipe(
        Effect.annotateLogs({ reason, detail }),
        Effect.andThen(leaveSeats),
      ),
    ),
  );

  /** Looks ahead on the account there is now: the person may have left the one before. */
  const lookAhead = (picture: ScreenPicture, pointer: ScreenPoint | null) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const now = yield* restore(input.accountsNow);
        if (now.length === 0) return;
        yield* readAccounts(now);
        yield* names.of(account, picture, pictures);
        yield* restore(see(picture, pointer));
      }),
    );

  const isWorking = () => Option.isSome(FiberHandle.getUnsafe(requests));

  return {
    request: Effect.fn("ScreenRun.request")(function* (request) {
      seen(request.picture);
      // Whole before the next starts: a conversation takes one turn at a time.
      yield* FiberHandle.clear(requests);
      yield* FiberHandle.clear(glances);
      yield* FiberHandle.run(requests, handle(request));
    }),
    looked: (looked) =>
      Effect.suspend(() => {
        seen(looked.picture);
        if (open === null || open.id !== looked.reply || latest === null) return Effect.void;
        return Effect.asVoid(Deferred.succeed(open.look, { ...looked, picture: latest }));
      }),
    glance: Effect.fn("ScreenRun.glance")(function* (glance) {
      seen(glance.picture);
      if (latest === null) return;
      if (isWorking()) yield* names.of(account, latest, pictures);
      else yield* FiberHandle.run(glances, lookAhead(latest, glance.pointer));
    }),
    hears: Effect.suspend(() => {
      if (hears) return Effect.void;
      hears = true;
      // Those that judge their words come after the first conversation, which is waited for.
      return Fiber.join(opening).pipe(
        Effect.andThen(Effect.suspend(() => judge.ready(account))),
        Effect.forkIn(seats),
        Effect.asVoid,
      );
    }),
    heard: (heard) => Effect.suspend(() => judge.of(account, heard)),
    answered: (id, yes) => Effect.suspend(() => kept?.answered(id, yes) ?? Effect.void),
    stop: FiberHandle.clear(requests),
    working: Effect.sync(isWorking),
    provider: Effect.sync(() => account.provider.id),
  } satisfies ScreenRun;
});
