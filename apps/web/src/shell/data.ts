// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TeamIntents } from "@j3-bots/client-runtime/teamDrag";
import type { ProviderActions } from "../components/ProviderFix";
import type { OpenBot } from "../components/ScreenOffer";
import type { QuickSend, SearchMessages } from "@j3-bots/client-runtime/react";
import type {
  Addressing,
  BotPlacement,
  ConversationItem,
  Draft,
  DraftMention,
  IntentResult,
  LittleOneHistoryState,
  PairingOffer,
  RecentTurnsState,
  Revealed,
  SectionChanges,
  ServerUpdateStart,
  ServerUpdateView,
  SettingsChange,
  SettingsSaves,
  SignInsState,
  SignInView,
  Look,
  SecretsView,
  TelegramClient,
  ThemesClient,
  UpdatePromptEntry,
  UpdateResult,
  VoiceClient,
} from "@j3-bots/client-runtime";
import type { ConnectorsPlace, ThemeChoice } from "@j3-bots/client-runtime/presentation";
import type { SettingsAsked } from "../components/settings/place";
import type {
  AppTarget,
  BotAppSummary,
  BrowserSite,
  ClientTelemetryEvent,
  AvatarChoice,
  Bot,
  BotFile,
  BotId,
  Connector,
  ConnectorPrompt,
  Device,
  DeviceId,
  EffortLevel,
  EngineStatus,
  EntryId,
  EntryOrder,
  EntryTarget,
  LittleOneId,
  MemoryFile,
  MemoryPath,
  MessageQuote,
  ModelChoice,
  PairBotIds,
  PairSeq,
  Pins,
  PromptArguments,
  ProviderId,
  ReleaseVersion,
  RoomId,
  RosterItem,
  Routine,
  Section,
  SectionId,
  Settings,
  Skill,
  Language,
  TailscaleStatus,
  TailscaleTurned,
  TeammatePair,
  TelegramStatus,
  ThemeLibrary,
  UpdateChannel,
  WorkStep,
} from "@j3-bots/contracts";
import type {
  Accelerator,
  BrowserSpelling,
  BrowserConnections,
  BrowserHome,
  BrowserStartup,
  LocalExportResult,
  LocalPairingLink,
  LookingAtChange,
  LookingAtSettings,
  MovedAway,
  UseThisComputerResult,
  PhoneAccess,
  PhoneAccessChange,
  ShortcutChange,
  ServerUpdate as LocalServerUpdate,
  ShortcutStatus,
  UpdateStatus,
} from "@j3-bots/desktop-bridge";
import type * as Redacted from "effect/Redacted";
import type { BotDetailsIntents } from "../components/DetailsPanel";
import type { DictationSource, OpenMicrophone } from "../components/Dictation";
import type { PairView } from "../components/PairConversation";
import type { ProviderSetupIntents } from "../components/ProviderSetup";
import type { RenderedPrompt } from "../components/PromptPicker";
import type { NewSection, RoomPlacement } from "../components/RosterMenu";
import type { TimelineIntents } from "../components/Timeline";
import type { WhatsNewIntents } from "../components/WhatsNew";
import type { SecretsIntents } from "../components/secrets/parts";
import type { BookmarksWriter } from "../components/browserImport/ImportSection";
import type { DefaultBrowserHandle } from "../browser/desktop/defaultBrowser";
import type { DesktopBrowserBridge } from "../live/desktop";
import type { DesktopExtensionsBridge } from "../live/desktopExtensions";
import type { DesktopBrowserImport } from "../live/desktopImport";
import type { DesktopComputer } from "../live/desktopComputer";
import type { ConnectorsIntents } from "../components/connectors/screen";
import type { SkillsIntents } from "../components/connectors/Skills";
import type { BotAppServer } from "../components/apps/access";

/**
 * What Settings → Voice reads and changes beyond the settings themselves:
 * the services' keys and OpenRouter's models, and a dictation with this
 * device's microphone for its test.
 */
export type VoiceSettingsIntents = Pick<
  VoiceClient,
  "openCloudKeys" | "cloudModels" | "setCloudKey" | "dictate"
> & { readonly microphone: OpenMicrophone; readonly app: DictationSource["app"] };

/** The themes the server keeps (decision 0104), as the shell reads them. */
export interface ThemesView {
  /** The server keeps themes: only then are saved themes, the form and the default offered. */
  readonly supported: boolean;
  /** Null until it loads, and from a server without themes. */
  readonly library: ThemeLibrary | null;
  /**
   * Whether every theme there is to know is known: the roster has said if the
   * server keeps themes, and its library has loaded if it does. Until then a
   * device that picked a saved theme keeps the look it showed.
   */
  readonly known: boolean;
  /**
   * The person's look, which every device shows (decision 0149), with this
   * device's picks on their way; null until the library loads, and from a
   * server without themes.
   */
  readonly look: Look | null;
}

