// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenRequestFailure } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

// The models a bot on the person's screen runs on (decision 0192), behind
// one interface. A driver runs a harness the person is signed in to, of
// itself and beside the engine, for one thing: text and pictures in, text
// out. It never gives the model a tool, a file, a shell or a way to resume;
// one that needs any of them belongs in the engine instead.

/** A harness a driver runs, as J3 Bots has it set up for one AI account. */
export interface HarnessLaunch {
  readonly harness: "claude-code" | "codex";
  /** The harness's executable. */
  readonly command: string;
  /** What the operator has it start with, before the driver's own arguments. */
  readonly launchArguments: ReadonlyArray<string>;
  /** The whole environment it runs with: its home, its connection and its variables. */
  readonly environment: ReadonlyMap<string, Redacted.Redacted<string>>;
}

/** What the model is shown and told in one turn. */
export interface ScreenTurn {
  readonly text: string;
  /** The screen, as a JPEG; null when it still is as it was last shown. */
  readonly picture: Uint8Array | null;
  /** What the person said, as a WAV file: only to a session that `hears`. */
  readonly speech: Uint8Array | null;
}

/** Why a turn, or opening a session, failed, as the person is told. */
export class ScreenModelFailed extends Schema.TaggedError<ScreenModelFailed>()(
  "ScreenModelFailed",
  {
    reason: Schema.Literals([
      "limit",
      "signed-out",
      "model",
      "unavailable",
    ] satisfies ReadonlyArray<ScreenRequestFailure>),
    /** For the server's log: never the person's words, a picture or a key. */
    detail: Schema.String,
  },
) {}

/** One conversation with a model, open and warm until its scope closes. */
export interface ScreenSession {
  /**
   * One turn: the model's reply, in pieces as it writes them. One turn runs at
   * a time. Interrupting the stream stops the model, and the next turn may
   * start at once: nothing of the reply cut short reaches it.
   */
  readonly turn: (turn: ScreenTurn) => Stream.Stream<string, ScreenModelFailed>;
}

/** A microphone's call, as the page that has it offers one. */
export interface EarsCall {
  /** The page's end of it (SDP). */
  readonly offer: string;
  /** What the voice at the other end is told to be: ears, and silent. */
  readonly prompt: string;
  /** Words the person may say, spelled as they are to be written. */
  readonly vocabulary: string;
}

/** Hears a person live, and writes down what they say as they say it (decision 0195). */
export interface ScreenEars {
  /** Readies ears for one call, until the scope closes. It spends nothing of the plan until they take it. */
  readonly open: Effect.Effect<ReadyEars, ScreenModelFailed, Scope.Scope>;
}

/** Ears that wait for their call. */
export interface ReadyEars {
  /** Whether they ended by themselves as they waited, and take no call. */
  readonly gone: Effect.Effect<boolean>;
  /**
   * Answers the page's call, which lasts until the scope closes. The words go
   * to the page over the call itself.
   */
  readonly take: (call: EarsCall) => Effect.Effect<
    {
      /** The other end of it (SDP). */
      readonly answer: string;
      /** Fails once the call ended by itself. */
      readonly ended: Effect.Effect<never, ScreenModelFailed>;
    },
    ScreenModelFailed,
    Scope.Scope
  >;
}

/** A way to run a bot on the screen: a harness, and the models it uses there. */
export interface ScreenModel {
  /** Whether a turn takes a recording of the person's voice. */
  readonly hears: boolean;
  /** Live ears on the same account; null when it has none. */
  readonly ears: ScreenEars | null;
  /**
   * Readies what its conversations and ears would wait for, where they share
   * it, ahead of the first of them. The model is told nothing by it, and what
   * fails is left for them to meet.
   */
  readonly ready: Effect.Effect<void>;
  /**
   * Opens a conversation led by `instructions`, ready for its first turn. It
   * spends nothing of the plan until then.
   */
  readonly open: (
    instructions: string,
  ) => Effect.Effect<ScreenSession, ScreenModelFailed, Scope.Scope>;
}
