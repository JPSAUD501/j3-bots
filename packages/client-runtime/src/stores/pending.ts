// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CommandId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type { Sessions } from "../connection/sessions.ts";
import { Cell, type Readable } from "../Store.ts";

// The person's changes to what the server keeps, shown at once. What the
// server said is `confirmed`, and nothing else ever writes it; `drawn` is it
// with the person's changes applied over it, in the order they were made. A
// change the server refuses goes, and one it takes stays drawn until what the
// server says holds it, so nothing is undone by hand and the old value never
// shows between the answer and that. The changes live in memory: offline they
// wait for a socket, and they go with the app or the pairing.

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
   * sends, which may hold the change already: it must then change nothing,
   * which is how the change is known to have arrived.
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
  /** Losing it costs the person nothing, as with a read mark: closing the app does not wait for it. */
  readonly passing?: true;
}

export interface Pending<A, Client, Ended> {
  /** What the server said, without the person's changes: what a device may keep. */
  readonly confirmed: Readable<A>;
  /** Takes what the server says now. */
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

/** A change drawn, until what the server says holds it. */
interface Held<A> {
  readonly about: ReadonlyArray<string>;
  readonly sets: string | undefined;
  readonly passing: boolean;
  apply: (value: A) => A;
  /** A change `sent` may have reached the server, so nothing takes its place any more. */
  stage: "waiting" | "sent" | "answered";
  /** Open once it has its answer. */
  readonly settled: Latch.Latch;
}

/**
 * How long an answered change stays drawn while what the server says does not
 * hold it, on a socket whose value has come. It is then something else's to
 * say: another device changed the same since, or the server took the change
 * its own way.
 */
export const ARRIVAL_WAIT = "5 seconds";

export const makePending = <A, Client, Ended>(options: {
  readonly initial: A;
  readonly connection: {
    /** Whose changes these are; null while it is not known, or there is none. */
    readonly pairing: Readable<string | null>;
    readonly call: Sessions<Client, never, Ended>["call"];
  };
  readonly commandId: Effect.Effect<CommandId>;
  /**
   * Waits until what the server says on this socket has come. No change is
   * sent before it: a value read before the server took a change would come
   * after its answer.
   */
  readonly ready: (client: Client) => Effect.Effect<unknown>;
}): Effect.Effect<Pending<A, Client, Ended>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { connection, ready } = options;
    const scope = yield* Scope.Scope;
    const confirmed = new Cell(options.initial);
    const drawn = new Cell(options.initial);
    const unsaved = new Cell(false);
    let held: ReadonlyArray<Held<A>> = [];

    const shareSubject = (a: Held<A>, b: Held<A>) => a.about.some((key) => b.about.includes(key));

    const applied = (changes: ReadonlyArray<Held<A>>) =>
      changes.reduce((value, change) => change.apply(value), confirmed.get());

    /** Shows `next` over what the server said. */
    const hold = (next: ReadonlyArray<Held<A>>) => {
      // The answered ones arrived once, together, they change nothing. Not one
      // by one: alone, one undone by a later one never would, and one made to
      // what an earlier one adds always would.
      const answered = next.filter((each) => each.stage === "answered");
      held = Equal.equals(applied(answered), confirmed.get())
        ? next.filter((each) => each.stage !== "answered")
        : next;
      drawn.set(applied(held));
      unsaved.set(held.some((each) => each.stage !== "answered" && !each.passing));
    };
    const drop = (change: Held<A>) => {
      if (held.includes(change)) hold(held.filter((each) => each !== change));
    };

    const confirm = (next: (current: A) => A) => {
      confirmed.update(next);
      hold(held);
    };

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
            hold(held);
          }
          mine.settled.openUnsafe();
        };
        // On the next socket too, when this one closes first: what the server
        // says there comes after it took the change.
        const dropLate = connection
          .call((client) => Effect.andThen(ready(client), Effect.sleep(ARRIVAL_WAIT)))
          .pipe(Effect.ignore, Effect.andThen(Effect.sync(() => drop(mine))));

        let commandId: CommandId | null = null;
        return connection
          .call((client) =>
            Effect.gen(function* () {
              yield* Effect.forEach(earlier, (each) => each.settled.await, { discard: true });
              yield* ready(client);
              commandId ??= yield* options.commandId;
              if (!held.includes(mine)) return yield* new Superseded();
              mine.stage = "sent";
              return yield* change.send(client, commandId);
            }),
          )
          .pipe(
            Effect.onExit((exit) => Effect.sync(() => settle(exit))),
            Effect.tap(() => (held.includes(mine) ? Effect.forkIn(dropLate, scope) : Effect.void)),
            // Started in this step, so the change belongs to the pairing it was made under.
            Effect.forkIn(scope, { startImmediately: true }),
            Effect.flatMap(Fiber.join),
          );
      });

    return { confirmed, confirm, drawn, unsaved, run };
  });
