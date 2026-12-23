// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CommandId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type { Sessions } from "../connection/sessions.ts";
import { Cell, type Readable } from "../Store.ts";

// The person's changes to what the server keeps, shown at once. What the
// server said is `confirmed`; `drawn` is it with the changes on their way
// applied over it, in the order they were made. A change the server takes
// becomes confirmed and one it refuses is dropped, so nothing is ever undone
// by hand. The changes live in memory: offline they wait for a socket, and
// they go with the app or the pairing.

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
   */
  readonly about: ReadonlyArray<string>;
  /**
   * The one thing it sets, whole, whatever it was before: a later change that
   * sets the same takes the place of this one while it was not sent. Left out
   * for a change that builds on the ones before it.
   */
  readonly sets?: string;
  /**
   * Draws the change on a value. It runs again over every value the server
   * sends, which may hold the change already: it must be pure, change nothing
   * the second time, and then return the value it was given.
   */
  readonly apply: (value: A) => A;
  /**
   * Sends the change. It runs again, with the same id, on the next socket
   * when one closes first. A store whose value comes anew with each socket
   * waits for it here, or that value, read before the change was taken, could
   * arrive after the answer and take the change back.
   */
  readonly send: (client: Client, commandId: CommandId) => Effect.Effect<R, E | RpcClientError>;
  /**
   * Puts what the server answered into the confirmed value; `apply` when left
   * out. Not for a change sent again: what the server says on the new socket
   * stands, as another device may have changed the same since.
   */
  readonly settle?: (value: A, answer: R) => A;
}

export interface Pending<A, Client, Ended> {
  /** What the server said, without the changes on their way: what a device may keep. */
  readonly confirmed: Readable<A>;
  /** Takes what the server says now. */
  readonly confirm: (next: (current: A) => A) => void;
  /** What a screen shows. */
  readonly drawn: Readable<A>;
  /**
   * Draws `change` before it returns to the caller, then sends it. Ends with
   * the server's answer. It goes on when the caller stops waiting.
   */
  readonly run: <R, E>(
    change: Change<A, Client, R, E>,
  ) => Effect.Effect<R, Exclude<E, RpcClientError> | Ended | Superseded>;
}

/** A change drawn, until its answer. */
interface Held<A> {
  readonly about: ReadonlyArray<string>;
  readonly sets: string | undefined;
  readonly apply: (value: A) => A;
  /** It may have reached the server, so nothing takes its place any more. */
  sent: boolean;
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
    let held: ReadonlyArray<Held<A>> = [];

    const draw = () =>
      drawn.set(held.reduce((value, change) => change.apply(value), confirmed.get()));

    const confirm = (next: (current: A) => A) => {
      confirmed.update(next);
      draw();
    };

    // The changes are the pairing's that made them. One made while a launch
    // still reads the pairing belongs to the one it finds.
    let followed = connection.pairing.get();
    const unfollow = connection.pairing.subscribe(() => {
      const ended = followed !== null;
      followed = connection.pairing.get();
      if (!ended) return;
      held = [];
      draw();
    });
    yield* Effect.addFinalizer(() => Effect.sync(unfollow));

    const run = <R, E>(change: Change<A, Client, R, E>) =>
      Effect.suspend(() => {
        const mine: Held<A> = {
          about: change.about,
          sets: change.sets,
          apply: change.apply,
          sent: false,
          settled: Latch.makeUnsafe(false),
        };
        const kept = held.filter(
          (each) => each.sent || each.sets === undefined || each.sets !== change.sets,
        );
        const earlier = kept.filter((each) => each.about.some((key) => change.about.includes(key)));
        held = [...kept, mine];
        draw();

        // Sent on a socket before, which closed without its answer: the server
        // may have taken it then, and another device's change since.
        let sentBefore = false;
        const settle = (exit: Exit.Exit<R, unknown>) => {
          if (held.includes(mine)) {
            held = held.filter((each) => each !== mine);
            // One step takes the change off and its result in: what is drawn never blinks.
            confirm((value) => {
              if (!Exit.isSuccess(exit) || sentBefore) return value;
              return change.settle === undefined
                ? change.apply(value)
                : change.settle(value, exit.value);
            });
          }
          mine.settled.openUnsafe();
        };

        let commandId: CommandId | null = null;
        return connection
          .call((client) =>
            Effect.gen(function* () {
              yield* Effect.forEach(earlier, (each) => each.settled.await, { discard: true });
              commandId ??= yield* options.commandId;
              if (!held.includes(mine)) return yield* new Superseded();
              sentBefore = mine.sent;
              mine.sent = true;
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

    return { confirmed, confirm, drawn, run };
  });
