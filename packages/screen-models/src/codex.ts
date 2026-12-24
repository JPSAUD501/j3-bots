// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { type AppServer, codexFailed, openThread } from "./appServer.ts";
import type { CodexModels } from "./choice.ts";
import type { CodexServers } from "./codexServers.ts";
import { codexEars } from "./ears.ts";
import {
  type HarnessLaunch,
  type ScreenEars,
  type ScreenModel,
  type ScreenModelFailed,
  type ScreenSession,
} from "./model.ts";
import { makeTurns } from "./turns.ts";

/**
 * Codex as a model for the screen: a thread for the conversation, on the app
 * server its account's conversations share, which keeps it in memory alone.
 * Pictures and speech go to it inline, so neither is ever a file.
 *
 * It has no tool: the process is given a model catalog without any
 * (`catalog.ts`), beside everything a setting turns off (`openThread`).
 * **Verified** on 0.178.0, against an endpoint that kept what it was sent:
 * with J3 Bots' own instructions for bots, its tool server, another one and a
 * skill in the home, a request carries no tool, none of those, and only the
 * instructions given here; the endpoint and key of the home still apply. An
 * `AGENTS.md` the operator put in the home is read even so, as for their
 * bots: Codex has no switch for it.
 */

/** What Codex tells of a turn as it goes. */
const Told = Schema.Union([
  Schema.Struct({
    method: Schema.Literal("item/agentMessage/delta"),
    params: Schema.Struct({ itemId: Schema.String, delta: Schema.String }),
  }),
  Schema.Struct({
    method: Schema.Literal("error"),
    params: Schema.Struct({ willRetry: Schema.Boolean }),
  }),
  Schema.Struct({ method: Schema.Literal("turn/started") }),
  Schema.Struct({
    method: Schema.Literal("turn/completed"),
    params: Schema.Struct({
      turn: Schema.Struct({
        status: Schema.String,
        error: Schema.NullOr(Schema.Struct({ codexErrorInfo: Schema.Unknown })),
      }),
    }),
  }),
]);
const decodeTold = Schema.decodeUnknownOption(Told);

const decodeTurn = Schema.decodeUnknownOption(
  Schema.Struct({ turn: Schema.Struct({ id: Schema.String }) }),
);

/** Codex's names for a turn that failed (`CodexErrorInfo`), as the person is told. **Read** in 0.178.0. */
const REASONS: Readonly<Partial<Record<string, ScreenModelFailed["reason"]>>> = {
  usageLimitExceeded: "limit",
  rateLimitExceeded: "limit",
  sessionBudgetExceeded: "limit",
  apiKeySpendLimitExceeded: "limit",
  projectSpendLimitExceeded: "limit",
  organizationSpendLimitExceeded: "limit",
  gatewaySpendLimitExceeded: "limit",
  unauthorized: "signed-out",
  modelNotFound: "model",
};

/** The same, for a failure Codex names only by how the request was answered. */
const STATUS_REASONS: Readonly<Partial<Record<number, ScreenModelFailed["reason"]>>> = {
  401: "signed-out",
  429: "limit",
};
/** An info that says more than its name: its one key, and what is known of the answer. */
const decodeAnswered = Schema.decodeUnknownOption(
  Schema.Record(
    Schema.String,
    Schema.Struct({ httpStatusCode: Schema.optional(Schema.NullOr(Schema.Number)) }),
  ),
);

const failedWith = (info: unknown) => {
  if (typeof info === "string") {
    return codexFailed(REASONS[info] ?? "unavailable", `Codex ended the turn: ${info}`);
  }
  const [name, status] = Option.match(decodeAnswered(info), {
    onNone: () => ["no reason given", null] as const,
    onSome: (named) => {
      const [first] = Object.entries(named);
      return [first?.[0] ?? "no reason given", first?.[1].httpStatusCode ?? null] as const;
    },
  });
  return codexFailed(
    (status === null ? undefined : STATUS_REASONS[status]) ?? "unavailable",
    `Codex ended the turn: ${name}${status === null ? "" : ` (${status})`}`,
  );
};