/** What the shell changes in the server's themes and the person's look, and how it gets a theme's picture. */
export interface ThemesIntents extends Pick<
  ThemesClient,
  "save" | "pickTheme" | "pickAppearance" | "background"
> {
  /** Deletes a saved theme, saying so if it fails; null in a window without the settings that offer it. */
  readonly remove: ((theme: ThemeChoice) => void) | null;
}

/** What the person does with Telegram: its hub, their account, and each bot's Telegram bot. */
export type TelegramIntents = Pick<
  TelegramClient,
  | "setHub"
  | "disconnect"
  | "startLink"
  | "unlink"
  | "addBot"
  | "setBotToken"
  | "reconnectBot"
  | "retryDelivery"
  | "removeBot"
>;

/**
 * Telegram as this window has it: offered only from a server that has it,
 * and its status, null until it loads.
 */
interface TelegramView {
  readonly supported: boolean;
  readonly status: TelegramStatus | null;
}

/** One conversation or room as the shell shows it. */
export interface ConversationView {
  /** `not-found` when the bot or room is gone. */
  readonly phase: "loading" | "ready" | "not-found";
  /** The server has said how it stands, so this is not only what the device kept of it. */
  readonly answered: boolean;
  /** The socket is closed, or reopened and not caught up yet. */
  readonly stale: boolean;
  /** Entries oldest first, then the operator's messages still on their way. */
  readonly items: ReadonlyArray<ConversationItem>;
  /** There are entries before the first one held. */
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
}

/** What the shell renders: a sample in development, the client runtime's state in a build. */
export interface ShellData {
  /** Null until the server has reported the engine's status. */
  readonly engine: EngineStatus | null;
  /** `engine` is what the server last reported, before this device lost the connection. */
  readonly engineStale: boolean;
  /** Each harness's sign-in this device follows (`ShellIntents.providerSetup`). */
  readonly signIns: ReadonlyMap<ProviderId, SignInView>;
  /** Null until the roster first loads. */
  readonly roster: ReadonlyArray<RosterItem> | null;
  /** The server has no bot and no room: the first run shows. */
  readonly noneYet: boolean;
  /**
   * The operator's sections, in their order. Null until the roster loads: no
   * menu offers them then, nor Mark as unread.
   */
  readonly sections: ReadonlyArray<Section> | null;
  /**
   * The Pinned strip's order, bots, rooms and apps together; null from a
   * server that predates it, whose pinned bots keep the roster's order and
   * whose pinned rooms stay in the list.
   */
  readonly pins: Pins | null;
  /**
   * Every bot app, archived ones too; null until they load, and from a
   * server without them, where nothing offers apps.
   */
  readonly apps: ReadonlyArray<BotAppSummary> | null;
  /**
   * Whether the server takes mentions of bots and rooms in a bot's
   * conversation: only then does `@` offer them there.
   */
  readonly conversationMentions: boolean;
  /** Whether the server takes quotes on a message: only then are Reply and Quote offered. */
  readonly quotes: boolean;
  /** Whether the server takes a comment on a quoted passage: only then is one offered. */
  readonly quoteComments: boolean;
  /** Whether the composer offers a suggested reply: the switch in Settings, off until it loads. */
  readonly suggestReplies: boolean;
  /**
   * Whether the server takes the operator's own words on every `ask` question
   * (`freeAnswers`): only then does a card offer them where its question does
   * not say it takes them.
   */
  readonly freeAnswers: boolean;
  /**
   * One page of the messages a search finds (decision 0153); null from a
   * server that does not search messages, where the list's search finds
   * names alone.
   */
  readonly searchMessages: SearchMessages | null;
  readonly conversation: (target: EntryTarget) => ConversationView;
  /** Every pair of bots that wrote each other, latest first; null until they load. */
  readonly pairs: ReadonlyArray<TeammatePair> | null;
  /** The teammate conversation between `botIds`, while it is the one shown. */
  readonly pair: (botIds: PairBotIds) => PairView;
  /** What the operator has written to `target` and not sent. */
  readonly draft: (target: AppTarget) => Draft;
  /**
   * Text the operator wrote to `target` was replaced in another tab, and can
   * come back: the revision of that offer, which changes whenever newer text
   * is replaced. Null when nothing can come back.
   */
  readonly offer: (target: AppTarget) => number | null;
  /**
   * The drafts of the pairing this device follows now are being read, after
   * another pairing ended: no draft takes a change until they show.
   */
  readonly draftsLoading: boolean;
  /** The drafts could not be read: no draft takes a change until `retryDrafts` reads them. */
  readonly draftsFailed: boolean;
  /**
   * The device could not keep the draft of `target` as it shows: it is held
   * in memory only, and saved again until it is.
   */
  readonly draftNotSaved: (target: AppTarget) => boolean;
  /** The message there whose suggested reply the operator set aside, or null. */
  readonly replyAside: (target: AppTarget) => EntryId | null;
  /** Whether the operator's answer to a card is still on its way to the server. */
  readonly submitting: (entryId: EntryId) => boolean;
  /** A work fold's steps, or null while they load. */
  readonly workSteps: (entryId: EntryId) => ReadonlyArray<WorkStep> | null;
  /** A little one's history while it is open (`openLittleOne`); null before anything arrived. */
  readonly littleOne: (id: LittleOneId) => LittleOneHistoryState | null;
  /** Null while they load. */
  readonly routines: (botId: BotId) => ReadonlyArray<Routine> | null;
  /** Files a bot delivered, newest first; null while they load. */
  readonly files: (botId: BotId) => ReadonlyArray<BotFile> | null;
  /** Every connector the operator added; null until they load. */
  readonly connectors: ReadonlyArray<Connector> | null;
  /** They are as last heard, not as the server has them now. */
  readonly connectorsStale: boolean;
  /** Every bot's skills and each bot's own; null until they load. */
  readonly skills: ReadonlyArray<Skill> | null;
  /** Null while they load. */
  readonly memory: (botId: BotId) => ReadonlyArray<MemoryFile> | null;
  /** The server's settings; null until they load. */
  readonly settings: Settings | null;
  readonly themes: ThemesView;
  /** Each section of Settings' latest save, under way or how it ended. */
  readonly settingsSaves: SettingsSaves;
  /** Settings is open. */
  readonly settingsOpen: boolean;
  /**
   * Where Settings is, a page or what opened under it; null for its list of
   * pages on a narrow screen, and its first page on a wide one.
   */
  readonly settingsPlace: SettingsAsked | null;
  /** The operator's secrets: their state, and the saved ones while they can be used. */
  readonly secrets: SecretsView;
  readonly telegram: TelegramView;
  /** The server saves and fills the person's own logins in the desktop's browser (decision 0114). */
  readonly personLogins: boolean;
  /** The server runs Password Checkup over the operator's logins (decision 0176). */
  readonly passwordCheckup: boolean;
  /** The server keeps addresses the person fills forms with (decision 0144). */
  readonly addresses: boolean;
  /** The server keeps cards the person fills forms with (decision 0146). */
  readonly cards: boolean;
  /** Every paired device; null until they load. */
  readonly devices: ReadonlyArray<Device> | null;
  /** The turns bots spent recently, read while Settings is open. */
  readonly recentTurns: RecentTurnsState;
  /**
   * The sites the person is signed in to in J3 Bots' browser, followed while
   * Settings is open, whose search offers them where the server has them;
   * null until they load, and meanwhile.
   */
  readonly browserSignIns: SignInsState | null;
  /** A connection to the server is open now. Pairing another device needs one. */
  readonly connected: boolean;
  /** The bots and rooms are as last heard, not as the server has them now. */
  readonly rosterStale: boolean;
  /**
   * In the desktop app, this device's sign-in is stored only obscured, not
   * encrypted, as Linux had no keyring the app could use when it was stored.
   */
  readonly signInUnencrypted: boolean;
  /** The release the server runs, whose apps Settings offers to install; null until it is known. */
  readonly serverVersion: string | null;
}

