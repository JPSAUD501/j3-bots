// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { startChild } from "./child.ts";
import { takenArguments } from "./launchArguments.ts";
import { type HarnessLaunch, ScreenModelFailed } from "./model.ts";

/**
 * Codex's app server, over JSON-RPC, as the screen's drivers run it: signed in
 * as its home is, and led by nothing else of it. One process holds many
 * threads, each a conversation or a call of its own. What one is started with
 * ({@link openThread}) turns off every tool, skill and server the home or the
 * operator's arguments would give it.
 */

/** How long the process gets to be ready, a first start in a new home among it, and then to start a thread. */
const OPEN_BUDGET = "60 seconds";

/** What Codex tells of its threads that no driver reads: all of it would send pictures, sound or words back. */
const UNTOLD = [
  "item/started",
  "item/completed",
  "thread/realtime/itemAdded",
  "thread/realtime/outputAudio/delta",
  "thread/realtime/transcript/delta",
  "thread/realtime/transcript/done",
];

/**
 * What gives a thread tools, or starts something beside it: the ones off
 * unless asked for too, since the home or the operator's arguments may.
 * **Read** in 0.178.0, `core/src/tools/spec_plan.rs` and `features/src/lib.rs`.
 */
const FEATURES_OFF = [
  "agent_message_board",
  "apps",
  "artifact",
  "code_mode",
  "code_mode_host",
  "code_mode_only",
  "config_tools",
  "context_management",
  "current_time_reminder",
  "deferred_executor",
  "goals",
  "hooks",
  "image_generation",
  "js_repl",
  "memories",
  "multi_agent",
  "multi_env_copy_file",
  "plugins",
  "request_permissions_tool",
  "send_message_to_user_async",
  "shell_snapshot",
  "shell_tool",
  "skill_search",
  "sleep_tool",
  "standalone_web_search",
  "token_budget",
  "tool_suggest",
  "view_image",
  "workspace_dependencies",
];

/**
 * The operator's launch arguments a conversation on the screen does not take:
 * what turns a feature on over any setting, and what serves someone else or
 * another way. A setting of theirs (`-c`) stays, under {@link OVERRIDES}.
 */
const NOT_THEIRS: ReadonlySet<string> = new Set([
  "--cloud-skills-snapshot",
  "--code-mode-host",
  "--enable",
  "--listen",
  "--print-startup-config",
  "--startup-oauth",
  "--startup-sign-out",
  "--strict-config",
]);

/**
 * Settings over the ones of its home and of the operator's arguments, for
 * the one thread. They go with it rather than on the command line, where
 * Codex refuses to start for a name it does not know, such as a feature
 * another version of it lacks.
 */
const OVERRIDES = {
  model_reasoning_effort: "low",
  web_search: "disabled",
  "tools.update_plan.enabled": false,
  "tools.experimental_request_user_input.enabled": false,
  "skills.bundled.enabled": false,
  "skills.include_instructions": false,
  include_apps_instructions: false,
  include_collaboration_mode_instructions: false,
  include_environment_context: false,
  include_permissions_instructions: false,
  project_doc_max_bytes: 0,
  ...Object.fromEntries(FEATURES_OFF.map((feature) => [`features.${feature}`, false])),
};

export const codexFailed = (reason: ScreenModelFailed["reason"], detail: string) =>
  new ScreenModelFailed({ reason, detail });

const notInTime = Effect.fail(codexFailed("unavailable", "Codex was not ready in time"));

const Rpc = Schema.Union([
  Schema.Struct({ id: Schema.Number, result: Schema.Unknown }),
  Schema.Struct({ id: Schema.Number, error: Schema.Struct({ code: Schema.Number }) }),
  /** A request of Codex's own, which is refused: there is nothing here it may ask for. */
  Schema.Struct({
    id: Schema.Union([Schema.Number, Schema.String]),
    method: Schema.String,
  }),
]);
const decodeRpc = Schema.decodeUnknownOption(Rpc);

const decodeAccount = Schema.decodeUnknownOption(
  Schema.Struct({ account: Schema.Unknown, requiresOpenaiAuth: Schema.Boolean }),
);

