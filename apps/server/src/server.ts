// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as TelegramBotApi from "@j3-bots/channel-telegram";
import * as EngineLive from "@j3-bots/engine-t3/live";
import { preApprovedTools } from "@j3-bots/prompts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as AdminSocket from "./admin/AdminSocket.ts";
import type * as Pipe from "./admin/pipe.ts";
import * as ServerConfig from "./config.ts";
import * as OAuthEndpoints from "./connectors/oauth/endpoints.ts";
import * as McpRegistry from "./connectors/sources/Registry.ts";
import * as Domain from "./domain.ts";
import * as Diagnostics from "./diagnostics/Diagnostics.ts";
import { claimEngineRelease } from "./engine/EngineRelease.ts";
import { engineProviders } from "./engine/providers.ts";
import { readAccounts } from "./providers/Accounts.ts";
import { ownExecutables } from "./harnesses/layout.ts";
import * as HarnessSources from "./harnesses/sources.ts";
import * as Home from "./home/Home.ts";
import * as Http from "./http.ts";
import * as Installation from "./installation.ts";
import { SYSTEM_PROMPT_FILE, WORKSPACE_ENTRIES } from "./home/entries.ts";
import * as Layout from "./Layout.ts";
import * as Listener from "./listener.ts";
import * as ServerLogFile from "./logs/ServerLogFile.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import * as ReleaseFeed from "./releases/ReleaseFeed.ts";
import * as BasePrompt from "./settings/BasePrompt.ts";
import * as SettingsStore from "./settings/SettingsStore.ts";
import * as AccountPreferences from "./settings/AccountPreferences.ts";
import * as SuggestReplies from "./settings/SuggestReplies.ts";
import * as SharedSkills from "./skills/SharedSkills.ts";
import * as CaughtErrors from "./telemetry/CaughtErrors.ts";
import * as CrashNotes from "./telemetry/CrashNotes.ts";
import * as OwnCode from "./telemetry/OwnCode.ts";
import * as Telemetry from "./telemetry/Telemetry.ts";
import * as TelemetryConfig from "./telemetry/config.ts";
import * as TelemetryReports from "./telemetry/Reports.ts";
import * as TelemetryStore from "./telemetry/TelemetryStore.ts";
import * as TelemetrySwitch from "./telemetry/TelemetrySwitch.ts";
import * as SkillRepositories from "./skills/SkillRepositories.ts";
import * as ScreenModels from "./screen/ScreenModels.ts";
import * as DiskSpace from "./system/DiskSpace.ts";
import * as CloudSpeech from "./voice/CloudSpeech.ts";
import * as PwnedPasswords from "./secrets/PwnedPasswords.ts";
import * as Host from "./system/Host.ts";
import * as ServerBrowser from "./browser/server/ServerBrowser.ts";
import * as Network from "./system/Network.ts";
import * as Systemd from "./system/Systemd.ts";
import * as Tailscale from "./tailscale/Tailscale.ts";
import * as TailscaleCli from "./tailscale/TailscaleCli.ts";
import { CONNECTOR_CALL_DEADLINE } from "./tools/protocol.ts";
import * as BridgeKey from "./tools/BridgeKey.ts";
import * as ToolEndpoint from "./tools/ToolEndpoint.ts";
import * as UpdateLauncher from "./update/UpdateLauncher.ts";
import * as AutomaticUpdates from "./update/AutomaticUpdates.ts";
import * as UpdateRuns from "./update/UpdateRuns.ts";
import * as RefusedNames from "./web/RefusedNames.ts";
import * as WebClient from "./web/WebClient.ts";

/**
 * How the server writes its log: one JSON object per line, on the console,
 * and, once it holds its home, to its copy there too (`ServerLogFile`).
 */
export const logs = Logger.layer([Logger.consoleJson]);

const logShutdown = Layer.effectDiscard(Effect.addFinalizer(() => Effect.logInfo("Shutting down")));

/**
 * The engine, run under `<J3_HOME>/engine`, writing only where the home's
 * containment check allows, with the Claude Code and Codex instance of each
 * AI account (`engineProviders`), once the database shows no newer engine ran on its data
 * (`claimEngineRelease`). Each harness starts this package's `j3` bridge as
 * the bot tools' MCP server, pointed at the tool endpoint on loopback with the
 * key it signs its requests with, Codex takes the base prompt as it changes,
 * and both list the shared skills, among them the ones J3 Bots ships,
 * installed here first.
 */
const engine = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const bridge = (yield* Installation.installation).bridgeEntryPoint;
    const layout = yield* Layout.Layout;
    const path = yield* Path.Path;
    const basePrompt = yield* BasePrompt.BasePrompt;
    const suggestReplies = yield* SuggestReplies.SuggestReplies;
    const accountPreferences = yield* AccountPreferences.AccountPreferences;
    // Before the engine's first start, which links the shared skills into each harness home.
    yield* SharedSkills.install();
    // The copies J3 Bots installed of the harnesses, which the engine runs from its start.
    const executables = yield* ownExecutables(config.home);
    const bridgeKey = yield* BridgeKey.BridgeKey;
    // An engine build under test is not the pinned release, which is then
    // neither checked nor recorded.
    if (Option.isNone(config.engineBinary)) yield* claimEngineRelease(EngineLive.pinnedRelease);
    return EngineLive.layer({
      home: config.engineHome,
      port: config.enginePort,
      binaryOverride: config.engineBinary,
      // The AI accounts the operator set up, which `ProviderAccounts` changes while it runs.
      providers: engineProviders(path, config, yield* readAccounts),
      harnessExecutables: executables,
      toolBridge: {
        command: process.execPath,
        args: [bridge, "--server", `http://127.0.0.1:${config.toolPort}`],
        // The key it signs its requests with, which only it and the endpoint hold.
        environment: [bridgeKey.variable],
        // J3 Bots' own tools run without asking, but those that change its MCP
        // servers and skills; those and a connector's follow the bot's permission mode.
        preApproved: preApprovedTools,
        callTimeoutSeconds: Duration.toSeconds(CONNECTOR_CALL_DEADLINE) + 60,
      },
      systemPromptFile: SYSTEM_PROMPT_FILE,
      basePrompt: basePrompt.text,
      suggestReplies: suggestReplies.enabled,
      idleCompaction: accountPreferences.idleCompaction,
      backgroundCompaction: accountPreferences.backgroundCompaction,
      sharedSkills: layout.sharedSkills,
      botSkills: WORKSPACE_ENTRIES.skills,
      // The adapter's writes go through the same containment check as the server's.
      isPrivate: (location) => layout.writable(location).pipe(Effect.isSuccess),
    });
  }),
).pipe(Layer.provide(Layout.layer));

