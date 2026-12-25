// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  Appearance,
  AppWriteOp,
  BotAppId,
  BotAppLibrary,
  BotAppSummary,
  BotAppVersion,
  MessageSearchPage,
  Pins,
  AskedPage,
  BrowserSite,
  ClientTelemetryEvent,
  Attachment,
  WorkImageId,
  DiagnosticsClient,
  ServerInfo,
  Bot,
  Connector,
  ConnectorAppAnswer,
  ConnectorAppContext,
  ConnectorAppContextOutcome,
  ConnectorAppView,
  ConnectorAppViewId,
  ConnectorGrant,
  ConnectorId,
  ConnectorListingDetails,
  ConnectorPrompt,
  Language,
  ListingRef,
  PromptArguments,
  SignInRedirect,
  SignInStarted,
  Skill,
  SkillName,
  SkillScope,
  SkillText,
  SavedTheme,
  ThemeBackground,
  ThemeDefinition,
  ThemeId,
  ThemeLibrary,
  Bookmark,
  BookmarkId,
  BookmarkLibrary,
  NewBookmark,
  ReadingList as ReadingListData,
  ReadingListEntry,
  ReadingListEntryId,
  NewSavedTabGroup,
  SavedTabGroup,
  SavedTabGroupId,
  SavedTabGroups,
  BotFile,
  BotId,
  BrowserInput,
  BrowserTab,
  AutofillEntry,
  BrowserFormOffer,
  BrowserLoginOffer,
  FormKind,
  FormOfferMatch,
  FormSaveOutcome,
  PersonFormOutcome,
  SavedAddress,
  SavedCard,
  AddressesImported,
  BrowserTabRef,
  BrowserViewArea,
  SharedBrowserTab,
  CommandId,
  Device,
  DeviceId,
  DeviceToken,
  EngineStatus as EngineStatusValue,
  EntryId,
  LittleOneId,
  EntryOrder,
  AppTarget,
  EntryTarget,
  MemoryDocument,
  MemoryFile,
  MemoryPath,
  MemoryScope,
  Mentions,
  HarnessLocation,
  Notification,
  PairBotIds,
  PairSeq,
  ProviderConnectionRequest,
  ProviderId,
  ReactionEmoji,
  Room,
  RoomId,
  MessageQuote,
  RosterItem,
  Routine,
  RoutineId,
  LoginCandidate,
  LoginMatch,
  LoginAccount,
  LoginOfferMatch,
  LoginSaveOutcome,
  OfferLeak,
  CheckupReport,
  PersonFillOutcome,
  PersonSignInOutcome,
  Secret,
  SecretAccess,
  SecretChanges,
  SecretField,
  SecretId,
  Section as RosterSection,
  SectionId,
  TeammatePair,
  ReleaseVersion,
  Settings as SettingsValue,
  SignInHarness,
  UpdateChannel,
  TotpPreview,
  CloudVoiceKeys,
  CloudVoiceModel,
  CloudVoiceProvider,
  T3CodeAddress,
  T3CodeConnected,
  T3CodeHere,
  T3CodeTarget,
  T3CodeThere,
  TailscaleStatus,
  TailscaleTurned,
  TelegramLink,
  TelegramStatus,
  TelegramToken,
  TelegramTokenSaved,
} from "@j3-bots/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as HttpClient from "effect/http/HttpClient";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type * as Socket from "effect/socket/Socket";
import * as Connection from "./connection/Connection.ts";
import { refuseRedirects } from "./connection/http.ts";
import * as Files from "./files/Files.ts";
import * as Transcript from "./recording/transcript.ts";
import { type FileProblem, type MessageProblem, normalizeMediaType } from "./files/limits.ts";
import * as Actions from "./intents/Actions.ts";
import * as SignOut from "./intents/SignOut.ts";
import type {
  ClientIdentity,
  ClientPlace,
  CacheStorage,
  ClientStorage,
  CredentialStore,
  DeviceTimeZone,
  FileTransfer,
  Lifecycle,
  Network,
  ServerAddress,
  WindowLocks,
} from "./ports.ts";
import { anyOf, type Readable } from "./Store.ts";
import * as Browser from "./stores/Browser.ts";
import type * as BrowserView from "./stores/browserView.ts";
import * as Connectors from "./stores/Connectors.ts";
import * as Skills from "./stores/Skills.ts";
import * as Themes from "./stores/Themes.ts";
import * as Bookmarks from "./stores/Bookmarks.ts";
import * as ReadingList from "./stores/ReadingList.ts";
import * as TabGroups from "./stores/TabGroups.ts";
import * as BotApps from "./stores/BotApps.ts";
import * as Telegram from "./stores/Telegram.ts";
import * as Conversations from "./stores/Conversations.ts";
import * as LocalCache from "./stores/LocalCache.ts";
import * as Details from "./stores/Details.ts";
import * as Devices from "./stores/Devices.ts";
import * as Drafts from "./stores/Drafts.ts";
import * as EngineStatus from "./stores/EngineStatus.ts";
import * as Presence from "./stores/Presence.ts";
import * as ProviderSetup from "./stores/ProviderSetup.ts";
import type { Loaded } from "./stores/reads.ts";
import * as Roster from "./stores/Roster.ts";
import type { BotPlacement, RoomChanges, SectionChanges } from "./stores/rosterChanges.ts";
import * as Settings from "./stores/Settings.ts";
import * as UsageData from "./stores/UsageData.ts";
import type { Synced } from "./stores/synced.ts";
import * as TeammatePairs from "./stores/TeammatePairs.ts";
import * as Usage from "./stores/Usage.ts";
import * as Secrets from "./stores/Secrets.ts";
import * as Voice from "./stores/Voice.ts";
import * as LittleOneHistories from "./stores/LittleOneHistories.ts";
import * as WorkSteps from "./stores/WorkSteps.ts";
import * as ServerUpdate from "./update/ServerUpdate.ts";

/** What a platform provides to run the client. See `ports.ts`. */
export type Platform =
  | ServerAddress
  | CredentialStore
  | ClientStorage
  | CacheStorage
  | DeviceTimeZone
  | ClientIdentity
  | ClientPlace
  | FileTransfer
  | Network
  | Lifecycle
  | WindowLocks
  | HttpClient.HttpClient
  | Socket.WebSocketConstructor
  | SecureRandom.SecureRandom;

/** Every service of the client runtime, for applications that use Effect directly. */
export const layer = SignOut.layer.pipe(
  // Above the roster, whose snapshot says whether the server keeps themes, shares its tabs,
  // keeps bookmarks, a reading list, saved tab groups and bot apps, has Telegram, compares logins
  // and connects the person's T3 Code.
  Layer.provideMerge(
    Layer.mergeAll(
      Themes.layer,
      Browser.layer,
      Bookmarks.layer,
      ReadingList.layer,
      TabGroups.layer,
      BotApps.layer,
      Telegram.layer,
      Secrets.layer,
      Connectors.layer,
    ),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      Roster.layer,
      TeammatePairs.layer,
      EngineStatus.layer,
      Devices.layer,
      Drafts.layer,
      Details.layer,
      WorkSteps.layer,
      LittleOneHistories.layer,
      Presence.layer,
      Usage.layer,
      ProviderSetup.layer,
      ServerUpdate.layer,
      Skills.layer,
      Voice.layer,
    ),
  ),
  // Below the stores, so a draft's Send can tell what only the client sees.
  Layer.provideMerge(UsageData.layer),
  Layer.provideMerge(Settings.layer),
  Layer.provideMerge(Conversations.layer),
  // Below the conversations and the roster, which it shows before the server answers.
  Layer.provideMerge(LocalCache.layer),
  Layer.provideMerge(Files.layer),
  Layer.provideMerge(Actions.layer),
  Layer.provideMerge(Connection.layer),
  Layer.provide(refuseRedirects),
);

/** The operator's secrets, with each request answered as a promise; see `Secrets.Secrets`. */
export interface SecretsHandle {
  readonly view: Readable<Secrets.SecretsView>;
  readonly add: (
    secret: Secrets.NewSecret,
    request: EntryId | null,
  ) => Promise<Secrets.SecretsResult<Secret>>;
  readonly addFromAsk: (
    asked: Secrets.AskedValues,
  ) => Promise<Secrets.SecretsResult<ReadonlyArray<Secret>>>;
  readonly update: (id: SecretId, changes: SecretChanges) => Promise<Secrets.SecretsResult<Secret>>;
  readonly remove: (id: SecretId) => Promise<Secrets.SecretsResult>;
  readonly setAccess: (id: SecretId, access: SecretAccess) => Promise<Secrets.SecretsResult>;
  readonly setForYou: (id: SecretId, forYou: boolean) => Promise<Secrets.SecretsResult>;
  readonly reveal: (
    id: SecretId,
    field: SecretField,
  ) => Promise<Secrets.SecretsResult<Redacted.Redacted<string>>>;
  readonly totpPreview: (id: SecretId) => Promise<Secrets.SecretsResult<TotpPreview>>;
  readonly matchLogins: (
    logins: ReadonlyArray<LoginCandidate>,
  ) => Promise<Secrets.SecretsResult<ReadonlyArray<LoginMatch> | null>>;
  /** See `Secrets.matchOffer`. */
  readonly matchOffer: (
    tab: BrowserTabRef,
    offer: BrowserLoginOffer,
  ) => Promise<Secrets.SecretsResult<LoginOfferMatch>>;
  /** See `Secrets.checkOffer`. */
  readonly checkOffer: (
    tab: BrowserTabRef,
    offer: BrowserLoginOffer,
  ) => Promise<Secrets.SecretsResult<OfferLeak>>;
  /** See `Secrets.checkup`. */
  readonly checkup: () => Promise<Secrets.SecretsResult<CheckupReport>>;
  /** See `Secrets.runCheckup`. */
  readonly runCheckup: () => Promise<Secrets.SecretsResult<CheckupReport>>;
  /** See `Secrets.saveFromTab`. */
  readonly saveFromTab: (
    tab: BrowserTabRef,
    offer: BrowserLoginOffer,
  ) => Promise<
    Secrets.SecretsResult<{ readonly outcome: LoginSaveOutcome; readonly secret: Secret }>
  >;
  /** See `Secrets.accountsForTab`. */
  readonly accountsForTab: (
    tab: BrowserTabRef,
  ) => Promise<Secrets.SecretsResult<ReadonlyArray<LoginAccount>>>;
  /** See `Secrets.fillTab`. */
  readonly fillTab: (
    tab: BrowserTabRef,
    id: SecretId,
  ) => Promise<Secrets.SecretsResult<PersonFillOutcome>>;
  /** See `Secrets.signInTab`. */
  readonly signInTab: (
    tab: BrowserTabRef,
    id: SecretId,
  ) => Promise<Secrets.SecretsResult<PersonSignInOutcome>>;
  /** See `Secrets.revealAddress`. */
  readonly revealAddress: (id: SecretId) => Promise<Secrets.SecretsResult<SavedAddress>>;
  /** See `Secrets.revealCard`. */
  readonly revealCard: (id: SecretId) => Promise<Secrets.SecretsResult<SavedCard>>;
  /** See `Secrets.autofillForTab`. */
  readonly autofillForTab: (
    tab: BrowserTabRef,
    kind: FormKind,
  ) => Promise<Secrets.SecretsResult<ReadonlyArray<AutofillEntry>>>;
  /** See `Secrets.fillFormTab`. */
  readonly fillFormTab: (
    tab: BrowserTabRef,
    id: SecretId,
  ) => Promise<Secrets.SecretsResult<PersonFormOutcome>>;
  /** See `Secrets.matchFormOffer`. */
  readonly matchFormOffer: (
    tab: BrowserTabRef,
    offer: BrowserFormOffer,
  ) => Promise<Secrets.SecretsResult<FormOfferMatch>>;
  /** See `Secrets.saveFormFromTab`. */
  readonly saveFormFromTab: (
    tab: BrowserTabRef,
    offer: BrowserFormOffer,
  ) => Promise<
    Secrets.SecretsResult<{ readonly outcome: FormSaveOutcome; readonly secret: Secret }>
  >;
  /** See `Secrets.importAddresses`. */
  readonly importAddresses: (
    addresses: ReadonlyArray<SavedAddress>,
  ) => Promise<Secrets.SecretsResult<AddressesImported>>;
  /** See `Secrets.importCards`. */
  readonly importCards: (
    cards: ReadonlyArray<SavedCard>,
  ) => Promise<Secrets.SecretsResult<AddressesImported>>;
}

