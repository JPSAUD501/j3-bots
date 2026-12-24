// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { sessionFolder, startChild } from "./child.ts";
import { takenArguments } from "./launchArguments.ts";
import {
  type HarnessLaunch,
  type ScreenModel,
  ScreenModelFailed,
  type ScreenSession,
} from "./model.ts";
import { makeTurns } from "./turns.ts";

/**
 * Claude Code as a model for the screen: one process for the conversation,
 * over its stream-JSON protocol, that keeps its own history and nothing of it
 * on disk. **Verified** on 2.1.337, against an endpoint that kept what it was
 * sent: with a home set up as J3 Bots sets one up for bots, and hooks, skills,
 * agents, a `CLAUDE.md`, a tool server, an output style and a language of the
 * operator's in it, the request offers no tool and carries of all that
 * nothing, while the home's endpoint and key helper still apply. Claude Code
 * itself adds where it runs and the date.
 */

/** How long the process gets to say it is ready. */
const OPEN_BUDGET = "60 seconds";

/**
 * The operator's launch arguments a conversation on the screen does not
 * take: what would give the model tools, words or a conversation of its own,
 * or speak another protocol. Everything else of theirs stays.
 */
const NOT_THEIRS: ReadonlySet<string> = new Set([
  "--add-dir",
  "--advisor",
  "--agent",
  "--agents",
  "--allowed-tools",
  "--allowedTools",
  "--append-system-prompt",
  "--append-system-prompt-file",
  "--background",
  "--bare",
  "--bg",
  "--brief",
  "--chrome",
  "--cloud",
  "--continue",
  "-c",
  "--desktop",
  "--disallowed-tools",
  "--disallowedTools",
  "--effort",
  "--fallback-model",
  "--file",
  "--fork-session",
  "--from-pr",
  "--ide",
  "--input-format",
  "--json-schema",
  "--mcp-config",
  "--model",
  "--output-format",
  "--plugin-dir",
  "--plugin-url",
  "--remote-control",
  "--replay-user-messages",
  "--restricted",
  "--resume",
  "-r",
  "--safe-mode",
  "--session-id",
  "--setting-sources",
  "--settings",
  "--system-prompt",
  "--system-prompt-file",
  "--teleport",
  "--tmux",
  "--tools",
  "--worktree",
  "-w",
]);

/**
 * Settings over the ones of its home, which must be read: a provider
 * connection is in them. What the home has for bots or for the operator's own
 * use of it is turned off here, and what no setting turns off, by
 * {@link ENVIRONMENT}.
 */
const SETTINGS = {
  disableAllHooks: true,
  disableAllPlugins: true,
  disableBundledSkills: true,
  autoMemoryEnabled: false,
  outputStyle: "default",
  language: "",
};

const ENVIRONMENT = {
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1",
  // A person watches: a model that does not answer is told of soon, not after ten tries.
  CLAUDE_CODE_MAX_RETRIES: "2",
  // Its other way to ask writes no pieces, and would write a reply again from its start.
  CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1",
};

const Delta = Schema.Struct({
  type: Schema.Literal("content_block_delta"),
  delta: Schema.Struct({ type: Schema.Literal("text_delta"), text: Schema.String }),
});
const Message = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("control_response"),
    response: Schema.Struct({ subtype: Schema.String, request_id: Schema.String }),
  }),
  Schema.Struct({ type: Schema.Literal("stream_event"), event: Schema.Unknown }),
  /** It takes a turn up, with these tools. */
  Schema.Struct({
    type: Schema.Literal("system"),
    subtype: Schema.Literal("init"),
    tools: Schema.Array(Schema.String),
  }),
  /** It asks the model. */
  Schema.Struct({ type: Schema.Literal("system"), subtype: Schema.Literal("status") }),
  /** A whole message; with `error` it is Claude Code's own, that the request failed. */
  Schema.Struct({ type: Schema.Literal("assistant"), error: Schema.String }),
  Schema.Struct({ type: Schema.Literal("result"), is_error: Schema.Boolean }),
]);
const decodeMessage = Schema.decodeUnknownOption(Message);
const isDelta = Schema.is(Delta);
const isMessageStart = Schema.is(Schema.Struct({ type: Schema.Literal("message_start") }));
const isTextStart = Schema.is(
  Schema.Struct({
    type: Schema.Literal("content_block_start"),
    content_block: Schema.Struct({ type: Schema.Literal("text") }),
  }),
);

/** Claude Code's names for a request that failed, as the person is told. **Read** in 2.1.337. */
const REASONS: Readonly<Partial<Record<string, ScreenModelFailed["reason"]>>> = {
  rate_limit: "limit",
  billing_error: "limit",
  authentication_failed: "signed-out",
  oauth_org_not_allowed: "signed-out",
  verification_required: "signed-out",
  cloud_credential_error: "signed-out",
  model_not_found: "model",
};

const failedWith = (error: string | null) =>
  new ScreenModelFailed({
    reason: (error === null ? undefined : REASONS[error]) ?? "unavailable",
    detail: `Claude Code ended the turn: ${error ?? "no reason given"}`,
  });

