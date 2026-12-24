// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineStatus, ProviderStatus, ProviderVersion } from "@j3-bots/contracts";
import { EffortLevel, ModelId, ProviderId } from "@j3-bots/contracts";
import { Engine } from "@j3-bots/engine-t3";
import * as TestTelemetry from "./telemetry.ts";
import * as TestEngine from "@j3-bots/engine-t3/testing";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { SkillFetchFailed, SkillRepositories } from "../skills/SkillRepositories.ts";
import * as TestGitHost from "./gitHost.ts";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { ListenerStatus } from "../admin/protocol.ts";
import type { TelegramBotApi } from "@j3-bots/channel-telegram";
import { McpRegistry, type RegistryEntry } from "../connectors/sources/Registry.ts";
import * as Domain from "../domain.ts";
import * as Listener from "../listener.ts";
import * as TestTailscale from "./tailscale.ts";
import * as BasePrompt from "../settings/BasePrompt.ts";
import * as AccountPreferences from "../settings/AccountPreferences.ts";
import * as SuggestReplies from "../settings/SuggestReplies.ts";
import * as SettingsStore from "../settings/SettingsStore.ts";
import * as TestDatabase from "./database.ts";
import { testServerBrowserLayer } from "./browser.ts";
import * as TestCloudSpeech from "./cloudSpeech.ts";
import * as TestDiskSpace from "./diskSpace.ts";
import * as TestPwnedPasswords from "./pwnedPasswords.ts";
import * as TestScreenModels from "./screenModels.ts";
import * as TestOAuth from "./oauth.ts";
import * as TestHarnesses from "./harnesses.ts";
import * as TestTelegram from "./telegram.ts";

/** The model a bot gets by default: the first the test engine offers. */
export const DEFAULT_MODEL = {
  providerId: ProviderId.make("claude"),
  modelId: ModelId.make("opus"),
};

/** A model of a second provider, which a bot can move to. */
export const OTHER_PROVIDER_MODEL = {
  providerId: ProviderId.make("codex"),
  modelId: ModelId.make("gpt"),
};

const providers: EngineStatus["providers"] = [
  {
    id: DEFAULT_MODEL.providerId,
    name: "Claude",
    harness: "claude-code",
    status: { _tag: "ready" },
    models: [
      {
        id: DEFAULT_MODEL.modelId,
        name: "Claude Opus",
        fast: true,
        efforts: [
          { id: EffortLevel.make("low"), name: "Low" },
          { id: EffortLevel.make("high"), name: "High" },
          { id: EffortLevel.make("max"), name: "Max" },
        ],
      },
    ],
    usage: [],
  },
  {
    id: OTHER_PROVIDER_MODEL.providerId,
    name: "Codex",
    harness: "codex",
    status: { _tag: "ready" },
    models: [
      {
        id: OTHER_PROVIDER_MODEL.modelId,
        name: "GPT",
        efforts: [
          { id: EffortLevel.make("low"), name: "Low" },
          { id: EffortLevel.make("medium"), name: "Medium" },
          { id: EffortLevel.make("xhigh"), name: "Extra High" },
        ],
      },
    ],
    usage: [],
  },
];

/** The providers the test engine reports, whose state a test can change. */
export class TestProviders extends Context.Service<
  TestProviders,
  {
    readonly current: Stream.Stream<EngineStatus["providers"]>;
    /** The engine reports the provider in this state from now on. */
    readonly setStatus: (
      providerId: ProviderId,
      status: ProviderStatus["status"],
    ) => Effect.Effect<void>;
    /** The engine lists these models of the provider from now on. */
    readonly setModels: (
      providerId: ProviderId,
      models: ProviderStatus["models"],
    ) => Effect.Effect<void>;
    /** The engine reports this version of the provider's harness from now on. */
    readonly setVersion: (providerId: ProviderId, version: ProviderVersion) => Effect.Effect<void>;
    /** The engine reports these usage windows of the provider from now on. */
    readonly setUsage: (
      providerId: ProviderId,
      usage: ProviderStatus["usage"],
    ) => Effect.Effect<void>;
  }
>()("@j3-bots/server/testing/domain/TestProviders") {}

/** Which state a provider is reported in as the engine starts, by id; ready when not named. */
type StartingStatuses = ReadonlyMap<ProviderId, ProviderStatus["status"]>;