/** What reading back to an entry ends with once its conversation is let go. */
const unreachable: Conversations.Revealed = "unreachable";

export interface ConversationHandle {
  readonly target: EntryTarget;
  readonly state: Readable<Conversations.ConversationState>;
  readonly loadOlder: () => void;
  /**
   * Reads back until the entry `entryId` is held, as for the source of a
   * quote: `unreachable` too when the handle was released first.
   */
  readonly reveal: (entryId: EntryId) => Promise<Conversations.Revealed>;
  /** Moves the read mark forward to `through`, the newest entry the operator has seen. */
  readonly markRead: (through: EntryOrder) => void;
  /** Lets go of the conversation. Its subscription ends when nobody else holds it. */
  readonly release: () => void;
}

/** One teammate conversation, held open until `release`. See `TeammatePairs.PairConversation`. */
export interface PairHandle {
  readonly botIds: PairBotIds;
  readonly state: Readable<TeammatePairs.PairConversationState>;
  readonly loadOlder: () => void;
  /**
   * Reads back until the message one of whose cards is `entryId` is held:
   * its `seq`, to scroll to (`pairMessageKey`), or null when there is none,
   * or the handle was released first.
   */
  readonly reveal: (entryId: EntryId) => Promise<PairSeq | null>;
  /** Lets go of the conversation. Its subscription ends when nobody else holds it. */
  readonly release: () => void;
}

export interface SignInsHandle {
  readonly state: Readable<Settings.SignInsState>;
  readonly release: () => void;
}

export interface WorkStepsHandle {
  readonly state: Readable<WorkSteps.WorkStepsState>;
  readonly release: () => void;
}

export interface LittleOneHandle {
  readonly state: Readable<LittleOneHistories.LittleOneHistoryState>;
  readonly release: () => void;
}

export interface UsageHandle {
  readonly state: Readable<Usage.RecentTurnsState>;
  /** Reads more of the period's turns; see `Usage.RecentTurnsView`. */
  readonly loadMore: () => void;
  /** Reads the turns again after a read failed. */
  readonly retry: () => void;
  readonly release: () => void;
}

/** The operator's connectors and the gallery to find more in; see `Connectors`. */
export interface ConnectorsClient {
  readonly state: Readable<Synced<ReadonlyArray<Connector>>>;
  readonly prompts: (botId: BotId) => Promise<Actions.IntentResult<ReadonlyArray<ConnectorPrompt>>>;
  readonly renderPrompt: (input: {
    readonly botId: BotId;
    readonly connectorId: ConnectorId;
    readonly name: string;
    readonly arguments: PromptArguments;
  }) => Promise<Actions.IntentResult<{ readonly text: string; readonly cut: boolean }>>;
  readonly listing: (
    ref: ListingRef,
    language: Language,
  ) => Promise<Actions.IntentResult<ConnectorListingDetails>>;
  readonly update: (
    connectorId: ConnectorId,
    changes: Connectors.ConnectorChanges,
  ) => Promise<Actions.IntentResult<Connector, Actions.ConnectorIntentFailure>>;
  readonly remove: (connectorId: ConnectorId) => Promise<Actions.IntentResult>;
  readonly setBots: (
    connectorId: ConnectorId,
    grant: ConnectorGrant,
  ) => Promise<Actions.IntentResult<void, Actions.ConnectorIntentFailure>>;
  readonly beginSignIn: (
    connectorId: ConnectorId,
    redirect: SignInRedirect,
  ) => Promise<Actions.IntentResult<SignInStarted>>;
  readonly completeSignIn: (url: Redacted.Redacted<string>) => Promise<Actions.IntentResult>;
  /** A connector's app a bot's reply shows, and what it asks of its connector while drawn. */
  readonly app: {
    readonly open: (viewId: ConnectorAppViewId) => Promise<Actions.IntentResult<ConnectorAppView>>;
    /** `allowed` once the operator allowed the tool in the app's card. */
    readonly callTool: (
      viewId: ConnectorAppViewId,
      name: string,
      args: Schema.JsonObject,
      allowed: boolean,
    ) => Promise<Actions.IntentResult<ConnectorAppAnswer>>;
    readonly readResource: (
      viewId: ConnectorAppViewId,
      uri: string,
    ) => Promise<Actions.IntentResult<ConnectorAppAnswer>>;
    readonly setContext: (
      viewId: ConnectorAppViewId,
      context: ConnectorAppContext,
    ) => Promise<Actions.IntentResult<ConnectorAppContextOutcome>>;
  };
  /** T3 Code's page in Settings; see `Connectors.T3CodeCalls`. */
  readonly t3Code: T3CodeClient;
}

/** T3 Code's page in Settings: its requests, as promises; see `Connectors.T3CodeCalls`. */
export interface T3CodeClient {
  readonly find: () => Promise<Actions.IntentResult<T3CodeHere>>;
  readonly check: (address: T3CodeAddress) => Promise<Actions.IntentResult<T3CodeThere>>;
  readonly connect: (
    target: T3CodeTarget,
  ) => Promise<Actions.IntentResult<T3CodeConnected, Actions.ConnectorIntentFailure>>;
}

/** Every bot's skills and each bot's own; see `Skills`. */
export interface SkillsClient {
  readonly state: Readable<Synced<ReadonlyArray<Skill>>>;
  readonly read: (scope: SkillScope, name: SkillName) => Promise<Actions.IntentResult<SkillText>>;
  readonly save: (
    scope: SkillScope,
    name: SkillName,
    text: SkillText,
  ) => Promise<Actions.IntentResult<Skill>>;
  readonly remove: (scope: SkillScope, name: SkillName) => Promise<Actions.IntentResult>;
}

/** The themes the server keeps and the person's look; see `Themes`. */
export interface ThemesClient {
  readonly supported: Readable<boolean>;
  readonly state: Readable<Synced<ThemeLibrary>>;
  /** The look every device of the person's shows, with this device's picks on their way. */
  readonly look: Readable<Themes.Look | null>;
  readonly save: (
    definition: ThemeDefinition,
    themeId?: ThemeId,
  ) => Promise<Actions.IntentResult<SavedTheme>>;
  readonly remove: (themeId: ThemeId) => Promise<Actions.IntentResult>;
  /**
   * The person's theme, on every device where the server keeps the look,
   * kept on this device until it does; on any other server, done at once,
   * left to the device.
   */
  readonly pickTheme: (themeId: ThemeId) => Promise<Actions.IntentResult>;
  /** `pickTheme` for light, dark or the system's. */
  readonly pickAppearance: (appearance: Appearance) => Promise<Actions.IntentResult>;
  /** A saved theme's background image, at the revision the library names. */
  readonly background: (themeId: ThemeId, background: ThemeBackground) => Promise<DownloadResult>;
}

/** The person's bookmarks, which the server keeps; see `Bookmarks`. */
export interface BookmarksClient {
  readonly supported: Readable<boolean>;
  readonly state: Readable<Synced<BookmarkLibrary>>;
  readonly add: (
    parent: BookmarkId,
    bookmark: NewBookmark,
    index?: number,
  ) => Promise<Actions.IntentResult<Bookmark>>;
  readonly edit: (
    bookmarkId: BookmarkId,
    title: string,
    url?: string,
  ) => Promise<Actions.IntentResult<Bookmark>>;
  readonly move: (
    bookmarkId: BookmarkId,
    parent: BookmarkId,
    index: number,
  ) => Promise<Actions.IntentResult>;
  readonly remove: (bookmarkId: BookmarkId) => Promise<Actions.IntentResult>;
}

/** The reading list, which the server keeps; see `ReadingList`. */
export interface ReadingListClient {
  readonly supported: Readable<boolean>;
  readonly state: Readable<Synced<ReadingListData>>;
  readonly add: (url: string, title: string) => Promise<Actions.IntentResult<ReadingListEntry>>;
  readonly mark: (entryId: ReadingListEntryId, read: boolean) => Promise<Actions.IntentResult>;
  readonly remove: (entryId: ReadingListEntryId) => Promise<Actions.IntentResult>;
}

/** The person's saved tab groups, which the server keeps; see `TabGroups`. */
export interface TabGroupsClient {
  readonly supported: Readable<boolean>;
  readonly state: Readable<Synced<SavedTabGroups>>;
  readonly save: (group: NewSavedTabGroup) => Promise<Actions.IntentResult<SavedTabGroup>>;
  readonly update: (
    savedGroupId: SavedTabGroupId,
    group: NewSavedTabGroup,
  ) => Promise<Actions.IntentResult<SavedTabGroup>>;
  readonly remove: (savedGroupId: SavedTabGroupId) => Promise<Actions.IntentResult>;
}

