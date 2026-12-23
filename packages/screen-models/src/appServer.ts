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
 * as its home is, and led by nothing else of it. What a thread on it is
 * started with ({@link plainThread}) turns off every tool, skill and server
 * the home or the operator's arguments would give it.
 */

/** How long the process gets to be ready, a first start in a new home among it. */
const OPEN_BUDGET = "60 seconds";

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

export interface AppServer {
  /** Asks for something, whose answer comes later: none when it was refused. */
  readonly ask: (
    method: string,
    params: unknown,
    onAnswer: (answer: Option.Option<unknown>) => void,
  ) => void;
  /** Asks for something, and waits for the answer as `decode` reads it. */
  readonly request: <A>(
    method: string,
    params: unknown,
    decode: (answer: unknown) => Option.Option<A>,
  ) => Effect.Effect<A, ScreenModelFailed>;
  readonly config: CodexConfig;
}

/** Fails an opening that takes longer than a person waits for. */
export const readyInTime = Effect.timeoutOrElse({
  duration: OPEN_BUDGET,
  orElse: () => Effect.fail(codexFailed("unavailable", "Codex was not ready in time")),
});

/** Starts Codex's app server for one conversation; it ends when the scope closes. */
export const startAppServer = Effect.fn("CodexAppServer.start")(function* (input: {
  readonly launch: HarnessLaunch;
  /** The driver's own, after the operator's. */
  readonly args: ReadonlyArray<string>;
  /** An empty folder. */
  readonly cwd: string;
  /** What Codex does not tell of, by its method. */
  readonly untold: ReadonlyArray<string>;
  /** Whatever it says that answers nothing and asks for nothing. */
  readonly onTold: (notification: unknown) => void;
  readonly onEnded: () => void;
}): Effect.fn.Return<AppServer, ScreenModelFailed, Scope.Scope> {
  /** What waits for an answer, by the number it was asked with. */
  const asked = new Map<number, (answer: Option.Option<unknown>) => void>();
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
        input.onTold(raw);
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
      isOver = true;
      input.onEnded();
      for (const onAnswer of asked.values()) onAnswer(Option.none());
      asked.clear();
    },
  });

  const ask: AppServer["ask"] = (method, params, onAnswer) => {
    if (isOver) {
      onAnswer(Option.none());
      return;
    }
    requests++;
    asked.set(requests, onAnswer);
    child.send({ id: requests, method, params });
  };
  const request: AppServer["request"] = (method, params, decode) =>
    Effect.callback((resume) => {
      ask(method, params, (answer) =>
        resume(
          Effect.mapError(Effect.fromOption(Option.flatMap(answer, decode)), () =>
            codexFailed("unavailable", `Codex did not answer ${method}`),
          ),
        ),
      );
    });

  yield* request(
    "initialize",
    {
      clientInfo: { name: "j3-bots", title: null, version: "0" },
      capabilities: {
        experimentalApi: true,
        requestAttestation: false,
        optOutNotificationMethods: input.untold,
      },
    },
    Option.some,
  );
  child.send({ method: "initialized" });
  const [{ account, requiresOpenaiAuth }, { config }] = yield* Effect.all(
    [
      request("account/read", { refreshToken: false }, decodeAccount),
      request("config/read", { includeLayers: false }, decodeConfig),
    ],
    { concurrency: "unbounded" },
  );
  if (requiresOpenaiAuth && account === null) {
    return yield* codexFailed("signed-out", "Codex is not signed in");
  }
  return { ask, request, config };
}, readyInTime);

/**
 * Starts a thread kept in memory alone, with nothing of the home's in it but
 * its account, and answers its id.
 *
 * Its tool servers are off. What each one runs or reaches goes back with its
 * switch: the table given to the thread stands in place of the arguments'
 * own, where a server without it is no server to Codex. It is a table and not
 * a path to each switch, which a dot in a name would lead elsewhere.
 */
export const plainThread = (
  server: AppServer,
  input: {
    readonly cwd: string;
    readonly model: string;
    readonly instructions: string;
    readonly config?: Readonly<Record<string, unknown>>;
  },
) =>
  server
    .request(
      "thread/start",
      {
        cwd: input.cwd,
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
          ...input.config,
          mcp_servers: Object.fromEntries(
            Object.entries(server.config.mcp_servers ?? {}).map(([name, its]) => [
              name,
              { ...its, enabled: false },
            ]),
          ),
        },
      },
      decodeThread,
    )
    .pipe(Effect.map(({ thread }) => thread.id));
