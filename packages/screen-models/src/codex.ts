// SPDX-License-Identifier: AGPL-3.0-or-later
import { codexFailed, plainThread, readyInTime, startAppServer } from "./appServer.ts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { startChild, sessionFolder } from "./child.ts";
import type { CodexModels } from "./choice.ts";
import {
  type HarnessLaunch,
  type ScreenModel,
  ScreenModelFailed,
  type ScreenSession,
} from "./model.ts";
import { codexEars } from "./ears.ts";
import { makeTurns } from "./turns.ts";

/**
 * Codex as a model for the screen: one app server for the conversation, over
 * JSON-RPC, with one thread it keeps in memory alone. Pictures and speech go
 * to it inline, so neither is ever a file.
 *
 * Codex has no switch for "no tools": its models are said, by the model
 * catalog, to write programs that call them, and some tools follow from that
 * alone. So the process is given the catalog Codex itself ships, with these
 * models' tools taken out ({@link toolless}), beside everything a
 * setting turns off (`plainThread`). **Verified** on 0.178.0, against an
 * endpoint that kept what it was sent: with J3 Bots' own instructions for
 * bots, its tool server, another one and a skill in the home, a request
 * carries no tool, none of those, and only the instructions given here; the
 * endpoint and key of the home still apply. An `AGENTS.md` the operator put in the home
 * is read even so, as for their bots: Codex has no switch for it.
 */

/** How long Codex gets to print its model catalog. */
const CATALOG_BUDGET = "20 seconds";

/** Codex's model catalog: the settings of each model, of which only these are read here. */
const Catalog = Schema.Struct({
  models: Schema.Array(
    Schema.StructWithRest(Schema.Struct({ slug: Schema.String }), [
      Schema.Record(Schema.String, Schema.Unknown),
    ]),
  ),
});
const decodeCatalog = Schema.decodeUnknownOption(Catalog);

/** The entry of a model that is offered no tool, whatever its own says of them. */
const toolless = (model: (typeof Catalog.Type)["models"][number]) => ({
  ...model,
  tool_mode: "direct",
  multi_agent_version: "disabled",
  experimental_supported_tools: [],
  apply_patch_tool_type: null,
  shell_type: "disabled",
  supports_search_tool: false,
});

/**
 * What `codex debug models` prints: one line, from the catalog it ships or the
 * account's own. Null when none came in time.
 */
const printedCatalog = Effect.fn("CodexScreen.printedCatalog")(function* (
  launch: HarnessLaunch,
  cwd: string,
  args: ReadonlyArray<string>,
) {
  const printed = yield* Deferred.make<unknown>();
  yield* startChild({
    launch,
    args: ["debug", "models", ...args],
    environment: {},
    cwd,
    onMessage: (message) => void Deferred.doneUnsafe(printed, Effect.succeed(message)),
    onEnded: () => void Deferred.doneUnsafe(printed, Effect.succeed(null)),
  });
  const catalog = yield* Deferred.await(printed).pipe(Effect.timeoutOption(CATALOG_BUDGET));
  return Option.getOrNull(Option.flatMap(catalog, decodeCatalog));
}, Effect.scoped);

/** The catalog of `wanted` alone, without tools: from what Codex ships, else as the account has it. */
const toollessCatalog = Effect.fn("CodexScreen.toollessCatalog")(function* (
  launch: HarnessLaunch,
  cwd: string,
  wanted: ReadonlyArray<string>,
) {
  let read = false;
  for (const args of [["--bundled"], []]) {
    const catalog = yield* printedCatalog(launch, cwd, args);
    read = catalog !== null;
    const models = (catalog?.models ?? []).filter(({ slug }) => wanted.includes(slug));
    if (wanted.every((id) => models.some(({ slug }) => slug === id))) {
      return { models: models.map(toolless) };
    }
  }
  // The account's own, read last, is the one that says what it offers.
  return read
    ? yield* codexFailed("model", "Codex does not know the model it offers")
    : yield* codexFailed("unavailable", "Codex did not say what models it has");
});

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
  launch: HarnessLaunch,
  models: CodexModels,
  folder: string,
  instructions: string,
): Effect.fn.Return<ScreenSession, ScreenModelFailed, Scope.Scope> {
  const own = yield* sessionFolder(folder);
  const wanted = [...new Set([models.seeing, models.hearing ?? models.seeing])];
  const catalog = yield* own.writeJson(
    "models.json",
    yield* toollessCatalog(launch, own.empty, wanted),
  );

  /** The running turn's id, once Codex gave it one; and whether it is to stop. */
  let turnId: string | null = null;
  let stopping = false;
  /** The message its last piece was of: Codex may write more than one in a turn. */
  let item: string | null = null;
  /** Codex refuses one before the turn is under way, so it is sent again then. */
  const interrupt = () => {
    if (!stopping || turnId === null) return;
    server.ask("turn/interrupt", { threadId: thread, turnId }, () => undefined);
  };

  const turns = makeTurns({
    start: ({ text, picture, speech }) => {
      turnId = null;
      stopping = false;
      item = null;
      server.ask(
        "turn/start",
        {
          threadId: thread,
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

  const server = yield* startAppServer({
    launch,
    // Without quotes, which a Windows batch file would lose: what is no TOML is read as text.
    args: ["-c", `model_catalog_json=${catalog}`],
    cwd: own.empty,
    // Each would send the picture and the speech back.
    untold: ["item/started", "item/completed"],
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
          turns.end(status === "completed" ? null : failedWith(error?.codexErrorInfo));
        }
      }
    },
    onEnded: () => turns.close(codexFailed("unavailable", "Codex ended by itself")),
  });
  const thread = yield* readyInTime(
    plainThread(server, { cwd: own.empty, model: models.seeing, instructions }),
  );
  return turns.session;
});

/** Codex on `models`. It hears the person when one of them does. */
export const codexScreenModel = (input: {
  readonly launch: Effect.Effect<HarnessLaunch, ScreenModelFailed>;
  readonly models: CodexModels;
  readonly folder: string;
}): ScreenModel => ({
  hears: input.models.hearing !== null,
  ears: codexEars({ launch: input.launch, model: input.models.seeing, folder: input.folder }),
  open: (instructions) =>
    Effect.flatMap(input.launch, (launch) =>
      open(launch, input.models, input.folder, instructions),
    ),
});