/** One bot app's records, live until `release`; see `BotApps.data`. */
export interface BotAppDataHandle {
  readonly state: Readable<BotApps.AppDataState>;
  readonly onChange: BotApps.AppData["onChange"];
  readonly write: (
    version: number,
    ops: ReadonlyArray<AppWriteOp>,
  ) => Promise<BotApps.AppWriteResult>;
  readonly release: () => void;
}

/** The person's bot apps, which the server keeps; see `BotApps`. */
export interface BotAppsClient {
  readonly supported: Readable<boolean>;
  readonly library: Readable<Synced<BotAppLibrary>>;
  readonly open: (appId: BotAppId, version?: number) => Promise<BotApps.AppOpenResult>;
  readonly versions: (
    appId: BotAppId,
  ) => Promise<Actions.IntentResult<ReadonlyArray<BotAppVersion>>>;
  readonly update: (
    appId: BotAppId,
    changes: BotApps.BotAppChange,
  ) => Promise<Actions.IntentResult>;
  readonly remove: (appId: BotAppId) => Promise<Actions.IntentResult>;
  readonly restore: (
    appId: BotAppId,
    version: number,
  ) => Promise<Actions.IntentResult<BotAppSummary>>;
  readonly openData: (appId: BotAppId) => BotAppDataHandle;
}

/** Telegram as a channel to the person's bots; see `Telegram`. */
export interface TelegramClient {
  readonly supported: Readable<boolean>;
  readonly state: Readable<Synced<TelegramStatus>>;
  readonly setHub: (token: TelegramToken) => Promise<Actions.IntentResult<TelegramTokenSaved>>;
  readonly disconnect: () => Promise<Actions.IntentResult>;
  readonly startLink: () => Promise<Actions.IntentResult<TelegramLink>>;
  readonly unlink: () => Promise<Actions.IntentResult>;
  readonly addBot: (botId: BotId) => Promise<Actions.IntentResult<TelegramLink>>;
  readonly setBotToken: (
    botId: BotId,
    token: TelegramToken,
  ) => Promise<Actions.IntentResult<TelegramTokenSaved>>;
  readonly reconnectBot: (botId: BotId) => Promise<Actions.IntentResult>;
  readonly retryDelivery: (botId: BotId, entryId: EntryId) => Promise<Actions.IntentResult>;
  readonly removeBot: (botId: BotId) => Promise<Actions.IntentResult>;
}

/** Server state held open until `release`. */
export interface LoadedHandle<A> {
  readonly state: Readable<Loaded<A>>;
  readonly release: () => void;
}

/** One dictation on the server, until it is over or `cancel`. See `Voice.Dictation`. */
export interface DictationHandle {
  readonly state: Readable<Voice.DictationState>;
  readonly audio: (pcm: Uint8Array) => void;
  readonly finish: () => void;
  /** Ends it: before it is over, nothing is kept and no words come. Call it once it is over too. */
  readonly cancel: () => void;
}

/**
 * Dictation through the server; see `Voice`. The keys are only for a server
 * whose settings carry `voice`.
 */
export interface VoiceClient {
  readonly openCloudKeys: () => LoadedHandle<CloudVoiceKeys>;
  readonly cloudModels: () => Promise<Actions.IntentResult<ReadonlyArray<CloudVoiceModel>>>;
  readonly setCloudKey: (
    provider: CloudVoiceProvider,
    key: Redacted.Redacted<string> | null,
  ) => Promise<Actions.IntentResult>;
  readonly dictate: () => DictationHandle;
}

/** One tab of a bot's browser, shown while held. See `BrowserView.BrowserView`. */
export interface BrowserViewHandle {
  readonly state: Readable<BrowserView.BrowserViewState>;
  readonly picture: Readable<BrowserView.BrowserPicture | null>;
  readonly probe: Readable<BrowserView.BrowserProbe | null>;
  readonly cursor: Readable<BrowserView.BrowserCursor | null>;
  /** The newest input the server refused, as the tab runs in no browser now. */
  readonly refused: Readable<BrowserView.BrowserRefusal | null>;
  /** Calls `listener` with each answer to a `probe`. Returns the function that stops it. */
  readonly onProbe: (listener: (probe: BrowserView.BrowserProbe) => void) => () => void;
  /** Calls `listener` with each move and click of the bot's pointer. Returns the function that stops it. */
  readonly onCursor: (listener: (cursor: BrowserView.BrowserCursor) => void) => () => void;
  /** The picture `sequence` is drawn: the next may come. */
  readonly ack: (sequence: number) => void;
  readonly send: (input: BrowserInput) => void;
  /** The area the view draws the page in; see `BrowserView.area`. */
  readonly area: (area: BrowserViewArea) => void;
  /**
   * Closes the view's socket. It gives nothing back: a tab this device holds
   * stays its own for the server's grace period, unless `release` was sent.
   */
  readonly close: () => void;
}

/** A file's bytes, or why there are none. */
export type DownloadResult =
  | { readonly _tag: "done"; readonly value: Files.Download }
  | {
      readonly _tag: "failed";
      readonly reason: "not-found" | "unreachable" | "too-large" | "not-paired";
    };

/** A download's result as `J3Client` gives it, its failures as data. */
const downloaded = <R>(
  transfer: Effect.Effect<Files.Download, Files.AttachmentUnavailable | Connection.NotPaired, R>,
) =>
  transfer.pipe(
    Effect.map((value): DownloadResult => ({ _tag: "done", value })),
    Effect.catchTags({
      AttachmentUnavailable: (error) =>
        Effect.succeed<DownloadResult>({ _tag: "failed", reason: error.reason }),
      NotPaired: () => Effect.succeed<DownloadResult>({ _tag: "failed", reason: "not-paired" }),
    }),
  );

export type PairResult =
  | { readonly _tag: "paired" }
  | { readonly _tag: "failed"; readonly reason: Connection.PairingFailure };

/**
 * The client runtime for code that does not use Effect: state as `Readable`s,
 * intents as functions. Intents never reject; each resolves with what
 * happened. Create one per server with `createJ3Client`.
 */
export interface J3Client {
  readonly connection: Readable<Connection.ConnectionState>;
  /**
   * The pairing this window follows: its device id, or null without one. A
   * window shows, keeps and sends only the records of the pairing it follows.
   */
  readonly pairing: Readable<DeviceId | null>;
  readonly pair: (input: {
    readonly code: string;
    readonly deviceName: string;
  }) => Promise<PairResult>;
  /**
   * Keeps a credential this device was given without a code, as the desktop
   * app's own server gives the computer it runs on, and connects with it.
   * Resolves `false` when the device could not keep it.
   */
  readonly adopt: (credential: {
    readonly deviceId: DeviceId;
    readonly token: DeviceToken;
  }) => Promise<boolean>;
  /** Ends this device's access, and deletes its credential, drafts and unsent messages here. */
  readonly signOut: () => Promise<SignOut.SignOutResult>;
  readonly reconnectNow: () => void;

  readonly roster: Readable<Synced<ReadonlyArray<RosterItem>>>;
  /** See `Roster.noneYet`: what the first run shows for. */
  readonly rosterNoneYet: Readable<boolean>;
  /**
   * Whether a change shown before its answer (`stores/pending.ts`) has none
   * yet: closing the app now would lose it.
   */
  readonly unanswered: Readable<boolean>;
  /** See `Roster.sections`: null while the server has not said it has sections. */
  readonly sections: Readable<ReadonlyArray<RosterSection> | null>;
  /** See `Roster.pins`: the Pinned strip in its order, or null from a server that does not order it. */
  readonly pins: Readable<Pins | null>;
  /** See `Roster.arrangePins`. */
  readonly arrangePins: (arrange: (pins: Pins) => Pins) => Promise<Actions.IntentResult>;
  /** See `Roster.conversationMentions`: whether `@` is offered in a bot's conversation. */
  readonly conversationMentions: Readable<boolean>;
  /** See `Roster.quotes`: whether Reply and Quote are offered. */
  readonly quotes: Readable<boolean>;
  /** See `Roster.quoteComments`: whether a quoted passage takes a comment. */
  readonly quoteComments: Readable<boolean>;
  /** See `Roster.pages`: whether a message takes the pages of the browser it asks about. */
  readonly takesPages: Readable<boolean>;
  /** See `Roster.messageSearch`: whether a search shows the messages it finds. */
  readonly messageSearch: Readable<boolean>;
  /** See `Roster.freeAnswers`: whether every `ask` question takes the operator's own words. */
  readonly freeAnswers: Readable<boolean>;
  /** See `Roster.searchMessages`. */
  readonly searchMessages: (
    query: string,
    offset: number,
  ) => Promise<Actions.IntentResult<MessageSearchPage>>;
  /** See `Roster.screenRecordings`: whether recording the screen is offered. */
  readonly screenRecordings: Readable<boolean>;
  /** See `Roster.formsRooms`: whether a bot can be dropped on another bot or a room. */
  readonly formsRooms: Readable<boolean>;
  readonly engine: Readable<Synced<EngineStatusValue>>;
  readonly settings: Readable<Synced<SettingsValue>>;
  /** Each section of Settings' latest save, under way or how it ended. */
  readonly settingsSaves: {
    readonly [Section in keyof Settings.SettingsSaves]: Readable<Settings.SettingsSaves[Section]>;
  };
  readonly devices: Readable<Synced<ReadonlyArray<Device>>>;
  /** The turns bots spent recently, read while held, for the usage view. */
  readonly openUsage: () => UsageHandle;
  /** Actions in flight or just accepted, by `cardAction` or `retryAction` key. */
  readonly actions: Readable<ReadonlyMap<string, Actions.ActionState>>;

  /**
   * Every pair of bots that wrote each other, latest first; see
   * `TeammatePairs.state`. `betweenBots` picks the roster's, `teammatesOf` a
   * bot's details'.
   */
  readonly pairs: Readable<Synced<ReadonlyArray<TeammatePair>>>;

  readonly openConversation: (target: EntryTarget) => ConversationHandle;
  /**
   * What the conversation shows now while it is open or kept in memory,
   * without opening it; null otherwise. See `Conversations.peek`.
   */
  readonly peekConversation: (target: EntryTarget) => Conversations.ConversationState | null;
  readonly openPair: (botIds: PairBotIds) => PairHandle;
  readonly openWorkSteps: (foldId: EntryId) => WorkStepsHandle;
  /** A little one's history (`work.littleOne`), for one whose `opens` is set. */
  readonly openLittleOne: (id: LittleOneId) => LittleOneHandle;