/** What is read of the settings of the home and of the operator's arguments. */
const Config = Schema.Struct({
  mcp_servers: Schema.optional(
    Schema.NullOr(
      Schema.Record(
        Schema.String,
        Schema.Struct({
          command: Schema.optional(Schema.String),
          url: Schema.optional(Schema.String),
        }),
      ),
    ),
  ),
  /** The service the account is reached through; Codex's own when there is none. */
  model_provider: Schema.optional(Schema.NullOr(Schema.String)),
  model_providers: Schema.optional(
    Schema.NullOr(
      Schema.Record(
        Schema.String,
        Schema.Struct({ base_url: Schema.optional(Schema.NullOr(Schema.String)) }),
      ),
    ),
  ),
  openai_base_url: Schema.optional(Schema.NullOr(Schema.String)),
});
export type CodexConfig = typeof Config.Type;
const decodeConfig = Schema.decodeUnknownOption(Schema.Struct({ config: Config }));

const decodeThread = Schema.decodeUnknownOption(
  Schema.Struct({ thread: Schema.Struct({ id: Schema.String }) }),
);

/** What Codex tells of one thread names it. */
const decodeAddressed = Schema.decodeUnknownOption(
  Schema.Struct({ params: Schema.Struct({ threadId: Schema.String }) }),
);

/** Who hears of a thread. */
export interface ThreadListener {
  /** Whatever Codex tells of it. */
  readonly onTold: (notification: unknown) => void;
  /** The process is gone, and the thread with it. */
  readonly onEnded: () => void;
}

/** Asks for something, whose answer comes later: none when it was refused. */
type Ask = (
  method: string,
  params: Readonly<Record<string, unknown>>,
  onAnswer?: (answer: Option.Option<unknown>) => void,
) => void;
/** Asks for something, and waits for the answer as `decode` reads it. */
type Request = <A>(
  method: string,
  params: Readonly<Record<string, unknown>>,
  decode: (answer: unknown) => Option.Option<A>,
) => Effect.Effect<A, ScreenModelFailed>;

export interface AppServer {
  readonly ask: Ask;
  readonly request: Request;
  /** The empty folder its threads run in. */
  readonly cwd: string;
  /** Who hears of each thread, by its id. */
  readonly threads: Map<string, ThreadListener>;
  /** Says that the process is of no more use: what opens next gets another, and it ends once all on it has left. */
  readonly spend: () => void;
}

/** Asks with an answer to wait for, over `ask`. */
const requestOver =
  (ask: Ask): Request =>
  (method, params, decode) =>
    Effect.callback((resume) => {
      ask(method, params, (answer) =>
        resume(
          Effect.mapError(Effect.fromOption(Option.flatMap(answer, decode)), () =>
            codexFailed("unavailable", `Codex did not answer ${method}`),
          ),
        ),
      );
    });

/** Starts Codex's app server; it ends when the scope closes. */
export const startAppServer = Effect.fn("CodexAppServer.start")(
  function* (input: {
    readonly launch: HarnessLaunch;
    /** The driver's own, after the operator's. */
    readonly args: ReadonlyArray<string>;
    /** An empty folder. */
    readonly cwd: string;
    /** It ended, or is of no more use (`AppServer.spend`): before anything on it is told. */
    readonly onSpent: () => void;
  }): Effect.fn.Return<AppServer, ScreenModelFailed, Scope.Scope> {
    /** What waits for an answer, by the number it was asked with. */
    const asked = new Map<number, (answer: Option.Option<unknown>) => void>();
    const threads: AppServer["threads"] = new Map();
    let requests = 0;
    let isOver = false;
    const child = yield* startChild({
      launch: input.launch,
      args: [
        "app-server",
        ...takenArguments(input.launch.launchArguments, NOT_THEIRS),
        ...input.args,
      ],
      environment: {},
      cwd: input.cwd,
      onMessage: (raw) => {
        const message = Option.getOrNull(decodeRpc(raw));
        if (message === null) {
          const told = Option.getOrNull(decodeAddressed(raw));
          if (told !== null) threads.get(told.params.threadId)?.onTold(raw);
          return;
        }
        if ("method" in message) {
          child.send({ id: message.id, error: { code: -32601, message: "Not offered" } });
          return;
        }
        const onAnswer = asked.get(message.id);
        asked.delete(message.id);
        onAnswer?.("result" in message ? Option.some(message.result) : Option.none());
      },
      onEnded: () => {
        if (isOver) return;
        isOver = true;
        input.onSpent();
        for (const { onEnded } of threads.values()) onEnded();
        threads.clear();
        for (const onAnswer of asked.values()) onAnswer(Option.none());
        asked.clear();
      },
    });

    const ask: Ask = (method, params, onAnswer = () => undefined) => {
      if (isOver) {
        onAnswer(Option.none());
        return;
      }
      requests++;
      asked.set(requests, onAnswer);
      child.send({ id: requests, method, params });
    };
    const request = requestOver(ask);

    yield* request(
      "initialize",
      {
        clientInfo: { name: "j3-bots", title: null, version: "0" },
        capabilities: {
          experimentalApi: true,
          requestAttestation: false,
          optOutNotificationMethods: UNTOLD,
        },
      },
      Option.some,
    );
    child.send({ method: "initialized" });
    const { account, requiresOpenaiAuth } = yield* request(
      "account/read",
      { refreshToken: false },
      decodeAccount,
    );
    if (requiresOpenaiAuth && account === null) {
      return yield* codexFailed("signed-out", "Codex is not signed in");
    }
    return {
      ask,
      request,
      cwd: input.cwd,
      threads,
      spend: input.onSpent,
    };
  },
  Effect.timeoutOrElse({ duration: OPEN_BUDGET, orElse: () => notInTime }),
);

