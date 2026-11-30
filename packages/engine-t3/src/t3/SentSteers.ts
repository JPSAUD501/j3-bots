// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type { IdempotencyKey, SessionId } from "../ids.ts";

// The steers J3 Bots sent into runs, kept so that a run's end waits for the
// engine's record of each. The engine checks that a steer's run is running
// against the state it read when the command came in, and commits the
// command's events only after it planned them; the provider's end of the run
// is committed apart from the thread's commands, and can land in between. A
// steer the engine carries by restarting the turn then starts the ended run
// again, as a new attempt of the same run with the steer as its message
// (**Read** at `bc0f04d`, `Orchestrator.ts`: the steer's
// `targetRun.status !== "running"` check, and the `steering_restart` attempt
// after `decideSteeringExecution`; **Verified** on a running server with the
// scripted agent, whose provider steers by restarting). A turn's end told at
// once would be one the run does not keep: the restarted attempt's tools
// would reach a turn the server holds as over.
//
// A stream holds the run's end until its own record of the session shows the
// steer's message, which the restart's first event already carries as the
// run's (`userMessageId`), and which every way the engine takes a steer
// records. Nothing else lets it go but a refusal, which applied nothing, and
// `expiry` after an answer that left the steer open, a reply lost or a send
// given up on: the engine may have applied it all the same, and nothing waits
// on it forever.

interface SentSteer {
  readonly key: IdempotencyKey;
  readonly target: string;
}

/**
 * The steers sent into each session's runs, each kept from its send until the
 * engine refused it or `expiry` after its answer. The fibers that end them run
 * in the scope this is made in.
 */
export const makeSentSteers = Effect.fnUntraced(function* (expiry: Duration.Input) {
  const scope = yield* Effect.scope;
  const sessions = new Map<SessionId, Set<SentSteer>>();

  /**
   * Sends a steer into `target` with `send`, holding the run's end meanwhile.
   * `refused` says of its answer that the engine applied nothing of it. Once
   * it is answered, and again once the steer is let go, `told` runs: what a
   * stream holds may have changed.
   */
  const steer = <A, E, R>(input: {
    readonly sessionId: SessionId;
    readonly key: IdempotencyKey;
    readonly target: string;
    readonly send: Effect.Effect<A, E, R>;
    readonly refused: (answer: A) => boolean;
    readonly told: Effect.Effect<void>;
  }): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      const sent: SentSteer = { key: input.key, target: input.target };
      const steers = sessions.get(input.sessionId) ?? new Set<SentSteer>();
      steers.add(sent);
      sessions.set(input.sessionId, steers);
      const letGo = Effect.sync(() => sessions.get(input.sessionId)?.delete(sent)).pipe(
        Effect.andThen(input.told),
      );
      return input.send.pipe(
        Effect.onExit((exit) =>
          Exit.isSuccess(exit) && input.refused(exit.value)
            ? letGo
            : Effect.sleep(expiry).pipe(
                Effect.andThen(letGo),
                Effect.forkIn(scope),
                Effect.andThen(input.told),
              ),
        ),
      );
    });

  /**
   * The runs of the session whose end a stream does not tell yet: a steer
   * sent into each is still kept, and `knows`, the stream's record of the
   * session, shows nothing of it.
   */
  const held = (
    sessionId: SessionId,
    knows: (key: IdempotencyKey) => boolean,
  ): ReadonlySet<string> => {
    const runs = new Set<string>();
    for (const sent of sessions.get(sessionId) ?? []) {
      if (!knows(sent.key)) runs.add(sent.target);
    }
    return runs;
  };

  /** Forgets the session's steers: no stream of it is told anything more. */
  const forget = (sessionId: SessionId) => {
    sessions.delete(sessionId);
  };

  return { steer, held, forget };
});
