// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CommandId } from "@j3-bots/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import { isRpcClientError, type Sessions } from "../connection/sessions.ts";
import { Cell, type Readable, waitFor } from "../Store.ts";

// The person's changes to what the server keeps, shown at once. What the
// server said is `confirmed`, and nothing else ever writes it; `drawn` is it
// with the person's changes applied over it, in the order they were made. A
// change the server refuses goes, so nothing is undone by hand. One it takes
// stays drawn until the server is read again: what it says then was read
// after it took the change, and holds it. Nothing else tells that a change
// arrived: what the server was already saying may be older than its answer,
// and a value that looks right may be one from before a change and its undoing.
// The changes live in memory: offline they wait for a socket, and they go
// with the app or the pairing.

/** A later change that sets the same took this one's place before it was sent. */
export class Superseded extends Schema.TaggedError<Superseded>()("Superseded", {}) {
  override get message(): string {
    return "A later change took the place of this one.";
  }
}

export interface Change<A, Client, R, E> {
  /**
   * What the change is about. It is sent once every earlier change that
   * shares one of these has its answer, so the server takes them in order.
   * Two that share none may reach it either way around, and must come to the
   * same.
   */
  readonly about: ReadonlyArray<string>;
  /**
   * The one thing it sets, whole, whatever it was before: a later change that
   * sets the same takes the place of this one while it was not sent. Left out
   * for a change that builds on the ones before it.
   */
  readonly sets?: string;
  /** What else it waits for before it is sent: what the person changed before it, elsewhere. */
  readonly after?: Effect.Effect<unknown>;
  /**
   * Draws the change on a value. It runs again over every value the server
   * sends before its answer, which may hold the change already: it must then
   * change nothing.
   */
  readonly apply: (value: A) => A;
  /**
   * Sends the change. It runs again, with the same id, on the next socket
   * when one closes before the answer.
   */
  readonly send: (client: Client, commandId: CommandId) => Effect.Effect<R, E | RpcClientError>;
  /**
   * `apply` once the server answered, where the answer says what the change
   * could not know. The same rules hold for it.
   */
  readonly answered?: (answer: R) => (value: A) => A;
  /**
   * Losing it costs the person nothing, as with a read mark: closing the app
   * does not wait for it. Nor does its answer throw away what the server is
   * being read for, so many in a row hold back no news: it stays drawn over
   * that, and must do no harm to a value newer than it.
   */
  readonly passing?: true;
}

export interface Pending<A, Client, Ended> {
  /** What the server said, without the person's changes: what a device may keep. */
  readonly confirmed: Readable<A>;
  /**
   * Follows what the server says on `client`'s socket, for as long as
   * `frames` goes on. `take` is what each frame makes of what the server said
   * before it. `frames` runs again after each change the server takes, and
   * must then start with the whole value, or with all that changed since the
   * last frame taken: a frame still coming from the run before is not taken.
   * No change is sent on a socket before its first frame, or before `frames`
   * ended there without one: nothing more is to come on it, so one that fails
   * holds back no change. An error of its own, as when what it follows was
   * deleted, ends it for the sockets to come too, until `follow` runs again.
   */
  readonly follow: <Frame, E>(
    client: Client,
    frames: Stream.Stream<Frame, E>,
    take: (frame: Frame, current: A) => A,
  ) => Effect.Effect<void, E>;
  /** Runs `follow`'s `frames` again, and waits for what the server says first. */
  readonly readAgain: Effect.Effect<void>;
  /** Changes what the server said with something other than a frame, as with what the device kept of it. */
  readonly confirm: (next: (current: A) => A) => void;
  /** What a screen shows. */
  readonly drawn: Readable<A>;
  /** Whether closing the app now would lose a change: one, not `passing`, has no answer yet. */
  readonly unsaved: Readable<boolean>;
  /**
   * Draws `change` before it returns to the caller, then sends it. Ends with
   * the server's answer. It goes on when the caller stops waiting.
   */
  readonly run: <R, E>(
    change: Change<A, Client, R, E>,
  ) => Effect.Effect<R, Exclude<E, RpcClientError> | Ended | Superseded>;
}

/** Whether a subscription ended with its socket, or with the store that followed it, not by itself. */
const endedOutside = (cause: Cause.Cause<unknown>): boolean =>
  Cause.hasInterruptsOnly(cause) || Option.exists(Cause.findErrorOption(cause), isRpcClientError);

/** A change drawn, until the server refuses it or is read again after it took it. */
interface Held<A> {
  readonly about: ReadonlyArray<string>;
  readonly sets: string | undefined;
  readonly passing: boolean;
  apply: (value: A) => A;
  /** A change `sent` may have reached the server, so nothing takes its place any more. */
  stage: "waiting" | "sent" | "answered";
  /** The first reading sure to hold it: one that began after its answer. */
  heldFrom: number;
  /** Open once it has its answer. */
  readonly settled: Latch.Latch;
}