/**
 * Reaching the bots from anywhere through the Tailscale of the machine they
 * run on (decision 0117). Each resolves `null` when the server did not
 * answer, as one older than these calls does not.
 */
export interface TailscaleIntents {
  readonly status: () => Promise<TailscaleStatus | null>;
  readonly turnOn: () => Promise<TailscaleTurned | null>;
  readonly turnOff: () => Promise<TailscaleTurned | null>;
}

/** A pairing code for another device and where it reaches the server, or why there is none. */
type PairingStart = ({ readonly _tag: "started" } & PairingOffer) | { readonly _tag: "failed" };

/**
 * A bot to create: its name and title, whether it becomes the primary one or
 * starts behind the scenes (in the list when left out), and its look, or the
 * server's choice.
 */
interface NewBot {
  readonly name: string;
  /** What it is for: required of every bot the app creates (decision 0101). */
  readonly title: string;
  readonly primary: boolean;
  readonly hidden?: boolean;
  readonly avatar?: AvatarChoice;
  /** The model the operator picked; the server's default when left out. */
  readonly model?: ModelChoice;
  /** A level of `model`; its default when left out. */
  readonly effort?: EffortLevel;
  /** Fast mode, for a `model` that has one. */
  readonly fast?: true;
}

/** What the operator can ask for from the shell. Every intent is carried out by the client runtime. */
export interface ShellIntents extends Omit<TimelineIntents, "botApps" | "openBotSettings"> {
  /** The bot apps; the shell adds where one opens. */
  readonly botApps: BotAppServer;
  /**
   * Gives the Pinned strip the order `arrange` makes of it (`pins.arrange`),
   * made again from the strip as it is now when another change came first.
   */
  readonly arrangePins: (arrange: (pins: Pins) => Pins) => void;
  /** A little one's history opened: it is worth reading until it closes. */
  readonly openLittleOne: (id: LittleOneId) => void;
  readonly closeLittleOne: (id: LittleOneId) => void;
  readonly setRoutineEnabled: BotDetailsIntents["setRoutineEnabled"];
  /**
   * The draft's new text, with the mentions picked in it, and the keys of the
   * files its marks place, in their order, when that changed.
   */
  readonly setDraftText: (
    target: AppTarget,
    text: string,
    mentions: ReadonlyArray<DraftMention>,
    order?: ReadonlyArray<string>,
  ) => void;
  /**
   * The prompts the connectors `botId` may use offer, for the `/` menu of its
   * conversation; null when they could not be read.
   */
  readonly connectorPrompts: (botId: BotId) => Promise<ReadonlyArray<ConnectorPrompt> | null>;
  /** `prompt` as its server writes it with `given`, for the draft of `botId`'s conversation. */
  readonly renderPrompt: (
    botId: BotId,
    prompt: ConnectorPrompt,
    given: PromptArguments,
  ) => Promise<RenderedPrompt>;
  /** Files to place at `at` in the draft's text, or after it. */
  readonly attachFiles: (target: AppTarget, files: ReadonlyArray<File>, at?: number) => void;
  readonly detachFile: (target: AppTarget, key: string) => void;
  /**
   * Adds a reply or a passage to the draft's quotes, a passage with its mark
   * at `at` in the text where one is given: `full` when it quotes all a
   * message can, and nothing changed; `not-now` while it is sent.
   */
  readonly quoteInDraft: (
    target: AppTarget,
    quote: MessageQuote,
    at?: number,
  ) => "added" | "full" | "not-now";
  /** Takes the draft's quote at `index` out. */
  readonly unquoteInDraft: (target: AppTarget, index: number) => void;
  /** Takes the draft's page at `index` out, with its chip (decision 0123). */
  readonly unaskInDraft: (target: AppTarget, index: number) => void;
  /**
   * Sends the draft once, however often it is called, and clears it.
   * `addressing` only applies in a room; leaving it out mentions nobody.
   */
  readonly sendDraft: (target: AppTarget, addressing?: Addressing) => void;
  /** Puts back the text another tab replaced. */
  readonly restoreDraft: (target: AppTarget) => void;
  /** Lets go of the text another tab replaced. */
  readonly dismissDraftOffer: (target: AppTarget) => void;
  /** Sets aside the reply suggested after `after`: only a later message's is offered again. */
  readonly setReplyAside: (target: AppTarget, after: EntryId) => void;
  /** Reads the drafts again after they could not be read: resolves with whether they are read now. */
  readonly retryDrafts: () => Promise<boolean>;
  readonly loadOlder: (target: EntryTarget) => void;
  /**
   * Reads the conversation shown back until `entryId` is held, as for a
   * quote's card: whether it is (`Conversation.reveal`).
   */
  readonly revealEntry: (target: EntryTarget, entryId: EntryId) => Promise<Revealed>;
  readonly loadOlderPair: (botIds: PairBotIds) => void;
  /**
   * Reads the teammate conversation shown back to the message of the card
   * `entryId`: its `seq`, or null when it holds none.
   */
  readonly revealInPair: (botIds: PairBotIds, entryId: EntryId) => Promise<PairSeq | null>;
  /** The operator has seen the conversation through this entry. */
  readonly markRead: (target: EntryTarget, through: EntryOrder) => void;
  /** Marks a conversation or room read through `through` from the roster, shown or not. */
  readonly markRosterRead: (target: AppTarget, through: EntryOrder) => void;
  /** Marks the conversation or room unread from its last entry the operator did not write. */
  readonly markUnread: (target: AppTarget) => void;
  /**
   * Pins, hides, moves into a section or makes primary. The roster shows it
   * at once, and as it was again if the server refuses it, which the shell
   * says.
   */
  readonly placeBot: (botId: BotId, placement: BotPlacement) => void;
  /** Pins or hides a room, as `placeBot` does a bot. */
  readonly placeRoom: (roomId: RoomId, placement: RoomPlacement) => void;
  /** Adds a section, with the bot in it when given, which shows at once. */
  readonly createSection: (name: string, botId: BotId | null) => NewSection;
  readonly updateSection: (sectionId: SectionId, changes: SectionChanges) => void;
  /** Its bots stay, back in the main list. */
  readonly deleteSection: (sectionId: SectionId) => void;
  /**
   * The conversation or room the shell shows with nothing over it, such as
   * the details as a sheet or a dialog; null when there is none. Whether the
   * window itself is in view is the source's to tell.
   */
  readonly setShown: (target: EntryTarget | null) => void;
  readonly stopBot: (bot: Bot) => void;
  /** Stops the work addressed to the room; the shell says so if it did not. */
  readonly stopRoom: (roomId: RoomId) => void;
  /** Stop, for a bot whose AI ignores it (`Bot.forceStop`). */
  readonly forceStopBot: (bot: Bot) => void;
  /** Stop, for a room whose member's AI ignores it; the shell says so if it did not. */
  readonly forceStopRoom: (roomId: RoomId) => void;
  /** Dictation in the composer; absent where there is none, and no microphone shows. */
  readonly dictation?: DictationSource | undefined;
  /**
   * Settings → Voice: the dictation services' keys, OpenRouter's models,
   * and a test dictation. Absent from a server older than dictation through
   * it.
   */
  readonly voice?: VoiceSettingsIntents | undefined;
  readonly themes: ThemesIntents;
  /**
   * In the desktop app, opens its screen recorder for the conversation or room
   * `target`, whose draft the recording joins (decision 0098). Absent in a
   * browser, where a bot's offer to record says to open the app on the computer.
   */
  readonly recordScreen?: (target: AppTarget) => void;
  /**
   * In the desktop app facing a server that serves it, puts the bot on the
   * person's screen (decision 0192), at what it offered when that was pressed.
   * Absent elsewhere, where a bot's offer to do so says to open the app.
   */
  readonly openScreen?: OpenBot;
  /** The same from the bot's composer: what is written there, when it can be, is what it is asked to do. */
  readonly takeToScreen?: (botId: BotId) => void;
  /** Resolves with the new bot's id once the server has created it, or with why it did not. */
  readonly createBot: (draft: NewBot) => Promise<IntentResult<BotId>>;
  readonly newBot: () => void;
  /** Asks for a template file, then shows all a bot made from it would be and do. */
  readonly newBotFromTemplate: () => void;
  /** Shows what sharing the bot as a template puts in the file, then saves or copies it. */
  readonly shareBotTemplate: (botId: BotId) => void;
  readonly newRoom: () => void;
  /** Opens the form for a new room with the two bots of a teammate conversation in it. */
  /** Opens the new room form with these bots among its members. */
  readonly startRoomWith: (botIds: ReadonlyArray<BotId>) => void;
  /**
   * Sends a message typed on a bot's card straight to its conversation
   * (decision 0102), as `J3Client.send` does.
   */
  readonly sendQuickMessage: QuickSend;
  /** The bot whose card shows, or null: its routines are kept live meanwhile. */
  readonly setCardBot: (botId: BotId | null) => void;
  /** Opens the form that changes a room's name and members. */
  readonly editRoom: (roomId: RoomId) => void;
  /** Resolves once the server answered, whatever it said. */
  readonly archiveRoom: (roomId: RoomId) => Promise<void>;
  /**
   * Unarchives the room, or opens the form that gives it the members it needs
   * first. Resolves like `archiveRoom`.
   */
  readonly unarchiveRoom: (roomId: RoomId) => Promise<void>;
  readonly deleteRoom: (roomId: RoomId) => void;
  /**
   * Puts bots together with a gesture (decision 0188): a bot dropped on
   * another forms a room, on a room joins it. Null from a server that does
   * not, where the roster lifts nothing.
   */
  readonly teams: TeamIntents | null;
  /**
   * Opens the form that edits a bot's profile, model and permission mode, at
   * its title field for `"title"`, or with its model picker open for
   * `"model"`. Absent where there is none.
   */
  readonly editProfile?: (botId: BotId, at?: "title" | "model") => void;
  readonly openMemoryFile: (botId: BotId, path: MemoryPath) => void;
  /** Gives the bot the browser, or takes it away; the shell says so if it was not saved. */
  readonly setBrowser: (bot: Bot, enabled: boolean) => void;
  /** `name` is the bot's as the operator asked, for what the shell says once it is done. */
  readonly freshStart: (botId: BotId, name: string) => void;
  readonly deleteBot: (botId: BotId) => void;