const testProviders = (starting: StartingStatuses) =>
  Layer.effect(
    TestProviders,
    Effect.gen(function* () {
      const ref = yield* SubscriptionRef.make(
        providers.map((provider) => ({
          ...provider,
          status: starting.get(provider.id) ?? provider.status,
        })),
      );
      const change = (providerId: ProviderId, changed: Partial<ProviderStatus>) =>
        SubscriptionRef.update(ref, (all) =>
          all.map((provider) =>
            provider.id === providerId ? { ...provider, ...changed } : provider,
          ),
        );
      return TestProviders.of({
        current: SubscriptionRef.changes(ref),
        setStatus: (providerId, status) => change(providerId, { status }),
        setModels: (providerId, models) => change(providerId, { models }),
        setVersion: (providerId, version) => change(providerId, { version }),
        setUsage: (providerId, usage) => change(providerId, { usage }),
      });
    }),
  );

/**
 * The in-memory engine and the server's browser as a fake page host, offering a Claude Code and a Codex
 * provider, both ready until a test says otherwise. The test engine reports no providers of
 * its own, and a bot needs a model to exist.
 */
const engineWith = (starting: StartingStatuses) =>
  Layer.effect(
    Engine,
    Effect.gen(function* () {
      const inner = yield* Engine;
      const reported = yield* TestProviders;
      return Engine.of({
        ...inner,
        status: inner.status.pipe(
          Stream.zipLatestWith(reported.current, (status, now) => ({ ...status, providers: now })),
        ),
      });
    }),
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(TestEngine.layer, testServerBrowserLayer, testProviders(starting)),
    ),
  );

/**
 * No skill is installed from anywhere, so no test reaches the network: a
 * test that installs one serves its own git host (`layerWithGitHost`).
 */
const noRepositories = Layer.succeed(
  SkillRepositories,
  SkillRepositories.of({
    fetch: () => Effect.fail(new SkillFetchFailed({ reason: "unreachable" })),
  }),
);

/**
 * The database `database` gives, the home, the engine, its providers as
 * `starting` says, a fake authorization server for connectors' sign-ins, cloud
 * providers that answer dictation in memory (`TestCloudSpeech`), the models
 * the test gives a bot on a screen (`TestScreenModels`),
 * harness sources with nothing to install, a disk whose free space the
 * test sets (`TestDiskSpace`), and a leaked passwords service that knows the
 * passwords the test breaches (`TestPwnedPasswords`).
 */
const storesOver = (
  database: typeof TestDatabase.layer,
  starting: StartingStatuses,
  repositories: Layer.Layer<SkillRepositories> = noRepositories,
  telegram: Layer.Layer<TelegramBotApi> = TestTelegram.unreachable,
) =>
  Layer.mergeAll(
    telegram,
    engineWith(starting),
    Layer.mergeAll(
      BasePrompt.layer,
      SuggestReplies.layer,
      AccountPreferences.layer,
      TestTelemetry.layer,
    ).pipe(Layer.provide(SettingsStore.layer)),
    TestOAuth.layer,
    TestCloudSpeech.layer,
    TestHarnesses.layer,
    TestDiskSpace.layer,
    TestPwnedPasswords.layer,
    TestScreenModels.layer,
    repositories,
  ).pipe(Layer.provideMerge(TestTelemetry.configLayer), Layer.provideMerge(database));

const stores = storesOver(TestDatabase.layer, new Map());

/**
 * The client listener as a server of the default configuration reports it,
 * for the tests that serve no listener of their own: every IPv4 interface, on
 * port 3737.
 */
const listener = Layer.effect(
  Listener.Listener,
  Effect.tap(Deferred.make<ListenerStatus>(), (bound) =>
    Deferred.succeed(bound, { scheme: "http", address: "0.0.0.0", port: 3737, names: [] }),
  ),
);

/**
 * The MCP Registry with no entries, so no test reaches the network: the
 * gallery finds the curated list alone. The registry's own behaviour is
 * tested over a fake network (`Registry.test.ts`).
 */
const registry = Layer.succeed(
  McpRegistry,
  McpRegistry.of({
    search: () => Effect.succeed([]),
    get: () => Effect.succeedNone,
  }),
);

/** A machine without Tailscale, whose client listener `listener` reports. */
const noTailscale = TestTailscale.absent.pipe(Layer.provide(listener));

