// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Attachments from "./attachments/Attachments.ts";
import * as RecordingUploads from "./attachments/RecordingUploads.ts";
import * as WorkImages from "./attachments/WorkImages.ts";
import * as Previews from "./attachments/previews/Previews.ts";
import * as DeviceAuth from "./auth/DeviceAuth.ts";
import * as Bots from "./bots/Bots.ts";
import * as MiniApps from "./channels/telegram/MiniApps.ts";
import * as Telegram from "./channels/telegram/Telegram.ts";
import * as TelegramWidgets from "./channels/telegram/widgets/Widgets.ts";
import * as TelegramSummaries from "./channels/telegram/Summaries.ts";
import * as BrowserHelp from "./browser/BrowserHelp.ts";
import * as Browser from "./browser/Browser.ts";
import * as BrowserViewers from "./browser/BrowserViewers.ts";
import * as AppData from "./apps/AppData.ts";
import * as BotApps from "./apps/BotApps.ts";
import * as ExtensionAsks from "./browser/ExtensionAsks.ts";
import * as BotStore from "./bots/BotStore.ts";
import * as EngineSessions from "./bots/EngineSessions.ts";
import * as Templates from "./bots/Templates.ts";
import * as Workspaces from "./bots/Workspaces.ts";
import * as CommandReceipts from "./commands/CommandReceipts.ts";
import * as ConnectorStore from "./connectors/ConnectorStore.ts";
import * as ConnectorApps from "./connectors/ConnectorApps.ts";
import * as Connectors from "./connectors/Connectors.ts";
import * as ConnectorAsks from "./connectors/ConnectorAsks.ts";
import * as ConnectorInputs from "./connectors/ConnectorInputs.ts";
import * as ConnectorSteps from "./turns/ConnectorSteps.ts";
import * as BrowserActs from "./turns/BrowserActs.ts";
import * as BrowserBatches from "./turns/BrowserBatches.ts";
import * as PhoneSteps from "./turns/PhoneSteps.ts";
import * as ComputerSteps from "./turns/ComputerSteps.ts";
import * as ConnectorAuth from "./connectors/oauth/ConnectorAuth.ts";
import * as OAuthSignIns from "./connectors/oauth/signIns.ts";
import * as T3Code from "./connectors/T3Code.ts";
import * as ConnectorSources from "./connectors/sources/Sources.ts";
import * as Devices from "./devices/Devices.ts";
import * as EngineState from "./engine/EngineState.ts";
import * as Entries from "./entries/Entries.ts";
import * as Harnesses from "./harnesses/Harnesses.ts";
import * as Ids from "./Ids.ts";
import * as Layout from "./Layout.ts";
import * as Memory from "./memory/Memory.ts";
import * as Pairs from "./pairs/Pairs.ts";
import * as MemoryFiles from "./memory/MemoryFiles.ts";
import * as ChangeLog from "./persistence/ChangeLog.ts";
import * as PhoneAccess from "./phone/PhoneAccess.ts";
import * as ComputerAccess from "./computer/ComputerAccess.ts";
import * as ComputerLinks from "./computer/ComputerLinks.ts";
import * as PhoneDeliveries from "./phone/PhoneDeliveries.ts";
import * as PhoneFaces from "./phone/PhoneFaces.ts";
import * as PhoneLinks from "./phone/PhoneLinks.ts";
import * as PhoneMessages from "./phone/PhoneMessages.ts";
import * as PhoneWorker from "./phone/PhoneWorker.ts";
import * as Pins from "./pins/Pins.ts";
import * as PinStore from "./pins/PinStore.ts";
import * as Presence from "./presence/Presence.ts";
import * as ProviderAccounts from "./providers/Accounts.ts";
import * as ProviderChecks from "./providers/Checks.ts";
import * as SignIns from "./providers/SignIns.ts";
import * as Reactions from "./reactions/Reactions.ts";
import * as Introductions from "./rooms/Introductions.ts";
import * as RoomRouting from "./rooms/RoomRouting.ts";
import * as Rooms from "./rooms/Rooms.ts";
import * as Roster from "./roster/Roster.ts";
import * as Sections from "./sections/Sections.ts";
import * as Themes from "./themes/Themes.ts";
import * as Bookmarks from "./bookmarks/Bookmarks.ts";
import * as LinkedBookmarks from "./bookmarks/LinkedBookmarks.ts";
import * as ReadingList from "./readingList/ReadingList.ts";
import * as SavedTabGroups from "./tabGroups/SavedTabGroups.ts";
import * as MessageSearch from "./search/MessageSearch.ts";
import * as PageReader from "./routines/PageReader.ts";
import * as PageWatches from "./routines/PageWatches.ts";
import * as RoutineEvents from "./routines/RoutineEvents.ts";
import * as RoutineRunner from "./routines/RoutineRunner.ts";
import * as RoutineRuns from "./routines/RoutineRuns.ts";
import * as Routines from "./routines/Routines.ts";
import * as Scheduler from "./routines/Scheduler.ts";
import * as SettingsService from "./settings/SettingsService.ts";
import * as SettingsStore from "./settings/SettingsStore.ts";
import * as CredentialFills from "./secrets/Fill.ts";
import * as PasswordCheckup from "./secrets/PasswordCheckup.ts";
import * as PersonForms from "./secrets/PersonForms.ts";
import * as PersonLogins from "./secrets/PersonLogins.ts";
import * as SecretAsks from "./secrets/SecretAsks.ts";
import * as Secrets from "./secrets/Secrets.ts";
import * as BrowserBringIn from "./browser/signins/bringIn.ts";
import * as BrowserSignIns from "./browser/signins/SignIns.ts";
import * as ChannelTokens from "./channels/tokens/ChannelTokens.ts";
import * as Host from "./system/Host.ts";
import * as Voice from "./voice/Voice.ts";
import * as TelemetryClients from "./telemetry/Clients.ts";
import * as BotTools from "./tools/BotTools.ts";
import * as Management from "./tools/Management.ts";
import * as ToolLists from "./tools/ToolLists.ts";
import * as BotStates from "./turns/BotStates.ts";
import * as SuggestedReplies from "./turns/SuggestedReplies.ts";
import * as Cards from "./turns/Cards.ts";
import * as Ledger from "./turns/Ledger.ts";
import * as Observer from "./turns/Observer.ts";
import * as Pipeline from "./turns/Pipeline.ts";
import * as Readiness from "./turns/Readiness.ts";
import * as RoomStates from "./turns/RoomStates.ts";
import * as Rotations from "./turns/Rotations.ts";
import * as LiveScreens from "./screen/LiveScreens.ts";
import * as ScreenRecords from "./screen/ScreenRecords.ts";
import * as ScreenRuns from "./screen/ScreenRuns.ts";
import * as RunningWork from "./turns/RunningWork.ts";
import * as Sender from "./turns/Sender.ts";
import * as SendPause from "./turns/SendPause.ts";
import * as SessionGate from "./turns/SessionGate.ts";
import * as Signals from "./turns/Signals.ts";
import * as Skills from "./skills/Skills.ts";
import * as Speech from "./turns/Speech.ts";
import * as EarlyContinuations from "./turns/EarlyContinuations.ts";
import * as HeldQueues from "./turns/HeldQueues.ts";
import * as Stops from "./turns/Stops.ts";
import * as Turns from "./turns/Turns.ts";
import * as Usage from "./turns/Usage.ts";
import * as Wakes from "./turns/Wakes.ts";
import * as LittleOnes from "./turns/LittleOnes.ts";
import * as WorkSteps from "./turns/WorkSteps.ts";

