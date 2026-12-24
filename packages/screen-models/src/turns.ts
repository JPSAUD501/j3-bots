// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { ScreenModelFailed, type ScreenSession, type ScreenTurn } from "./model.ts";

/**
 * One turn at a time over a harness that says what happens in messages, the
 * same for every driver. A turn whose stream is interrupted stops the model
 * and leaves at once; the harness still ends it in its own time, and the next
 * turn waits for that, so nothing of the one cut short reaches it.
 */

/** How long the harness gets to end a turn it was told to stop, before the next is refused. */
const STOP_BUDGET = "10 seconds";
/** How long it gets when no turn is to come after it. */
const HALT_BUDGET = "3 seconds";

/** What a driver does for the turns, each at once: what comes of it is told to {@link Turns}. */
export interface TurnDriver {
  /** Sends the turn to the model. */
  readonly start: (turn: ScreenTurn) => void;
  /** Stops the turn that runs, which then ends as any other does. */
  readonly stop: () => void;
}

/** Where a driver says what the harness told it. Each does nothing with no turn running. */
export interface Turns {
  readonly session: ScreenSession;
  /** Whether the running turn has written anything yet. */
  readonly begun: () => boolean;
  /** The next piece of the reply. */
  readonly write: (piece: string) => void;
  /** The reply is of no use from here on: the turn fails, and the model is stopped. */
  readonly giveUp: (failure: ScreenModelFailed) => void;
  /** The harness ended the turn: whole, or as `failure` says. */
  readonly end: (failure: ScreenModelFailed | null) => void;
  /** The harness is gone: the running turn fails, and so does every later one. */
  readonly close: (failure: ScreenModelFailed) => void;
  /** The conversation is left: the running turn is stopped, and waited for, and there is no other. */
  readonly halt: Effect.Effect<void>;
}

interface RunningTurn {
  readonly reply: Queue.Queue<string, ScreenModelFailed | Cause.Done>;
  readonly ended: Deferred.Deferred<void>;
  begun: boolean;
  /** Nobody reads the reply any more. */
  left: boolean;
}

export const makeTurns = (driver: TurnDriver): Turns => {
  let running: RunningTurn | null = null;
  let closed: ScreenModelFailed | null = null;

  /** Stops the model for a reply nobody is to read. */
  const leave = (turn: RunningTurn) => {
    if (running !== turn || turn.left) return;
    turn.left = true;
    driver.stop();
  };
  const finish = (failure: ScreenModelFailed | null) => {
    const turn = running;
    if (turn === null) return;
    running = null;
    if (failure === null) Queue.endUnsafe(turn.reply);
    else Queue.failCauseUnsafe(turn.reply, Cause.fail(failure));
    Deferred.doneUnsafe(turn.ended, Effect.void);
  };
  const close = (failure: ScreenModelFailed) => {
    closed ??= failure;
    finish(closed);
  };

  /** Once the turn before has ended; `ScreenModelFailed` when there is to be no other. */
  const free = Effect.suspend(() => {
    if (running === null) return Effect.void;
    return Deferred.await(running.ended).pipe(
      Effect.timeoutOrElse({
        duration: STOP_BUDGET,
        orElse: () =>
          Effect.sync(() =>
            close(
              new ScreenModelFailed({
                reason: "unavailable",
                detail: "the harness did not stop a turn it was told to",
              }),
            ),
          ),
      }),
    );
  }).pipe(
    Effect.andThen(Effect.suspend(() => (closed === null ? Effect.void : Effect.fail(closed)))),
  );

  return {
    session: {
      turn: (input) =>
        Stream.unwrap(
          Effect.gen(function* () {
            yield* free;
            const turn: RunningTurn = {
              reply: yield* Queue.unbounded<string, ScreenModelFailed | Cause.Done>(),
              ended: yield* Deferred.make<void>(),
              begun: false,
              left: false,
            };
            yield* Effect.acquireRelease(
              Effect.sync(() => {
                running = turn;
                driver.start(input);
              }),
              () => Effect.sync(() => leave(turn)),
            );
            return Stream.fromQueue(turn.reply);
          }),
        ),
    },
    begun: () => running?.begun ?? false,
    write: (piece) => {
      if (running === null || running.left || piece === "") return;
      running.begun = true;
      Queue.offerUnsafe(running.reply, piece);
    },
    giveUp: (failure) => {
      const turn = running;
      if (turn === null || turn.left) return;
      Queue.failCauseUnsafe(turn.reply, Cause.fail(failure));
      leave(turn);
    },
    end: finish,
    close,
    halt: Effect.suspend(() => {
      closed ??= new ScreenModelFailed({ reason: "unavailable", detail: "it was left" });
      if (running === null) return Effect.void;
      const { ended } = running;
      leave(running);
      return Effect.asVoid(Effect.timeoutOption(Deferred.await(ended), HALT_BUDGET));
    }),
  };
};