/**
 * What outlives a server restart: the database, the home, the engine, the
 * MCP Registry and where clients reach it. A restart test builds this once
 * and `Domain.layer` over it twice.
 */
export const machine = Layer.mergeAll(stores, listener, registry, noTailscale);

/** The whole domain over a fresh database, a temporary home and the in-memory engine. */
export const layer = Domain.layer.pipe(Layer.provideMerge(machine));

/** The whole domain on a machine whose Tailscale is the fake `tailscale`, as a test sets it. */
export const layerWithTailscale = (tailscale: TestTailscale.FakeTailscaleMachine) =>
  Domain.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        stores,
        listener,
        registry,
        TestTailscale.layerOn(tailscale).pipe(Layer.provide(listener)),
      ),
    ),
  );

/**
 * The whole domain over the file system `wrap` makes of the machine's, as
 * one whose disk fails a given write. The machine, and a test, keep the
 * machine's own.
 */
export const layerOverFileSystem = (wrap: (fs: FileSystem.FileSystem) => FileSystem.FileSystem) =>
  Domain.layer.pipe(Layer.updateService(FileSystem.FileSystem, wrap), Layer.provideMerge(machine));

/**
 * The whole domain, with `entries` as the MCP Registry's: a search finds
 * those whose name has the query in it.
 */
export const layerWithRegistry = (entries: ReadonlyArray<RegistryEntry>) =>
  Domain.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        stores,
        listener,
        noTailscale,
        Layer.succeed(
          McpRegistry,
          McpRegistry.of({
            search: (query) =>
              Effect.succeed(entries.filter((entry) => entry.name.includes(query))),
            get: (name) =>
              Effect.succeed(Option.fromUndefinedOr(entries.find((entry) => entry.name === name))),
          }),
        ),
      ),
    ),
  );

/**
 * The whole domain, installing skills from a fake git host on loopback
 * (`testing/gitHost.ts`), which the test reads as `TestGitHost`.
 */
export const layerWithGitHost = Domain.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      // One host: a layer is built once however many times it is provided.
      storesOver(TestDatabase.layer, new Map(), TestGitHost.layer),
      TestGitHost.layer,
      listener,
      noTailscale,
      registry,
    ),
  ),
);

const telegramOn = (tailscale: typeof noTailscale) =>
  Domain.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        // One fake: a layer is built once however many times it is provided.
        storesOver(TestDatabase.layer, new Map(), noRepositories, TestTelegram.fake),
        TestTelegram.fake,
        listener,
        tailscale,
        registry,
      ),
    ),
  );

/**
 * The whole domain over a fake Bot API on loopback (`testing/telegram.ts`),
 * which the test drives as `TestBotApi`: as Telegram, and as the person
 * writing there.
 */
export const layerWithTelegram = telegramOn(noTailscale);

/**
 * `layerWithTelegram` on a machine whose Tailscale is the fake `tailscale`,
 * as a test sets it: where Telegram opens the bots' Mini Apps while it
 * serves the bots.
 */
export const layerWithTelegramAndTailscale = (tailscale: TestTailscale.FakeTailscaleMachine) =>
  telegramOn(TestTailscale.layerOn(tailscale).pipe(Layer.provide(listener)));

/**
 * The whole domain over the database `database` gives, as one an earlier
 * release left (`TestDatabase.layerAfter`), with the in-memory engine, whose
 * providers start as `starting` says.
 */
export const layerOver = (database: typeof TestDatabase.layer, starting: StartingStatuses) =>
  Domain.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(storesOver(database, starting), listener, noTailscale, registry),
    ),
  );

/**
 * The whole domain, for a test that serves it on the client listener
 * (`Listener.layer`), which reports where it bound.
 */
export const servedLayer = Domain.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(stores, TestTailscale.absent, registry).pipe(
      Layer.provideMerge(Listener.unbound),
    ),
  ),
);

/**
 * `machine` over `database`, such as one in a home that outlives it
 * (`TestDatabase.layerAt`), with Telegram's Bot API as `telegram` gives it.
 */
export const machineOver = (
  database: typeof TestDatabase.layer,
  telegram: Layer.Layer<TelegramBotApi> = TestTelegram.unreachable,
) =>
  Layer.mergeAll(
    storesOver(database, new Map(), noRepositories, telegram),
    listener,
    registry,
    noTailscale,
  );