  /** `invalid` when the message breaks a limit of `message.send`: it was not sent. */
  readonly send: (input: {
    readonly target: AppTarget;
    readonly text: string;
    readonly attachments?: ReadonlyArray<Attachment>;
    readonly mentions?: Mentions;
  }) => Promise<
    Actions.IntentResult<EntryId> | { readonly _tag: "invalid"; readonly problem: MessageProblem }
  >;
  /**
   * Uploads `files` one after another and then sends `text` with them as one
   * message, outside any draft: what a share from another app does. Each
   * upload waits for the server as the composer's does. `onProgress` hears
   * the bytes sent of all the files. Aborting `signal` while files upload
   * stops it, and what was uploaded until then is never sent; once
   * `onSending` is heard, the message is the outbox's, which sends it, and
   * aborting only stops waiting for the server's answer. `refused` names the first file the
   * server would not take, with the composer's reason; nothing was sent.
   */
  readonly sendWithFiles: (
    input: {
      readonly target: AppTarget;
      readonly text: string;
      readonly files: ReadonlyArray<{ readonly name: string; readonly body: Blob }>;
      readonly onProgress: (sent: number, total: number) => void;
      /**
       * Every file is uploaded and the outbox keeps the message, which it
       * sends on its own from then on: aborting `signal` no longer stops it.
       */
      readonly onSending: () => void;
    },
    signal: AbortSignal,
  ) => Promise<SendWithFilesResult>;
  /**
   * `readdressing`, when given, replaces whom the message was for. `not-kept`
   * when the device could not keep the new attempt: nothing was sent.
   */
  readonly resend: (
    commandId: CommandId,
    readdressing?: Conversations.Readdressing,
  ) => Promise<Actions.IntentResult<EntryId> | { readonly _tag: "not-kept" }>;
  /** Resolves `false` when the device could not keep the change: the message stays as it was. */
  readonly discard: (commandId: CommandId) => Promise<boolean>;

  /** Every conversation's draft, by `targetKey`. Kept on the device. */
  readonly drafts: Readable<ReadonlyMap<string, Drafts.Draft>>;
  /**
   * The draft's new text, with the mentions picked in it, none when left out,
   * and, from a field that draws the files and passages, the keys of those
   * its marks place, in order (`Drafts.setText`).
   */
  readonly setDraftText: (
    target: AppTarget,
    text: string,
    mentions?: ReadonlyArray<Drafts.DraftMention>,
    order?: ReadonlyArray<string>,
  ) => void;
  /** Adds files to the draft, placed at `at` in its text or after it, and uploads them. */
  readonly attachFiles: (
    target: AppTarget,
    files: ReadonlyArray<{ readonly name: string; readonly body: Blob }>,
    at?: number,
  ) => void;
  /**
   * Adds a screen recording to the draft, placed at `at` in its text or
   * after it, and uploads it in resumable pieces (`Drafts.attachRecording`):
   * `false` when the draft did not take it, which leaves it as it was.
   */
  readonly attachRecording: (
    target: AppTarget,
    recording: RecordingAttachment,
    at?: number,
  ) => Promise<boolean>;
  readonly detachFile: (target: AppTarget, key: string) => void;
  /**
   * Adds a reply or a passage to the draft's quotes (`Drafts.quote`), a
   * passage with its mark at `at` in the text where one is given: `full`
   * when it quotes all a message can, and nothing changed.
   */
  readonly quoteInDraft: (
    target: AppTarget,
    quote: MessageQuote,
    at?: number,
  ) => "added" | "full" | "not-now";
  /** Takes the draft's quote at `index` out. */
  readonly unquoteInDraft: (target: AppTarget, index: number) => void;
  /**
   * Adds a page of the browser the operator asks about to the draft
   * (`Drafts.askAbout`), its mark at `at` in the text or after it: `full`
   * when it asks about all the pages a message can, and nothing changed.
   */
  readonly askInDraft: (
    target: AppTarget,
    page: AskedPage,
    at?: number,
  ) => "added" | "full" | "not-now";
  /** Takes the draft's page at `index` out, and its chip. */
  readonly unaskInDraft: (target: AppTarget, index: number) => void;
  /**
   * Sends the draft once and clears it. `addressing` is whom a room message
   * wakes, or what a message in a bot's conversation mentions; leaving it out
   * mentions nobody.
   */
  readonly sendDraft: (
    target: AppTarget,
    addressing?: Drafts.Addressing,
    /** What goes beside it, waited for once the draft is on its way (`Drafts.send`). */
    context?: Promise<Drafts.WindowContext | undefined>,
  ) => Promise<Drafts.DraftSendResult>;
  /**
   * Calls `listener` for each draft another window sent or changed under this
   * one; see `Drafts.changedElsewhere`. Returns the function that stops it.
   */
  readonly onDraftChangedElsewhere: (
    listener: (change: Drafts.DraftChangedElsewhere) => void,
  ) => () => void;
  /**
   * The drafts, by `targetKey`, whose text another window's change displaced,
   * each with the revision of its offer, which grows whenever new text is
   * displaced: `restoreDraft` puts it back, `dismissDraftOffer` lets it go.
   */
  readonly draftOffers: Readable<ReadonlyMap<string, number>>;
  /**
   * This window is reading the drafts of the pairing it follows now, after
   * the pairing changed: the drafts take no change meanwhile.
   */
  readonly draftsSwitching: Readable<boolean>;
  /**
   * The drafts of the pairing this window follows could not be read: they
   * take no change until `retryDrafts` reads them.
   */
  readonly draftsReadFailed: Readable<boolean>;
  /** Resolves with whether the drafts are read now. */
  readonly retryDrafts: () => Promise<boolean>;
  /**
   * The drafts, by `targetKey`, the device could not keep as they show: held
   * in memory only, and saved again until they are.
   */
  readonly draftsNotSaved: Readable<ReadonlySet<string>>;
  /** Whether a change to a draft made here is not kept on the device yet. */
  readonly draftsSaving: Readable<boolean>;
  /** Puts back the text this window held, never kept, when another window changed the draft. */
  readonly restoreDraft: (target: AppTarget) => void;
  /** Lets go of the text on offer for `restoreDraft`. */
  readonly dismissDraftOffer: (target: AppTarget) => void;
  /** The message whose suggested reply the operator set aside, by `targetKey` (`Drafts.repliesAside`). */
  readonly repliesAside: Readable<ReadonlyMap<string, EntryId>>;
  readonly setReplyAside: (target: AppTarget, after: EntryId) => void;
  /** A file's bytes, with this device's credential. */
  readonly download: (attachment: Attachment) => Promise<DownloadResult>;
  /**
   * A photo as a bubble shows it: its small preview from a server that makes
   * them, else the photo itself. The photo opened is `download`'s.
   */
  readonly preview: (attachment: Attachment) => Promise<DownloadResult>;
  /** The bytes of an image a step of a bot's work looked at (`WorkStep.image`). */
  readonly workImage: (id: WorkImageId) => Promise<DownloadResult>;
  /**
   * What the server said of itself when this window last reached it, null
   * before: what it offers beside the protocol (`ServerInfo`).
   */
  readonly server: Readable<ServerInfo | null>;
  /** The server's diagnostics zip, saying `client` asked: only when `server` offers one. */
  readonly downloadDiagnostics: (client: DiagnosticsClient) => Promise<DownloadResult>;

  readonly openBotFiles: (botId: BotId) => LoadedHandle<ReadonlyArray<BotFile>>;
  readonly openMemory: (scope: MemoryScope) => LoadedHandle<ReadonlyArray<MemoryFile>>;
  readonly readMemory: (
    scope: MemoryScope,
    path: MemoryPath,
  ) => Promise<Actions.IntentResult<MemoryDocument>>;
  /** See `Details.writeMemory`; `memorySaves` follows it. */
  readonly writeMemory: (
    scope: MemoryScope,
    path: MemoryPath,
    edit: Details.MemoryEdit,
  ) => Promise<Details.SaveResult<MemoryDocument>>;
  /** The latest write of each memory file, by `memorySaveKey`, while under way or once failed. */
  readonly memorySaves: Readable<ReadonlyMap<string, Details.Save<Details.MemoryEdit>>>;
  readonly dismissMemorySave: (scope: MemoryScope, path: MemoryPath) => void;
  readonly openRoutines: (botId: BotId) => LoadedHandle<ReadonlyArray<Routine>>;
  /** See `Details.routineRuns`. */
  readonly openRoutineRuns: (routineId: RoutineId) => LoadedHandle<Details.RoutineRuns>;
  readonly setRoutineEnabled: (
    routineId: RoutineId,
    enabled: boolean,
  ) => Promise<Actions.IntentResult>;
  readonly createBot: (draft: Details.BotDraft) => Promise<Actions.IntentResult<Bot>>;
  /** The bot as a template, to share as a file. */
  readonly botTemplate: (botId: BotId) => Promise<Details.BotTemplateResult>;
  /** Creates a bot from a template the operator has seen in full. */
  readonly createBotFromTemplate: (
    draft: Details.TemplateDraft,
  ) => Promise<Actions.IntentResult<Bot>>;
  /** See `Roster.setBrowser`. */
  readonly setBrowser: (botId: BotId, browser: boolean) => Promise<Actions.IntentResult>;
  /** See `Details.updateBot`; `botSaves` follows it. */
  readonly updateBot: (
    botId: BotId,
    changes: Details.BotChanges,
  ) => Promise<Details.SaveResult<Bot>>;
  /** The latest update of each bot, while under way or once failed. */
  readonly botSaves: Readable<ReadonlyMap<BotId, Details.Save<Details.BotChanges>>>;
  readonly dismissBotSave: (botId: BotId) => void;
  readonly freshStart: (botId: BotId) => Promise<Actions.IntentResult>;
  /** See `Roster.deleteBot`: its row leaves at once. */
  readonly deleteBot: (botId: BotId, deleteFiles: boolean) => Promise<Actions.IntentResult>;
  readonly createRoom: (draft: Details.RoomDraft) => Promise<Actions.IntentResult<Room>>;
  /** See `Roster.updateRoom`. */
  readonly updateRoom: (roomId: RoomId, changes: RoomChanges) => Promise<Actions.IntentResult>;
  /** See `Roster.deleteRoom`: its row leaves at once. */
  readonly deleteRoom: (roomId: RoomId) => Promise<Actions.IntentResult>;
  /** See `Details.formRoom`. */
  readonly formRoom: (
    name: string,
    members: ReadonlyArray<BotId>,
  ) => Promise<Actions.IntentResult<Room>>;
  /** See `Details.joinRoom`. */
  readonly joinRoom: (roomId: RoomId, botId: BotId) => Promise<Actions.IntentResult<Room>>;
  /** See `Details.undoJoin`. */
  readonly undoJoin: (roomId: RoomId, botId: BotId) => Promise<Actions.IntentResult<Room>>;
  /** See `Roster.placeBot`. */
  readonly placeBot: (botId: BotId, placement: BotPlacement) => Promise<Actions.IntentResult>;
  /** See `Roster.markRead`: from the roster, without opening the conversation. */
  readonly markRosterRead: (
    target: EntryTarget,
    through: EntryOrder,
  ) => Promise<Actions.IntentResult>;
  readonly markUnread: (target: EntryTarget) => Promise<Actions.IntentResult>;
  /** See `Roster.createSection`: it shows at once as `sectionId`, unless `made` says the server made it by another. */
  readonly createSection: (
    name: string,
    botId: BotId | null,
  ) => {
    readonly sectionId: SectionId;
    readonly made: Promise<Actions.IntentResult<RosterSection>>;
  };
  readonly updateSection: (
    sectionId: SectionId,
    changes: SectionChanges,
  ) => Promise<Actions.IntentResult>;
  readonly deleteSection: (sectionId: SectionId) => Promise<Actions.IntentResult>;
  readonly retryMessage: (entryId: EntryId) => Promise<Actions.IntentResult>;
  readonly retryNotice: (entryId: EntryId) => Promise<Actions.IntentResult>;
  /** Sets the operator's reaction on a message, or takes it off with `null`. */
  readonly react: (entryId: EntryId, emoji: ReactionEmoji | null) => Promise<Actions.IntentResult>;
  readonly answerCard: (
    entryId: EntryId,
    answer: Conversations.CardAnswer,
  ) => Promise<Actions.IntentResult>;
  /** See `Conversations.routineCard`. */
  readonly routineCard: (
    entryId: EntryId,
    command: Conversations.RoutineCardCommand,
  ) => Promise<Actions.IntentResult>;
  readonly provideSecret: (
    entryId: EntryId,
    answer: Conversations.SecretAnswer,
  ) => Promise<Actions.IntentResult>;
  readonly stopBot: (botId: BotId) => Promise<Actions.IntentResult>;
  readonly stopRoom: (roomId: RoomId) => Promise<Actions.IntentResult>;
  /** Stop, for a bot whose AI ignores it (`Bot.forceStop`). */
  readonly forceStopBot: (botId: BotId) => Promise<Actions.IntentResult>;
  /** Stop, for a room whose member's AI ignores it (`Room.forceStop`). */
  readonly forceStopRoom: (roomId: RoomId) => Promise<Actions.IntentResult>;