  /** Saves the change, and resolves with whether it was saved; the save of its section in `settingsSaves` follows it. */
  readonly updateSettings: (change: SettingsChange) => Promise<boolean>;
  /** Says that a change made in Settings was not saved, once the page it was made on is gone. */
  readonly settingNotSaved: () => void;
  readonly setSettingsOpen: (open: boolean) => void;
  readonly showSettingsPlace: (place: SettingsAsked | null) => void;
  /** Opens the connectors screen, closing Settings if it is open. */
  readonly openConnectors: (opening: ConnectorsPlace) => void;
  /** The connectors' requests and sign-ins, for Settings → Connectors and skills. */
  readonly connectorActions: ConnectorsIntents;
  /** The skills' requests, for the same page. */
  readonly skillActions: SkillsIntents;
  readonly startPairing: () => Promise<PairingStart>;
  /** Absent where no server is reached, as in a sample. */
  readonly tailscale?: TailscaleIntents;
  /**
   * Resolves `false` unless the server confirmed it within ten seconds; the
   * list of devices is then read again, and shows whether it was revoked.
   */
  readonly revokeDevice: (deviceId: DeviceId) => Promise<boolean>;
  /** Reads the settings again, as when Settings opens. */
  readonly refreshSettings: () => void;
  /** Signs J3 Bots' browser out of one site; resolves with whether it did. */
  readonly signOutSite: (site: BrowserSite) => Promise<boolean>;
  /** Signs J3 Bots' browser out of every site; resolves with whether it did. */
  readonly signOutBrowser: () => Promise<boolean>;
  /** Checks a provider again, updates its harness, installs J3 Bots' own copy, or cancels that (`ProviderActions`). */
  readonly providerActions: ProviderActions;
  /** Adds, changes, shows and deletes secrets, and opens a vault from before them. */
  readonly secrets: SecretsIntents;
  readonly telegram: TelegramIntents;
  /** Reads the list of devices again, as when Settings opens. */
  readonly refreshDevices: () => void;
  /** Reads more of the recent turns, when `recentTurns` can take more. */
  readonly loadMoreTurns: () => void;
  /** Reads the recent turns again after a read failed. */
  readonly retryTurns: () => void;
  /**
   * Ends this device's access and deletes what it keeps here; the app then
   * returns to pairing. Resolves `false` when the credential could not be
   * deleted and the device is still signed in.
   */
  readonly signOut: () => Promise<boolean>;
  /**
   * In the desktop app, the server elsewhere it talks to. Absent in a
   * browser, whose server is the page's own, and in local mode (`local`).
   */
  readonly server?: DesktopServer;
  /** In the desktop app, while the bots live on this computer. */
  readonly local?: DesktopLocal;
  /** In the desktop app, updating it. Absent in a browser, whose page is the server's own. */
  readonly update?: DesktopUpdate;
  /**
   * Updating the server from here. Absent in the desktop app's local mode,
   * where updating the app updates the server it runs.
   */
  readonly serverUpdate?: RemoteServerUpdate;
  /**
   * The release channel the server and the apps paired with it follow, one
   * setting for all of them. Absent while the server has not said its own.
   */
  readonly updateChannel?: UpdateChannelSetting;
  /** The way back to the update prompt: what waits behind it, and opening it again. */
  readonly updatePrompt?: UpdatePromptIntents;
  /** The server's diagnostics zip. Absent from a server that makes none. */
  readonly diagnostics?: DiagnosticsIntents;
  /** Each release's notes, up to the server's, opening once after an update, and its mark. */
  readonly whatsNew: WhatsNewIntents;
  /** The server's anonymous usage data: what it sent, and what only this window sees. */
  readonly usageData: UsageDataIntents;
  /** The licenses this copy of the app carries, as its packaging wrote them; empty when it has none. */
  readonly carriedLicenses: () => Promise<string>;
  /**
   * In the desktop app, bringing another browser's data into its browser,
   * and the app as the system's web browser. Absent in a browser.
   */
  readonly browserImport?: DesktopBrowserImportIntents;
  /** In the desktop app, the global shortcut that shows it. Absent in a browser. */
  readonly shortcut?: DesktopShortcut;
  /** In the desktop app, the global shortcut that puts the primary bot on the screen. Absent in a browser. */
  readonly screenShortcut?: DesktopShortcut;
  /**
   * In the desktop app connected to a server that has it, whether bots may
   * use this computer (decision 0148), which the app keeps. Absent in a
   * browser, on this computer's own server, and facing a server without it.
   */
  readonly computer?: DesktopComputer;
  /** In the desktop app, what quick access reads of the window in front. Absent in a browser. */
  readonly lookingAt?: DesktopLookingAt;
  /** In the desktop app, the languages its browser checks spelling in. Absent in a browser. */
  readonly spelling?: DesktopSpelling;
  /** In the desktop app, how it connects to sites (decision 0161). Absent in a browser. */
  readonly connections?: DesktopConnections;
  /** In the desktop app, its browser's home button and page. Absent in a browser. */
  readonly home?: DesktopHome;
  /** In the desktop app, what its browser shows as the app starts. Absent in a browser. */
  readonly startup?: DesktopStartup;
  /** In the desktop app, opens its browser's Site settings in the browser's window. Absent in a browser. */
  readonly openSiteSettings?: () => void;
  /** In the desktop app, its browser, whose address bar's search engine Settings → Browser chooses. Absent in a browser. */
  readonly browserSearch?: DesktopBrowserBridge;
  /** In the desktop app, its browser's extensions. Absent in a browser. */
  readonly browserExtensions?: DesktopBrowserExtensions;
  /** In the desktop app, its browser, where the person's downloads are saved and how. Absent in a browser. */
  readonly browserDownloads?: DesktopBrowserBridge;
  /**
   * In the desktop app, while the bots live on this computer: signing the
   * providers in from here. Absent elsewhere, where the command connects them.
   */
  readonly providerSetup?: ProviderSetupIntents;
}

