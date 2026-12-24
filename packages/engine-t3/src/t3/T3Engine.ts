// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type EffortLevel,
  EngineStatus,
  type IdleCompaction,
  type ModelChoice,
  ModelId,
  PermissionMode,
  type ProviderId,
} from "@j3-bots/contracts";
import {
  AttachmentCreateUploadUrlInput,
  CommandId,
  MessageId,
  type OrchestrationV2DispatchCommandError,
  type ProjectMutationError,
  ORCHESTRATION_PROTOCOL_HEADER,
  ProjectId,
  ProjectSnapshot,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type ChatAttachment,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadStreamItem,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Config from "effect/Config";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { isInlineImage, normalizeAttachmentMetadata } from "../attachments.ts";
import {
  Engine,
  type DispatchInput,
  type ModelSetting,
  type EngineEnd,
  type EngineOptions,
  type ConnectionOutcome,
  type CopiedHarness,
  type ProviderConnection,
  type ProviderInstance,
  type RequestResponse,
  type SecretAnswer,
  type SessionSuggestedReply,
  type ToolBridge,
} from "../Engine.ts";
import {
  AnswerRejected,
  BackgroundWorkRunning,
  DispatchRejected,
  EngineIncompatible,
  EngineIndeterminate,
  EngineUnavailable,
  HarnessNotLaunchable,
  ModelUnavailable,
  OpenRejected,
  PermissionModeRefused,
  RequestClosed,
  RetireRejected,
  SecretAnswerMismatch,
  SessionBusy,
  SessionNotFound,
  StopRejected,
} from "../errors.ts";
import {
  type BackgroundWork,
  type EngineLittleOneHistory,
  isBackgroundWorkPending,
  type LittleOneSource,
  type SessionEvent,
} from "../events.ts";
import {
  EngineAttachmentId,
  EngineInstanceId,
  EngineProjectId,
  EventCursor,
  IdempotencyKey,
  type RequestId,
  SessionId,
  type SyncToken,
  TurnId,
} from "../ids.ts";
import { engineCommand, engineEnvironment } from "./Command.ts";
import { makeEngineRpc } from "./Connection.ts";
import { type InstanceMutation, type SettingsPatch, withoutBrowserAccess } from "./Settings.ts";
import { secretAnswerFor } from "./secretAnswer.ts";
import {
  checkAccess,
  ensureCredential,
  issueCredential,
  renewalDue,
  type Credential,
} from "./Credential.ts";
import { installForThisMachine, installTracked } from "./Install.ts";
import { commandIdFor, messageIdFor, projectIdFor, threadIdFor } from "./Keys.ts";
import { isMissingThread } from "./missingThread.ts";
import { isBackgroundWorkRefusal } from "./backgroundRefusal.ts";
import { ORCHESTRATION_PROTOCOL, pin } from "./Pin.ts";
import type { FileChangeItem } from "./approvalDetail.ts";
import { cursorFor, makeBatches, type BatchPlace } from "./Batches.ts";
import { makeSentSteers } from "./SentSteers.ts";
import { PERMISSION_MODES, RUNTIME_MODES } from "./Policy.ts";
import { recheckWhileTimedOut } from "./Rechecks.ts";
import { makePrivateFiles } from "./PrivateFiles.ts";
import {
  FIRST_CHECK_BUDGET,
  providerProblems,
  checkTimedOut,
  providerStatuses,
  redact,
  type UpdateRequest,
  withoutSecrets,
  providersOfEvent,
  type ReportedProvider,
  reportFacts,
  reportShowsExecutable,
  withFirstCheckBudget,
} from "./Providers.ts";
import { levelBeforeTurn, modelOptions, sameOptions } from "./Effort.ts";
import {
  activeConnection,
  driverOf,
  engineIdleCompaction,
  instanceEntry,
  instanceIdFor,
  provision,
  forgetInstanceSecrets,
  instanceLaunch,
  provisionInstance,
  sameInstance,
  sameRuntime,
  storeConnection,
  TOOL_BRIDGE_VARIABLE,
  linkHomeSkills,
  linkProjectSkills,
  writeBasePrompt,
  storedVariables,
  storeVariables,
  type InstanceSpec,
} from "./Provision.ts";
import {
  baseUrl,
  stateChanges,
  supervise,
  type ProcessState,
  type Supervision,
} from "./Supervisor.ts";
import { upload } from "./upload.ts";
import {
  activeTurn,
  applyChildEvent,
  applyEvent,
  backgroundWorkOf,
  type ChildRecords,
  changesToFetch,
  childRecordsOf,
  copyMirror,
  copyView,
  diff,
  digestToolCalls,
  dispositionOf,
  emptyMirror,
  engineAnswersOf,
  liveProviderSessions,
  findRequest,
  freshNotice,
  historyPrint,
  isEnded,
  isEndedTool,
  isOver,
  isRetired,
  keepFetched,
  knowsDispatch,
  littleOneHistoryOf,
  mirrorOf,
  type Providers,
  nothingToStop,
  queuedRuns,
  replacement,
  reportedWorkOf,
  runnableTurns,
  startedTurn,
  toolsToResolve,
  workInShell,
  type EventBody,
  type Mirror,
  type View,
} from "./Translate.ts";
import { logNotice } from "./notices.ts";
import {
  type ItemRead,
  makeToolReads,
  persistenceOfRead,
  type ToolPersistence,
} from "./toolPersistence.ts";

// The `Engine` service over a real T3 Code server. See `Engine.ts` for the
// contract; this file only says how each method meets it.

/** A command that has had no reply for this long counts as lost. */
const COMMAND_TIMEOUT = Duration.seconds(30);
/**
 * How long a steer whose answer left it open, a reply lost or a send given up
 * on, still holds its run's end (`SentSteers`): longer than the engine takes
 * to answer a command at all.
 */
const STEER_EXPIRY = Duration.times(COMMAND_TIMEOUT, 2);

/**
 * How long the engine may take to answer a request to check a provider
 * again, which it answers once the check ends: up to about 53 seconds for
 * one that ends (`FIRST_CHECK_BUDGET` says why), then up to 25 more while it
 * finishes reading the harness's details, after reading Windows' PATH again
 * (**Read** at `64fe9a6`, `ENRICHMENT_REFRESH_TIMEOUT` and
 * `awaitEnrichmentOnRefresh` in `provider-core/src/server/managedProvider.ts`).
 */
const RECHECK_TIMEOUT = Duration.seconds(120);
/** How long `synchronize` waits for the engine's marker on each stream. */
const SYNC_TIMEOUT = Duration.seconds(30);
/** How long fetching an approval's file change may take; past it the card stays a summary. */
const FETCH_TIMEOUT = Duration.seconds(10);
/**
 * How long a `synchronized` waits on the engine's shell for undecidable tools
 * before it reports them pending. Well inside the server's ten-second deadline
 * for a whole `synchronize`, which also covers the wait for the marker, so the
 * `pending` it falls back to still reaches the server and is applied in time.
 */
const SHELL_READ_TIMEOUT = Duration.seconds(3);
/** Batches kept per session, for resuming an `events` stream by replay. */
const BATCHES_KEPT = 32;
/** How long a staged file stays usable: half the engine's 24-hour sweep. */
const STAGED_LIFETIME = Duration.hours(12);
/** How long a provider report subscription that ended waits before it opens again. */
const PROVIDER_RESUBSCRIBE = Duration.seconds(5);
/** How often a provider change the engine did not take is sent again while it runs. */
const REDELIVERY_INTERVAL = Duration.seconds(30);
/**
 * How long `connectProviders` waits for the engine to be back after its
 * restart. Most of it is the harnesses' own start-up; one taking longer still
 * gets the connection when it is up.
 */
const CONNECT_RESTART_WAIT = Duration.seconds(60);

/** Statuses that tell a client nothing new: two engine reports that differ only in what J3 Bots does not show. */
const sameStatus = Schema.toEquivalence(EngineStatus);

/** Retrying a failed install: from a minute, doubling up to half an hour. */
const INSTALL_RETRY = Schedule.min([
  Schedule.exponential(Duration.minutes(1)),
  Schedule.spaced(Duration.minutes(30)),
]);

const APPROVAL_DECISIONS = {
  "allow-once": "accept",
  "allow-session": "acceptForSession",
  deny: "decline",
} as const;

const decodeProjects = HttpClientResponse.schemaBodyJson(ProjectSnapshot);

const isEngineDown = Schema.is(Schema.Union([EngineUnavailable, EngineIncompatible]));

/**
 * The engine error whose reply proves a command was refused, applying
 * nothing, and that the engine keeps the refusal for its key: a rejected
 * receipt found by a resend. **Read** at `64fe9a6`, `Orchestrator.ts`,
 * `dispatchWithReceiptEffect`, `replayCommandReceipt`.
 */
const PREVIOUSLY_REJECTED = "OrchestratorCommandPreviouslyRejectedError";
/**
 * The engine errors whose reply proves a command was refused for the mode it
 * would run in, applying nothing, and that the engine kept no receipt for:
 * "Refusals depend on modes or an open question the user can change; a
 * recorded rejection would block the retry". The runtime-mode ceiling of an
 * administrator's policy refuses a thread created in, or switched to, a mode
 * above it, and a turn that would run in one. The dispatch mode limit binds
 * only the engine's agent and MCP callers, never `/ws`; it is listed for the
 * day it does. The third such refusal, an agent's steer into a turn waiting
 * on a question (`OrchestratorSteerBlockedByQuestionError`), is for MCP
 * callers alone, and is not about a mode. **Read** at `64fe9a6`,
 * `Orchestrator.ts:18562-18571` (`dispatchCommandWithReceipt`), `:7437-7448`,
 * `refuseAboveRuntimeModeCeiling`, and `DispatchModeLimit.ts`.
 */
const MODE_LIMITS: ReadonlySet<string> = new Set([
  "OrchestratorThreadAboveModeLimitError",
  "OrchestratorRuntimeModeAboveCeilingError",
]);
/**
 * Refused before the engine looks at the key: a staged file it cannot claim.
 * The server names only files staged and still usable, so this is its bug.
 * **Read** at `64fe9a6`, `ThreadMessageIntake.dispatchCommand`.
 */
const CLAIM_ERROR = "AttachmentClaimError";
/**
 * A reply's cause keeps the engine error's class name and message, and nothing
 * else of it (**Read** at `64fe9a6`: `ws.ts`, the cause is a `Schema.Defect`).
 */
const decodeErrorName = Schema.decodeUnknownOption(Schema.Struct({ name: Schema.String }));
const decodeUploadInput = Schema.decodeUnknownEffect(AttachmentCreateUploadUrlInput);

const PairingResult = Schema.Struct({ pairUrl: Schema.String });
const decodePairing = Schema.decodeUnknownEffect(Schema.fromJsonString(PairingResult));
/** A model slug the engine names, in J3 Bots' terms; one it does not accept names none. */
const decodeModelId = Schema.decodeUnknownOption(ModelId);

const instanceSpecOf =
  (toolBridge: ToolBridge, executables: Readonly<Partial<Record<CopiedHarness, string>>>) =>
  (provider: ProviderInstance): InstanceSpec => {
    const common = {
      instanceId: instanceIdFor(provider.id),
      name: provider.name,
      enabled: provider.enabled,
    };
    switch (provider.harness) {
      case "claude-code":
      case "codex":
        return {
          ...common,
          kind: provider.harness,
          home: provider.home,
          executable: provider.binaryPath ?? executables[provider.harness],
          ownCopy: provider.binaryPath === undefined && executables[provider.harness] !== undefined,
          launchArguments: provider.launchArguments,
          customModels: provider.customModels,
          variables: provider.variables,
        };
      case "acp-command":
        return {
          ...common,
          // The agent starts the bridge itself, which inherits its environment.
          environment: [
            ...provider.environment,
            {
              name: TOOL_BRIDGE_VARIABLE,
              value: Redacted.make(JSON.stringify([toolBridge.command, ...toolBridge.args])),
            },
            ...toolBridge.environment,
          ],
          kind: "acp-local",
          command: provider.command,
          args: provider.args,
        };
    }
  };

/** Input to one session's event loop: an engine stream item, a lost stream, or a synchronize call. */
type LoopInput =
  | { readonly _tag: "item"; readonly item: OrchestrationV2ThreadStreamItem }
  /** A file change an open approval holds, fetched whole. */
  | { readonly _tag: "fetched"; readonly item: FileChangeItem }
  /**
   * The persistence of a dynamic tool whose input the stream summarized, from
   * its item fetched again, by the read `ask` names.
   */
  | {
      readonly _tag: "tool";
      readonly itemId: string;
      readonly ask: number;
      readonly persistence: ToolPersistence;
    }
  /** The stream ended or a read failed: it is opened again once the engine is ready. */
  | { readonly _tag: "lost" }
  /** The engine has no record of the session's thread. */
  | { readonly _tag: "missing" }
  /** A steer sent into one of the session's runs was answered or let go (`SentSteers`). */
  | { readonly _tag: "steers-changed" }
  | {
      readonly _tag: "sync";
      readonly token: SyncToken;
      /** Settled once the marker went out, or the catch-up failed. */
      readonly done: Deferred.Deferred<void, EngineUnavailable | SessionNotFound>;
      /**
       * Completed when the caller gave up on it: a catch-up still queued is
       * skipped, and one running is cancelled, so abandoned ones never pile
       * up in the session's loop.
       */
      readonly abandoned: Deferred.Deferred<void>;
    };

/** One open `events` stream, as `synchronize` reaches it. */
interface SyncTarget {
  readonly inputs: Queue.Queue<LoopInput>;
  /** Completed when the stream closes: no marker is owed to it any more. */
  readonly closed: Deferred.Deferred<void>;
}

const make = Effect.fn("engine.make")(function* (options: EngineOptions) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const http = yield* HttpClient.HttpClient;

  const state = yield* SubscriptionRef.make<ProcessState>({ _tag: "starting" });
  /** The engine's starts (`SupervisorInput.starts`): the one answering now, or that last did. */
  const starts = yield* Ref.make(0);
  /** Those before whoever counts them subscribed too: the engine starts first. */
  const ends = yield* PubSub.sliding<EngineEnd>({ capacity: 16, replay: 16 });
  /** The engine executable, once installed. */
  const installed = yield* Deferred.make<string>();
  /** The credential, once minted; read on every dial and request. */
  const credential = yield* Ref.make(Option.none<Credential>());
  const minted = yield* Deferred.make<void>();
  const currentToken = Deferred.await(minted).pipe(
    Effect.andThen(Ref.get(credential)),
    Effect.flatMap((current) =>
      Option.match(current, {
        onNone: () => Effect.die(new Error("The engine credential vanished")),
        onSome: (value) => Effect.succeed(value.token),
      }),
    ),
  );
  const storeCredential = (fresh: Credential) =>
    Ref.set(credential, Option.some(fresh)).pipe(
      Effect.andThen(Deferred.succeed(minted, undefined)),
    );

  const files = yield* makePrivateFiles(options.isPrivate).pipe(
    Effect.provide(SecureRandom.layerWebCrypto),
  );
  /**
   * The providers as each provisioning writes them (`setProviders`), and the
   * copy of each harness they run (`setHarnessExecutable`).
   */
  const providers = yield* SubscriptionRef.make(options.providers);
  const executables = yield* Ref.make(options.harnessExecutables);
  /**
   * The executables `setHarnessExecutable` sent the engine and has not yet
   * seen it run, while it waits: a provider set up meanwhile is given them,
   * as the engine already runs them, rather than the copy they replace.
   */
  const switchingTo = yield* Ref.make<Readonly<Partial<Record<CopiedHarness, string>>> | null>(
    null,
  );
  /** The provider whose engine instance is `instanceId`, among those J3 Bots runs now. */
  const providerOfInstance = (instanceId: string) =>
    Effect.map(SubscriptionRef.get(providers), (current) =>
      current.find((provider) => instanceIdFor(provider.id) === instanceId),
    );
  /**
   * Whether `instanceId` is a Claude Code instance. Claude Code echoes a
   * steer, takes a level its model lacks as its default, and clears a level
   * only in a new process, which the engine starts at the next turn (**Read**
   * at `64fe9a6`, `claudeModelOptions.ts` `compileClaudeModelSelection`,
   * `ClaudeAdapterV2.ts` `canApplyClaudeSelectionLive`).
   */
  const isClaudeCode = (instanceId: string) =>
    Effect.map(providerOfInstance(instanceId), (provider) => provider?.harness === "claude-code");
  /** The engine's own report of its provider instances, kept while it is ready. */
  const reported = yield* SubscriptionRef.make<ReadonlyArray<ReportedProvider>>([]);
  /**
   * The providers whose instance the engine may run with another executable
   * than `providers` names: an upsert whose outcome is not known, or one the
   * engine took without showing it runs the new executable. Each provisioning
   * writes every instance again, which settles them all.
   */
  const unsettled = yield* Ref.make<ReadonlySet<ProviderId>>(new Set());
  /** The providers whose new settings the engine did not take, sent again until it does. */
  const undelivered = yield* Ref.make<ReadonlySet<ProviderId>>(new Set());
  /** The providers gone whose removal the engine did not take, sent again until it does. */
  const unremoved = yield* Ref.make<ReadonlySet<ProviderId>>(new Set());
  const specOf = Effect.map(Ref.get(executables), (copies) =>
    instanceSpecOf(options.toolBridge, copies),
  );
  const instancesNow = Effect.gen(function* () {
    const spec = yield* specOf;
    return (yield* SubscriptionRef.get(providers)).map(spec);
  });
  /** What the last provisioning found: whether a connection is stored, and which instances it turned off. */
  const provisioned = yield* Ref.make<{
    readonly connected: boolean;
    readonly disabled: ReadonlySet<string>;
  }>({ connected: false, disabled: new Set() });
  /** The base prompt as last rendered, which each provisioning writes for Codex. */
  const basePrompt = yield* Ref.make(
    Option.getOrElse(yield* Stream.runHead(options.basePrompt), () => ""),
  );
  /** Whether the harnesses guess the operator's next message, as last given, which each provisioning writes. */
  const suggestReplies = yield* Ref.make(
    Option.getOrElse(yield* Stream.runHead(options.suggestReplies), () => false),
  );
  /** When an idle Claude Code session compacts, as last given, which each provisioning writes. */
  const idleCompaction = yield* Ref.make<IdleCompaction>(
    Option.getOrElse(yield* Stream.runHead(options.idleCompaction), () => "before-cache-expires"),
  );
  /** Whether sessions compact in the background, as last given, which each provisioning writes. */
  const backgroundCompaction = yield* Ref.make(
    Option.getOrElse(yield* Stream.runHead(options.backgroundCompaction), () => true),
  );
  /** One writer of the engine's settings, the connection and the harness homes at a time. */
  const provisioning = yield* Semaphore.make(1);
  /** The home folder the engine is given (`engineEnvironment`), which a Codex bot's commands get. */
  const userHome = yield* Config.option(Config.String("HOME")).pipe(
    Effect.map(Option.getOrUndefined),
    Effect.orElseSucceed(() => undefined),
  );
  /** The connection's key the engine was last started with, which its words must not carry. */
  const givenKey = yield* Ref.make<Redacted.Redacted<string> | null>(null);
  /**
   * The values of each account's variables as last read from the secret
   * store, with the names they were read for; `storeProviderVariables`
   * drops an account's, so the next read takes the new ones.
   */
  const variableValues = yield* Ref.make<
    ReadonlyMap<
      ProviderId,
      { readonly names: ReadonlyArray<string>; readonly values: ReadonlyArray<string> }
    >
  >(new Map());
  /** The values a provider's harness is given, which its words are cleared of. */
  const valuesOf = Effect.fn("T3Engine.valuesOf")(function* (provider: ProviderInstance) {
    if (provider.harness === "acp-command") {
      return provider.environment.map((variable) => Redacted.value(variable.value));
    }
    const read = (yield* Ref.get(variableValues)).get(provider.id);
    if (
      read !== undefined &&
      read.names.length === provider.variables.length &&
      read.names.every((name, index) => name === provider.variables[index])
    ) {
      return read.values;
    }
    const stored = yield* storedVariables(
      options.home,
      instanceIdFor(provider.id),
      provider.variables,
    ).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
    const values = [...stored.values()].map((value) => Redacted.value(value));
    yield* Ref.update(variableValues, (known) =>
      new Map(known).set(provider.id, { names: provider.variables, values }),
    );
    return values;
  });
  /**
   * The secrets the engine's words are cleared of (`withoutSecrets`), as the
   * engine was given them, read each time it becomes ready, and as
   * each batch of a session's events is told: a new connection restarts it.
   */
  const secrets = Effect.gen(function* () {
    const key = yield* Ref.get(givenKey);
    const given = yield* Effect.forEach(yield* SubscriptionRef.get(providers), valuesOf);
    return [
      ...(key === null ? [] : [Redacted.value(key)]),
      ...given.flat(),
      ...options.toolBridge.environment.map((variable) => Redacted.value(variable.value)),
    ];
  });
  /** What the adapter reads of the providers now, with the secrets it is given. */
  const providerReads = Effect.gen(function* () {
    const known = yield* secrets;
    const current = yield* SubscriptionRef.get(providers);
    const byInstance = new Map(
      current.map((provider) => [instanceIdFor(provider.id), provider] as const),
    );
    return {
      modelOf: (selection) => {
        const provider = byInstance.get(selection.instanceId);
        if (provider === undefined) return null;
        return Option.getOrNull(
          Option.map(decodeModelId(selection.model), (modelId) => ({
            providerId: provider.id,
            modelId,
          })),
        );
      },
      echoesSteers: (instanceId) => {
        const harness = byInstance.get(instanceId)?.harness;
        return harness === "claude-code" || harness === "codex";
      },
      redact: (text) => redact(text, known),
    } satisfies Providers;
  });
  /** Run before each start of the engine, while it is stopped (`Supervisor.beforeStart`). */
  const provisionInput = Effect.gen(function* () {
    return {
      home: options.home,
      files,
      instances: yield* instancesNow,
      toolBridge: options.toolBridge,
      systemPromptFile: options.systemPromptFile,
      basePrompt: yield* Ref.get(basePrompt),
      sharedSkills: options.sharedSkills,
      suggestReplies: yield* Ref.get(suggestReplies),
      idleCompaction: yield* Ref.get(idleCompaction),
      backgroundCompaction: yield* Ref.get(backgroundCompaction),
      userHome,
    };
  });
  const provisionEngine = Effect.gen(function* () {
    const { key, disabled } = yield* provision(yield* provisionInput);
    yield* Ref.set(unsettled, new Set());
    yield* Ref.set(undelivered, new Set());
    yield* Ref.set(unremoved, new Set());
    yield* Ref.set(givenKey, key);
    yield* Ref.set(provisioned, { connected: key !== null, disabled });
  }).pipe(
    provisioning.withPermits(1),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
  );

  // A new base prompt reaches Codex through its instances' configuration,
  // which Codex reads for each thread it starts or resumes. Only that key is
  // written.
  yield* options.basePrompt.pipe(
    Stream.runForEach((text) =>
      Effect.gen(function* () {
        if (text === (yield* Ref.get(basePrompt))) return;
        yield* Ref.set(basePrompt, text);
        yield* writeBasePrompt({ files, instances: yield* instancesNow, basePrompt: text }).pipe(
          provisioning.withPermits(1),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.catch((error) =>
            Effect.logWarning("The new base prompt was not written for Codex", error),
          ),
        );
      }),
    ),
    Effect.forkScoped,
  );

  const linkSharedSkillsNow = Effect.flatMap(instancesNow, (instances) =>
    linkHomeSkills({
      home: options.home,
      files,
      instances,
      sharedSkills: options.sharedSkills,
    }),
  ).pipe(
    provisioning.withPermits(1),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
    Effect.withSpan("Engine.linkSharedSkills"),
  );

  const linkBotSkills = (workspacePath: string) =>
    linkProjectSkills({
      home: options.home,
      files,
      workspace: workspacePath,
      skills: options.botSkills,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.withSpan("Engine.linkBotSkills"),
    );

  const connectedNow = activeConnection(options.home).pipe(
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
  );

  /** The supervision loop, once the engine is installed and supervised. */
  const supervision = yield* Ref.make(Option.none<Supervision>());
  /**
   * One connection change at a time, through the restart that applies it, so
   * an engine that came back answers only for the connection it started with.
   */
  const connecting = yield* Semaphore.make(1);

  /**
   * Stores the connection, then restarts the engine, whose next start
   * provisions it (`provision`). Answers once the engine is back, or after
   * `CONNECT_RESTART_WAIT` without it, or at once when nothing will start
   * the engine again: it then gets the connection whenever it next starts.
   */
  const connectProviders = Effect.fn("Engine.connectProviders")(function* (
    connection: ProviderConnection,
  ) {
    const committed = yield* storeConnection({ home: options.home, files, connection }).pipe(
      provisioning.withPermits(1),
      Effect.provideService(Path.Path, path),
      Effect.as(true),
      Effect.catch((error) =>
        Effect.logWarning("The provider connection was not stored", error).pipe(Effect.as(false)),
      ),
    );
    if (!committed) {
      return { _tag: "refused", active: yield* connectedNow } satisfies ConnectionOutcome;
    }
    const stored = { _tag: "stored", baseUrl: connection.baseUrl } satisfies ConnectionOutcome;
    const running = yield* Ref.get(supervision);
    // Still installing: the engine's first start provisions it.
    if (Option.isNone(running)) return stored;
    yield* Effect.logInfo("Restarting the engine for a new provider connection");
    if (!(yield* running.value.restart)) return stored;
    const back = yield* stateChanges(state).pipe(
      Stream.filter((current) => current._tag === "ready"),
      Stream.runHead,
      Effect.timeoutOption(CONNECT_RESTART_WAIT),
      Effect.map(Option.flatten),
    );
    return Option.isSome(back)
      ? ({ _tag: "applied", baseUrl: connection.baseUrl } satisfies ConnectionOutcome)
      : stored;
  }, connecting.withPermits(1));

  const platformServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(HttpClient.HttpClient, http),
    );

  /**
   * Installs the pinned engine, unless overridden, with its download in the
   * state (`installTracked`). A failed install is a state, never a crash: the
   * engine is `unavailable` with the reason while the install is retried.
   */
  const install = Option.isSome(options.binaryOverride)
    ? Effect.succeed(options.binaryOverride.value)
    : installTracked({
        state,
        install: (onDownload) => installForThisMachine(options.home, files, onDownload),
        retry: INSTALL_RETRY,
      }).pipe(platformServices);

  // Everything that needs the executable starts once it is installed.
  yield* Effect.forkScoped(
    Effect.gen(function* () {
      const executable = yield* install;
      yield* Deferred.succeed(installed, executable);
      const ensure = platformServices(ensureCredential({ executable, home: options.home, files }));
      const reissue = platformServices(
        issueCredential({ executable, home: options.home, files }),
      ).pipe(
        Effect.flatMap(storeCredential),
        Effect.catch((error) => Effect.logWarning("Minting a fresh engine token failed", error)),
      );
      // Renew ahead of expiry, for as long as the engine lives.
      yield* Effect.forkScoped(
        Effect.forever(
          Effect.gen(function* () {
            yield* Deferred.await(minted);
            const current = yield* Ref.get(credential);
            const due = Option.match(current, {
              onNone: () => DateTime.makeUnsafe(0),
              onSome: renewalDue,
            });
            const now = yield* DateTime.now;
            yield* Effect.sleep(
              Duration.millis(
                Math.max(60_000, DateTime.toEpochMillis(due) - DateTime.toEpochMillis(now)),
              ),
            );
            yield* reissue;
          }),
        ),
      );
      const supervised = yield* supervise({
        executable,
        home: options.home,
        port: options.port,
        state,
        starts,
        beforeStart: provisionEngine.pipe(Effect.andThen(ensure), Effect.flatMap(storeCredential)),
        checkAccess: currentToken.pipe(
          Effect.flatMap((token) => checkAccess({ baseUrl: baseUrl(options.port), token })),
          platformServices,
        ),
        reissueCredential: reissue,
        ended: (end) => PubSub.publish(ends, end),
        files,
      }).pipe(platformServices);
      yield* Ref.set(supervision, Option.some(supervised));
    }),
  );

  const rpc = yield* makeEngineRpc({ port: options.port, token: currentToken });
  /** What every session's streams emitted, for resuming one by replay or by replacement. */
  const batches = makeBatches(BATCHES_KEPT);
  /** The steers sent into each session's runs, whose ends wait for the engine's record of them. */
  const sentSteers = yield* makeSentSteers(STEER_EXPIRY);
  /** The runs of the session whose end is not told from `mirror` yet (`SentSteers`). */
  const heldIn = (sessionId: SessionId, mirror: Mirror) =>
    sentSteers.held(sessionId, (key) => knowsDispatch(mirror, key));
  const toolReads = makeToolReads();

  // ---------------------------------------------------------------------------
  // Sending

  /** Fails without sending when the engine cannot take commands. */
  const ready = Effect.gen(function* () {
    const current = yield* SubscriptionRef.get(state);
    if (current._tag === "incompatible") {
      return yield* new EngineIncompatible({
        runningVersion: current.runningVersion,
        pinnedVersion: pin.version,
      });
    }
    if (current._tag !== "ready") return yield* new EngineUnavailable();
  });

  /**
   * The engine that is ready, by the environment id its descriptor answers
   * with: a fresh data directory comes up with another one (**Verified**,
   * docs/architecture/engine.md, Isolation).
   */
  const instance = Effect.gen(function* () {
    const current = yield* SubscriptionRef.get(state);
    if (current._tag !== "ready") return yield* new EngineUnavailable();
    return EngineInstanceId.make(current.environmentId);
  }).pipe(Effect.withSpan("Engine.instance"));

  /**
   * After a command has gone out, nothing that follows proves it was not
   * applied: an engine that becomes unreachable or incompatible, or refuses
   * the credential, before the next step says nothing about the step already
   * sent. Such a failure is indeterminate.
   */
  const afterSending = <A, E, R>(
    effect: Effect.Effect<A, E | EngineUnavailable | EngineIncompatible, R>,
  ): Effect.Effect<
    A,
    Exclude<E, EngineUnavailable | EngineIncompatible> | EngineIndeterminate,
    R
  > =>
    effect.pipe(
      Effect.catchIf<
        E | EngineUnavailable | EngineIncompatible,
        EngineUnavailable | EngineIncompatible,
        never,
        EngineIndeterminate,
        never
      >(isEngineDown, () => Effect.fail(new EngineIndeterminate())),
    );

  /** A command that changes state: a lost reply is indeterminate. */
  const command = (input: OrchestrationV2Command) =>
    ready.pipe(
      Effect.andThen(
        rpc["orchestration.dispatchCommand"](input).pipe(
          Effect.timeoutOrElse({
            duration: COMMAND_TIMEOUT,
            orElse: () => Effect.fail(new EngineIndeterminate()),
          }),
          Effect.catchTag("RpcClientError", () => Effect.fail(new EngineIndeterminate())),
        ),
      ),
    );

  /** The session's current state. Reads change nothing, so a lost reply is only unavailability. */
  const projection = (sessionId: SessionId) =>
    ready.pipe(
      Effect.andThen(
        rpc["orchestration.getThreadProjection"]({ threadId: ThreadId.make(sessionId) }).pipe(
          Effect.timeoutOrElse({
            duration: COMMAND_TIMEOUT,
            orElse: () => Effect.fail(new EngineUnavailable()),
          }),
          Effect.catchTags({
            RpcClientError: () => Effect.fail(new EngineUnavailable()),
            EnvironmentAuthorizationError: () => Effect.fail(new EngineUnavailable()),
            // Only a thread the engine has no record of is lost; a read that failed may succeed again.
            OrchestrationV2GetThreadProjectionError: (error) =>
              Effect.fail(
                isMissingThread(error)
                  ? new SessionNotFound({ sessionId })
                  : new EngineUnavailable(),
              ),
          }),
        ),
      ),
      Effect.map((projection) => mirrorOf(projection)),
    );

  /**
   * The persistence of a dynamic tool whose input the stream summarized, from
   * the item, which the engine cuts at 256 KiB (`persistenceOfRead`). Through
   * `toolReads`, shared by every reader of the session: none while a read
   * runs, or while a failed read's backoff runs, and undecidable once too many
   * failed in a row.
   */
  const toolPersistence = (sessionId: SessionId, itemId: string) =>
    toolReads.resolve(
      sessionId,
      itemId,
      rpc["orchestration.getTurnItem"]({
        threadId: ThreadId.make(sessionId),
        itemId: TurnItemId.make(itemId),
      }).pipe(
        Effect.timeout(FETCH_TIMEOUT),
        Effect.map(({ item }): ItemRead =>
          item?.type === "dynamic_tool"
            ? { _tag: "tool", input: item.input }
            : { _tag: "not-a-tool" },
        ),
        Effect.map(persistenceOfRead),
      ),
    );

  /**
   * The session's background work for a `synchronized` event: the mirror's,
   * and for tools no read of the item could decide, the engine's own
   * projection of the thread's pending work (`workInShell`), read with
   * `getThreadFamily`, bounded at `SHELL_READ_TIMEOUT`. A read that fails or
   * runs out cannot say, so they count as pending: a Stop waits and
   * synchronizes again.
   */
  const reportedWork = (sessionId: SessionId, mirror: Mirror): Effect.Effect<BackgroundWork> => {
    const work = backgroundWorkOf(mirror);
    if (work.undecided.length === 0) return Effect.succeed(work.pending);
    const threadId = ThreadId.make(sessionId);
    return rpc["orchestration.getThreadFamily"]({ threadId }).pipe(
      Effect.timeout(SHELL_READ_TIMEOUT),
      Effect.map(({ threads }) =>
        workInShell(
          threads.find((thread) => thread.id === threadId),
          work.undecided,
        ),
      ),
      Effect.orElseSucceed(() => work.undecided),
      Effect.map((pendingTools) => reportedWorkOf(mirror, work, pendingTools)),
    );
  };

  /**
   * Settles in `mirror` the persistence of each tool whose input the stream
   * summarized, as far as it can be read now. Only a stream prunes what was
   * learned (`toolReads.prune`): it has every event in order, where this
   * mirror is a read of its own.
   */
  const resolveTools = (sessionId: SessionId, mirror: Mirror) =>
    Effect.forEach(
      toolsToResolve(mirror),
      (itemId) =>
        Effect.map(
          toolPersistence(sessionId, itemId),
          Option.map((persistence) => {
            mirror.toolPersistence.set(itemId, persistence);
          }),
        ),
      { discard: true },
    );

  /** The state of a session that is still in use: a retired one is `SessionNotFound`. */
  const liveProjection = (sessionId: SessionId) =>
    projection(sessionId).pipe(
      Effect.filterOrFail(
        (mirror) => !isRetired(mirror),
        () => new SessionNotFound({ sessionId }),
      ),
    );

  /** The class name an error reply keeps of the engine's error, if it kept one. */
  const causeName = (error: OrchestrationV2DispatchCommandError) =>
    Option.map(decodeErrorName(error.cause), ({ name }) => name);

  /**
   * Sends a keyed command, and once more on an error reply that proves
   * nothing, so every answer comes from the key's receipt: the engine can
   * answer with an error after it applied a command, and answers its first
   * submission of a command it refused while planning with the same kind of
   * error as any other. A resend answers `{sequence}` if the key was applied,
   * and `OrchestratorCommandPreviouslyRejectedError` if it was refused.
   * **Read** at `64fe9a6`, `dispatchWithReceiptEffect`, `replayCommandReceipt`.
   * A refusal for the mode the command would run in (`MODE_LIMITS`) leaves no
   * receipt and is answered as it is, so it is `mode-refused` at once. A reply
   * lost on the way is `EngineIndeterminate`, resolved by sending the same key
   * again.
   */
  const sendByReceipt = Effect.fnUntraced(function* (input: OrchestrationV2Command) {
    const send = command(input).pipe(
      Effect.as(Option.none<string>()),
      Effect.catchTags({
        EnvironmentAuthorizationError: () => Effect.fail(new EngineUnavailable()),
        OrchestrationV2DispatchCommandError: (error) =>
          Effect.succeedSome(Option.getOrElse(causeName(error), () => "")),
      }),
    );
    const refusals: Array<string> = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      // Once the first send went out, no failure but a named refusal proves
      // that nothing was applied: the engine may have taken the first one.
      const refusal = yield* attempt === 0 ? send : afterSending(send);
      if (Option.isNone(refusal)) return "applied" as const;
      if (refusal.value === PREVIOUSLY_REJECTED) return "rejected" as const;
      if (MODE_LIMITS.has(refusal.value)) return "mode-refused" as const;
      if (refusal.value === CLAIM_ERROR) {
        return yield* Effect.die(
          new Error(`A staged file the engine cannot claim: ${input.commandId}`),
        );
      }
      refusals.push(refusal.value === "" ? "unnamed" : refusal.value);
    }
    // Twice an error that proves nothing either way: sent again as a lost
    // reply is, so the caller's retry is not silent.
    yield* Effect.logWarning(
      "The engine answered a command with an error twice, with no rejected receipt; it is sent again later",
    ).pipe(Effect.annotateLogs({ command: input.type, commandId: input.commandId, refusals }));
    return yield* new EngineIndeterminate();
  });

  /**
   * The engine's refusal of `permissionMode` for the mode it would run in,
   * naming the highest mode the engine's policy allows. A reply keeps only
   * the error's name and message, so the ceiling is read from the engine's
   * config: `null` when that read fails in any way, a mode this adapter does
   * not know included, or its ceiling is not below the mode and so cannot be
   * what refused it. The refusal stands either way. `engineStart` is the
   * engine start read before the command was sent: the engine may start
   * again while it is on its way, so the start named is never newer than the
   * one that refused, only, rarely, older, which costs the server one more
   * ask (`Engine.starts`).
   */
  const permissionModeRefused = Effect.fnUntraced(function* (
    permissionMode: PermissionMode,
    engineStart: number,
  ) {
    const config = yield* rpc["server.getConfig"]({}).pipe(
      Effect.timeout(COMMAND_TIMEOUT),
      Effect.exit,
    );
    const ceiling = Exit.isSuccess(config)
      ? config.value.managedPolicy?.limits?.maxRuntimeMode
      : undefined;
    const allowed = ceiling === undefined ? null : PERMISSION_MODES[ceiling];
    const rank = (mode: PermissionMode) => PermissionMode.literals.indexOf(mode);
    return yield* new PermissionModeRefused({
      permissionMode,
      allowed: allowed !== null && rank(allowed) < rank(permissionMode) ? allowed : null,
      engineStart,
    });
  });

  /** An engine refusal the interface has no error for: a bug or a broken setup, not a state. */
  const refused = (error: { readonly message: string }) =>
    Effect.die(new Error(`The engine refused a command: ${error.message}`));

  /**
   * The engine's selection of `model`, asking it for `effort` while the engine
   * reports that level for the model (`effortOptions`).
   */
  const modelSelection = Effect.fnUntraced(function* (
    model: ModelChoice,
    effort: EffortLevel | null,
    fast: boolean,
  ) {
    const known = (yield* SubscriptionRef.get(providers)).some(
      (provider) => provider.id === model.providerId,
    );
    if (!known) {
      return yield* new ModelUnavailable({ providerId: model.providerId, modelId: model.modelId });
    }
    const instanceId = ProviderInstanceId.make(instanceIdFor(model.providerId));
    const options = modelOptions(
      (yield* SubscriptionRef.get(reported))
        .find((provider) => provider.instanceId === instanceId)
        ?.models.find((candidate) => candidate.slug === model.modelId),
      effort,
      fast,
    );
    return {
      instanceId,
      model: model.modelId,
      ...(options === undefined ? {} : { options }),
    };
  });

  const commandId = (purpose: string, key: string) => CommandId.make(commandIdFor(purpose, key));
  // Commands that are idempotent by nature still need distinct ids, or the engine
  // would answer a later one with an earlier one's result.
  let issued = 0;
  const uniqueKey = Effect.map(Clock.currentTimeMillis, (now) => `${now}-${issued++}`);

  // ---------------------------------------------------------------------------
  // Projects and sessions

  const ensureProject = Effect.fn("Engine.ensureProject")(function* (input: {
    readonly workspacePath: string;
    readonly title: string;
  }) {
    yield* ready;
    // The engine allows one live project per folder, whoever made it.
    const token = yield* currentToken;
    const snapshot = yield* http
      .execute(
        HttpClientRequest.get(`${baseUrl(options.port)}/api/projects`).pipe(
          HttpClientRequest.bearerToken(Redacted.value(token)),
          HttpClientRequest.setHeader(
            ORCHESTRATION_PROTOCOL_HEADER,
            String(ORCHESTRATION_PROTOCOL),
          ),
        ),
      )
      .pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(decodeProjects),
        Effect.timeout(COMMAND_TIMEOUT),
        Effect.mapError(() => new EngineUnavailable()),
      );
    const owner = snapshot.projects.find(
      (project) =>
        project.deletedAt === null &&
        path.resolve(project.workspaceRoot) === path.resolve(input.workspacePath),
    );
    if (owner !== undefined) return EngineProjectId.make(owner.id);
    const projectId = projectIdFor(input.workspacePath);
    const created = yield* rpc["projects.mutate"]({
      type: "project.create",
      commandId: commandId("project", projectId),
      projectId: ProjectId.make(projectId),
      title: input.title,
      workspaceRoot: input.workspacePath,
      createWorkspaceRootIfMissing: true,
    }).pipe(
      Effect.timeoutOrElse({
        duration: COMMAND_TIMEOUT,
        orElse: () => Effect.fail(new EngineIndeterminate()),
      }),
      Effect.as(Option.none<ProjectMutationError>()),
      Effect.catchTags({
        RpcClientError: () => Effect.fail(new EngineIndeterminate()),
        EnvironmentAuthorizationError: () => Effect.fail(new EngineUnavailable()),
        ProjectMutationError: (error) => Effect.succeedSome(error),
      }),
    );
    if (Option.isSome(created)) return yield* refused(created.value);
    return EngineProjectId.make(projectId);
  });

  const removeProject = Effect.fn("Engine.removeProject")(function* (projectId: EngineProjectId) {
    yield* ready;
    yield* rpc["projects.mutate"]({
      type: "project.delete",
      commandId: commandId("project-delete", `${projectId}:${yield* uniqueKey}`),
      projectId: ProjectId.make(projectId),
      force: true,
    }).pipe(
      Effect.timeoutOrElse({
        duration: COMMAND_TIMEOUT,
        orElse: () => Effect.fail(new EngineIndeterminate()),
      }),
      Effect.catchTags({
        RpcClientError: () => Effect.fail(new EngineIndeterminate()),
        EnvironmentAuthorizationError: () => Effect.fail(new EngineUnavailable()),
        // Already gone.
        ProjectMutationError: () => Effect.void,
      }),
    );
  });

  // ---------------------------------------------------------------------------
  // The engine's own browser

  /**
   * Removes the per-project browser access that releases before 0.16 wrote,
   * each time the engine becomes ready: a bot browses with J3 Bots' own
   * browser, and the engine's stays off for every session
   * (`ENGINE_SETTINGS`). A provider session started before this keeps the
   * tools it started with, as the engine never adds or removes tools from a
   * running one, until the engine's restart for the upgrade replaces it. A
   * failure is logged, and the sweep runs again at the engine's next start.
   */
  const clearBrowserAccess = ready.pipe(
    Effect.andThen(rpc["server.getSettings"]({})),
    Effect.flatMap((settings) =>
      Effect.forEach(
        Object.entries(settings.projectSettingsOverrides).flatMap(([projectId, overrides]) => {
          const next = withoutBrowserAccess(overrides);
          return next === undefined ? [] : [{ projectId, next }];
        }),
        ({ projectId, next }) =>
          rpc["server.updateSettings"]({
            patch: { projectSettingsOverrides: { [projectId]: next } },
          }),
        { discard: true },
      ),
    ),
    Effect.timeout(COMMAND_TIMEOUT),
    Effect.catch((error) =>
      Effect.logWarning("Stale browser access was not cleared from the engine", error),
    ),
  );
  yield* stateChanges(state).pipe(
    Stream.filter((current) => current._tag === "ready"),
    Stream.runForEach(() => clearBrowserAccess),
    Effect.forkScoped,
  );

  /**
   * Writes one of the operator's choices into the running engine's settings,
   * which it reads live: the switch for suggested replies (**Read** at
   * `64fe9a6`, `ProviderSessionManager.ts`, `promptSuggestionsEnabled`), when
   * idle sessions compact (`idleCompaction`, read at each idle check), and
   * whether sessions compact in the background (`backgroundCompactionEnabled`,
   * read at each turn and each compaction decision; **Read** at `64fe9a6`,
   * `BackgroundCompactionService.ts` and `ProviderTurnStartService.ts`).
   * Provisioning writes each before each start; each is written again each
   * time the engine becomes ready, since a change made while the engine was
   * starting reaches neither. A lost reply is tried again; an engine that is
   * not ready waits for its next start, and a newer value replaces one still
   * being written.
   */
  const writeSetting = (patch: SettingsPatch, what: string) =>
    ready.pipe(
      Effect.andThen(
        rpc["server.updateSettings"]({ patch }).pipe(
          Effect.timeoutOrElse({
            duration: COMMAND_TIMEOUT,
            orElse: () => Effect.fail(new EngineIndeterminate()),
          }),
          Effect.catchTags({
            RpcClientError: () => Effect.fail(new EngineIndeterminate()),
            EnvironmentAuthorizationError: () => Effect.fail(new EngineUnavailable()),
            ServerSettingsError: () => Effect.fail(new EngineIndeterminate()),
          }),
        ),
      ),
      Effect.retry({
        while: (error) => error._tag === "EngineIndeterminate",
        schedule: Schedule.exponential(Duration.seconds(1)),
        times: 4,
      }),
      Effect.catch((error) =>
        error._tag === "EngineIndeterminate"
          ? Effect.logWarning(`The operator's choice of ${what} did not reach the engine`, error)
          : Effect.void,
      ),
    );
  /** Keeps the engine's setting at `values`' latest, written by `patchOf`, from now on. */
  const followSetting = <A>(
    values: Stream.Stream<A>,
    current: Ref.Ref<A>,
    patchOf: (value: A) => SettingsPatch,
    what: string,
  ) =>
    Stream.merge(
      values.pipe(Stream.tap((value) => Ref.set(current, value))),
      stateChanges(state).pipe(
        Stream.filter((now) => now._tag === "ready"),
        Stream.mapEffect(() => Ref.get(current)),
      ),
    ).pipe(
      Stream.switchMap((value) => Stream.fromEffect(writeSetting(patchOf(value), what))),
      Stream.runDrain,
      Effect.forkScoped,
    );
  yield* followSetting(
    options.suggestReplies,
    suggestReplies,
    (enabled) => ({ promptSuggestionsEnabled: enabled }),
    "suggested replies",
  );
  yield* followSetting(
    options.idleCompaction,
    idleCompaction,
    (mode) => ({ idleCompaction: engineIdleCompaction(mode) }),
    "idle compaction",
  );
  yield* followSetting(
    options.backgroundCompaction,
    backgroundCompaction,
    (enabled) => ({ backgroundCompactionEnabled: enabled }),
    "background compaction",
  );

  const openSession = Effect.fn("Engine.openSession")(function* (input: {
    readonly key: IdempotencyKey;
    readonly projectId: EngineProjectId;
    readonly title: string;
    readonly model: ModelChoice;
    readonly effort: EffortLevel | null;
    readonly fast: boolean;
    readonly permissionMode: PermissionMode;
  }) {
    const sessionId = SessionId.make(threadIdFor(input.key));
    const selection = yield* modelSelection(input.model, input.effort, input.fast);
    const sentTo = yield* Ref.get(starts);
    // Settled by the key's receipt, as a dispatch is: the engine keeps a
    // refusal for the key, so a refused opening is never sent again.
    const sent = yield* sendByReceipt({
      type: "thread.create",
      commandId: commandId("session", input.key),
      threadId: ThreadId.make(sessionId),
      projectId: ProjectId.make(input.projectId),
      title: input.title,
      modelSelection: selection,
      runtimeMode: RUNTIME_MODES[input.permissionMode],
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "system",
      creationSource: "server",
    });
    if (sent === "rejected") return yield* new OpenRejected({ key: input.key });
    if (sent === "mode-refused") return yield* permissionModeRefused(input.permissionMode, sentTo);
    return sessionId;
  });

  /**
   * What an error reply to a settings command of the session names, once a
   * read of the session says whether it is still there. `permissionMode` is
   * the mode the command asked for, if it asked for one, and `sentTo` the
   * engine start read before it was sent (`permissionModeRefused`).
   */
  const settingsRefusal = Effect.fnUntraced(function* (
    sessionId: SessionId,
    error: OrchestrationV2DispatchCommandError,
    permissionMode: PermissionMode | undefined,
    sentTo: number,
  ) {
    yield* afterSending(projection(sessionId));
    const name = causeName(error);
    if (permissionMode !== undefined && Option.isSome(name) && MODE_LIMITS.has(name.value)) {
      return yield* permissionModeRefused(permissionMode, sentTo);
    }
    if (isBackgroundWorkRefusal(error)) return yield* new BackgroundWorkRunning({ sessionId });
    return yield* refused(error);
  });

  /**
   * Sends a change of a session's settings, under a key of its own: a refusal
   * is never sent again, and the next alignment sends what still differs. The
   * engine's refusal of the permission mode is `PermissionModeRefused`, its
   * refusal to end background work the change would end
   * `BackgroundWorkRunning`, a refusal for a missing thread `SessionNotFound`,
   * and any other a bug.
   */
  const sendSettingsCommand = (
    sessionId: SessionId,
    input: OrchestrationV2Command,
    permissionMode: PermissionMode | undefined,
  ) =>
    Effect.flatMap(Ref.get(starts), (sentTo) =>
      command(input).pipe(
        Effect.catchTags({
          EnvironmentAuthorizationError: () => Effect.fail(new EngineUnavailable()),
          OrchestrationV2DispatchCommandError: (error) =>
            settingsRefusal(sessionId, error, permissionMode, sentTo),
        }),
        Effect.asVoid,
      ),
    );

  const configureSession = Effect.fn("Engine.configureSession")(function* (
    input: {
      readonly sessionId: SessionId;
      readonly permissionMode?: PermissionMode;
      readonly reloadTools?: boolean;
    } & ModelSetting,
  ) {
    // Only what differs from what the thread runs is sent: a session opened
    // again under its key is the one the engine opened first, as it was
    // opened then, and is set to the caller's settings this way.
    const mirror = yield* liveProjection(input.sessionId);
    const thread = mirror.thread;
    const threadId = ThreadId.make(input.sessionId);
    const wanted =
      input.model === undefined
        ? undefined
        : yield* modelSelection(input.model, input.effort, input.fast);
    if (input.model !== undefined) yield* forgetDroppedLevel(input.sessionId);
    const selection =
      wanted !== undefined &&
      (thread === undefined ||
        thread.modelSelection.instanceId !== wanted.instanceId ||
        thread.modelSelection.model !== wanted.model ||
        !sameOptions(thread.modelSelection.options, wanted.options))
        ? wanted
        : undefined;
    const mode =
      input.permissionMode !== undefined &&
      (thread === undefined || thread.runtimeMode !== RUNTIME_MODES[input.permissionMode])
        ? input.permissionMode
        : undefined;
    // The tools are reloaded by replacing the provider sessions that still
    // run, as the engine does itself on a change of runtime mode: the next
    // turn starts a new one, whose tool credential the engine issues with
    // what the project allows then, and resumes the conversation natively
    // (**Read** at `64fe9a6`, `prepareMcpSession`; `provider-session.detach`
    // is **Verified**, below). One that has stopped starts again anyway.
    const live = liveProviderSessions(mirror).length > 0;
    const reload = input.reloadTools === true && live;
    // Claude Code clears a level in a new process, which the engine starts at
    // the next turn, and the turn fails there while background work would
    // end (**Read** at `64fe9a6`, `ClaudeAdapterV2.ts`, the query replacement
    // that background work blocks): the change waits for the work instead.
    const clearsLevel =
      live &&
      selection !== undefined &&
      thread !== undefined &&
      (yield* isClaudeCode(selection.instanceId)) &&
      thread.modelSelection.instanceId === selection.instanceId &&
      (thread.modelSelection.options ?? []).length > 0 &&
      (selection.options ?? []).length === 0;
    if (selection === undefined && mode === undefined && !reload) return;
    // A change may replace the provider session, which ends a turn running in
    // it: none is sent while one runs.
    const running = startedTurn(mirror);
    if (Option.isSome(running)) {
      return yield* new SessionBusy({ sessionId: input.sessionId, turnId: running.value });
    }
    // The engine checks this for a change of model or runtime mode, and not
    // for a detach or a level cleared, which would end the work: checked here
    // first, so nothing is sent.
    if (
      (reload || clearsLevel) &&
      isBackgroundWorkPending(yield* reportedWork(input.sessionId, mirror))
    ) {
      return yield* new BackgroundWorkRunning({ sessionId: input.sessionId });
    }
    if (selection !== undefined) {
      yield* sendSettingsCommand(
        input.sessionId,
        {
          type: "thread.model-selection.set",
          commandId: commandId("model", `${input.sessionId}:${yield* uniqueKey}`),
          threadId,
          modelSelection: selection,
        },
        undefined,
      );
    }
    if (mode !== undefined) {
      const send = sendSettingsCommand(
        input.sessionId,
        {
          type: "thread.runtime-mode.set",
          commandId: commandId("mode", `${input.sessionId}:${yield* uniqueKey}`),
          threadId,
          runtimeMode: RUNTIME_MODES[mode],
        },
        mode,
      );
      yield* selection === undefined ? send : afterSending(send);
    }
    if (reload) {
      const sent = selection !== undefined || mode !== undefined;
      // A change of model or mode may have replaced them already.
      const current = sent ? yield* afterSending(liveProjection(input.sessionId)) : mirror;
      for (const [index, providerSessionId] of liveProviderSessions(current).entries()) {
        const detach = sendSettingsCommand(
          input.sessionId,
          {
            type: "provider-session.detach",
            commandId: commandId("tools", `${input.sessionId}:${yield* uniqueKey}`),
            threadId,
            providerSessionId: ProviderSessionId.make(providerSessionId),
            reason: "Tools changed.",
          },
          undefined,
        );
        yield* sent || index > 0 ? afterSending(detach) : detach;
      }
    }
  });

  // ---------------------------------------------------------------------------
  // Stop

  /**
   * Sends one command of a round of a Stop, resolved by its receipt as a
   * dispatch is (`sendByReceipt`). A refusal of a step that has become moot
   * (the run it cancels already ended, nothing the engine's stop targets can
   * still run, nor may) counts as done; any other is `StopRejected`, keyed by
   * the round, whose key it spends. A refused stop interrupted nothing, so a
   * live tool whose persistence no read of the item could decide keeps it
   * from being moot (`nothingToStop`), and the server sends a fresh round.
   */
  const sendStopStep = Effect.fnUntraced(function* (
    round: { readonly key: IdempotencyKey; readonly sessionId: SessionId },
    input: OrchestrationV2Command,
    isMoot: (mirror: Mirror, now: DateTime.Utc, held: ReadonlySet<string>) => boolean,
  ) {
    if ((yield* sendByReceipt(input)) === "applied") return;
    const mirror = yield* afterSending(projection(round.sessionId));
    yield* resolveTools(round.sessionId, mirror);
    const held = heldIn(round.sessionId, mirror);
    if (!isMoot(mirror, yield* DateTime.now, held)) {
      return yield* new StopRejected({ key: round.key });
    }
  });

  /**
   * The engine's stop, then a cancel per waiting run. Each command is answered
   * once the engine recorded it: the provider's interrupt runs after (**Read**
   * at `64fe9a6`, `dispatchThreadStop`), and the events say when it took.
   *
   * The engine's stop is sent whatever the session looks like: the server
   * stops every session it recorded as a target, and the engine's stop
   * reaches what the adapter cannot see whole. With no turn running, it
   * interrupts the latest run while that run's background work is pending,
   * stops the thread's delegated tasks, disarms a pending usage-limit
   * continuation and holds the queue (**Read**, `dispatchThreadStop`,
   * `derivePendingBackgroundWork`, `holdStoppedThread`).
   */
  const stop = Effect.fn("Engine.stop")(function* (input: {
    readonly key: IdempotencyKey;
    readonly sessionId: SessionId;
  }) {
    yield* liveProjection(input.sessionId);
    const threadId = ThreadId.make(input.sessionId);
    // The engine's stop ends the running turn and only holds the queue.
    yield* sendStopStep(
      input,
      {
        type: "thread.stop",
        commandId: commandId("stop", input.key),
        threadId,
        stopDelegatedTasks: true,
      },
      nothingToStop,
    );
    // J3 Bots' Stop also ends every turn that waits.
    yield* afterSending(
      Effect.gen(function* () {
        const held = yield* projection(input.sessionId);
        for (const run of queuedRuns(held)) {
          yield* sendStopStep(
            input,
            {
              type: "queued-run.cancel",
              commandId: commandId(`cancel-${run.id}`, input.key),
              threadId,
              runId: RunId.make(run.id),
            },
            (mirror) => {
              const now = mirror.runs.get(run.id);
              return now === undefined || isEnded(now) || now.status === "running";
            },
          );
        }
      }),
    );
  });

  /** Force stop of the turn whose stop its provider ignores (`Engine.forceStop`). */
  const forceStop = Effect.fn("Engine.forceStop")(function* (input: {
    readonly sessionId: SessionId;
    readonly turnId: TurnId;
  }) {
    yield* liveProjection(input.sessionId);
    yield* ready;
    yield* rpc["orchestration.forceStopThread"]({
      threadId: ThreadId.make(input.sessionId),
      runId: RunId.make(input.turnId),
    }).pipe(
      Effect.timeoutOrElse({
        duration: COMMAND_TIMEOUT,
        orElse: () => Effect.fail(new EngineIndeterminate()),
      }),
      Effect.catchTags({
        RpcClientError: () => Effect.fail(new EngineIndeterminate()),
        EnvironmentAuthorizationError: () => Effect.fail(new EngineUnavailable()),
        // A newer turn started: nothing ignores the stop the operator saw.
        OrchestrationV2ForceStopThreadError: (error) =>
          error.reason === "superseded" ? Effect.void : Effect.fail(new EngineUnavailable()),
      }),
      Effect.asVoid,
    );
  });

  /**
   * Releases a held queue, keyed by the hold it answers. The engine refuses a
   * resume while the session waits on a usage limit, whose continuation runs
   * first; that counts as done, since the hold is reported again when a turn
   * starts while it lasts. **Read** at `64fe9a6`, `Orchestrator.ts`,
   * `queue.resume`.
   */
  const resumeQueue = Effect.fn("Engine.resumeQueue")(function* (input: {
    readonly sessionId: SessionId;
    readonly hold: EventCursor;
  }) {
    yield* command({
      type: "queue.resume",
      commandId: commandId("resume", `${input.sessionId}:${input.hold}`),
      threadId: ThreadId.make(input.sessionId),
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthorizationError: () => Effect.fail(new EngineUnavailable()),
        OrchestrationV2DispatchCommandError: () => afterSending(liveProjection(input.sessionId)),
      }),
      Effect.asVoid,
    );
  });

  /**
   * The engine's continuation of a run that failed at a usage limit, sent
   * now (`Engine.continueAfterLimit`): a message whose run continues that
   * run (`manualContinuationOfRunId`), as T3 Code's own client sends to
   * continue a limited thread. The engine starts it at once, since no run is
   * active, whatever reset it armed: only a run already active makes a
   * message wait (**Read** at `64fe9a6`, `Orchestrator.ts`, `shouldQueue`
   * in the `message.dispatch` handler, L8872-8878). It words the run's
   * message itself, so the text sent is empty. Its own continuation then
   * finds a newer run than the one it armed for, and stops there
   * (`getLimitRecoveryCandidates` in `ProjectionStore.ts`, which takes only
   * the latest executed run). A refusal leaves a rejected receipt,
   * which a resend finds.
   */
  const continueAfterLimit = Effect.fn("Engine.continueAfterLimit")(function* (input: {
    readonly sessionId: SessionId;
    readonly turnId: TurnId;
  }) {
    yield* liveProjection(input.sessionId);
    const key = `${input.sessionId}:${input.turnId}`;
    const sent = yield* sendByReceipt({
      type: "message.dispatch",
      commandId: commandId("continue", key),
      threadId: ThreadId.make(input.sessionId),
      messageId: MessageId.make(`j3-continue:${input.turnId}`),
      text: "",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      manualContinuationOfRunId: RunId.make(input.turnId),
      createdBy: "system",
      creationSource: "server",
    });
    switch (sent) {
      case "applied":
        return "started" as const;
      case "rejected":
        return "refused" as const;
      case "mode-refused":
        // The run it continues ran in the session's mode, which the engine
        // took then; a ceiling lowered since refuses it as any other start.
        return "refused" as const;
    }
  });

  /**
   * Archives the session's thread, settled by its key's receipt. A refusal is
   * done when the thread is archived by now, as by an earlier archive whose
   * reply was lost; `SessionNotFound` when it is gone; and `RetireRejected`
   * otherwise: the engine refuses an archive while delegated tasks run there,
   * which the Stop before it only queued to end.
   */
  const archive = Effect.fnUntraced(function* (key: IdempotencyKey, sessionId: SessionId) {
    const sent = yield* sendByReceipt({
      type: "thread.archive",
      commandId: commandId("archive", key),
      threadId: ThreadId.make(sessionId),
    });
    if (sent === "applied") return;
    if (isRetired(yield* projection(sessionId))) return;
    return yield* new RetireRejected({ sessionId });
  });

  const retireSession = Effect.fn("Engine.retireSession")(function* (sessionId: SessionId) {
    // Fresh keys on every call: the engine keeps a refusal for its key, and a
    // refused Stop or archive may pass later.
    const key = IdempotencyKey.make(`retire:${sessionId}:${yield* uniqueKey}`);
    const retire = stop({ key, sessionId }).pipe(
      Effect.catchTag("StopRejected", () => Effect.fail(new RetireRejected({ sessionId }))),
      Effect.andThen(afterSending(archive(key, sessionId))),
    );
    // Already gone counts as retired.
    yield* retire.pipe(Effect.catchTag("SessionNotFound", () => Effect.void));
    // A retired session's streams end, and nothing resumes them.
    batches.forget(sessionId);
    sentSteers.forget(sessionId);
    yield* toolReads.forget(sessionId);
    yield* forgetDroppedLevel(sessionId);
  });

  // ---------------------------------------------------------------------------
  // Dispatch

  /**
   * The level each session's thread asked for that its model stopped taking,
   * dropped before a turn (`alignLevel`), until it is asked for again.
   */
  const droppedLevels = yield* Ref.make<
    ReadonlyMap<SessionId, ReadonlyArray<ProviderOptionSelection>>
  >(new Map());

  /**
   * Before a turn, the thread's level follows what the engine reports for its
   * model now. The engine passes a harness other than Claude Code the level
   * as it is, and a model that no longer takes it, as after an update of its
   * harness, fails the turn (**Read** at `64fe9a6`, `CodexAdapterV2.ts`
   * `startTurn`): the level is dropped, so the turn runs at the default, and
   * asked for again once the engine reports it again. Claude Code takes such
   * a level as its default itself. A model the engine does not report now is
   * left as it is.
   */
  const alignLevel = Effect.fnUntraced(function* (sessionId: SessionId, mirror: Mirror) {
    const selection = mirror.thread?.modelSelection;
    if (selection === undefined || (yield* isClaudeCode(selection.instanceId))) return;
    const model = (yield* SubscriptionRef.get(reported))
      .find((provider) => provider.instanceId === selection.instanceId)
      ?.models.find((candidate) => candidate.slug === selection.model);
    if (model === undefined) return;
    const asked = selection.options ?? [];
    const dropped = (yield* Ref.get(droppedLevels)).get(sessionId);
    const options = levelBeforeTurn(model, asked, dropped);
    if (options === undefined) return;
    // A change of level alone replaces no provider session, so the engine
    // has no background work to refuse it for; were it to, the turn goes as
    // it is.
    const sent = yield* sendSettingsCommand(
      sessionId,
      {
        type: "thread.model-selection.set",
        commandId: commandId("level", `${sessionId}:${yield* uniqueKey}`),
        threadId: ThreadId.make(sessionId),
        modelSelection: {
          instanceId: selection.instanceId,
          model: selection.model,
          ...(options.length === 0 ? {} : { options }),
        },
      },
      undefined,
    ).pipe(
      Effect.as(true),
      Effect.catchTag("BackgroundWorkRunning", () => Effect.succeed(false)),
    );
    if (!sent) return;
    yield* Ref.update(droppedLevels, (current) => {
      const next = new Map(current);
      if (options.length === 0) next.set(sessionId, asked);
      else next.delete(sessionId);
      return next;
    });
  });

  /** The thread's settings are the caller's again: nothing dropped is asked for. */
  const forgetDroppedLevel = (sessionId: SessionId) =>
    Ref.update(droppedLevels, (current) => {
      if (!current.has(sessionId)) return current;
      const next = new Map(current);
      next.delete(sessionId);
      return next;
    });

  const sendDispatch = Effect.fnUntraced(function* (input: DispatchInput) {
    const kind = input.delivery._tag;
    const attachments: Array<ChatAttachment> = input.attachments.map((attachment) => ({
      type: isInlineImage(attachment.mediaType) ? "image" : "file",
      id: attachment.stagedId,
      name: attachment.name,
      mimeType: attachment.mediaType,
      sizeBytes: attachment.size,
    }));
    const sentTo = yield* Ref.get(starts);
    const send = sendByReceipt({
      type: "message.dispatch",
      commandId: commandId("dispatch", input.key),
      threadId: ThreadId.make(input.sessionId),
      messageId: MessageId.make(messageIdFor(kind, input.key)),
      text: input.text,
      attachments,
      // A server message never releases a queue the engine holds, as an operator's would.
      createdBy: "system",
      creationSource: "server",
      ...(input.delivery._tag === "start"
        ? {
            dispatchMode: { type: "start_immediately" as const },
            ...(input.delivery.freshContext ? { freshContext: true } : {}),
          }
        : {
            dispatchMode: {
              type: "steer_active" as const,
              targetRunId: RunId.make(input.delivery.turnId),
            },
          }),
    });
    const sent =
      input.delivery._tag === "start"
        ? yield* send
        : yield* sentSteers.steer({
            sessionId: input.sessionId,
            key: input.key,
            target: input.delivery.turnId,
            send,
            refused: (answer) => answer !== "applied",
            told: Effect.forEach(
              [...(syncTargets.get(input.sessionId) ?? [])],
              (target) => Queue.offer(target.inputs, { _tag: "steers-changed" }),
              { discard: true },
            ),
          });
    if (sent === "rejected") return yield* new DispatchRejected({ key: input.key });
    if (sent === "mode-refused") {
      // Refused for the mode its turn would run in: its session's. A session
      // that cannot be read now leaves the refusal unnamed, for the recovery.
      const { thread } = yield* projection(input.sessionId).pipe(
        Effect.mapError(() => new EngineIndeterminate()),
      );
      if (thread === undefined) return yield* new EngineIndeterminate();
      return yield* permissionModeRefused(PERMISSION_MODES[thread.runtimeMode], sentTo);
    }
  });

  const dispatch = Effect.fn("Engine.dispatch")(function* (input: DispatchInput) {
    const before = yield* liveProjection(input.sessionId);
    if (knowsDispatch(before, input.key)) {
      return yield* Effect.die(new Error(`A first dispatch of a key already sent: ${input.key}`));
    }
    if (input.delivery._tag === "start") {
      const busy = activeTurn(before);
      if (Option.isSome(busy)) {
        return yield* new SessionBusy({ sessionId: input.sessionId, turnId: busy.value });
      }
      // Nothing of the dispatch has gone out yet: a lost answer to the
      // level's change leaves its key unsent, and the next first send aligns
      // the level again, which a resend would not.
      yield* alignLevel(input.sessionId, before).pipe(
        Effect.catchTag("EngineIndeterminate", () => Effect.fail(new EngineUnavailable())),
      );
    }
    yield* sendDispatch(input);
    const after = yield* projection(input.sessionId).pipe(
      Effect.mapError(() => new EngineIndeterminate()),
    );
    const disposition = dispositionOf(after, input.key);
    // Accepted, yet not in the engine's record: nothing more can be said.
    if (Option.isNone(disposition)) return yield* new EngineIndeterminate();
    return disposition.value;
  });

  /** No local check: the busy session may be this key's own turn. */
  const redispatch = Effect.fn("Engine.redispatch")(function* (input: DispatchInput) {
    yield* sendDispatch(input);
  });

  // ---------------------------------------------------------------------------
  // Attachments

  const stageAttachment = Effect.fn("Engine.stageAttachment")(function* (input: {
    readonly name: string;
    readonly mediaType: string;
    readonly size: number;
    readonly path: string;
  }) {
    yield* ready;
    // The server stages only metadata it normalized: anything else is its bug.
    const metadata = normalizeAttachmentMetadata(input);
    if (
      metadata === undefined ||
      metadata.name !== input.name ||
      metadata.mediaType !== input.mediaType
    ) {
      return yield* Effect.die(
        new Error(`Attachment metadata the engine would refuse: ${input.name}`),
      );
    }
    const request = yield* decodeUploadInput({
      type: isInlineImage(metadata.mediaType) ? "image" : "file",
      name: metadata.name,
      mimeType: metadata.mediaType,
      sizeBytes: input.size,
    }).pipe(Effect.orDie);
    const signed = yield* rpc["attachments.createUploadUrl"](request).pipe(
      Effect.timeoutOrElse({
        duration: COMMAND_TIMEOUT,
        orElse: () => Effect.fail(new EngineIndeterminate()),
      }),
      Effect.catchTags({
        RpcClientError: () => Effect.fail(new EngineIndeterminate()),
        EnvironmentAuthorizationError: () => Effect.fail(new EngineUnavailable()),
        AttachmentUploadSigningKeyError: () => Effect.fail(new EngineUnavailable()),
      }),
    );
    const bytes = yield* fs.readFile(input.path).pipe(Effect.orDie);
    const token = yield* currentToken;
    yield* upload(
      http,
      HttpClientRequest.post(`${baseUrl(options.port)}${signed.relativeUrl}`).pipe(
        HttpClientRequest.bearerToken(Redacted.value(token)),
        HttpClientRequest.bodyUint8Array(bytes, metadata.mediaType),
      ),
      { size: bytes.byteLength, commandTimeout: COMMAND_TIMEOUT },
    );
    const now = yield* DateTime.now;
    return {
      id: EngineAttachmentId.make(signed.attachmentId),
      usableUntil: DateTime.addDuration(now, STAGED_LIFETIME),
    };
  });

  // ---------------------------------------------------------------------------
  // Requests

  /** The request an answer is for, open or not, or `RequestClosed` if the engine has none. */
  const knownRequest = Effect.fnUntraced(function* (sessionId: SessionId, requestId: RequestId) {
    const found = findRequest(yield* liveProjection(sessionId), requestId);
    if (Option.isNone(found)) return yield* new RequestClosed({ requestId });
    return found.value;
  });

  /**
   * Sends an answer to an approval or a question, settled by its key's receipt
   * as a dispatch is (`sendByReceipt`). The engine replays a command id it
   * already applied (**Read**, `64fe9a6`, `Orchestrator.ts`), so a retry with
   * the same key succeeds even after the answer closed the request. A refusal
   * is final for the key, since the engine keeps its rejected receipt:
   * `RequestClosed` when the request is no longer pending, `AnswerRejected`
   * when it still is.
   */
  const sendAnswer = Effect.fnUntraced(function* (
    key: IdempotencyKey,
    sessionId: SessionId,
    requestId: RequestId,
    input: OrchestrationV2Command,
  ) {
    if ((yield* sendByReceipt(input)) === "applied") return;
    const now = findRequest(yield* afterSending(projection(sessionId)), requestId);
    return yield* Option.isSome(now) && now.value.closed === undefined
      ? new AnswerRejected({ key, requestId })
      : new RequestClosed({ requestId });
  });

  const respond = Effect.fn("Engine.respond")(function* (input: {
    readonly key: IdempotencyKey;
    readonly sessionId: SessionId;
    readonly requestId: RequestId;
    readonly response: RequestResponse;
  }) {
    const { answerTo, request } = yield* knownRequest(input.sessionId, input.requestId);
    const response = input.response;
    // The caller's bug, not the engine's.
    const misuse = () =>
      Effect.die(new Error(`A ${response._tag} response cannot answer request ${input.requestId}`));
    const threadId = ThreadId.make(input.sessionId);
    const commandIdOf = commandId("respond", input.key);
    switch (response._tag) {
      case "approval":
        if (answerTo._tag !== "runtime-request" || request._tag !== "approval")
          return yield* misuse();
        return yield* sendAnswer(input.key, input.sessionId, input.requestId, {
          type: "runtime-request.respond",
          commandId: commandIdOf,
          threadId,
          requestId: RuntimeRequestId.make(answerTo.requestId),
          decision: APPROVAL_DECISIONS[response.decision],
        });
      case "question": {
        if (answerTo._tag !== "user-input" || request._tag !== "question") return yield* misuse();
        const answers = engineAnswersOf(answerTo.questions, response.answers);
        if (answers === undefined) return yield* misuse();
        return yield* sendAnswer(input.key, input.sessionId, input.requestId, {
          type: "runtime-request.respond",
          commandId: commandIdOf,
          threadId,
          requestId: RuntimeRequestId.make(answerTo.requestId),
          answers,
        });
      }
    }
  });

  /**
   * One secret submission per request at a time, so a second submission sees
   * the request closed. The engine also takes one answer at a time, across
   * every request, and a later answer to the same request finds it answered
   * (**Read** at `64fe9a6`, `SecretRequests.answer`, `answerLock`).
   */
  const secretLocks = new Map<string, { readonly lock: Semaphore.Semaphore; holders: number }>();
  const withSecretLock = <A, E, R>(key: string, effect: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.gen(function* () {
        const existing = secretLocks.get(key);
        if (existing !== undefined) {
          existing.holders += 1;
          return existing;
        }
        const created = { lock: yield* Semaphore.make(1), holders: 1 };
        secretLocks.set(key, created);
        return created;
      }),
      (entry) => entry.lock.withPermit(effect),
      (entry) =>
        Effect.sync(() => {
          entry.holders -= 1;
          if (entry.holders === 0) secretLocks.delete(key);
        }),
    );

  const respondSecret = Effect.fn("Engine.respondSecret")(function* (input: {
    readonly sessionId: SessionId;
    readonly requestId: RequestId;
    readonly answer: SecretAnswer;
  }) {
    yield* withSecretLock(
      `${input.sessionId}:${input.requestId}`,
      Effect.gen(function* () {
        const found = yield* knownRequest(input.sessionId, input.requestId);
        // Answered once by nature: an answered request, or one that is no secret, is closed to it.
        if (found.answerTo._tag !== "secret" || found.closed !== undefined) {
          return yield* new RequestClosed({ requestId: input.requestId });
        }
        const answer = secretAnswerFor(found.answerTo.fieldNames, input.answer);
        if (answer === undefined) {
          return yield* new SecretAnswerMismatch({ requestId: input.requestId });
        }
        yield* rpc["secrets.answerRequest"]({
          threadId: ThreadId.make(input.sessionId),
          turnItemId: TurnItemId.make(found.answerTo.turnItemId),
          answer,
        }).pipe(
          Effect.timeoutOrElse({
            duration: COMMAND_TIMEOUT,
            orElse: () => Effect.fail(new EngineIndeterminate()),
          }),
          Effect.catchTags({
            RpcClientError: () => Effect.fail(new EngineIndeterminate()),
            EnvironmentAuthorizationError: () => Effect.fail(new EngineUnavailable()),
            SecretRequestError: (error) =>
              error.reason === "already_answered" ||
              error.reason === "not_found" ||
              error.reason === "agent_stopped"
                ? Effect.fail(new RequestClosed({ requestId: input.requestId }))
                : refused(error),
          }),
        );
      }),
    );
  });

  // ---------------------------------------------------------------------------
  // Events

  /** Open `events` streams per session, for `synchronize`. */
  const syncTargets = new Map<string, Set<SyncTarget>>();

  const events = (input: { readonly sessionId: SessionId; readonly after: EventCursor | null }) =>
    Stream.callback<SessionEvent, SessionNotFound | EngineIncompatible>((output) =>
      Effect.gen(function* () {
        const threadId = ThreadId.make(input.sessionId);
        const stream = (yield* Random.nextIntBetween(0, 2 ** 31 - 1)).toString(36);
        const target: SyncTarget = {
          inputs: yield* Queue.unbounded<LoopInput>(),
          closed: yield* Deferred.make<void>(),
        };
        const inputs = target.inputs;
        const targets = syncTargets.get(input.sessionId) ?? new Set<SyncTarget>();
        targets.add(target);
        syncTargets.set(input.sessionId, targets);
        yield* Effect.addFinalizer(() =>
          Deferred.succeed(target.closed, undefined).pipe(
            Effect.andThen(Effect.sync(() => targets.delete(target))),
          ),
        );

        batches.open(input.sessionId);
        const resumed = batches.resume(input.sessionId, input.after);
        let mirror = resumed?.mirror ?? emptyMirror();
        /** What this stream has told; undefined until its first state went out. */
        let view: View | undefined = resumed?.view;
        /** The engine sequence the mirror is at. */
        let sequence = resumed?.sequence ?? -1;
        let lastCursor: EventCursor | null = resumed?.lastCursor ?? null;
        /** Where the last batch this stream emitted stands. */
        let lastPlace: BatchPlace | undefined;

        const emit = Effect.fnUntraced(function* (bodies: ReadonlyArray<EventBody>) {
          if (bodies.length === 0 || view === undefined) return;
          const at = DateTime.makeUnsafe(yield* Clock.currentTimeMillis);
          const position = Math.max(sequence, 0);
          const place: BatchPlace = {
            sequence: position,
            part: lastPlace?.sequence === position ? lastPlace.part + 1 : 0,
          };
          lastPlace = place;
          const emitted = bodies.map((body, index): SessionEvent => ({
            ...body,
            cursor: cursorFor(place, index, bodies.length, stream),
            at,
          }));
          batches.keep(input.sessionId, stream, place, {
            mirror: copyMirror(mirror),
            view: copyView(view),
            events: emitted,
          });
          for (const event of emitted) {
            lastCursor = event.cursor;
            yield* Queue.offer(output, event);
          }
        });

        /**
         * A whole state in one `replaced`. The first of a stream that cannot
         * replay carries history when the caller had a cursor; any later one,
         * a reconnect the engine answered with a snapshot, always does: the
         * caller cannot tell what the gap held.
         */
        const replace = Effect.fnUntraced(function* (history: boolean) {
          const now = DateTime.makeUnsafe(yield* Clock.currentTimeMillis);
          const replaced = replacement(
            mirror,
            history,
            now,
            batches.toldHandoffs(input.sessionId),
            yield* providerReads,
            heldIn(input.sessionId, mirror),
          );
          view = replaced.view;
          yield* emit([replaced.event]);
        });

        /** Tells what changed since the subscriber was last told. */
        const tell = Effect.gen(function* () {
          const told = view;
          if (told === undefined) return;
          yield* emit(
            diff(
              mirror,
              told,
              DateTime.makeUnsafe(yield* Clock.currentTimeMillis),
              yield* providerReads,
              heldIn(input.sessionId, mirror),
            ),
          );
        });

        /** Applies one engine stream item to the mirror and tells what changed. */
        const handle = Effect.fnUntraced(function* (item: OrchestrationV2ThreadStreamItem) {
          switch (item.kind) {
            case "snapshot": {
              if (item.snapshotSequence <= sequence && view !== undefined) return;
              mirror = mirrorOf(item.projection, mirror);
              sequence = item.snapshotSequence;
              yield* digestToolCalls(mirror);
              yield* replace(view !== undefined || input.after !== null);
              return;
            }
            case "event": {
              if (item.sequence <= sequence) return;
              sequence = item.sequence;
              const notice = freshNotice(mirror, item.event);
              if (notice !== undefined) {
                yield* logNotice(notice, input.sessionId, (yield* providerReads).redact);
              }
              if (!applyEvent(mirror, item.event) || view === undefined) return;
              yield* digestToolCalls(mirror);
              yield* tell;
              return;
            }
            default:
              return;
          }
        });

        /** Held file changes asked for, by item id and version: each version is asked for once. */
        const asked = new Set<string>();
        /**
         * The read of each live tool's persistence this stream asked for, by
         * item id, while the item stays live: a tool is asked for once at a
         * time, and only the latest read's answer counts.
         */
        const toolAsks = new Map<string, number>();
        let lastAsk = 0;

        /**
         * Fetches, off the loop, each file change an open approval holds back
         * without its diff, once per version of the item. Only a fetched item
         * comes back to the loop: a fetch that fails or takes longer than
         * `FETCH_TIMEOUT` leaves the card a summary, and is not tried again.
         * Each live dynamic tool whose input the stream summarized is read
         * too, for its persistence: one whose read failed is asked for again
         * on a pass here, which every event and every catch-up runs, once its
         * backoff passed, and until one succeeds or the reads give up the
         * tool counts as pending. The stream, which has every event in order,
         * is what prunes the session's reads, by what its mirror shows ended.
         * A tool that ended, or left the mirror, loses what this stream
         * learned of it and its read: should it be reopened, it is read again,
         * and the answer of a read asked for before counts for nothing.
         */
        const fetchChanges = Effect.fnUntraced(function* () {
          yield* toolReads.prune(input.sessionId, sequence, (itemId) =>
            isEndedTool(mirror, itemId),
          );
          const gone = (itemId: string) => !mirror.items.has(itemId) || isEndedTool(mirror, itemId);
          for (const itemId of toolAsks.keys()) if (gone(itemId)) toolAsks.delete(itemId);
          for (const itemId of mirror.toolPersistence.keys()) {
            if (gone(itemId)) mirror.toolPersistence.delete(itemId);
          }
          for (const itemId of toolsToResolve(mirror)) {
            if (toolAsks.has(itemId)) continue;
            const ask = ++lastAsk;
            toolAsks.set(itemId, ask);
            yield* toolPersistence(input.sessionId, itemId).pipe(
              Effect.flatMap(
                Option.match({
                  onNone: () =>
                    Effect.sync(() => {
                      if (toolAsks.get(itemId) === ask) toolAsks.delete(itemId);
                    }),
                  onSome: (persistence) =>
                    Queue.offer(inputs, { _tag: "tool", itemId, ask, persistence }),
                }),
              ),
              Effect.forkScoped,
            );
          }
          for (const change of changesToFetch(mirror)) {
            const key = `${change.id}@${DateTime.toEpochMillis(change.updatedAt)}`;
            if (asked.has(key)) continue;
            asked.add(key);
            yield* rpc["orchestration.getTurnItem"]({ threadId, itemId: change.id }).pipe(
              Effect.timeoutOption(FETCH_TIMEOUT),
              Effect.flatMap((fetched) => {
                const item = Option.getOrUndefined(fetched)?.item;
                return item?.type === "file_change"
                  ? Queue.offer(inputs, { _tag: "fetched", item })
                  : Effect.void;
              }),
              Effect.ignore,
              Effect.forkScoped,
            );
          }
        });

        const subscribe = (marker: boolean) =>
          rpc["orchestration.subscribeThread"]({
            threadId,
            ...(sequence < 0 ? {} : { afterSequence: sequence }),
            ...(marker ? { requestCompletionMarker: true } : {}),
          });

        /** Feeds the main engine subscription into the loop, resubscribing after a loss. */
        const pump = Effect.gen(function* () {
          while (true) {
            const lost = yield* subscribe(false).pipe(
              Stream.runForEach((item) => Queue.offer(inputs, { _tag: "item", item })),
              Effect.as<LoopInput>({ _tag: "lost" }),
              Effect.catchTags({
                OrchestrationV2GetThreadProjectionError: (error) =>
                  Effect.succeed<LoopInput>({ _tag: isMissingThread(error) ? "missing" : "lost" }),
              }),
              Effect.orElseSucceed((): LoopInput => ({ _tag: "lost" })),
            );
            yield* Queue.offer(inputs, lost);
            if (lost._tag === "missing") return;
            // Wait for the engine before asking again; the socket reconnects on its own.
            yield* Effect.sleep(Duration.millis(500));
            yield* stateChanges(state).pipe(
              Stream.filter(
                (current) => current._tag === "ready" || current._tag === "incompatible",
              ),
              Stream.take(1),
              Stream.runDrain,
            );
          }
        });

        // A resume from a kept batch tells first what the stream emitted after the cursor at its
        // engine sequence. An approval still open may have been told only as a summary: its
        // change is fetched now, since the engine has nothing new to send for it.
        if (resumed !== undefined) {
          for (const event of resumed.replay) yield* Queue.offer(output, event);
          yield* fetchChanges();
        }
        yield* Effect.forkScoped(pump);

        /**
         * Catches up to the engine's completion marker on a second
         * subscription. Without the marker in time, the catch-up failed: no
         * `synchronized` goes out.
         */
        const catchUp = Effect.fnUntraced(function* (token: SyncToken) {
          let marked = false;
          const outcome = yield* subscribe(true).pipe(
            Stream.takeUntil((item) => item.kind === "synchronized"),
            Stream.runForEach((item) =>
              item.kind === "synchronized"
                ? Effect.sync(() => {
                    marked = true;
                  })
                : // Whole or not at all: a cancelled catch-up never leaves
                  // the mirror ahead of what this stream emitted.
                  Effect.uninterruptible(handle(item)),
            ),
            Effect.timeoutOption(SYNC_TIMEOUT),
            Effect.map((caught) => (Option.isSome(caught) && marked ? "marked" : "late")),
            Effect.catchTag("OrchestrationV2GetThreadProjectionError", (error) =>
              Effect.succeed(isMissingThread(error) ? ("missing" as const) : ("lost" as const)),
            ),
            Effect.orElseSucceed(() => "lost" as const),
          );
          if (outcome === "missing" || isOver(mirror)) {
            return yield* new SessionNotFound({ sessionId: input.sessionId });
          }
          if (outcome !== "marked" || lastCursor === null) return yield* new EngineUnavailable();
          yield* Queue.offer(output, {
            _tag: "synchronized",
            token,
            backgroundWork: yield* reportedWork(input.sessionId, mirror),
            runnableTurns: runnableTurns(mirror, heldIn(input.sessionId, mirror)),
            cursor: lastCursor,
            at: DateTime.makeUnsafe(yield* Clock.currentTimeMillis),
          });
        });

        /** The engine has no record of the session's thread, or deleted or archived it. */
        const gone = Effect.suspend(() => {
          batches.forget(input.sessionId);
          sentSteers.forget(input.sessionId);
          return toolReads
            .forget(input.sessionId)
            .pipe(
              Effect.andThen(
                Queue.fail(output, new SessionNotFound({ sessionId: input.sessionId })),
              ),
            );
        });

        while (true) {
          const next = yield* Queue.take(inputs);
          switch (next._tag) {
            case "missing":
              return yield* gone;
            case "lost": {
              const current = yield* SubscriptionRef.get(state);
              if (current._tag === "incompatible") {
                return yield* Queue.fail(
                  output,
                  new EngineIncompatible({
                    runningVersion: current.runningVersion,
                    pinnedVersion: pin.version,
                  }),
                );
              }
              break;
            }
            case "item":
              yield* handle(next.item);
              if (isOver(mirror)) return yield* gone;
              yield* fetchChanges();
              break;
            case "tool":
              // Asked for before the tool ended, or before a later read: it
              // says nothing of the tool as it is now.
              if (toolAsks.get(next.itemId) !== next.ask) break;
              // No session event is made of it: only `backgroundWorkOf` reads it.
              mirror.toolPersistence.set(next.itemId, next.persistence);
              break;
            case "fetched":
              // The approval may have closed, or its item moved on, since it was asked for: the
              // card changes only while the approval is open and holds the item at that version.
              if (keepFetched(mirror, next.item)) yield* tell;
              break;
            case "steers-changed":
              // A run's end a steer held may be told now.
              yield* tell;
              break;
            case "sync":
              if (yield* Deferred.isDone(next.abandoned)) break;
              yield* catchUp(next.token).pipe(
                Effect.matchEffect({
                  onFailure: (error) => Deferred.fail(next.done, error),
                  onSuccess: () => Deferred.succeed(next.done, undefined),
                }),
                Effect.raceFirst(Deferred.await(next.abandoned)),
              );
              if (isOver(mirror)) return yield* gone;
              yield* fetchChanges();
              break;
          }
        }
      }),
    );

  const synchronize = Effect.fn("Engine.synchronize")(function* (input: {
    readonly sessionId: SessionId;
    readonly token: SyncToken;
  }) {
    yield* liveProjection(input.sessionId);
    yield* Effect.forEach(
      [...(syncTargets.get(input.sessionId) ?? [])],
      (target) =>
        Effect.gen(function* () {
          const done = yield* Deferred.make<void, EngineUnavailable | SessionNotFound>();
          const abandoned = yield* Deferred.make<void>();
          yield* Queue.offer(target.inputs, { _tag: "sync", token: input.token, done, abandoned });
          // A stream that closes owes no marker any more.
          yield* Effect.raceFirst(Deferred.await(done), Deferred.await(target.closed)).pipe(
            // Given up on, by the caller or the timeout: the loop drops it.
            Effect.onInterrupt(() => Deferred.succeed(abandoned, undefined)),
          );
        }),
      { concurrency: "unbounded", discard: true },
    ).pipe(
      // Past its own catch-up, a stream may be behind on what it emits.
      Effect.timeoutOrElse({
        duration: Duration.sum(SYNC_TIMEOUT, SYNC_TIMEOUT),
        orElse: () => Effect.fail(new EngineUnavailable()),
      }),
    );
  });

  // ---------------------------------------------------------------------------
  // Status and console

  /**
   * The providers whose instance the engine replaced recently, for
   * `setHarnessExecutable`: each reads as within its first check, as after
   * the engine became ready, until `FIRST_CHECK_BUDGET` has passed since.
   */
  const replaced = yield* SubscriptionRef.make<ReadonlySet<ProviderId>>(new Set());
  const lifetime = yield* Effect.scope;
  const markReplaced = Effect.fn("Engine.markReplaced")(function* (providerId: ProviderId) {
    yield* SubscriptionRef.update(replaced, (current) => new Set([...current, providerId]));
    yield* Effect.sleep(FIRST_CHECK_BUDGET).pipe(
      Effect.andThen(
        SubscriptionRef.update(
          replaced,
          (current) => new Set([...current].filter((each) => each !== providerId)),
        ),
      ),
      Effect.forkIn(lifetime),
    );
  });

  /**
   * Every report the engine sends, from a subscription opened again a few
   * seconds after it ends or fails, for as long as the engine is ready.
   */
  const reports = Stream.suspend(() =>
    rpc["subscribeServerConfig"]({ workspaceSnapshotsOnDemand: true }),
  ).pipe(
    Stream.map(providersOfEvent),
    Stream.filter((providers) => providers !== undefined),
    Stream.catchCause(() => Stream.empty),
    Stream.repeat(Schedule.spaced(PROVIDER_RESUBSCRIBE)),
  );
  // Why a ready engine cannot run a provider goes to J3 Bots' log, in the
  // engine's words, once each time it changes and again after each start:
  // the server's log is where the operator reads what the clients word as
  // "found, but it failed to start", and the engine's console is not kept.
  const logged = yield* Ref.make<ReadonlyMap<ProviderId, string>>(new Map());
  /** The updates asked of the engine since it last became ready (`UpdateRequest`). */
  const updates = yield* SubscriptionRef.make<ReadonlyMap<ProviderId, UpdateRequest>>(new Map());
  const setUpdate = (providerId: ProviderId, request: UpdateRequest | undefined) =>
    SubscriptionRef.update(updates, (current) => {
      const next = new Map(current);
      if (request === undefined) next.delete(providerId);
      else next.set(providerId, request);
      return next;
    });
  const logProblems = Effect.fn("Engine.logProviderProblems")(function* (
    engineProviders: ReadonlyArray<ReportedProvider>,
  ) {
    const now = providerProblems(yield* SubscriptionRef.get(providers), engineProviders);
    const before = yield* Ref.getAndSet(logged, now);
    for (const [id, line] of now) {
      if (before.get(id) !== line) {
        yield* Effect.logWarning(`The engine cannot run a provider: ${line}`);
      }
    }
  });
  yield* stateChanges(state).pipe(
    // An engine that is not ready reports nothing: a report from before it
    // left is not kept for when it is back.
    Stream.switchMap((current) =>
      current._tag === "ready"
        ? Stream.unwrap(
            Effect.map(secrets, (known) =>
              reports.pipe(
                Stream.map((providers) => withoutSecrets(providers, known)),
                Stream.tap(logProblems),
              ),
            ),
          )
        : Stream.fromEffect(
            Effect.as(
              Effect.andThen(Ref.set(logged, new Map()), SubscriptionRef.set(updates, new Map())),
              [] as ReadonlyArray<ReportedProvider>,
            ),
          ),
    ),
    Stream.runForEach((providers) => SubscriptionRef.set(reported, providers)),
    Effect.forkScoped,
  );

  /** When each provider whose check timed out is checked again next (`recheckWhileTimedOut`). */
  const rechecks = yield* SubscriptionRef.make<ReadonlyMap<ProviderId, DateTime.Utc>>(new Map());
  const engineStatus = Stream.zipLatestAll(
    withFirstCheckBudget(stateChanges(state)),
    SubscriptionRef.changes(reported),
    SubscriptionRef.changes(updates),
    SubscriptionRef.changes(replaced),
    SubscriptionRef.changes(rechecks),
    SubscriptionRef.changes(providers),
  ).pipe(
    Stream.map(
      ([
        { state: current, firstCheck },
        engineProviders,
        requests,
        rebuilt,
        nextChecks,
        ours,
      ]): EngineStatus => {
        switch (current._tag) {
          case "ready":
            return {
              state: { _tag: "ready" },
              pinnedVersion: pin.version,
              providers: providerStatuses(
                ours,
                engineProviders,
                (providerId) => firstCheck || rebuilt.has(providerId),
                requests,
                nextChecks,
              ),
            };
          case "starting":
            return {
              state:
                current.install === undefined
                  ? { _tag: "starting" }
                  : { _tag: "starting", install: current.install },
              pinnedVersion: pin.version,
              providers: [],
            };
          case "incompatible":
            return {
              state: { _tag: "incompatible", runningVersion: current.runningVersion },
              pinnedVersion: pin.version,
              providers: [],
            };
          case "unavailable":
            return {
              state:
                current.installFailure === undefined
                  ? { _tag: "unavailable", reason: current.reason }
                  : {
                      _tag: "unavailable",
                      reason: current.reason,
                      installFailure: current.installFailure,
                    },
              pinnedVersion: pin.version,
              providers: [],
            };
        }
      },
    ),
  );
  const status = engineStatus.pipe(Stream.changesWith(sameStatus));

  /**
   * The engine's own refresh of one instance, bypassing what it cached, as
   * its web interface's Refresh does (**Read** at `64fe9a6`,
   * `server.refreshProviders` in `contracts/src/rpc.ts`). Its answer is not
   * read: what the check finds arrives on the config stream like any other.
   */
  const recheckProvider = Effect.fn("Engine.recheckProvider")(function* (providerId: ProviderId) {
    yield* ready;
    yield* rpc["server.refreshProviders"]({
      instanceId: ProviderInstanceId.make(instanceIdFor(providerId)),
      fresh: true,
    }).pipe(
      Effect.timeoutOrElse({
        duration: RECHECK_TIMEOUT,
        orElse: () => Effect.fail(new EngineUnavailable()),
      }),
      Effect.catchTags({
        RpcClientError: () => Effect.fail(new EngineUnavailable()),
        EnvironmentAuthorizationError: () => Effect.fail(new EngineUnavailable()),
        ProviderSetupError: (error) =>
          Effect.logWarning("The engine refused to check a provider again", error).pipe(
            Effect.annotateLogs({ providerId }),
          ),
      }),
    );
  });

  // A provider whose check timed out, as one run while the machine was busy
  // starting, is checked again on its own, without restarting the engine
  // (`RECHECK_DELAYS`), until a check does not time out or the engine stops
  // being ready, which starts a first check of its own when it is back.
  // Again for each provider J3 Bots runs now: a change of the list starts over.
  yield* SubscriptionRef.changes(providers).pipe(
    Stream.switchMap((ours) =>
      Stream.fromEffect(
        Effect.forEach(
          ours,
          (provider) =>
            recheckWhileTimedOut(
              Stream.zipLatestAll(
                withFirstCheckBudget(stateChanges(state)),
                SubscriptionRef.changes(reported),
                SubscriptionRef.changes(replaced),
              ).pipe(
                Stream.map(
                  ([{ state: current, firstCheck }, engineProviders, rebuilt]) =>
                    current._tag === "ready" &&
                    checkTimedOut(
                      provider,
                      engineProviders.find(
                        (candidate) => candidate.instanceId === instanceIdFor(provider.id),
                      ),
                      firstCheck || rebuilt.has(provider.id),
                    ),
                ),
              ),
              recheckProvider(provider.id),
              (at) =>
                SubscriptionRef.update(rechecks, (current) => {
                  const next = new Map(current);
                  if (at === null) next.delete(provider.id);
                  else next.set(provider.id, at);
                  return next;
                }),
            ),
          { concurrency: "unbounded", discard: true },
        ),
      ),
    ),
    Stream.runDrain,
    Effect.forkScoped,
  );

  /** Where an update runs once asked for: the engine's, so it ends with it. */
  const engineScope = yield* Effect.scope;

  /**
   * The engine's own update of a harness (**Read** at `64fe9a6`,
   * `server.updateProvider`, `ProviderMaintenanceRunner.updateProvider`): it
   * waits for the sessions of that harness that are opening, keeps new ones
   * waiting, runs the maker's update command (`claude update`, `codex
   * update`, or npm for a harness npm installed) and checks the harness
   * again, reporting each step as the instance's `updateState`. It answers
   * only once all that ends, which can take minutes, so it runs on its own
   * and this answers once it is asked. The request has no deadline of its
   * own, and neither has the engine's update: an installer stopped mid-install
   * leaves the harness half replaced, so the engine runs the update in its own
   * scope, with no timeout, and only its shutdown stops it; a dropped request
   * does not (**Read** at `64fe9a6`, `providerMaintenanceRunner.ts`, the
   * update forked into the service's scope and its `Effect.onInterrupt`). The
   * request ends with the connection. A refusal to start, and a request lost
   * on the way, for which the engine reports no state, are kept as the
   * adapter's (`UpdateRequest`).
   */
  const updateProvider = Effect.fn("Engine.updateProvider")(function* (providerId: ProviderId) {
    yield* ready;
    const provider = (yield* SubscriptionRef.get(providers)).find(
      (candidate) => candidate.id === providerId,
    );
    // Only Claude Code and Codex have versions (`versionOf`); the server asks for nothing else.
    if (provider === undefined || provider.harness === "acp-command") return;
    const askedAt = yield* Clock.currentTimeMillis;
    yield* setUpdate(providerId, { _tag: "asked", askedAt });
    yield* rpc["server.updateProvider"]({
      provider: ProviderDriverKind.make(driverOf(provider.harness)),
      instanceId: ProviderInstanceId.make(instanceIdFor(providerId)),
    }).pipe(
      Effect.andThen(setUpdate(providerId, undefined)),
      Effect.catchTags({
        ServerProviderUpdateError: (error) =>
          Effect.flatMap(secrets, (known) => {
            const detail = redact(error.reason, known);
            return Effect.logWarning("The engine refused to update a provider", detail).pipe(
              Effect.andThen(setUpdate(providerId, { _tag: "refused", askedAt, detail })),
            );
          }),
        RpcClientError: () =>
          Effect.logWarning("An update's request to the engine, or its answer, was lost").pipe(
            Effect.andThen(setUpdate(providerId, { _tag: "refused", askedAt, detail: null })),
          ),
        EnvironmentAuthorizationError: () =>
          Effect.logWarning("The engine refused J3 Bots' credential for an update").pipe(
            Effect.andThen(setUpdate(providerId, { _tag: "refused", askedAt, detail: null })),
          ),
      }),
      Effect.annotateLogs({ providerId }),
      Effect.forkIn(engineScope),
    );
  });

  /**
   * One mutation of the engine's own settings: an instance upserted, as
   * provisioning writes it, or removed. The engine saves it and answers; a
   * watcher of its own then closes the instance that changed, ending what
   * ran on it, and builds it again from the new entry (**Read** at
   * `64fe9a6`, `ProviderInstanceRegistryHydration.ts`, `layerSettingsWatcher`,
   * and `ProviderInstanceRegistry.ts`, `makeReconcile`, which closes the old
   * instance's scope before it builds the new one). A change of only the
   * display name or accent colour keeps the instance (`runtimeEqual`). The
   * mutation alone, with an empty patch, needs only the `providers:manage`
   * scope (**Read**, `RpcAuthorization.ts`). The entry's secret variables are
   * marked redacted, which keeps the values the engine stores (**Read**,
   * `settingsSecrets.ts`, `mapSettingsSecrets`).
   */
  const mutateInstance = (mutation: InstanceMutation) =>
    rpc["server.updateSettings"]({ patch: {}, providerInstanceMutation: mutation }).pipe(
      Effect.timeoutOrElse({
        duration: COMMAND_TIMEOUT,
        orElse: () => Effect.fail(new EngineIndeterminate()),
      }),
      Effect.catchTags({
        RpcClientError: () => Effect.fail(new EngineIndeterminate()),
        EnvironmentAuthorizationError: () => Effect.fail(new EngineUnavailable()),
        ServerSettingsError: () => Effect.fail(new EngineIndeterminate()),
      }),
    );

  /** How each provider's instance is written while the engine runs: with the executables it runs or is switching to. */
  const liveSpecOf = Effect.gen(function* () {
    const switching = yield* Ref.get(switchingTo);
    return switching === null ? yield* specOf : instanceSpecOf(options.toolBridge, switching);
  });

  /**
   * Every provider of `harness` that runs J3 Bots' copy, upserted to run
   * `executable` instead. So the answer does not say the engine runs the new
   * executable yet: a check of each rebuilt instance that reports `version`
   * does, and `setHarnessExecutable` waits for it, up to the first check's
   * budget.
   */
  const upsertExecutable = Effect.fn("Engine.upsertExecutable")(function* (input: {
    readonly harness: CopiedHarness;
    readonly executable: string | undefined;
  }) {
    const before = yield* Ref.get(executables);
    const followers = (yield* SubscriptionRef.get(providers)).filter(
      (provider) => provider.harness === input.harness && provider.binaryPath === undefined,
    );
    const pending = yield* Ref.get(unsettled);
    const settled = followers.every((provider) => !pending.has(provider.id));
    if (before[input.harness] === input.executable && settled) return null;
    // Starting, the engine may have been given the executable before; down,
    // its next start is. Either way it cannot say now which one it runs.
    if ((yield* SubscriptionRef.get(state))._tag !== "ready") {
      return yield* new EngineUnavailable();
    }
    const next = { ...before, [input.harness]: input.executable };
    yield* Ref.set(switchingTo, next);
    const spec = instanceSpecOf(options.toolBridge, next);
    const sent: Array<string> = [];
    for (const provider of followers) {
      const instance = spec(provider);
      yield* Ref.update(unsettled, (now) => new Set([...now, provider.id]));
      yield* mutateInstance({
        operation: "upsert",
        instanceId: instance.instanceId,
        instance: instanceEntry(path, yield* provisionInput, instance, yield* Ref.get(provisioned)),
      });
      yield* markReplaced(provider.id);
      // One turned off runs nothing, and the engine reports it not installed.
      if (provider.enabled) sent.push(instance.instanceId);
    }
    return { next, instanceIds: sent, providerIds: followers.map((provider) => provider.id) };
  }, provisioning.withPermits(1));

  const setHarnessExecutable = Effect.fn("Engine.setHarnessExecutable")(function* (input: {
    readonly harness: CopiedHarness;
    readonly executable: string | null;
    readonly version: string | null;
  }) {
    const sentAt = yield* Clock.currentTimeMillis;
    const sent = yield* upsertExecutable({
      harness: input.harness,
      executable: input.executable ?? undefined,
    }).pipe(Effect.onError(() => Ref.set(switchingTo, null)));
    if (sent === null) return;
    const { version } = input;
    const shown = (instanceId: string) => (each: ReportedProvider) =>
      reportShowsExecutable(each, { instanceId, since: sentAt, version });
    yield* SubscriptionRef.changes(reported).pipe(
      Stream.filter((engineProviders) =>
        sent.instanceIds.every((instanceId) => engineProviders.some(shown(instanceId))),
      ),
      Stream.runHead,
      Effect.timeoutOrElse({
        duration: FIRST_CHECK_BUDGET,
        // What the engine last said of each instance, so the log says why it did not count.
        orElse: () =>
          SubscriptionRef.get(reported).pipe(
            Effect.flatMap((engineProviders) =>
              Effect.logWarning(
                "The engine did not show it runs a harness's new executable in time",
                {
                  harness: input.harness,
                  version,
                  instances: sent.instanceIds.map((instanceId) => {
                    const last = engineProviders.find((each) => each.instanceId === instanceId);
                    return {
                      instanceId,
                      last: last === undefined ? null : reportFacts(last, version),
                    };
                  }),
                },
              ),
            ),
            Effect.andThen(Effect.fail(new EngineIndeterminate())),
          ),
      }),
      Effect.onExit(() => Ref.set(switchingTo, null)),
    );
    yield* Ref.set(executables, sent.next);
    yield* Ref.update(
      unsettled,
      (now) => new Set([...now].filter((each) => !sent.providerIds.includes(each))),
    );
  });

  /**
   * The providers from now on (`Engine.setProviders`): kept for every later
   * provisioning, and while the engine is ready, each new or changed one
   * upserted, its home prepared first when it is new, and each gone removed,
   * one mutation at a time. A mutation that fails is sent again at the next
   * call, by the redelivery below every `REDELIVERY_INTERVAL`, and at the
   * next start, which writes every instance. Answers whether the engine took
   * every change.
   */
  const setProviders = Effect.fn("Engine.setProviders")(function* (
    next: ReadonlyArray<ProviderInstance>,
  ) {
    const before = yield* SubscriptionRef.getAndSet(providers, next);
    if ((yield* SubscriptionRef.get(state))._tag !== "ready") return true;
    const spec = yield* liveSpecOf;
    const input = yield* provisionInput;
    const known = new Map(before.map((provider) => [provider.id, spec(provider)] as const));
    const notTaken = yield* Ref.get(undelivered);
    let delivered = true;
    for (const provider of next) {
      const was = known.get(provider.id);
      const now = spec(provider);
      const resend = notTaken.has(provider.id);
      if (was !== undefined && sameInstance(was, now) && !resend) continue;
      const took = yield* Effect.gen(function* () {
        // A new instance's home is prepared first, as a provisioning would.
        if ((was === undefined || resend) && !(yield* provisionInstance(input, now))) {
          yield* Ref.update(provisioned, (state) => ({
            ...state,
            disabled: new Set([...state.disabled, now.instanceId]),
          }));
        }
        const entry = instanceEntry(path, input, now, yield* Ref.get(provisioned));
        yield* mutateInstance({ operation: "upsert", instanceId: now.instanceId, instance: entry });
        if (was !== undefined && !sameRuntime(was, now)) yield* markReplaced(provider.id);
        return true;
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.catch((cause) =>
          Ref.update(unsettled, (pending) => new Set([...pending, provider.id])).pipe(
            Effect.andThen(
              Effect.logWarning("The engine did not take a provider's new settings", { cause }),
            ),
            Effect.annotateLogs({ providerId: provider.id }),
            Effect.as(false),
          ),
        ),
      );
      yield* Ref.update(undelivered, (pending) =>
        took
          ? new Set([...pending].filter((each) => each !== provider.id))
          : new Set([...pending, provider.id]),
      );
      if (!took) delivered = false;
    }
    const kept = new Set(next.map((provider) => provider.id));
    const gone = new Set([
      ...before.filter((provider) => !kept.has(provider.id)).map((provider) => provider.id),
      ...[...(yield* Ref.get(unremoved))].filter((providerId) => !kept.has(providerId)),
    ]);
    for (const providerId of gone) {
      const took = yield* mutateInstance({
        operation: "remove",
        instanceId: instanceIdFor(providerId),
      }).pipe(
        Effect.as(true),
        Effect.catch((cause) =>
          Effect.logWarning("The engine did not remove a provider", { cause }).pipe(
            Effect.annotateLogs({ providerId }),
            Effect.as(false),
          ),
        ),
      );
      if (took) {
        // What the operator kept for the account goes with it.
        yield* Ref.update(variableValues, (known) => {
          const rest = new Map(known);
          rest.delete(providerId);
          return rest;
        });
        yield* forgetInstanceSecrets(input, instanceIdFor(providerId)).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.catch((cause) =>
            Effect.logWarning("A removed provider's secrets could not be deleted", { cause }).pipe(
              Effect.annotateLogs({ providerId }),
            ),
          ),
        );
      }
      yield* Ref.update(unremoved, (pending) =>
        took
          ? new Set([...pending].filter((each) => each !== providerId))
          : new Set([...pending, providerId]),
      );
      if (!took) delivered = false;
    }
    return delivered;
  }, provisioning.withPermits(1));

  /**
   * The operator's variables of a provider (`Engine.storeProviderVariables`),
   * written to the engine's secret store, after which the provider counts as
   * not delivered: the next `setProviders`, or the redelivery below, upserts
   * it, and the engine reads the new values as the upsert lands.
   */
  const storeProviderVariables = Effect.fn("Engine.storeProviderVariables")(function* (
    providerId: ProviderId,
    variables: ReadonlyArray<{
      readonly name: string;
      readonly value: Redacted.Redacted<string> | null;
    }>,
  ) {
    const stored = yield* storeVariables(
      { home: options.home, files },
      instanceIdFor(providerId),
      variables,
    ).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.as(true),
      Effect.catch((cause) =>
        Effect.logWarning("A provider's variables could not be stored", { cause }).pipe(
          Effect.annotateLogs({ providerId }),
          Effect.as(false),
        ),
      ),
    );
    yield* Ref.update(variableValues, (known) => {
      const rest = new Map(known);
      rest.delete(providerId);
      return rest;
    });
    if (stored) yield* Ref.update(undelivered, (pending) => new Set([...pending, providerId]));
    return stored;
  }, provisioning.withPermits(1));

  /**
   * How to run a provider's harness beside the engine (`Engine.harnessLaunch`),
   * on the executable the engine runs it on now.
   */
  const harnessLaunch = Effect.fn("Engine.harnessLaunch")(function* (providerId: ProviderId) {
    const refused = (reason: HarnessNotLaunchable["reason"]) =>
      new HarnessNotLaunchable({ providerId, reason });
    const provider = (yield* SubscriptionRef.get(providers)).find(({ id }) => id === providerId);
    if (provider === undefined) return yield* refused("unknown");
    const spec = (yield* liveSpecOf)(provider);
    if (spec.kind === "acp-local") return yield* refused("not-a-harness");
    if (!spec.enabled || (yield* Ref.get(provisioned)).disabled.has(spec.instanceId)) {
      return yield* refused("disabled");
    }
    return yield* instanceLaunch(
      {
        home: options.home,
        userHome,
        inherited: engineEnvironment(process.env, process.platform),
        platform: process.platform,
      },
      spec,
    ).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.catch((cause) =>
        Effect.logWarning("A harness cannot run beside the engine", { cause }).pipe(
          Effect.annotateLogs({ providerId }),
          Effect.andThen(refused("connection")),
        ),
      ),
    );
  });

  /**
   * Sends the engine again what it did not take, every `REDELIVERY_INTERVAL`
   * while it runs, so an account turned off or removed is not left running
   * there until the next start.
   */
  yield* Effect.gen(function* () {
    if ((yield* SubscriptionRef.get(state))._tag !== "ready") return;
    if ((yield* Ref.get(undelivered)).size === 0 && (yield* Ref.get(unremoved)).size === 0) return;
    yield* setProviders(yield* SubscriptionRef.get(providers));
  }).pipe(Effect.repeat(Schedule.spaced(REDELIVERY_INTERVAL)), Effect.forkScoped);

  const consoleLink = Effect.gen(function* () {
    yield* ready;
    const executable = yield* Deferred.await(installed);
    const output = yield* spawner
      .string(
        yield* engineCommand(executable, [
          "auth",
          "pairing",
          "create",
          "--base-dir",
          options.home,
          "--base-url",
          baseUrl(options.port),
          "--ttl",
          "5m",
          "--json",
        ]),
      )
      .pipe(Effect.mapError(() => new EngineUnavailable()));
    return (yield* decodePairing(output).pipe(Effect.mapError(() => new EngineUnavailable())))
      .pairUrl;
  }).pipe(Effect.withSpan("Engine.consoleLink"));

  /**
   * The session's suggested reply, as the engine keeps it. The subscription
   * ends when the connection drops or the engine restarts; it is made again
   * once the engine is ready, and the engine then answers with what it has.
   */
  const suggestedReplies = (sessionId: SessionId): Stream.Stream<SessionSuggestedReply | null> => {
    const once = rpc["orchestration.subscribePromptSuggestion"]({
      threadId: ThreadId.make(sessionId),
    }).pipe(
      Stream.map((suggestion): SessionSuggestedReply | null =>
        suggestion === null
          ? null
          : { turnId: TurnId.make(suggestion.runId), text: suggestion.text },
      ),
      Stream.catch(() => Stream.empty),
    );
    const untilReady = stateChanges(state).pipe(
      Stream.filter((current) => current._tag === "ready"),
      Stream.take(1),
      Stream.runDrain,
    );
    return Stream.forever(
      Stream.fromEffectDrain(untilReady).pipe(
        Stream.concat(once),
        Stream.concat(Stream.fromEffectDrain(Effect.sleep(Duration.millis(500)))),
      ),
    ).pipe(
      Stream.changesWith(
        (before, after) =>
          before === after ||
          (before !== null &&
            after !== null &&
            before.turnId === after.turnId &&
            before.text === after.text),
      ),
    );
  };

  /**
   * A little one's history as it stands, from its child thread's projection.
   * A read that fails, runs out or finds no thread is unavailability: the
   * caller cannot tell a thread the engine dropped from one it cannot reach.
   */
  const readLittleOne = (source: LittleOneSource) =>
    ready.pipe(
      Effect.andThen(
        rpc["orchestration.getThreadProjection"]({ threadId: ThreadId.make(source) }).pipe(
          Effect.timeoutOrElse({
            duration: COMMAND_TIMEOUT,
            orElse: () => Effect.fail(new EngineUnavailable()),
          }),
        ),
      ),
      Effect.map((projection) => littleOneHistoryOf(childRecordsOf(projection))),
      Effect.mapError(() => new EngineUnavailable()),
      Effect.withSpan("Engine.readLittleOne"),
    );

  /** What a little one's child thread is known to hold, as its stream told it. */
  interface ChildView {
    readonly records: ChildRecords | undefined;
    readonly sequence: number;
  }

  /**
   * A little one's history from the engine's stream of its child thread: its
   * snapshot, then each event applied to it, told whenever the history shows
   * something new. An event at or before what the view holds is skipped.
   */
  const followLittleOne = (
    source: LittleOneSource,
  ): Stream.Stream<EngineLittleOneHistory, EngineUnavailable> =>
    Stream.unwrap(
      ready.pipe(
        Effect.as(
          rpc["orchestration.subscribeThread"]({ threadId: ThreadId.make(source) }).pipe(
            Stream.mapAccum(
              (): ChildView => ({ records: undefined, sequence: -1 }),
              (view, item): readonly [ChildView, ReadonlyArray<EngineLittleOneHistory>] => {
                switch (item.kind) {
                  case "snapshot": {
                    if (item.snapshotSequence <= view.sequence) return [view, []];
                    const records = childRecordsOf(item.projection);
                    return [
                      { records, sequence: item.snapshotSequence },
                      [littleOneHistoryOf(records)],
                    ];
                  }
                  case "event": {
                    const { records } = view;
                    if (records === undefined || item.sequence <= view.sequence) return [view, []];
                    const next = { records, sequence: item.sequence };
                    return applyChildEvent(records, item.event)
                      ? [next, [littleOneHistoryOf(records)]]
                      : [next, []];
                  }
                  default:
                    return [view, []];
                }
              },
            ),
            Stream.changesWith((before, after) => historyPrint(before) === historyPrint(after)),
          ),
        ),
      ),
    ).pipe(Stream.mapError(() => new EngineUnavailable()));

  const engine = Engine.of({
    status,
    starts: stateChanges(state).pipe(
      Stream.map((current) => (current._tag === "ready" ? current.start : null)),
      Stream.changes,
    ),
    ends: Stream.fromPubSub(ends),
    instance,
    connectProviders,
    connectedEndpoint: connectedNow,
    recheckProvider,
    updateProvider,
    setHarnessExecutable,
    setProviders,
    storeProviderVariables,
    harnessLaunch,
    consoleLink,
    linkSharedSkills: linkSharedSkillsNow,
    linkBotSkills,
    ensureProject,
    removeProject,
    openSession,
    configureSession,
    retireSession,
    dispatch,
    redispatch,
    stageAttachment,
    stop,
    forceStop,
    resumeQueue,
    continueAfterLimit,
    respond,
    respondSecret,
    events,
    synchronize,
    suggestedReplies,
    readLittleOne,
    followLittleOne,
  });
  return Context.make(Engine, engine);
});

/**
 * The engine, installed, provisioned, supervised and connected for as long as
 * the layer lives. Closing it stops the engine.
 */
export const layer = (options: EngineOptions) => Layer.effectContext(make(options));