  /** Shows the change at once, and as it was again if the server refuses it (`settingsSaves`). */
  readonly updateSettings: (change: Settings.SettingsChange) => Promise<Actions.IntentResult>;
  /** Reads the settings again, as when Settings opens. */
  readonly refreshSettings: () => void;
  /** The sites the person is signed in to in J3 Bots' browser, followed while held. */
  readonly openSignIns: () => SignInsHandle;
  /** Signs J3 Bots' browser out of one site, for the person and every bot. */
  readonly signOutSite: (site: BrowserSite) => Promise<Actions.IntentResult>;
  /** Signs J3 Bots' browser out of every site, for the person and every bot. */
  readonly signOutBrowser: () => Promise<Actions.IntentResult>;
  /** See `UsageData.record`: something only this client sees, told while usage data is on. */
  readonly recordUsage: (event: ClientTelemetryEvent) => void;
  /** The event a report kept as JSON holds; null when it is none a client tells. */
  readonly usageEvent: (report: unknown) => ClientTelemetryEvent | null;
  /** See `UsageData.sent`: the newest events the server sent, each as the JSON text that left. */
  readonly usageDataSent: () => Promise<Actions.IntentResult<ReadonlyArray<string>>>;
  /** Has the engine check the provider again now, as after its harness was installed or fixed. */
  readonly recheckProvider: (providerId: ProviderId) => Promise<Actions.IntentResult>;
  /** Has the engine update the provider's harness to the newer version it reports. */
  readonly updateProvider: (providerId: ProviderId) => Promise<Actions.IntentResult>;
  /**
   * Has the server install its own copy of the harness, or update it; done
   * once it started, and only for a provider whose status has `copy`.
   */
  readonly installHarness: (harness: SignInHarness) => Promise<Actions.IntentResult>;
  /** Stops the server's install or update of the harness under way. */
  readonly cancelHarnessInstall: (harness: SignInHarness) => Promise<Actions.IntentResult>;
  readonly refreshDevices: () => void;
  /** Waits ten seconds at most; see `Devices.revoke`. */
  readonly revokeDevice: (deviceId: DeviceId) => Promise<Devices.RevokeResult>;
  readonly startPairing: () => Promise<Actions.IntentResult<Devices.PairingOffer>>;
  /**
   * Reaching the bots from anywhere through the Tailscale of the machine they
   * run on (decision 0117). A server older than these calls fails them, and a
   * client shows nothing of Tailscale then.
   */
  readonly tailscale: {
    readonly status: () => Promise<Actions.IntentResult<TailscaleStatus>>;
    readonly turnOn: () => Promise<Actions.IntentResult<TailscaleTurned>>;
    readonly turnOff: () => Promise<Actions.IntentResult<TailscaleTurned>>;
  };

  /** Each AI account's sign-in, as this client follows it, by provider id; see `ProviderSetup`. */
  readonly signIns: Readable<ReadonlyMap<ProviderId, ProviderSetup.SignInView>>;
  /**
   * Starts the account's sign-in on the server, or follows the one under way;
   * `openPage` opens the page it waits on (`ProviderSetup`).
   */
  readonly signIn: (account: ProviderSetup.SignInAccount, openPage: (url: string) => void) => void;
  readonly cancelSignIn: (account: ProviderSetup.SignInAccount) => void;
  /** See `EngineStatus.addAccount`: only for a server that reports `ProviderStatus.setup`. */
  readonly addAccount: (
    harness: SignInHarness,
    name: string,
  ) => Promise<Actions.IntentResult<ProviderId>>;
  /** See `EngineStatus.setUpAccount`. */
  readonly setUpAccount: (
    providerId: ProviderId,
    changes: EngineStatus.AccountChanges,
  ) => Promise<Actions.IntentResult>;
  /** See `EngineStatus.removeAccount`. */
  readonly removeAccount: (providerId: ProviderId) => Promise<Actions.IntentResult>;
  /** Where the server finds each harness; null when it cannot say. */
  readonly harnessLocations: () => Promise<ReadonlyArray<HarnessLocation> | null>;
  readonly connectors: ConnectorsClient;
  readonly skills: SkillsClient;
  readonly themes: ThemesClient;
  readonly bookmarks: BookmarksClient;
  readonly readingList: ReadingListClient;
  readonly tabGroups: TabGroupsClient;
  readonly apps: BotAppsClient;
  readonly telegram: TelegramClient;
  /** Connects the providers to an endpoint, restarting the engine. */
  readonly connectEndpoint: (
    request: ProviderConnectionRequest,
  ) => Promise<ProviderSetup.ConnectEndpointResult>;

  /** The tabs the bot is on, live while held. */
  readonly openBrowserTabs: (botId: BotId) => LoadedHandle<ReadonlyArray<BrowserTab>>;
  /** See `Roster.sharedBrowser`: whether the server shares its tabs, so every tab is listed. */
  readonly sharedBrowser: Readable<boolean>;
  /** See `Roster.browserHolds`: whether the desktop's browser offers Wait for me. */
  readonly browserHolds: Readable<boolean>;
  /** See `Roster.personLogins`: whether the desktop's browser saves and fills the person's logins. */
  readonly personLogins: Readable<boolean>;
  /** See `Roster.siteSignIns`: whether a site's sign-in over HTTP offers the person's logins. */
  readonly siteSignIns: Readable<boolean>;
  /** See `Roster.passwordCheckup`: whether Password Checkup runs, and a sign-in is checked for leaks. */
  readonly passwordCheckup: Readable<boolean>;
  /** See `Roster.addresses`: whether the server keeps addresses, which the desktop's browser fills. */
  readonly addresses: Readable<boolean>;
  /** See `Roster.cards`: whether the server keeps cards, which the desktop's browser fills. */
  readonly cards: Readable<boolean>;
  /**
   * Whether the server lets bots use a computer over its desktop app's link
   * (`Roster.computers`, decisions 0143 and 0148): the desktop app offers
   * Settings → This computer only then.
   */
  readonly computers: Readable<boolean>;
  /** See `Roster.screenRuns`: whether the desktop app offers to have a bot on the screen. */
  readonly screenRuns: Readable<boolean>;
  /** Every tab, live while held; see `Browser.allTabs`. */
  readonly openAllBrowserTabs: () => LoadedHandle<ReadonlyArray<SharedBrowserTab>>;
  /** Opens a tab for the person, at `url` or blank; see `Browser.open`. */
  readonly openBrowserTab: (url: string | null) => Promise<Actions.IntentResult<BrowserTabRef>>;
  /** Closes a tab for the person; see `Browser.close`. */
  readonly closeBrowserTab: (ref: BrowserTabRef) => Promise<Actions.IntentResult>;
  /** Has the bots wait for the person here on a tab, or gives it back to them; see `Browser.hold`. */
  readonly holdBrowserTab: (ref: BrowserTabRef, wait: boolean) => Promise<Actions.IntentResult>;
  /**
   * Shows one tab: its pictures and who holds it, on a socket of its own that
   * opens again after a drop and while the app is in the foreground. `size`
   * is read for each socket. `still`: only for one picture (`takeStill`).
   */
  readonly openBrowserView: (input: {
    readonly ref: BrowserTabRef;
    readonly size: () => BrowserView.BrowserViewSize;
    readonly still?: boolean;
  }) => BrowserViewHandle;
  /** The operator's secrets on the server; see `Secrets`. */
  readonly secrets: SecretsHandle;
  readonly voice: VoiceClient;

  readonly setView: (target: EntryTarget | null) => void;
  /**
   * The server's updates: what it runs and is offered, an update under way,
   * and starting one. It works while the server speaks another protocol too.
   */
  readonly serverUpdate: ServerUpdateHandle;

  /** Calls `listener` for each notification. Returns the function that stops it. */
  readonly onNotification: (listener: (notification: Notification) => void) => () => void;

  /**
   * Any RPC of the contract, through the typed client: bots, rooms, routines,
   * memory. `use` may run again on a new socket if the first one drops, so it
   * must be a read or a command with a fixed command id.
   */
  readonly call: <A, E>(
    use: (client: Connection.J3RpcClient) => Effect.Effect<A, E | RpcClientError>,
  ) => Promise<Exit.Exit<A, Exclude<E, RpcClientError> | Connection.NotPaired>>;
  /** A new command id, for `call`. */
  readonly commandId: () => Promise<CommandId>;

