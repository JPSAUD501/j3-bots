// SPDX-License-Identifier: AGPL-3.0-or-later
export {
  type BrowserViewHandle,
  type ConnectorsClient,
  type T3CodeClient,
  type SkillsClient,
  type ThemesClient,
  type BookmarksClient,
  type ReadingListClient,
  type TabGroupsClient,
  type BotAppDataHandle,
  type BotAppsClient,
  type TelegramClient,
  type ConversationHandle,
  createJ3Client,
  type DictationHandle,
  type DownloadResult,
  type J3Client,
  layer,
  type LoadedHandle,
  type PairHandle,
  type PairResult,
  type Platform,
  type RecordingAttachment,
  type SecretsHandle,
  type ServerUpdateHandle,
  type SendWithFilesResult,
  type ServerUpdateStart,
  type UsageHandle,
  type VoiceClient,
  type WorkStepsHandle,
} from "./client.ts";
export {
  backoffDelay,
  Connection,
  type ConnectionState,
  type J3RpcClient,
  NotPaired,
  PairingFailed,
  type PairingFailure,
  ReconnectPolicy,
  type ReconnectSettings,
  type UnpairedReason,
} from "./connection/Connection.ts";
export {
  createMiniAppClient,
  makeMiniApp,
  type MiniAppClient,
  MiniAppEnded,
  type MiniAppPlatform,
  type MiniAppAskedValue,
  type MiniAppConnectorApps,
  type MiniAppRpcClient,
  type MiniAppShownResult,
  type MiniAppState,
} from "./miniApp/MiniApp.ts";
export { type ConnectorChanges, Connectors } from "./stores/Connectors.ts";
export { Skills } from "./stores/Skills.ts";
export {
  type AppChanges,
  type AppData,
  type AppDataState,
  type AppOpenResult,
  type AppWriteResult,
  BotApps,
} from "./stores/BotApps.ts";
export {
  type AppChange,
  type AppDataEvent,
  type AppDataModel,
  type AppViewRecord,
  applyFrame,
  applyOutcome,
  diffViews,
  emptyAppData,
  type PendingWrite,
  viewOf,
} from "./stores/appData.ts";
export { RECORD_WAIT, UsageData, usageDataOn } from "./stores/UsageData.ts";
export { type Download } from "./files/Files.ts";
export {
  admitFiles,
  type FileProblem,
  InvalidMessage,
  type LocalFile,
  messageProblem,
  MessageProblem,
  normalizeMediaType,
} from "./files/limits.ts";
export {
  Actions,
  type ActionState,
  cardAction,
  type ConnectorIntentFailure,
  type IntentFailure,
  type IntentResult,
  type RefusalReason,
  refusedWith,
  retryAction,
  stopAction,
} from "./intents/Actions.ts";
export { type SignOutResult } from "./intents/SignOut.ts";
export {
  alwaysForeground,
  CacheStorage,
  type CachedRecordInfo,
  ClientStorage,
  type CredentialEnded,
  CredentialStorageError,
  CredentialStore,
  type DeviceCredential,
  ClientIdentity,
  ClientPlace,
  DeviceTimeZone,
  FileTransfer,
  type LocalRecord,
  LocalTable,
  LocalStorageError,
  Lifecycle,
  type LifecycleState,
  makeInProcessLocks,
  Network,
  type NetworkStatus,
  ServerAddress,
  TransferFailed,
  type UploadRequest,
  type UploadResponse,
  WindowLocks,
} from "./ports.ts";
export { parseServerAddress, type ServerAddressProblem } from "./serverAddress.ts";
export { readServerInfo } from "./connection/serverInfo.ts";
export { Cell, type Readable, waitFor } from "./Store.ts";
export { noCache } from "./stores/LocalCache.ts";
export {
  oneAtATime,
  type OpenStillView,
  STILL_TIMEOUT,
  type Still,
  type StillView,
  takeStill,
} from "./stills.ts";
export {
  type CardAnswer,
  type RoutineCardCommand,
  type Conversation,
  type ConversationItem,
  Conversations,
  type ConversationState,
  type MentionLabel,
  messageStatus,
  type MessageStatus,
  type OutgoingMessage,
  RECENT_CONVERSATIONS,
  type Readdressing,
  type Revealed,
  type SecretAnswer,
} from "./stores/Conversations.ts";
export { targetKey } from "./presentation/targetKey.ts";
export {
  type BotChanges,
  type BotDraft,
  freshStartAction,
  type MemoryEdit,
  memorySaveKey,
  type RoomDraft,
  type RoutineRuns,
  type Save,
  type SaveResult,
  type BotTemplateResult,
  type TemplateDraft,
} from "./stores/Details.ts";
export { Devices, type PairingOffer, qrOrigin, type RevokeResult } from "./stores/Devices.ts";
export {
  type Addressing,
  type Draft,
  type DraftChangedElsewhere,
  type DraftFile,
  DraftMention,
  type DraftRecording,
  type DraftSendResult,
  type WindowContext,
} from "./stores/Drafts.ts";
export { type AccountChanges, EngineStatus } from "./stores/EngineStatus.ts";
export { Presence } from "./stores/Presence.ts";
export {
  type ConnectEndpointResult,
  firstAccountOf,
  ProviderSetup,
  type SignInAccount,
  type SignInView,
} from "./stores/ProviderSetup.ts";
export { type Loaded, loadedList } from "./stores/reads.ts";
export { isHidden, needsOperator, Roster } from "./stores/Roster.ts";
export type { BotPlacement, RoomChanges, SectionChanges } from "./stores/rosterChanges.ts";
export {
  Settings,
  type FavoriteChanges,
  type HarnessSettingsChanges,
  type LeakDetectionChanges,
  type ProfileChanges,
  type SettingsChange,
  type SettingsSave,
  type ServerUpdatesChanges,
  type UsageDataChanges,
  type SettingsSaves,
  type SignInsState,
} from "./stores/Settings.ts";
export {
  type AskedValues,
  type NewSecret,
  Secrets,
  type SecretsFailure,
  type SecretsResult,
  type SecretsView,
} from "./stores/Secrets.ts";
export type { Synced } from "./stores/synced.ts";
export type { Look } from "./stores/Themes.ts";
export {
  type PairConversation,
  type PairConversationState,
  TeammatePairs,
} from "./stores/TeammatePairs.ts";
export {
  type RecentTurns,
  type RecentTurnsState,
  type RecentTurnsView,
  turnsNotRead,
  Usage,
} from "./stores/Usage.ts";
export {
  type Dictation,
  type DictationFailure,
  type DictationState,
  isOver as dictationIsOver,
  Voice,
} from "./stores/Voice.ts";
export { WorkSteps, type WorkStepsState } from "./stores/WorkSteps.ts";
export { LittleOneHistories, type LittleOneHistoryState } from "./stores/LittleOneHistories.ts";
export {
  behind,
  isRunning,
  type RequestResult,
  runByDesktopApp,
  ServerUpdate,
  type ServerUpdateView,
  type StartResult,
  type UpdateResult,
  updatesItself,
} from "./update/ServerUpdate.ts";
export {
  type AppRelease,
  type ClientFollow,
  type ClientSide,
  type Entry as UpdatePromptEntry,
  entry as updatePromptEntry,
  type Plan as UpdatePlan,
  type Prompt as UpdatePromptState,
  type PromptInput as UpdatePromptInput,
  type Release,
  type Run as UpdateRun,
  type ServerFailure,
  offeredRelease,
  type ServerOffer,
  serverOffer,
  shown as updatePromptShown,
  SNOOZE_MS,
  type Snooze,
} from "./update/prompt.ts";
export {
  type AppChannel,
  followCurrentServer,
  followServerChannel,
  serverChannel,
} from "./update/channel.ts";
export {
  makeUpdatePrompt,
  type PromptClient,
  type SnoozeStore,
  snoozeStore,
  type UpdatePrompt,
} from "./update/UpdatePrompt.ts";
export {
  makeWhatsNew,
  releaseName,
  type WhatsNew,
  type WhatsNewNotes,
  type WhatsNewView,
  whatsNewStore,
} from "./whatsNew/WhatsNew.ts";
export { Browser } from "./stores/Browser.ts";
export {
  type BrowserControl,
  type BrowserCursor,
  type BrowserPicture,
  type BrowserProbe,
  type BrowserRefusal,
  type BrowserView,
  type BrowserViewSize,
  type BrowserViewState,
  type BrowserViewStatus,
} from "./stores/browserView.ts";