export const makePending = <A, Client, Ended>(options: {
  readonly initial: A;
  readonly connection: {
    /** Whose changes these are; null while it is not known, or there is none. */
    readonly pairing: Readable<string | null>;
    readonly call: Sessions<Client, never, Ended>["call"];
  };
  readonly commandId: Effect.Effect<CommandId>;
}): Effect.Effect<Pending<A, Client, Ended>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { connection } = options;
    const scope = yield* Scope.Scope;
    const confirmed = new Cell(options.initial);
    const drawn = new Cell(options.initial);
    const unsaved = new Cell(false);
    let held: ReadonlyArray<Held<A>> = [];
    /** Counts the times the server is to be read again, each the start of a run of `frames`. */
    const reading = new Cell(0);
    /**
     * The socket and the reading of the last frame taken; no later one comes there once `frames`
     * ended. A null `client` is every socket: `frames` ended with an error of its own.
     */
    const heard = new Cell<{ readonly client: Client | null; readonly reading: number } | null>(
      null,
    );

    /** Whether another reading is to follow the one under way, for a `passing` change answered since it began. */
    let another = false;
    /** Reads the server again, in place of the reading under way. */
    const startReading = () => {
      another = false;
      reading.update((count) => count + 1);
    };

    const shareSubject = (a: Held<A>, b: Held<A>) => a.about.some((key) => b.about.includes(key));

    /** Shows `next` over what the server said. */
    const hold = (next: ReadonlyArray<Held<A>>) => {
      held = next;
      drawn.set(held.reduce((value, change) => change.apply(value), confirmed.get()));
      unsaved.set(held.some((each) => each.stage !== "answered" && !each.passing));
    };
    const drop = (change: Held<A>) => {
      if (held.includes(change)) hold(held.filter((each) => each !== change));
    };

    const confirm = (next: (current: A) => A) => {
      confirmed.update(next);
      hold(held);
    };

    const follow = <Frame, E>(
      client: Client,
      frames: Stream.Stream<Frame, E>,
      take: (frame: Frame, current: A) => A,
    ) =>
      Effect.suspend(() => {
        if (heard.get()?.client === null) heard.set(null);
        const current = reading.get();
        return frames.pipe(
          Stream.runForEach((frame) =>
            Effect.sync(() => {
              if (reading.get() !== current) return;
              confirmed.set(take(frame, confirmed.get()));
              hold(held.filter((each) => each.heldFrom > current));
              heard.set({ client, reading: current });
              if (another) startReading();
            }),
          ),
          Effect.as(false),
          Effect.raceFirst(
            Effect.as(
              waitFor(reading, (now) => now !== current),
              true,
            ),
          ),
        );
      }).pipe(
        Effect.repeat({ while: (again) => again }),
        Effect.asVoid,
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (Exit.isFailure(exit) && endedOutside(exit.cause)) return;
            const own = Exit.isFailure(exit) && Cause.hasFails(exit.cause);
            heard.set({ client: own ? null : client, reading: Number.POSITIVE_INFINITY });
          }),
        ),
      );

    const readAgain = Effect.suspend(() => {
      startReading();
      const asked = reading.get();
      return Effect.asVoid(waitFor(heard, (last) => last !== null && last.reading >= asked));
    });

    // The changes are the pairing's that made them. One made while a launch
    // still reads the pairing belongs to the one it finds.
    let followed = connection.pairing.get();
    const unfollow = connection.pairing.subscribe(() => {
      const ended = followed !== null;
      followed = connection.pairing.get();
      if (ended) hold([]);
    });
    yield* Effect.addFinalizer(() => Effect.sync(unfollow));

    const run = <R, E>(change: Change<A, Client, R, E>) =>
      Effect.suspend(() => {
        const mine: Held<A> = {
          about: change.about,
          sets: change.sets,
          passing: change.passing === true,
          apply: change.apply,
          stage: "waiting",
          heldFrom: Number.POSITIVE_INFINITY,
          settled: Latch.makeUnsafe(false),
        };
        const kept = held.filter(
          (each) =>
            each.stage !== "waiting" || each.sets === undefined || each.sets !== change.sets,
        );
        const earlier = kept.filter((each) => shareSubject(each, mine));
        hold([...kept, mine]);

        const settle = (exit: Exit.Exit<R, unknown>) => {
          if (Exit.isFailure(exit)) drop(mine);
          else if (held.includes(mine)) {
            mine.stage = "answered";
            if (change.answered !== undefined) mine.apply = change.answered(exit.value);
            const underWay = (heard.get()?.reading ?? -1) < reading.get();
            if (mine.passing && underWay) {
              another = true;
              mine.heldFrom = reading.get() + 1;
            } else {
              // Before the changes that wait for this one go: a frame that holds one of them never
              // finds this one still drawn.
              startReading();
              mine.heldFrom = reading.get();
            }
            hold(held);
          }
          mine.settled.openUnsafe();
        };
        let commandId: CommandId | null = null;
        return connection
          .call((client) =>
            Effect.gen(function* () {
              yield* Effect.forEach(earlier, (each) => each.settled.await, { discard: true });
              if (change.after !== undefined) yield* change.after;
              yield* waitFor(
                heard,
                (last) => last !== null && (last.client === null || last.client === client),
              );
              commandId ??= yield* options.commandId;
              if (!held.includes(mine)) return yield* new Superseded();
              mine.stage = "sent";
              return yield* change.send(client, commandId);
            }),
          )
          .pipe(
            Effect.onExit((exit) => Effect.sync(() => settle(exit))),
            // Started in this step, so the change belongs to the pairing it was made under.
            Effect.forkIn(scope, { startImmediately: true }),
            Effect.flatMap(Fiber.join),
          );
      });

    return { confirmed, follow, readAgain, confirm, drawn, unsaved, run };
  });