  /** Closes the socket and every subscription. */
  readonly dispose: () => Promise<void>;
}

/** How sending a message with its files went (`sendWithFiles`). */
export type SendWithFilesResult =
  | Actions.IntentResult<EntryId>
  | { readonly _tag: "invalid"; readonly problem: MessageProblem }
  | { readonly _tag: "refused"; readonly index: number; readonly problem: FileProblem }
  | { readonly _tag: "stopped" };

/** A start of the server's update, or why it did not start. */
export type ServerUpdateStart = ServerUpdate.StartResult | { readonly _tag: "not-paired" };

/** Updating the server from this client; see `ServerUpdate`. */
export interface ServerUpdateHandle {
  readonly view: Readable<ServerUpdate.ServerUpdateView>;
  readonly ended: Readable<ServerUpdate.UpdateResult | null>;
  readonly dismissEnded: () => void;
  readonly refresh: () => void;
  readonly check: () => Promise<ServerUpdate.RequestResult | "not-paired">;
  readonly setChannel: (
    channel: UpdateChannel,
  ) => Promise<ServerUpdate.RequestResult | "not-paired">;
  readonly start: (version: ReleaseVersion, stopWork: boolean) => Promise<ServerUpdateStart>;
}

/**
 * A screen recording to put in a draft (`J3Client.attachRecording`): its zip,
 * and, when its voice is still to be written down, that voice with where its
 * transcript goes. `keep` puts the transcript in the zip, or settles that the
 * zip goes without one (null), and answers the zip's size then; null once
 * the recording is gone.
 */
export interface RecordingAttachment extends Files.RecordingSource {
  readonly release: () => void;
  readonly speech?: Transcript.RecordingSpeech & {
    readonly keep: (transcript: Transcript.RecordingTranscript | null) => Promise<number | null>;
  };
}