/**
 * Every service of the server's domain, over a migrated database, the server's
 * configuration, the filesystem, an `Engine`, Telegram's Bot API
 * (`TelegramBotApi`), the server's own browser
 * (`ServerBrowser`), the cloud providers dictation sends recordings to
 * (`CloudSpeech`), the models a bot on a screen runs on (`ScreenModels`), the disk's free space (`DiskSpace`), the HTTP client
 * connectors' sign-ins use (`OAuthHttp`), an `McpRegistry`, the
 * `HarnessSources` J3 Bots installs harnesses from and finds the operator's
 * own with, the `SkillRepositories` skills are installed from, and what
 * `Tailscale` serves, where Telegram opens a Mini App when the server has no
 * public address, and the leaked passwords service Password Checkup asks
 * (`PwnedPasswords`). Which engine, browser, providers, disk, client, registry,
 * sources, repositories and Tailscale are the caller's: the real ones in `server.ts`, in-memory or
 * local ones in tests. Building it starts the turn machinery, the phone
 * worker and what takes the phones' replies, the reaction worker and Telegram's polls, which run for as long as
 * the layer's scope.
 */
export const layer = Layer.mergeAll(
  BotTools.layer,
  ToolLists.layer,
  Turns.layer,
  PhoneWorker.layer,
  PhoneMessages.layer,
  Harnesses.layer,
  ScreenRuns.layer.pipe(Layer.provide(ScreenRecords.layer)),
  MiniApps.layer.pipe(
    Layer.provideMerge(Telegram.layer.pipe(Layer.provide(TelegramWidgets.layer))),
  ),
).pipe(
  Layer.provideMerge(Management.layer),
  // A fill is claimed for its call's turn, through `Speech`'s turn tools; the person's are theirs.
  Layer.provideMerge(Layer.mergeAll(CredentialFills.layer, PersonLogins.layer, PersonForms.layer)),
  Layer.provideMerge(
    Layer.mergeAll(
      Bots.layer,
      AppData.layer,
      Pins.layer,
      BrowserHelp.layer,
      ConnectorApps.layer,
      T3Code.layer,
      Templates.layer,
      Roster.layer,
      Pairs.layer,
      Speech.layer,
      Pipeline.layer,
      Cards.layer,
      Rotations.layer,
      RunningWork.layer,
      RoutineRunner.layer,
      RoutineEvents.layer,
      // The machine as the sign-ins see it: the `PATH` the server runs harnesses with.
      SignIns.layer.pipe(Layer.provide(Host.layer.pipe(Layer.provide(FetchHttpClient.layer)))),
      LinkedBookmarks.layer,
      Voice.layer,
      ProviderChecks.layer,
    ),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      Memory.layer,
      Rooms.layer,
      BotApps.layer,
      ExtensionAsks.layer,
      TelegramSummaries.layer,
      Sections.layer,
      Themes.layer,
      Bookmarks.layer,
      ReadingList.layer,
      SavedTabGroups.layer,
      MessageSearch.layer,
      EngineSessions.layer,
      SettingsService.layer,
      Routines.layer,
      PageWatches.layer.pipe(Layer.provide(PageReader.layer)),
      Connectors.layer,
      Skills.layer,
      SecretAsks.layer,
      PasswordCheckup.layer,
      ConnectorAsks.layer,
      ConnectorInputs.layer,
      ConnectorSteps.layer,
      PhoneSteps.layer,
      BrowserBatches.layer,
      BrowserActs.layer,
      ComputerSteps.layer,
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(Workspaces.layer, Stops.roomWorkLayer, Scheduler.layer)),
  Layer.provideMerge(RoutineRuns.layer),
  Layer.provideMerge(Layer.mergeAll(Stops.layer, HeldQueues.layer, EarlyContinuations.layer)),
  Layer.provideMerge(Sender.layer),
  Layer.provideMerge(Observer.layer),
  Layer.provideMerge(RoomRouting.layer),
  Layer.provideMerge(OAuthSignIns.layer),
  Layer.provideMerge(ConnectorAuth.layer.pipe(Layer.provide(OAuthSignIns.connectorsLayer))),
  Layer.provideMerge(Layer.mergeAll(Reactions.layer, Introductions.layer)),
  Layer.provideMerge(
    Layer.mergeAll(
      Ledger.layer,
      Wakes.layer,
      WorkSteps.layer,
      LittleOnes.layer,
      RecordingUploads.layer,
      Layer.mergeAll(BrowserViewers.layer, Browser.tabAccessLayer).pipe(
        Layer.provideMerge(Browser.layer),
      ),
    ),
  ),
  // The shared sign-ins every browser host syncs with, and the one move of
  // the engine's browser's into them; and the channels' tokens. Each is
  // sealed under a subkey of the secrets'.
  Layer.provideMerge(
    Layer.mergeAll(
      BrowserBringIn.layer.pipe(Layer.provideMerge(BrowserSignIns.layer)),
      ChannelTokens.layer,
    ).pipe(Layer.provideMerge(Secrets.layer)),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      MemoryFiles.layer,
      Entries.layer,
      Attachments.layer,
      WorkImages.layer,
      BotStore.layer,
      PinStore.layer,
    ),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      BotStates.layer,
      RoomStates.layer,
      Presence.layer,
      PhoneDeliveries.layer,
      SuggestedReplies.layer,
    ),
  ),
  // A device as the list shows it says whether its phone's or its computer's link is open.
  Layer.provideMerge(
    Devices.layer.pipe(Layer.provideMerge(Layer.mergeAll(PhoneLinks.layer, ComputerLinks.layer))),
  ),
  Layer.provideMerge(ProviderAccounts.layer),
  // DeviceAuth takes what a revoked phone or computer let bots use with its link.
  Layer.provideMerge(
    Layer.mergeAll(
      Ids.layer,
      PhoneFaces.layer,
      Layout.layer,
      Previews.layer,
      TelemetryClients.layer,
      ChangeLog.layer,
      CommandReceipts.layer,
      ConnectorStore.layer,
      SettingsStore.layer,
      EngineState.layer,
      Usage.layer,
      Signals.layer,
      SessionGate.layer,
      SendPause.layer,
      Readiness.layer,
      DeviceAuth.layer,
      ConnectorSources.layer,
      LiveScreens.layer,
    ).pipe(Layer.provideMerge(Layer.mergeAll(PhoneAccess.layer, ComputerAccess.layer))),
  ),
);
