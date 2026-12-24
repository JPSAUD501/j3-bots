// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ProviderId } from "@j3-bots/contracts";
import { ScreenModelFailed, type ScreenSession, type ScreenTurn } from "@j3-bots/screen-models";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type { ScreenAccount } from "./accounts.ts";

/** How long a model may write nothing before its reply is taken for lost. */
const REPLY_SILENCE = Duration.seconds(45);

/** What a turn writes, which fails once its reply is taken for lost. */
export const orLost = (
  reply: Stream.Stream<string, ScreenModelFailed>,
): Stream.Stream<string, ScreenModelFailed> =>
  Stream.timeoutOrElse(reply, {
    duration: REPLY_SILENCE,
    orElse: () =>
      Stream.fail(new ScreenModelFailed({ reason: "unavailable", detail: "It stopped answering" })),
  });

/** One such conversation, open or on its way to be. */
interface Seat {
  readonly on: ProviderId;
  readonly scope: Scope.Closeable;
  readonly opened: Fiber.Fiber<Exit.Exit<ScreenSession, ScreenModelFailed>>;
  turns: number;
}

/** A conversation beside the run's own, for one small thing over and over. */
export interface Aside {
  /** The next turn, which is told whether it is the conversation's first. */
  readonly turn: (
    account: ScreenAccount,
    turn: (isFirst: boolean) => ScreenTurn,
  ) => Stream.Stream<string, ScreenModelFailed>;
  /** Opens it ahead of its next turn, where that would. */
  readonly ready: (account: ScreenAccount) => Effect.Effect<void>;
  /** Leaves it, for one that is stuck: the next turn opens another. */
  readonly leave: Effect.Effect<void>;
}

/**
 * Makes one. It opens with the first turn unless it was made `ready`, on the
 * account it is asked on, and anew after `turns` of them, since a model slows
 * as they pile up, or once one failed. With `warms`, that is asked as it opens
 * and its answer passed over: the turn after it is then as quick as any.
 */
export const makeAside = Effect.fn("ScreenAside.make")(function* (input: {
  readonly instructions: string;
  readonly turns: number;
  readonly warms?: string;
}) {
  const asides = yield* Scope.fork(yield* Effect.scope);
  let seat: Seat | null = null;

  const leave = Effect.suspend(() => {
    if (seat === null) return Effect.void;
    const { scope } = seat;
    seat = null;
    return Effect.asVoid(Effect.forkIn(Scope.close(scope, Exit.void), asides));
  });

  const open = Effect.fnUntraced(function* ({ model }: ScreenAccount) {
    const session = yield* model.open(input.instructions);
    if (input.warms !== undefined) {
      const turn = { text: input.warms, picture: null, speech: null };
      yield* Stream.runDrain(orLost(session.turn(turn)));
    }
    return session;
  });

  /** The conversation for a turn on `account`. */
  const take = Effect.fnUntraced(function* (account: ScreenAccount) {
    const { id } = account.provider;
    if (seat !== null && (seat.on !== id || seat.turns >= input.turns)) yield* leave;
    if (seat === null) {
      const scope = yield* Scope.fork(asides);
      const opened = yield* open(account).pipe(
        Scope.provide(scope),
        Effect.exit,
        Effect.forkIn(scope),
      );
      seat = { on: id, scope, opened, turns: 0 };
    }
    return seat;
  });

  return {
    turn: (account, turn) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const taken = yield* take(account);
          const session = yield* yield* Fiber.join(taken.opened);
          const isFirst = taken.turns === 0;
          taken.turns += 1;
          return session.turn(turn(isFirst));
        }),
      ).pipe(
        orLost,
        Stream.tapError(() => leave),
      ),
    ready: (account) => Effect.asVoid(take(account)),
    leave,
  } satisfies Aside as Aside;
});