/** Starts the client runtime on `platform`. */
export const createJ3Client = async <E>(platform: Layer.Layer<Platform, E>): Promise<J3Client> => {
  const runtime = ManagedRuntime.make(layer.pipe(Layer.provide(platform)));
  // Once built, the runtime cannot fail to build; run against what it built.
  const context = await runtime.context();
  const run = {
    fork: Effect.runForkWith(context),
    promise: Effect.runPromiseWith(context),
    promiseExit: Effect.runPromiseExitWith(context),
    sync: Effect.runSyncWith(context),
  };
  const services = run.sync(
    Effect.gen(function* () {
      return {
        connection: yield* Connection.Connection,
        actions: yield* Actions.Actions,
        roster: yield* Roster.Roster,
        pairs: yield* TeammatePairs.TeammatePairs,
        engine: yield* EngineStatus.EngineStatus,
        settings: yield* Settings.Settings,
        devices: yield* Devices.Devices,
        conversations: yield* Conversations.Conversations,
        workSteps: yield* WorkSteps.WorkSteps,
        littleOnes: yield* LittleOneHistories.LittleOneHistories,
        presence: yield* Presence.Presence,
        usage: yield* Usage.Usage,
        providerSetup: yield* ProviderSetup.ProviderSetup,
        browser: yield* Browser.Browser,
        secrets: yield* Secrets.Secrets,
        connectors: yield* Connectors.Connectors,
        skills: yield* Skills.Skills,
        themes: yield* Themes.Themes,
        bookmarks: yield* Bookmarks.Bookmarks,
        readingList: yield* ReadingList.ReadingList,
        tabGroups: yield* TabGroups.TabGroups,
        apps: yield* BotApps.BotApps,
        telegram: yield* Telegram.Telegram,
        voice: yield* Voice.Voice,
        drafts: yield* Drafts.Drafts,
        files: yield* Files.Files,
        details: yield* Details.Details,
        signOut: yield* SignOut.SignOut,
        serverUpdate: yield* ServerUpdate.ServerUpdate,
        usageData: yield* UsageData.UsageData,
      };
    }),
  );
  const { connection, conversations } = services;
  const transcriptServices: Transcript.TranscriptServices = {
    takesTranscripts: services.roster.recordingTranscripts,
    connection: connection.state,
    settings: services.settings.state,
    transcribe: services.voice.transcribe,
  };

  /** `sendWithFiles`: each file uploaded in turn, under the pairing followed as it began, then the message. */
  const sendingWithFiles = Effect.fnUntraced(function* (input: {
    readonly target: AppTarget;
    readonly text: string;
    readonly files: ReadonlyArray<{ readonly name: string; readonly body: Blob }>;
    readonly onProgress: (sent: number, total: number) => void;
    readonly onSending: () => void;
  }) {
    const pairing = connection.pairing.get();
    if (pairing === null) {
      return { _tag: "failed", failure: { _tag: "not-paired" } } satisfies SendWithFilesResult;
    }
    const total = input.files.reduce((sum, file) => sum + file.body.size, 0);
    const attachments: Array<Attachment> = [];
    let before = 0;
    for (const [index, file] of input.files.entries()) {
      const uploaded = yield* services.files
        .upload({
          pairing,
          name: file.name,
          mediaType: normalizeMediaType(file.body.type),
          body: file.body,
          onProgress: (sent) => input.onProgress(before + sent, total),
        })
        .pipe(
          Effect.match({
            onSuccess: (attachment) => ({ _tag: "uploaded", attachment }) as const,
            onFailure: (error) =>
              ({
                _tag: "refused",
                index,
                problem: Files.uploadProblem(error),
              }) satisfies SendWithFilesResult,
          }),
        );
      if (uploaded._tag === "refused") return uploaded;
      attachments.push(uploaded.attachment);
      before += file.body.size;
      input.onProgress(before, total);
    }
    return yield* conversations
      .send({ target: input.target, text: input.text, attachments, onKept: input.onSending })
      .pipe(
        Effect.catchTag("InvalidMessage", ({ problem }) =>
          Effect.succeed({ _tag: "invalid", problem } satisfies SendWithFilesResult),
        ),
      );
  });

  const fire = <E>(effect: Effect.Effect<void, E>) => {
    run.fork(effect.pipe(Effect.ignore));
  };

  /** Runs `use` in a scope of its own, which `release` closes once. */
  const hold = <A>(use: Effect.Effect<A, never, Scope.Scope>) => {
    const scope = run.sync(Scope.make());
    const value = run.sync(Scope.provide(use, scope));
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      fire(Scope.close(scope, Exit.void));
    };
    return { value, release };
  };

  /** Calls `listener` with each value `readable` takes but null, until the returned function is called. */
  const each = <A>(readable: Readable<A | null>, listener: (value: A) => void) =>
    readable.subscribe(() => {
      const value = readable.get();
      if (value !== null) listener(value);
    });

  /** Calls `listener` for each item of `stream` until the returned function is called. */
  const listen = <A>(stream: Stream.Stream<A>, listener: (item: A) => void) => {
    const fiber = run.fork(
      stream.pipe(Stream.runForEach((item) => Effect.sync(() => listener(item)))),
    );
    return () => fire(Fiber.interrupt(fiber));
  };

  return {
    connection: connection.state,
    pairing: connection.pairing,
    pair: (input) =>
      run.promise(
        connection.pair(input).pipe(
          Effect.as<PairResult>({ _tag: "paired" }),
          Effect.catchTag("PairingFailed", (error) =>
            Effect.succeed<PairResult>({ _tag: "failed", reason: error.reason }),
          ),
        ),
      ),
    adopt: ({ deviceId, token }) =>
      run.promise(
        connection.adopt({ deviceId, token: Redacted.make(token) }).pipe(
          Effect.as(true),
          Effect.catchTag("CredentialStorageError", () => Effect.succeed(false)),
        ),
      ),
    signOut: () => run.promise(services.signOut.run),
    reconnectNow: () => fire(connection.reconnectNow),

    roster: services.roster.state,
    rosterNoneYet: services.roster.noneYet,
    unanswered: anyOf(
      [
        services.roster,
        services.conversations,
        services.details,
        services.apps,
        services.secrets,
        services.connectors,
        services.skills,
        services.themes,
        services.settings,
      ].map((store) => store.saving),
    ),
    sections: services.roster.sections,
    pins: services.roster.pins,
    arrangePins: (arrange) => run.promise(services.roster.arrangePins(arrange)),
    conversationMentions: services.roster.conversationMentions,
    quotes: services.roster.quotes,
    quoteComments: services.roster.quoteComments,
    takesPages: services.roster.pages,
    messageSearch: services.roster.messageSearch,
    freeAnswers: services.roster.freeAnswers,
    searchMessages: (query, offset) => run.promise(services.roster.searchMessages(query, offset)),
    screenRecordings: services.roster.screenRecordings,
    formsRooms: services.roster.formsRooms,
    pairs: services.pairs.state,
    engine: services.engine.state,
    settings: services.settings.state,
    settingsSaves: services.settings.saves,
    devices: services.devices.state,
    openUsage: () => {
      const { value, release } = hold(services.usage.open);
      return {
        state: value.state,
        loadMore: () => fire(value.loadMore),
        retry: () => fire(value.retry),
        release,
      };
    },
    actions: services.actions.state,

    peekConversation: (target) => conversations.peek(target),
    openConversation: (target) => {
      const { value, release } = hold(conversations.open(target));
      run.sync(services.roster.opened(target));
      const released = run.sync(Deferred.make<void>());
      return {
        target,
        state: value.state,
        loadOlder: () => fire(value.loadOlder),
        reveal: (entryId) =>
          run.promise(
            value
              .reveal(entryId)
              .pipe(Effect.raceFirst(Effect.as(Deferred.await(released), unreachable))),
          ),
        markRead: (through) => fire(services.roster.markSeen(target, through)),
        release: () => {
          run.sync(Deferred.succeed(released, undefined));
          release();
        },
      };
    },
    openPair: (botIds) => {
      const { value, release } = hold(services.pairs.open(botIds));
      const released = run.sync(Deferred.make<void>());
      return {
        botIds,
        state: value.state,
        loadOlder: () => fire(value.loadOlder),
        reveal: (entryId) =>
          run.promise(
            value.reveal(entryId).pipe(Effect.raceFirst(Effect.as(Deferred.await(released), null))),
          ),
        release: () => {
          run.sync(Deferred.succeed(released, undefined));
          release();
        },
      };
    },
    openWorkSteps: (foldId) => {
      const { value, release } = hold(services.workSteps.open(foldId));
      return { state: value, release };
    },
    openLittleOne: (id) => {
      const { value, release } = hold(services.littleOnes.open(id));
      return { state: value, release };
    },

    send: (input) =>
      run.promise(
        conversations
          .send(input)
          .pipe(
            Effect.catchTag("InvalidMessage", ({ problem }) =>
              Effect.succeed({ _tag: "invalid", problem } as const),
            ),
          ),
      ),
    sendWithFiles: (input, signal) =>
      run.promiseExit(sendingWithFiles(input), { signal }).then((exit): SendWithFilesResult => {
        if (Exit.isSuccess(exit)) return exit.value;
        return signal.aborted
          ? { _tag: "stopped" }
          : { _tag: "failed", failure: { _tag: "unexpected" } };
      }),
    resend: (commandId, readdressing) =>
      run.promise(
        conversations
          .resend(commandId, readdressing)
          .pipe(
            Effect.catchTag("LocalStorageError", () =>
              Effect.succeed({ _tag: "not-kept" } as const),
            ),
          ),
      ),
    discard: (commandId) =>
      run.promise(
        conversations.discard(commandId).pipe(
          Effect.as(true),
          Effect.catchTag("LocalStorageError", () => Effect.succeed(false)),
        ),
      ),

    drafts: services.drafts.state,
    setDraftText: (target, text, mentions, order) =>
      run.sync(services.drafts.setText(target, text, mentions, order)),
    attachFiles: (target, files, at) => fire(services.drafts.attach(target, files, at)),
    attachRecording: (target, { speech, ...recording }, at) =>
      run.promise(
        services.drafts.attachRecording(
          target,
          speech === undefined
            ? recording
            : {
                ...recording,
                transcribe: (progress) =>
                  Transcript.writeDown(transcriptServices, speech, progress).pipe(
                    Effect.flatMap((transcript) =>
                      Effect.promise(async () => {
                        const keep = (kept: Transcript.RecordingTranscript | null) =>
                          speech.keep(kept).catch(() => null);
                        const size = await keep(transcript);
                        // A transcript the device could not put in the zip: it goes without one.
                        return size === null && transcript !== null ? keep(null) : size;
                      }),
                    ),
                    // Gone meanwhile, the recording cannot be read for its upload either.
                    Effect.filterOrFail(
                      (size): size is number => size !== null,
                      () => new Files.UploadRefused({ problem: "unreadable" }),
                    ),
                  ),
              },
          at,
        ),
      ),
    detachFile: (target, key) => fire(services.drafts.detach(target, key)),
    quoteInDraft: (target, quote, at) => run.sync(services.drafts.quote(target, quote, at)),
    unquoteInDraft: (target, index) => run.sync(services.drafts.unquote(target, index)),
    askInDraft: (target, page, at) => run.sync(services.drafts.askAbout(target, page, at)),
    unaskInDraft: (target, index) => run.sync(services.drafts.unask(target, index)),
    sendDraft: (target, addressing, context) =>
      run.promise(
        services.drafts.send(
          target,
          addressing,
          context === undefined ? undefined : Effect.promise(() => context),
        ),
      ),
    onDraftChangedElsewhere: (listener) => listen(services.drafts.changedElsewhere, listener),
    draftOffers: services.drafts.offers,
    draftsSwitching: services.drafts.switching,
    draftsReadFailed: services.drafts.readFailed,
    retryDrafts: () => run.promise(services.drafts.retryRead),
    draftsNotSaved: services.drafts.notSaved,
    draftsSaving: services.drafts.saving,
    restoreDraft: (target) => fire(services.drafts.restore(target)),
    dismissDraftOffer: (target) => fire(services.drafts.dismiss(target)),
    repliesAside: services.drafts.repliesAside,
    setReplyAside: (target, after) => run.sync(services.drafts.setReplyAside(target, after)),
    download: (attachment) => run.promise(downloaded(services.files.download(attachment))),
    preview: (attachment) => run.promise(downloaded(services.files.preview(attachment))),
    workImage: (id) => run.promise(downloaded(services.files.workImage(id))),
    server: connection.server,
    downloadDiagnostics: (client) => run.promise(downloaded(services.files.diagnostics(client))),

    openBotFiles: (botId) => {
      const { value, release } = hold(services.details.files(botId));
      return { state: value, release };
    },
    openMemory: (scope) => {
      const { value, release } = hold(services.details.memory(scope));
      return { state: value, release };
    },
    readMemory: (scope, path) => run.promise(services.details.readMemory(scope, path)),
    writeMemory: (scope, path, edit) =>
      run.promise(services.details.writeMemory(scope, path, edit)),
    memorySaves: services.details.memorySaves,
    dismissMemorySave: services.details.dismissMemorySave,
    openRoutines: (botId) => {
      const { value, release } = hold(services.details.routines(botId));
      return { state: value, release };
    },
    openRoutineRuns: (routineId) => {
      const { value, release } = hold(services.details.routineRuns(routineId));
      return { state: value, release };
    },
    setRoutineEnabled: (routineId, enabled) =>
      run.promise(services.details.setRoutineEnabled(routineId, enabled)),
    createBot: (draft) => run.promise(services.details.createBot(draft)),
    botTemplate: (botId) => run.promise(services.details.botTemplate(botId)),
    createBotFromTemplate: (draft) => run.promise(services.details.createBotFromTemplate(draft)),
    setBrowser: (botId, browser) => run.promise(services.roster.setBrowser(botId, browser)),
    updateBot: (botId, changes) => run.promise(services.details.updateBot(botId, changes)),
    botSaves: services.details.botSaves,
    dismissBotSave: services.details.dismissBotSave,
    freshStart: (botId) => run.promise(services.details.freshStart(botId)),
    deleteBot: (botId, deleteFiles) => run.promise(services.roster.deleteBot(botId, deleteFiles)),
    createRoom: (draft) => run.promise(services.details.createRoom(draft)),
    updateRoom: (roomId, changes) => run.promise(services.roster.updateRoom(roomId, changes)),
    deleteRoom: (roomId) => run.promise(services.roster.deleteRoom(roomId)),
    formRoom: (name, members) => run.promise(services.details.formRoom(name, members)),
    joinRoom: (roomId, botId) => run.promise(services.details.joinRoom(roomId, botId)),
    undoJoin: (roomId, botId) => run.promise(services.details.undoJoin(roomId, botId)),
    placeBot: (botId, placement) => run.promise(services.roster.placeBot(botId, placement)),
    markRosterRead: (target, through) => run.promise(services.roster.markRead(target, through)),
    markUnread: (target) => run.promise(services.roster.markUnread(target)),
    createSection: (name, botId) => {
      const sectionId = run.sync(services.roster.newSectionId);
      return {
        sectionId,
        made: run.promise(services.roster.createSection(sectionId, name, botId)),
      };
    },
    updateSection: (sectionId, changes) =>
      run.promise(services.roster.updateSection(sectionId, changes)),
    deleteSection: (sectionId) => run.promise(services.roster.deleteSection(sectionId)),
    retryMessage: (entryId) => run.promise(conversations.retryMessage(entryId)),
    retryNotice: (entryId) => run.promise(conversations.retryNotice(entryId)),
    react: (entryId, emoji) => run.promise(conversations.react(entryId, emoji)),
    answerCard: (entryId, answer) => run.promise(conversations.answerCard(entryId, answer)),
    routineCard: (entryId, command) => run.promise(conversations.routineCard(entryId, command)),
    provideSecret: (entryId, answer) => run.promise(conversations.provideSecret(entryId, answer)),
    stopBot: (botId) => run.promise(services.roster.stop(botId)),
    stopRoom: (roomId) => run.promise(services.roster.stopRoom(roomId)),
    forceStopBot: (botId) => run.promise(services.roster.forceStop(botId)),
    forceStopRoom: (roomId) => run.promise(services.roster.forceStopRoom(roomId)),

    updateSettings: (change) =>
      run.promise(
        services.settings.update(change).pipe(
          // The update status says whether the server updates itself: it follows the setting.
          Effect.tap(() =>
            change.section === "server-updates" ? services.serverUpdate.refresh : Effect.void,
          ),
        ),
      ),
    refreshSettings: () => fire(services.settings.refresh),
    openSignIns: () => {
      const { value, release } = hold(services.settings.openSignIns);
      return { state: value, release };
    },
    signOutSite: (site) => run.promise(services.settings.signOutSite(site)),
    signOutBrowser: () => run.promise(services.settings.signOutBrowser),
    recordUsage: (event) => fire(services.usageData.record(event)),
    usageEvent: UsageData.usageEvent,
    usageDataSent: () => run.promise(services.usageData.sent),
    recheckProvider: (providerId) => run.promise(services.engine.recheck(providerId)),
    updateProvider: (providerId) => run.promise(services.engine.update(providerId)),
    installHarness: (harness) => run.promise(services.engine.installHarness(harness)),
    cancelHarnessInstall: (harness) => run.promise(services.engine.cancelHarnessInstall(harness)),
    refreshDevices: () => fire(services.devices.refresh),
    revokeDevice: (deviceId) => run.promise(services.devices.revoke(deviceId)),
    startPairing: () =>
      run.promise(
        services.devices.startPairing.pipe(Effect.exit, Effect.map(Actions.intentResult)),
      ),
    tailscale: {
      status: () =>
        run.promise(
          connection
            .call((rpc) => rpc["tailscale.status"]())
            .pipe(Effect.exit, Effect.map(Actions.intentResult)),
        ),
      turnOn: () =>
        run.promise(
          connection
            .call((rpc) => rpc["tailscale.turnOn"]())
            .pipe(Effect.exit, Effect.map(Actions.intentResult)),
        ),
      turnOff: () =>
        run.promise(
          connection
            .call((rpc) => rpc["tailscale.turnOff"]())
            .pipe(Effect.exit, Effect.map(Actions.intentResult)),
        ),
    },

    secrets: {
      view: services.secrets.view,
      add: (secret, request) => run.promise(services.secrets.add(secret, request)),
      addFromAsk: (asked) => run.promise(services.secrets.addFromAsk(asked)),
      update: (id, changes) => run.promise(services.secrets.update(id, changes)),
      remove: (id) => run.promise(services.secrets.remove(id)),
      setAccess: (id, access) => run.promise(services.secrets.setAccess(id, access)),
      setForYou: (id, forYou) => run.promise(services.secrets.setForYou(id, forYou)),
      reveal: (id, field) => run.promise(services.secrets.reveal(id, field)),
      totpPreview: (id) => run.promise(services.secrets.totpPreview(id)),
      matchLogins: (logins) => run.promise(services.secrets.matchLogins(logins)),
      matchOffer: (tab, offer) => run.promise(services.secrets.matchOffer(tab, offer)),
      saveFromTab: (tab, offer) => run.promise(services.secrets.saveFromTab(tab, offer)),
      checkOffer: (tab, offer) => run.promise(services.secrets.checkOffer(tab, offer)),
      checkup: () => run.promise(services.secrets.checkup),
      runCheckup: () => run.promise(services.secrets.runCheckup),
      accountsForTab: (tab) => run.promise(services.secrets.accountsForTab(tab)),
      fillTab: (tab, id) => run.promise(services.secrets.fillTab(tab, id)),
      signInTab: (tab, id) => run.promise(services.secrets.signInTab(tab, id)),
      revealAddress: (id) => run.promise(services.secrets.revealAddress(id)),
      revealCard: (id) => run.promise(services.secrets.revealCard(id)),
      autofillForTab: (tab, kind) => run.promise(services.secrets.autofillForTab(tab, kind)),
      fillFormTab: (tab, id) => run.promise(services.secrets.fillFormTab(tab, id)),
      matchFormOffer: (tab, offer) => run.promise(services.secrets.matchFormOffer(tab, offer)),
      saveFormFromTab: (tab, offer) => run.promise(services.secrets.saveFormFromTab(tab, offer)),
      importAddresses: (addresses) => run.promise(services.secrets.importAddresses(addresses)),
      importCards: (cards) => run.promise(services.secrets.importCards(cards)),
    },
    signIns: services.providerSetup.signIns,
    signIn: (account, openPage) => fire(services.providerSetup.signIn(account, openPage)),
    cancelSignIn: (account) => fire(services.providerSetup.cancelSignIn(account)),
    addAccount: (harness, name) => run.promise(services.engine.addAccount(harness, name)),
    setUpAccount: (providerId, changes) =>
      run.promise(services.engine.setUpAccount(providerId, changes)),
    removeAccount: (providerId) => run.promise(services.engine.removeAccount(providerId)),
    harnessLocations: () => run.promise(services.providerSetup.harnesses),
    connectors: {
      state: services.connectors.state,
      prompts: (botId) => run.promise(services.connectors.prompts(botId)),
      renderPrompt: (input) => run.promise(services.connectors.renderPrompt(input)),
      listing: (ref, language) => run.promise(services.connectors.listing(ref, language)),
      update: (connectorId, changes) =>
        run.promise(services.connectors.update(connectorId, changes)),
      remove: (connectorId) => run.promise(services.connectors.remove(connectorId)),
      setBots: (connectorId, grant) => run.promise(services.connectors.setBots(connectorId, grant)),
      beginSignIn: (connectorId, redirect) =>
        run.promise(services.connectors.beginSignIn(connectorId, redirect)),
      completeSignIn: (url) => run.promise(services.connectors.completeSignIn(url)),
      app: {
        open: (viewId) => run.promise(services.connectors.openApp(viewId)),
        callTool: (viewId, name, args, allowed) =>
          run.promise(services.connectors.callAppTool(viewId, name, args, allowed)),
        readResource: (viewId, uri) =>
          run.promise(services.connectors.readAppResource(viewId, uri)),
        setContext: (viewId, context) =>
          run.promise(services.connectors.setAppContext(viewId, context)),
      },
      t3Code: {
        find: () => run.promise(services.connectors.t3Code.find),
        check: (address) => run.promise(services.connectors.t3Code.check(address)),
        connect: (target) => run.promise(services.connectors.t3Code.connect(target)),
      },
    },
    themes: {
      supported: services.themes.supported,
      state: services.themes.state,
      look: services.themes.look,
      save: (definition, themeId) => run.promise(services.themes.save(definition, themeId)),
      remove: (themeId) => run.promise(services.themes.remove(themeId)),
      pickTheme: (themeId) => run.promise(services.themes.pickTheme(themeId)),
      pickAppearance: (appearance) => run.promise(services.themes.pickAppearance(appearance)),
      background: (themeId, background) =>
        run.promise(downloaded(services.files.themeBackground(themeId, background))),
    },
    apps: {
      supported: services.apps.supported,
      library: services.apps.library,
      open: (appId, version) => run.promise(services.apps.open(appId, version)),
      versions: (appId) => run.promise(services.apps.versions(appId)),
      update: (appId, changes) => run.promise(services.apps.update(appId, changes)),
      remove: (appId) => run.promise(services.apps.remove(appId)),
      restore: (appId, version) => run.promise(services.apps.restore(appId, version)),
      openData: (appId) => {
        const { value, release } = hold(services.apps.data(appId));
        return {
          state: value.state,
          onChange: value.onChange,
          write: (version, ops) => run.promise(value.write(version, ops)),
          release,
        };
      },
    },
    bookmarks: {
      supported: services.bookmarks.supported,
      state: services.bookmarks.state,
      add: (parent, bookmark, index) =>
        run.promise(services.bookmarks.add(parent, bookmark, index)),
      edit: (bookmarkId, title, url) =>
        run.promise(services.bookmarks.edit(bookmarkId, title, url)),
      move: (bookmarkId, parent, index) =>
        run.promise(services.bookmarks.move(bookmarkId, parent, index)),
      remove: (bookmarkId) => run.promise(services.bookmarks.remove(bookmarkId)),
    },
    readingList: {
      supported: services.readingList.supported,
      state: services.readingList.state,
      add: (url, title) => run.promise(services.readingList.add(url, title)),
      mark: (entryId, read) => run.promise(services.readingList.mark(entryId, read)),
      remove: (entryId) => run.promise(services.readingList.remove(entryId)),
    },
    tabGroups: {
      supported: services.tabGroups.supported,
      state: services.tabGroups.state,
      save: (group) => run.promise(services.tabGroups.save(group)),
      update: (savedGroupId, group) => run.promise(services.tabGroups.update(savedGroupId, group)),
      remove: (savedGroupId) => run.promise(services.tabGroups.remove(savedGroupId)),
    },
    telegram: {
      supported: services.telegram.supported,
      state: services.telegram.state,
      setHub: (token) => run.promise(services.telegram.setHub(token)),
      disconnect: () => run.promise(services.telegram.disconnect),
      startLink: () => run.promise(services.telegram.startLink),
      unlink: () => run.promise(services.telegram.unlink),
      addBot: (botId) => run.promise(services.telegram.addBot(botId)),
      setBotToken: (botId, token) => run.promise(services.telegram.setBotToken(botId, token)),
      reconnectBot: (botId) => run.promise(services.telegram.reconnectBot(botId)),
      retryDelivery: (botId, entryId) =>
        run.promise(services.telegram.retryDelivery(botId, entryId)),
      removeBot: (botId) => run.promise(services.telegram.removeBot(botId)),
    },
    skills: {
      state: services.skills.state,
      read: (scope, name) => run.promise(services.skills.read(scope, name)),
      save: (scope, name, text) => run.promise(services.skills.save(scope, name, text)),
      remove: (scope, name) => run.promise(services.skills.remove(scope, name)),
    },
    connectEndpoint: (request) => run.promise(services.providerSetup.connect(request)),

    serverUpdate: {
      view: services.serverUpdate.view,
      ended: services.serverUpdate.ended,
      dismissEnded: () => run.sync(services.serverUpdate.dismissEnded),
      refresh: () => fire(services.serverUpdate.refresh),
      check: () =>
        run.promise(
          services.serverUpdate.check.pipe(
            Effect.catchTag("NotPaired", () => Effect.succeed("not-paired" as const)),
          ),
        ),
      setChannel: (channel) =>
        run.promise(
          services.serverUpdate
            .setChannel(channel)
            .pipe(Effect.catchTag("NotPaired", () => Effect.succeed("not-paired" as const))),
        ),
      start: (version, stopWork) =>
        run.promise(
          services.serverUpdate
            .start(version, stopWork)
            .pipe(
              Effect.catchTag("NotPaired", () =>
                Effect.succeed<ServerUpdateStart>({ _tag: "not-paired" }),
              ),
            ),
        ),
    },
    openBrowserTabs: (botId) => {
      const { value, release } = hold(services.browser.tabs(botId));
      return { state: value, release };
    },
    sharedBrowser: services.roster.sharedBrowser,
    browserHolds: services.roster.browserHolds,
    personLogins: services.roster.personLogins,
    siteSignIns: services.roster.siteSignIns,
    passwordCheckup: services.roster.passwordCheckup,
    addresses: services.roster.addresses,
    cards: services.roster.cards,
    computers: services.roster.computers,
    screenRuns: services.roster.screenRuns,
    openAllBrowserTabs: () => {
      const { value, release } = hold(services.browser.allTabs);
      return { state: value, release };
    },
    openBrowserTab: (url) => run.promise(services.browser.open(url)),
    closeBrowserTab: (ref) => run.promise(services.browser.close(ref)),
    holdBrowserTab: (ref, wait) => run.promise(services.browser.hold(ref, wait)),
    openBrowserView: (input) => {
      const { value, release } = hold(services.browser.view(input));
      return {
        state: value.state,
        picture: value.picture,
        probe: value.probe,
        cursor: value.cursor,
        refused: value.refused,
        onProbe: (listener) => each(value.probe, listener),
        onCursor: (listener) => each(value.cursor, listener),
        ack: (sequence) => fire(value.ack(sequence)),
        send: (frame) => fire(value.send(frame)),
        area: (area) => fire(value.area(area)),
        close: release,
      };
    },

    voice: {
      openCloudKeys: () => {
        const { value, release } = hold(services.voice.cloudKeys);
        return { state: value, release };
      },
      cloudModels: () => run.promise(services.voice.cloudModels),
      setCloudKey: (provider, key) => run.promise(services.voice.setCloudKey(provider, key)),
      dictate: () => {
        const { value, release } = hold(services.voice.dictate);
        // Every client dictates through this, but a phone that recognizes on its own.
        fire(
          services.usageData.record({
            event: "feature.used",
            properties: { feature: "voice-input" },
          }),
        );
        return {
          state: value.state,
          audio: (pcm) => fire(value.audio(pcm)),
          finish: () => fire(value.finish),
          cancel: release,
        };
      },
    },

    setView: (target) => fire(services.presence.setView(target)),
    onNotification: (listener) => listen(services.presence.notifications, listener),

    call: <A, E>(use: (client: Connection.J3RpcClient) => Effect.Effect<A, E | RpcClientError>) =>
      run.promiseExit(connection.call<A, E>(use)),
    commandId: () => run.promise(services.actions.commandId),
    dispose: () => runtime.dispose(),
  };
};