/**
 * The whole server. Built in dependency order: configuration, the home taken
 * for this process (a second server for the same home stops there, before it
 * opens the database), the migrated database, the shipped skills and the
 * engine that links them into each harness home, with Telegram's Bot API, the
 * domain, then the client listener, and then the tool endpoint and the
 * admin channels, which report where the client listener bound: the admin
 * socket where the system has one (`hasAdminSocket`), and with `adminPipe` the
 * pipe inherited from the process that started it, which `serve` opened
 * before all of this. Where it bound
 * (`Listener`) is made beneath them all, since the domain names it in a
 * webhook's address. Each listener binds only once its routes are built
 * (`Ports.serve`). Releasing it, on SIGINT or SIGTERM or once a stop is asked
 * for (`ServerStop`), releases everything in reverse.
 */
export const layer = (options: { readonly adminPipe: Option.Option<Pipe.InheritedPipe> }) =>
  Layer.mergeAll(
    ToolEndpoint.layer,
    AdminSocket.layer,
    // Usage data's own reports, once everything else runs.
    TelemetryReports.layer,
    // The server updating itself once no bot has work running (decision 0158).
    AutomaticUpdates.layer,
    Option.match(options.adminPipe, { onNone: () => Layer.empty, onSome: AdminSocket.pipeLayer }),
    logShutdown,
  ).pipe(
    Layer.provide(Http.serve(Listener.layer, { logAddress: true })),
    // Checks for newer releases for as long as the server runs.
    Layer.provideMerge(ReleaseFeed.layer),
    Layer.provide(
      // The diagnostics zip names how the server is installed, which is how it would update.
      Layer.merge(UpdateRuns.layer, Diagnostics.layer).pipe(
        // The desktop app runs its own server with `--admin-fd`, and updates it with itself.
        Layer.provide(UpdateLauncher.layer(Option.isSome(options.adminPipe) ? "desktop" : "cli")),
        Layer.provide(Layer.merge(Systemd.layer, Host.layer)),
      ),
    ),
    // One decision for the client routes and the admin socket's report, and
    // one record of the names the client listener refused, which it reports too.
    Layer.provide(Layer.merge(WebClient.statusLayer, RefusedNames.layer)),
    // What Tailscale serves, which the client routes, the RPC, the admin
    // channels and Telegram's Mini Apps read.
    Layer.provide(
      Domain.layer.pipe(
        Layer.provideMerge(
          Tailscale.layer.pipe(Layer.provide(TailscaleCli.layer), Layer.provide(Host.layer)),
        ),
      ),
    ),
    Layer.provide(
      Layer.mergeAll(
        // The harnesses again, for bots on people's screens, on the engine's own accounts.
        ScreenModels.layer.pipe(Layer.provide(Layout.layer), Layer.provideMerge(engine)),
        // Telegram's Bot API, which only Telegram's channel calls, once the person set it up.
        TelegramBotApi.layer,
        DiskSpace.layer,
        OAuthEndpoints.layer,
        CloudSpeech.layer,
        // The leaked passwords service Password Checkup asks (decision 0176).
        PwnedPasswords.layer,
        HarnessSources.layer.pipe(Layer.provide(Host.layer)),
        ServerBrowser.layer.pipe(Layer.provide(Layer.merge(Host.layer, Layout.layer))),
      ),
    ),
    Layer.provide(Layer.merge(McpRegistry.layer, SkillRepositories.layer)),
    // One key, made for this start, for the bridges the engine starts and the endpoint they reach.
    Layer.provideMerge(BridgeKey.layer),
    // One base prompt, one switch for suggested replies, and the usage data
    // the domain records, for the engine and the settings that change them.
    // Usage data is built beneath the domain and the engine, so its last
    // send, bounded in time, comes after they stopped.
    Layer.provide(
      Telemetry.layer().pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            BasePrompt.layer,
            SuggestReplies.layer,
            AccountPreferences.layer,
            TelemetrySwitch.layer,
          ),
        ),
        Layer.provide(SettingsStore.layer),
        Layer.provideMerge(TelemetryStore.layer),
      ),
    ),
    Layer.provideMerge(TelemetryConfig.layer(Option.isSome(options.adminPipe) ? "desktop" : "cli")),
    Layer.provide(Sqlite.layer),
    // The log's copy in the home, once this process holds the home.
    Layer.provide(ServerLogFile.layer),
    // The errors usage data tells of: those logged above here, and what a run dies of.
    Layer.provide(Layer.merge(CaughtErrors.layer, CrashNotes.layer())),
    Layer.provide(OwnCode.layer),
    Layer.provide(Home.layer),
    Layer.provide(Home.configLayer),
    Layer.provide(
      Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer, Network.layer, Listener.unbound),
    ),
    Layer.provide(logs),
  );