const inline = (mediaType: string, bytes: Uint8Array) =>
  `data:${mediaType};base64,${Base64.encode(bytes)}`;

const open = Effect.fn("CodexScreen.open")(function* (
  server: AppServer,
  models: CodexModels,
  instructions: string,
): Effect.fn.Return<ScreenSession, ScreenModelFailed, Scope.Scope> {
  /** The running turn's id, once Codex gave it one; and whether it is to stop. */
  let turnId: string | null = null;
  let stopping = false;
  /** The message its last piece was of: Codex may write more than one in a turn. */
  let item: string | null = null;
  /** Codex refuses one before the turn is under way, so it is sent again then. */
  const interrupt = () => {
    if (!stopping || turnId === null) return;
    thread.ask("turn/interrupt", { turnId });
  };

  const turns = makeTurns({
    start: ({ text, picture, speech }) => {
      turnId = null;
      stopping = false;
      item = null;
      thread.ask(
        "turn/start",
        {
          model: speech === null ? models.seeing : (models.hearing ?? models.seeing),
          effort: "low",
          summary: "none",
          input: [
            ...(speech === null ? [] : [{ type: "audio", url: inline("audio/wav", speech) }]),
            ...(text === "" ? [] : [{ type: "text", text, text_elements: [] }]),
            ...(picture === null
              ? []
              : [{ type: "image", url: inline("image/jpeg", picture), detail: "original" }]),
          ],
        },
        (answer) => {
          const turn = Option.flatMap(answer, decodeTurn);
          if (Option.isNone(turn)) {
            turns.end(codexFailed("unavailable", "Codex refused the turn"));
            return;
          }
          turnId = turn.value.turn.id;
          interrupt();
        },
      );
    },
    stop: () => {
      stopping = true;
      interrupt();
    },
  });

  const thread = yield* openThread(server, {
    model: models.seeing,
    instructions,
    onTold: (raw) => {
      const told = Option.getOrNull(decodeTold(raw));
      if (told === null) return;
      switch (told.method) {
        case "item/agentMessage/delta":
          if (item !== null && item !== told.params.itemId) turns.write("\n");
          item = told.params.itemId;
          turns.write(told.params.delta);
          break;
        case "error":
          // Asked again after a reply that broke off: its commands would run twice.
          if (told.params.willRetry && turns.begun()) {
            turns.giveUp(codexFailed("unavailable", "Codex began its reply again"));
          }
          break;
        case "turn/started":
          interrupt();
          break;
        case "turn/completed": {
          stopping = false;
          const { status, error } = told.params.turn;
          const failure = status === "completed" ? null : failedWith(error?.codexErrorInfo);
          // The process keeps the sign-in it started with.
          if (failure?.reason === "signed-out") server.spend();
          turns.end(failure);
        }
      }
    },
    onEnded: () => turns.close(codexFailed("unavailable", "Codex ended by itself")),
  });
  // Before the thread is left: that alone lets a turn run to its end.
  yield* Effect.addFinalizer(() => turns.halt);
  return turns.session;
});

/** Codex on `models`. It hears the person when one of them does. */
export const codexScreenModel = (input: {
  readonly launch: Effect.Effect<HarnessLaunch, ScreenModelFailed>;
  readonly models: CodexModels;
  readonly servers: CodexServers;
}): ScreenModel & { readonly ears: ScreenEars } => {
  const { models } = input;
  const wanted = [...new Set([models.seeing, models.hearing ?? models.seeing])];
  const server = Effect.flatMap(input.launch, (launch) => input.servers.of(launch, wanted));
  const openWith = (instructions: string) =>
    Effect.flatMap(server, (on) => open(on, models, instructions));
  return {
    hears: models.hearing !== null,
    ears: codexEars({ server, model: models.seeing }),
    // With a thread, as a process's first takes about as long as its start: the next has both
    // behind it. It is told nothing, and left at once.
    ready: openWith("").pipe(Effect.scoped, Effect.ignore),
    open: openWith,
  };
};