/** The server's anonymous usage data, as a window takes part in it. */
interface UsageDataIntents {
  /** The newest events the server sent, each as the JSON text that left, newest first; null when they could not be read. */
  readonly sent: () => Promise<ReadonlyArray<string> | null>;
  /** Something only this window sees, told while usage data is on. */
  readonly record: (event: ClientTelemetryEvent) => void;
}

/** The server the desktop app talks to, and a way to leave it for another. */
export interface DesktopServer {
  /** Its origin, as shown to the operator. */
  readonly address: string;
  /**
   * Forgets it, with this device's sign-in there and everything kept for it,
   * and opens the app's first page, the server address screen. Resolves `false`
   * when it is still kept.
   */
  readonly forget: () => Promise<boolean>;
  /**
   * Leaves it for this computer: forgets it as `forget` does, then runs the
   * bots here. Absent where this computer cannot run them.
   */
  readonly chooseThisComputer?: () => Promise<UseThisComputerResult | null>;
  /**
   * The data the bots that moved from this computer left here, and deleting
   * it, which resolves `false` when nothing was deleted. Absent while there
   * is none.
   */
  readonly leftHere?: {
    readonly moved: MovedAway;
    readonly deleteData: () => Promise<boolean>;
  };
}

/** The bots on this computer, as the desktop app runs them. */
export interface DesktopLocal {
  /**
   * Signs this device out of the server on this computer and stops it, its
   * data kept, for a server elsewhere: the app then loads the server address
   * screen. Resolves `false` when it did not stop.
   */
  readonly stopUsing: () => Promise<boolean>;
  /**
   * Moves the bots to another server: the app asks where to save the export,
   * its secrets sealed under `passphrase`, stops their server and writes it,
   * then loads the page again on the screen that says they moved.
   */
  readonly moveAway: (passphrase: Redacted.Redacted<string>) => Promise<LocalExportResult | null>;
  /** Whether the app starts, in the tray, as the operator signs in to the system. */
  readonly startWithSystem: boolean;
  /** Changes it; resolves with what holds once the app answered. */
  readonly setStartWithSystem: (on: boolean) => Promise<boolean>;
  /**
   * What the version of the server on this computer is going through, as
   * the app reports it: the app moves it to the release it carries, rolled
   * an update back, or is older than it. None when nothing moves it.
   */
  readonly serverUpdate: LocalServerUpdate | undefined;
  /** Tries the update it was rolled back from again. */
  readonly retryServerUpdate: () => void;
  /** Shows why that update was rolled back. */
  readonly showUpdateDetails: () => void;
  /** Phones on this computer's network reaching the bots. */
  readonly phone: DesktopPhone;
}