/** One thread of an app server. What is asked of it goes with its id. */
export interface CodexThread {
  readonly ask: Ask;
  readonly request: Request;
}

/**
 * Starts a thread kept in memory alone, with nothing of the home's in it but
 * its account. It is left when the scope closes, which has Codex unload it
 * within a minute (**Verified** on 0.178.0).
 *
 * Its tool servers are off. What each one runs or reaches goes back with its
 * switch: the table given to the thread stands in place of the arguments'
 * own, where a server without it is no server to Codex. It is a table and not
 * a path to each switch, which a dot in a name would lead elsewhere. They are
 * read for each thread, as Codex reads the home again for each (**Verified**
 * on 0.178.0): one added since the process started would run in it.
 */
export const openThread = Effect.fn("CodexAppServer.openThread")(function* (
  server: AppServer,
  input: ThreadListener & {
    readonly model: string;
    readonly instructions: string;
    /** Settings of its own, from those of the home, or why there can be no thread with them. */
    readonly settings?: (
      config: CodexConfig,
    ) => Effect.Effect<Readonly<Record<string, unknown>>, ScreenModelFailed>;
  },
): Effect.fn.Return<CodexThread, ScreenModelFailed, Scope.Scope> {
  let id: string | null = null;
  let isLeft = false;
  const ask: Ask = (method, params, onAnswer) =>
    server.ask(method, { ...params, threadId: id }, onAnswer);
  const unload = () => {
    if (id === null) return;
    server.threads.delete(id);
    ask("thread/unsubscribe", {});
  };
  // Before it is asked for: one given up on is left as it starts.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      isLeft = true;
      unload();
    }),
  );
  const start = Effect.gen(function* () {
    const { config } = yield* server.request("config/read", { includeLayers: false }, decodeConfig);
    const settings = input.settings === undefined ? {} : yield* input.settings(config);
    const params = {
      cwd: server.cwd,
      ephemeral: true,
      environments: [],
      model: input.model,
      approvalPolicy: "never",
      sandbox: "read-only",
      serviceTier: "priority",
      // Its base instructions would be sent again with every change of model.
      baseInstructions: "",
      developerInstructions: input.instructions,
      config: {
        ...OVERRIDES,
        ...settings,
        mcp_servers: Object.fromEntries(
          Object.entries(config.mcp_servers ?? {}).map(([name, its]) => [
            name,
            { ...its, enabled: false },
          ]),
        ),
      },
    };
    // Kept as the answer is read: who asked may have given up on it meanwhile.
    yield* server.request("thread/start", params, (answer) =>
      Option.map(decodeThread(answer), ({ thread }) => {
        ({ id } = thread);
        if (isLeft) unload();
        else server.threads.set(id, input);
      }),
    );
  });
  yield* start.pipe(
    Effect.timeoutOrElse({
      duration: OPEN_BUDGET,
      // It would start no other either, but may still answer the ones it has.
      orElse: () => Effect.andThen(Effect.sync(server.spend), notInTime),
    }),
  );
  return { ask, request: requestOver(ask) };
});
