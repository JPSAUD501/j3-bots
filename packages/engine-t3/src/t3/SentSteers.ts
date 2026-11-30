// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SessionId } from "../ids.ts";

// The steers J3 Bots sent into runs, kept so that a run's end waits for the
// engine's answer to each. The engine checks that a steer's run is running
// against the state it read when the command came in, and commits the
// command's events only after it planned them; the provider's end of the run
// can be committed in between. A steer the engine carries by restarting the
// turn then starts the ended run again, as a new attempt of the same run with
// the steer as its message (**Read** at `bc0f04d`, `Orchestrator.ts`: the
// steer's `targetRun.status !== "running"` check, and the `steering_restart`
// attempt after `decideSteeringExecution`; **Verified** on a running server
// with the scripted agent, whose provider steers by restarting). A turn's end
// told at once would be one the run does not keep: the restarted attempt's
// tools would reach a turn the server holds as over.

interface SentSteer {
  readonly target: string;
  /**
   * The engine sequence through which it applied the command, once it said
   * so: a stream past it has every event of the steer.
   */
  through: number | undefined;
}

/**
 * The steers sent into each session's runs, until the session is forgotten
 * (`forget`, with its batches) or the process exits. An answered steer stays:
 * a stream resumed from before its sequence still holds its run's end until it
 * reaches it. One entry per steer, which the session's rotation bounds as it
 * bounds the session's turns.
 */
export const makeSentSteers = () => {
  const sessions = new Map<SessionId, Set<SentSteer>>();

  /**
   * A steer into `target` goes out now; until the returned answer says how it
   * went, the run's end waits. The answer is the engine sequence through which
   * it applied the steer, or `null` when nothing of it is known to apply: it
   * refused it, or its reply was lost, after which the end is told as it is.
   */
  const send = (sessionId: SessionId, target: string) => {
    const steer: SentSteer = { target, through: undefined };
    const sent = sessions.get(sessionId) ?? new Set<SentSteer>();
    sent.add(steer);
    sessions.set(sessionId, sent);
    return (through: number | null) => {
      if (through === null) sessions.get(sessionId)?.delete(steer);
      else steer.through = through;
    };
  };

  /**
   * The runs whose end a stream of the session at engine sequence `sequence`
   * does not tell yet: a steer sent into each has no answer, or was applied
   * through a later sequence.
   */
  const held = (sessionId: SessionId, sequence: number): ReadonlySet<string> => {
    const runs = new Set<string>();
    for (const steer of sessions.get(sessionId) ?? []) {
      if (steer.through === undefined || sequence < steer.through) runs.add(steer.target);
    }
    return runs;
  };

  const forget = (sessionId: SessionId) => {
    sessions.delete(sessionId);
  };

  return { send, held, forget };
};
