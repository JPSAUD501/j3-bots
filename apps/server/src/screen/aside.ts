// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ProviderId } from "@j3-bots/contracts";
import { ScreenModelFailed, type ScreenSession, type ScreenTurn } from "@j3-bots/screen-models";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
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

/**
 * A conversation beside the run's own, for one small thing over and over. It
 * opens with the first turn, on the account it is asked on, and anew after
 * `turns` of them, since a model slows as they pile up, or once one failed.
 */
export const makeAside = Effect.fn("ScreenAside.make")(function* (input: {
  readonly instructions: string;
  readonly turns: number;
}) {
  const asides = yield* Scope.fork(yield* Effect.scope);
  let seat: {
    readonly on: ProviderId;
    readonly session: ScreenSession;
    readonly scope: Scope.Closeable;
    turns: number;
  } | null = null;

  const leave = Effect.suspend(() => {
    if (seat === null) return Effect.void;
    const { scope } = seat;
    seat = null;
    return Effect.asVoid(Effect.forkIn(Scope.close(scope, Exit.void), asides));
  });

  return (
    { provider, model }: ScreenAccount,
    turn: ScreenTurn,
  ): Stream.Stream<string, ScreenModelFailed> =>
    Stream.unwrap(
      Effect.gen(function* () {
        if (seat !== null && (seat.on !== provider.id || seat.turns >= input.turns)) yield* leave;
        if (seat === null) {
          const scope = yield* Scope.fork(asides);
          const session = yield* model.open(input.instructions).pipe(
            Scope.provide(scope),
            Effect.onExit((exit) =>
              Exit.isFailure(exit) ? Scope.close(scope, exit) : Effect.void,
            ),
          );
          seat = { on: provider.id, session, scope, turns: 0 };
        }
        seat.turns += 1;
        return seat.session.turn(turn);
      }),
    ).pipe(
      orLost,
      Stream.tapError(() => leave),
    );
});