/** The system the desktop app runs on, as far as its firewall goes. */
export type DesktopSystem = "windows" | "mac" | "linux";

/** Phones on this computer's network reaching the bots on it ("Use from your phone"). */
export interface DesktopPhone {
  /** Phone access as last known. */
  readonly access: PhoneAccess;
  /**
   * Calls `listener` with phone access now, its addresses read again, then
   * each time it changes; answers a function that stops it.
   */
  readonly follow: (listener: (access: PhoneAccess) => void) => () => void;
  /** Which system's firewall to speak of. */
  readonly system: DesktopSystem;
  /**
   * Turns it on or off. The server on this computer restarts, which stops
   * the work bots have running: `stopWork` says the operator agreed.
   * Resolves `null` when the app gave no answer the page understands.
   */
  readonly set: (on: boolean, stopWork: boolean) => Promise<PhoneAccessChange | null>;
  /** A pairing code for a phone; `unlock` lifts the lock wrong codes set first. */
  readonly pairingLink: (unlock: boolean) => Promise<LocalPairingLink | null>;
}

/**
 * The desktop app's browser's extensions, as Settings shows them: read apart
 * from the browser's state, and turned on or off by its commands.
 */
export interface DesktopBrowserExtensions {
  readonly extensions: DesktopExtensionsBridge;
  readonly browser: DesktopBrowserBridge;
}