const INITIALIZE = "initialize";

const open = Effect.fn("ClaudeScreen.open")(function* (
  launch: HarnessLaunch,
  model: string,
  folder: string,
  instructions: string,
): Effect.fn.Return<ScreenSession, ScreenModelFailed, Scope.Scope> {
  const own = yield* sessionFolder(folder);
  // In files: an argument with quotes and lines in it does not reach a Windows batch file whole.
  const settings = yield* own.writeJson("settings.json", SETTINGS);
  const system = yield* own.write("instructions.md", instructions);
  const ready = yield* Deferred.make<void, ScreenModelFailed>();
  /** Why the turn failed, which Claude Code says before it ends the turn. */
  let error: string | null = null;
  /** The running turn is to stop, and has not yet. */
  let stopping = false;
  let interrupts = 0;
  const interrupt = () => {
    interrupts++;
    child.send({
      type: "control_request",
      request_id: `interrupt-${interrupts}`,
      request: { subtype: "interrupt" },
    });
  };

  const turns = makeTurns({
    start: ({ text, picture }) => {
      error = null;
      stopping = false;
      child.send({
        type: "user",
        parent_tool_use_id: null,
        message: {
          role: "user",
          content: [
            { type: "text", text },
            ...(picture === null
              ? []
              : [
                  {
                    type: "image",
                    source: {
                      type: "base64",
                      media_type: "image/jpeg",
                      data: Base64.encode(picture),
                    },
                  },
                ]),
          ],
        },
      });
    },
    stop: () => {
      stopping = true;
      interrupt();
    },
  });

  const onEvent = (event: unknown) => {
    if (isDelta(event)) turns.write(event.delta.text);
    else if (isTextStart(event) && turns.begun()) turns.write("\n");
    else if (isMessageStart(event) && turns.begun()) {
      // Asked again after a reply that broke off: its commands would run twice.
      turns.giveUp(
        new ScreenModelFailed({
          reason: "unavailable",
          detail: "Claude Code began its reply again",
        }),
      );
    }
  };
  const child = yield* startChild({
    launch,
    args: [
      ...takenArguments(launch.launchArguments, NOT_THEIRS),
      "--print",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--no-session-persistence",
      "--model",
      model,
      "--effort",
      "low",
      "--setting-sources",
      "user",
      "--settings",
      settings,
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-chrome",
      "--system-prompt-file",
      system,
      "--tools",
      "",
    ],
    environment: ENVIRONMENT,
    cwd: own.empty,
    onMessage: (raw) => {
      const message = Option.getOrNull(decodeMessage(raw));
      if (message === null) return;
      switch (message.type) {
        case "stream_event":
          onEvent(message.event);
          break;
        case "system":
          if (message.subtype === "init" && message.tools.length > 0) {
            turns.close(
              new ScreenModelFailed({
                reason: "unavailable",
                detail: "Claude Code offered the model tools",
              }),
            );
            break;
          }
          // An interrupt that comes before Claude Code took the turn up stops nothing. Neither
          // does one after the turn ended, so it may be sent once too often.
          if (stopping) interrupt();
          break;
        case "assistant":
          error = message.error;
          break;
        case "result":
          stopping = false;
          turns.end(message.is_error ? failedWith(error) : null);
          break;
        case "control_response":
          if (message.response.request_id !== INITIALIZE) break;
          Deferred.doneUnsafe(
            ready,
            message.response.subtype === "success"
              ? Effect.void
              : Effect.fail(
                  new ScreenModelFailed({
                    reason: "unavailable",
                    detail: "Claude Code refused to start a conversation",
                  }),
                ),
          );
      }
    },
    onEnded: () => {
      const ended = new ScreenModelFailed({
        reason: "unavailable",
        detail: "Claude Code ended by itself",
      });
      Deferred.doneUnsafe(ready, Effect.fail(ended));
      turns.close(ended);
    },
  });
  child.send({
    type: "control_request",
    request_id: INITIALIZE,
    request: { subtype: "initialize" },
  });
  yield* Deferred.await(ready).pipe(
    Effect.timeoutOrElse({
      duration: OPEN_BUDGET,
      orElse: () =>
        Effect.fail(
          new ScreenModelFailed({
            reason: "unavailable",
            detail: "Claude Code was not ready in time",
          }),
        ),
    }),
  );
  return turns.session;
});

/** Claude Code on `model`. It reads what the person types, and never hears them. */
export const claudeScreenModel = (input: {
  readonly launch: Effect.Effect<HarnessLaunch, ScreenModelFailed>;
  readonly model: string;
  readonly folder: string;
}): ScreenModel => {
  const openWith = (instructions: string) =>
    Effect.flatMap(input.launch, (launch) => open(launch, input.model, input.folder, instructions));
  return {
    hears: false,
    ears: null,
    // Each conversation has a process of its own, led by what it is started with, so none is kept.
    // One that comes and goes leaves its program in the system's memory, which a small computer
    // takes seconds to read from its disk. It is told nothing.
    ready: openWith("").pipe(Effect.scoped, Effect.ignore),
    open: openWith,
  };
};
