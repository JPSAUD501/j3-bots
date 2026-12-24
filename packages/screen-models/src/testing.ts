// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import type { ScreenEars, ScreenModel, ScreenModelFailed, ScreenTurn } from "./model.ts";

/** What a scripted model does with one turn: writes `pieces`, then ends, fails, or stays silent. */
export interface ScriptedReply {
  readonly pieces: ReadonlyArray<string>;
  /** `hangs` until the turn is interrupted; without it, the reply is whole. */
  readonly end?: ScreenModelFailed | "hangs";
}

/** What was asked of a scripted model, in order, over every conversation of it. */
export interface ScriptedScreenModel {
  readonly model: ScreenModel;
  /** The instructions of each conversation opened. */
  readonly opened: ReadonlyArray<string>;
  /** Every turn it was given. */
  readonly turns: ReadonlyArray<ScreenTurn>;
  /** How many turns were interrupted before they ended. */
  readonly interrupted: () => number;
  /** How many conversations are open. */
  readonly open: () => number;
  /** How many times it was readied ahead of one. */
  readonly readied: () => number;
}

/**
 * A model that answers each turn with the next of `replies`, in memory. A
 * turn past the last of them dies: the test did not expect it.
 */
export const scriptedScreenModel = (input: {
  readonly hears: boolean;
  /** Its account's live ears; without them, it has none. */
  readonly ears?: ScreenEars;
  readonly replies: ReadonlyArray<ScriptedReply>;
  /** What answers a turn of a conversation with these instructions, for one that takes no reply of the script's; null for any other. */
  readonly beside?: (instructions: string) => ((turn: ScreenTurn) => string) | null;
  /** Why no conversation opens; without it, each does. */
  readonly refuses?: ScreenModelFailed;
}): ScriptedScreenModel => {
  const opened: Array<string> = [];
  const turns: Array<ScreenTurn> = [];
  let interrupted = 0;
  let open = 0;
  let readied = 0;
  return {
    opened,
    turns,
    interrupted: () => interrupted,
    open: () => open,
    readied: () => readied,
    model: {
      hears: input.hears,
      ears: input.ears ?? null,
      ready: Effect.sync(() => void readied++),
      open: Effect.fn("ScriptedScreenModel.open")(function* (instructions: string) {
        if (input.refuses !== undefined) return yield* input.refuses;
        const answers = input.beside?.(instructions) ?? null;
        if (answers !== null) {
          return { turn: (turn: ScreenTurn) => Stream.sync(() => answers(turn)) };
        }
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            opened.push(instructions);
            open++;
          }),
          () => Effect.sync(() => void open--),
        );
        return {
          turn: (turn: ScreenTurn) =>
            Stream.suspend(() => {
              const reply = input.replies[turns.length];
              turns.push(turn);
              if (reply === undefined) return Stream.die(new Error("No reply is left"));
              const pieces = Stream.fromIterable(reply.pieces);
              const rest =
                reply.end === undefined
                  ? Stream.empty
                  : reply.end === "hangs"
                    ? Stream.never
                    : Stream.fail(reply.end);
              return Stream.concat(pieces, rest).pipe(
                Stream.onExit((exit) =>
                  Effect.sync(() => {
                    if (Exit.hasInterrupts(exit)) interrupted++;
                  }),
                ),
              );
            }),
        };
      }),
    },
  };
};