/** The languages the desktop app's browser checks spelling in, as the person types in a page. */
export interface DesktopSpelling {
  /** The ones chosen, none for no checking; `null` to follow the app's language. */
  readonly chosen: ReadonlyArray<Language> | null;
  /** Chooses them; `null` when the app gave no answer the page understands. */
  readonly change: (chosen: ReadonlyArray<Language> | null) => Promise<BrowserSpelling | null>;
}

/** How the desktop app connects to sites: how it looks their names up. */
export interface DesktopConnections {
  readonly chosen: BrowserConnections;
  /** Chooses it; `null` when the app gave no answer the page understands. */
  readonly change: (chosen: BrowserConnections) => Promise<BrowserConnections | null>;
}

/** The desktop app's browser's home: whether its bar shows the button, and the page it goes to. */
export interface DesktopHome {
  readonly home: BrowserHome;
  /** Sets it; `null` when the app gave no answer the page understands. */
  readonly change: (home: BrowserHome) => Promise<BrowserHome | null>;
}

/** What the desktop app's browser shows as the app starts, as Chrome's "On startup". */
export interface DesktopStartup {
  readonly chosen: BrowserStartup;
  /** Chooses it; `null` when the app gave no answer the page understands. */
  readonly change: (chosen: BrowserStartup) => Promise<BrowserStartup | null>;
  /** The addresses of the browser's shared tabs now, window by window, for "Use current pages". */
  readonly currentPages: () => Promise<ReadonlyArray<string>>;
}

/** What quick access reads of the window the operator was in as they opened it. */
export interface DesktopLookingAt {
  readonly settings: LookingAtSettings;
  /** Changes it; `null` when the app gave no answer the page understands. */
  readonly change: (change: LookingAtChange) => Promise<LookingAtSettings | null>;
  /** Asks macOS for Screen Recording, where the operator allows it. */
  readonly askScreenAccess: () => Promise<LookingAtSettings | null>;
}

/** Bringing another browser's data into the desktop app's browser, and the app as the default. */
interface DesktopBrowserImportIntents {
  readonly bridge: DesktopBrowserImport;
  readonly defaultBrowser: DefaultBrowserHandle;
  /** Writes bookmarks brought in to the server; `null` while it keeps none. */
  readonly bookmarks: BookmarksWriter | null;
}

/** A global shortcut of the desktop app's: quick access's, or the one that puts the primary bot on the screen. */
export interface DesktopShortcut {
  /** The shortcut, and whether it works. */
  readonly status: ShortcutStatus;
  /** Changes it; `null` when the app gave no answer the page understands. */
  readonly change: (accelerator: Accelerator) => Promise<ShortcutChange | null>;
}

/** The one release channel, as Settings shows it: the server's, which its apps follow. */
export interface UpdateChannelSetting {
  readonly channel: UpdateChannel;
  /** Sets the server's channel, which the apps follow; answers with it once it holds. */
  readonly setChannel: (channel: UpdateChannel) => Promise<UpdateChannel | null>;
  /** While the server updates, or before it answered, the channel stays as it is. */
  readonly disabled: boolean;
  /** A nightly version the server or this app runs while it waits for a newer stable one, or null. */
  readonly waitingForStable: string | null;
}

/**
 * Updating a server this device connects to but does not run, through its
 * update routes outside the protocol, as the shared client follows it.
 */
export interface RemoteServerUpdate {
  readonly view: ServerUpdateView;
  /** How an update this device saw under way ended, until `dismissEnded`. */
  readonly ended: UpdateResult | null;
  readonly dismissEnded: () => void;
  /** Reads the status again, as when the screen that shows it opens. */
  readonly refresh: () => void;
  /** Has the server check its release feed now; settles once the check has ended. */
  readonly check: () => Promise<void>;
  /** Sets the server's channel; the view follows. */
  readonly setChannel: (channel: UpdateChannel) => Promise<UpdateChannel | null>;
  /** Starts the update to `version`, stopping the bots' running work only with `stopWork`. */
  readonly start: (version: ReleaseVersion, stopWork: boolean) => Promise<ServerUpdateStart>;
}

/**
 * The update prompt's quiet entry point: a release that waits after
 * "Later", or an update under way behind the dialog the operator put aside;
 * null when there is nothing to come back to. `reopen` brings the dialog
 * back in front, as "Update now" in Settings does.
 */
interface UpdatePromptIntents {
  readonly entry: UpdatePromptEntry | null;
  readonly reopen: () => void;
  /** The prompt is in front now, which What's new waits behind. */
  readonly open: boolean;
}

/** Getting the server's diagnostics zip to the operator (Settings → About). */
export interface DiagnosticsIntents {
  /** Gets the zip from the server and saves it: whether it was saved. */
  readonly save: () => Promise<boolean>;
}

/** Updating the desktop app, which carries its own page, on its server's channel. */
export interface DesktopUpdate {
  readonly status: UpdateStatus;
  /** Checks for an update now, unless one is on its way or ready. */
  readonly check: () => void;
  /** Restarts into the downloaded update, as soon as no save is under way. */
  readonly restart: () => void;
  /** Calls off a restart that waits for a save; the update stays ready. */
  readonly cancelRestart: () => void;
  /** Turns "Update automatically" on or off; answers what the app then holds, or null when it did not say. */
  readonly setAutomatic: (on: boolean) => Promise<boolean | null>;
}
