// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppTarget,
  BotId,
  type BrowserTabRef,
  type DeviceId,
  type Language,
  type UpdateChannel,
} from "@j3-bots/contracts";
import {
  type Appearance,
  AppUpdatedReport,
  BrowserAsk,
  BrowserAutofill,
  type BrowserBubblePlacement,
  BrowserContextMenu,
  BrowserFound,
  BrowserScreenshotTaken,
  BrowserLastBot,
  type BrowserLink,
  type BrowserPlacement,
  BrowserPresence,
  BrowserShortcutPressed,
  TabGroupId,
  BrowserClipboard,
  BrowserSpelling,
  BrowserConnections,
  BrowserHome,
  BrowserStartup,
  BrowserStill,
  BrowserTasks,
  BrowserTabDragOver,
  BrowserDownloadsPage,
  type BrowserDownloadsRequest,
  BrowserHistoryPage,
  BrowserCertificate,
  BrowserTabHistory,
  type BrowserHistoryRequest,
  BrowserSuggestion,
  type BrowserSuggestRequest,
  DesktopBrowserCommand,
  DesktopBrowserState,
  type ThemeWindowColors,
  type WindowControlsReport,
  AppLink,
  AppWindowTarget,
  BRIDGE_KEY,
  type ConfirmedPairing,
  type LinkPairing,
  ConnectResult,
  type DesktopMode,
  type Destination,
  ForgetResult,
  HostedBridge,
  LocalDeviceResult,
  LocalExportResult,
  LocalPairingLink,
  LocalServerState,
  type LookingAtChange,
  LookingAtSettings,
  ModeChange,
  type MovedAway,
  UseThisComputerResult,
  NetworkState,
  NotificationActed,
  NotificationClick,
  type NotificationRequest,
  PhoneAccess,
  PhoneAccessChange,
  QuickAccessCue,
  QuickAccessPicture,
  RecorderCue,
  type RecorderChunk,
  type RecorderControl,
  type RecorderFailure,
  type RecorderFrame,
  RecorderJob,
  type RecorderStarted,
  RecordingCheck,
  RecordingDelivery,
  type RecordingId,
  RecordingStart,
  RecordingStartResult,
  type RecordingTranscript,
  RecordingTranscriptKeep,
  ShellCommand,
  ShortcutChange,
  ShortcutStatus,
  StartWithSystemChange,
  SignInRelayStart,
  SignInReturn,
  type TrayReport,
  OpenResult,
  SealResult,
  Theme,
  type TokenProtection,
  UpdateStatus,
} from "@j3-bots/desktop-bridge";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** The system the desktop app runs on, from the user agent its window reports. */
export const systemOf = (userAgent: string): "windows" | "mac" | "linux" =>
  /Windows/.test(userAgent) ? "windows" : /Macintosh|Mac OS X/.test(userAgent) ? "mac" : "linux";

/** A token as the desktop app sealed it, and how it is kept. */
interface SealedToken {
  readonly sealed: string;
  readonly protection: TokenProtection;
}

/** The desktop app's own browser, as a window's page drives it. */
export interface DesktopBrowserBridge {
  /** Tells the app which server its browser serves, or that it serves none. */
  readonly link: (link: BrowserLink) => void;
  /** The browser now; `null` when the app gave no answer the page understands. */
  readonly state: () => Promise<DesktopBrowserState | null>;
  /** Calls `listener` with the browser each time it changes; answers a function that stops it. */
  readonly onChange: (listener: (state: DesktopBrowserState) => void) => () => void;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** Where the browser's window draws its front tab. */
  readonly place: (placement: BrowserPlacement) => void;
  /**
   * Whether the window draws its bubbles in views of their own over the tab
   * (`placeBubble`), so the page stays live under them; otherwise they are
   * drawn in this page.
   */
  readonly bubbleViews: boolean;
  /** Where the browser's window draws one of its bubbles over its tab, or that it hides it. */
  readonly placeBubble: (placement: BrowserBubblePlacement) => void;
  /** The text selected in `tab`'s page, "" when none: what the find box starts from. */
  readonly selection: (tab: BrowserTabRef) => Promise<string>;
  readonly onStill: (listener: (still: BrowserStill) => void) => () => void;
  /** Calls `listener` as a tab dragged from a window's strip comes over this one's, or leaves it. */
  readonly onTabDragOver: (listener: (over: BrowserTabDragOver) => void) => () => void;
  readonly onFound: (listener: (found: BrowserFound) => void) => () => void;
  /** Calls `listener` as a screenshot the person asked for is copied or saved. */
  readonly onScreenshot: (listener: (taken: BrowserScreenshotTaken) => void) => () => void;
  /** Calls `listener` with each menu the app asks this window to draw over a tab. */
  readonly onContextMenu: (listener: (menu: BrowserContextMenu) => void) => () => void;
  /** Calls `listener` with each ask for the saved addresses, and each one picked. */
  readonly onAutofill: (listener: (autofill: BrowserAutofill) => void) => () => void;
  /** Calls `listener` with each browser shortcut a tab's page left, and that tab. */
  readonly onShortcut: (listener: (pressed: BrowserShortcutPressed) => void) => () => void;
  /** Calls `listener` with each new group whose editor the window opens; answers a function that stops it. */
  readonly onEditGroup: (listener: (group: TabGroupId) => void) => () => void;
  /** What the address bar suggests for what is typed, the one Enter takes first. */
  readonly suggest: (request: BrowserSuggestRequest) => Promise<ReadonlyArray<BrowserSuggestion>>;
  /** The history page's visits; `null` when the app gave no answer the page understands. */
  readonly history: (request: BrowserHistoryRequest) => Promise<BrowserHistoryPage | null>;
  /** The downloads page's downloads; `null` when the app gave no answer the page understands. */
  readonly downloads: (request: BrowserDownloadsRequest) => Promise<BrowserDownloadsPage | null>;
  /** The certificate `tab`'s page came with; `null` for a page with none, or with no answer. */
  readonly certificate: (tab: BrowserTabRef) => Promise<BrowserCertificate | null>;
  /** `tab`'s own history, for its back and forward lists; `null` when the app gave no answer. */
  readonly tabHistory: (tab: BrowserTabRef) => Promise<BrowserTabHistory | null>;
  /** Tells the app who is on its tabs, for their pages to show the bots' pointers. */
  readonly presence: (presence: BrowserPresence) => void;
  /** The last picture of `tab` the app kept, for its preview; `null` when it has none. */
  readonly preview: (tab: BrowserTabRef) => Promise<string | null>;
  /** Tells the app the bot a page's menu offers to ask on a tab no bot is on. */
  readonly lastBot: (bot: BrowserLastBot) => void;
  /** Calls `listener` with what the person asks a bot about from a page; answers a function that stops it. */
  readonly onAsk: (listener: (ask: BrowserAsk) => void) => () => void;
  /** Calls `listener` with the bot of each ask quick access took; answers a function that stops it. */
  readonly onAsked: (listener: (bot: BotId) => void) => () => void;
  /** What the clipboard holds, as the address bar's menu names its paste; none when the app gave no answer. */
  readonly clipboard: () => Promise<BrowserClipboard>;
  /** The languages the browser checks spelling in; `null` when the app gave no answer. */
  readonly spelling: () => Promise<BrowserSpelling | null>;
  /** Chooses them, answering the ones kept. */
  readonly setSpelling: (spelling: BrowserSpelling) => Promise<BrowserSpelling | null>;
  /** How the app connects to sites; `null` when the app gave no answer. */
  readonly connections: () => Promise<BrowserConnections | null>;
  /** Chooses it, answering what was kept. */
  readonly setConnections: (connections: BrowserConnections) => Promise<BrowserConnections | null>;
  /** The browser's processes now, for its task manager; `null` when the app gave no answer. */
  readonly tasks: () => Promise<BrowserTasks | null>;
  /** The browser's home: its button and page; `null` when the app gave no answer. */
  readonly home: () => Promise<BrowserHome | null>;
  /** Sets it, answering the home kept. */
  readonly setHome: (home: BrowserHome) => Promise<BrowserHome | null>;
  /** What the browser shows as the app starts; `null` when the app gave no answer. */
  readonly startup: () => Promise<BrowserStartup | null>;
  /** Chooses it, answering the one kept. */
  readonly setStartup: (startup: BrowserStartup) => Promise<BrowserStartup | null>;
}

/** What the desktop app offers the page it hosts. */
export interface Desktop {
  readonly browser: DesktopBrowserBridge;
  /** The server the operator named, or `null` until they have. */
  readonly server: URL | null;
  /**
   * The pairing the operator confirmed from a link to `server` before the
   * app kept it, for the page to pair with at once, or `null`.
   */
  readonly pairing: ConfirmedPairing | null;
  /** Where the bots live, or `null` until the operator has chosen. */
  readonly mode: DesktopMode | null;
  /**
   * Checks the address and keeps it if a J3 Bots server answers there.
   * `pairing` is the pairing the operator confirmed from a link to that
   * server: once it is kept, the page that loads next pairs with it
   * (`pairing`). `null` when the app gave no answer the page understands.
   */
  readonly connect: (address: string, pairing: LinkPairing | null) => Promise<ConnectResult | null>;
  /**
   * Forgets the server, with everything this page kept for it, and opens the
   * app's first page. Resolves `false` when the server is still kept.
   */
  readonly forgetServer: () => Promise<boolean>;
  /** Encrypts a device token for this profile; `null` when it could not. */
  readonly sealToken: (token: string) => Promise<SealedToken | null>;
  /**
   * The token `sealed` holds, `failed` when it is not one this profile
   * sealed, or `unavailable` when the app could not open it now, nor say.
   */
  readonly openToken: (sealed: string) => Promise<OpenResult>;
  /** Whether the system has a network; `null` when the app did not say. */
  readonly online: () => Promise<boolean | null>;
  /** Calls `listener` each time the system wakes from sleep; answers a function that stops it. */
  readonly onResumed: (listener: (online: boolean) => void) => () => void;
  /** Restarts the app, which keeps this page's storage. */
  readonly relaunch: () => void;
  /** Where updating the app stands; `null` when the app gave no answer the page understands. */
  readonly updateStatus: () => Promise<UpdateStatus | null>;
  /** Calls `listener` each time the update's status changes; answers a function that stops it. */
  readonly onUpdate: (listener: (status: UpdateStatus) => void) => () => void;
  /** Checks for an update now, unless one is on its way or ready. */
  readonly checkForUpdates: () => void;
  /**
   * Restarts into the downloaded update, as soon as no save is under way.
   * Where updates install by themselves it also installs as the app quits.
   */
  readonly restartToUpdate: () => void;
  /** Calls off a restart into the update that waits for a save; the update stays ready. */
  readonly cancelRestartToUpdate: () => void;
  /**
   * Chooses the releases the app follows; answers the status after it, which
   * keeps the channel it had while a version is on its way or installing.
   */
  readonly setUpdateChannel: (channel: UpdateChannel) => Promise<UpdateStatus | null>;
  /** Turns installing a verified version by itself on or off; answers the status after it. */
  readonly setAutomaticUpdates: (on: boolean) => Promise<UpdateStatus | null>;
  /** Tells the app whether a save is under way, which a restart waits for. */
  readonly reportSaving: (saving: boolean) => void;
  /**
   * Tells the app whether the server this page talks to runs its newest
   * release: the app restarts into its own by itself only after the server.
   */
  readonly reportServerCurrent: (current: boolean) => void;
  /** The update the app restarted into, once, for the page to tell its server; null otherwise. */
  readonly takeAppUpdated: () => Promise<AppUpdatedReport | null>;
  /**
   * Calls `listener` with each report the app holds of itself, and each one
   * from now on (`ClientTelemetryEvent`, as JSON): the page holds it from then
   * on, and whoever tells it decodes it. Answers a function that stops it.
   */
  readonly onReport: (listener: (report: unknown) => void) => () => void;
  /** Shows a notification with the system's own notifications. */
  readonly notify: (request: NotificationRequest) => void;
  /** Closes the notifications `pairing`, which ended, received. */
  readonly closeNotifications: (pairing: DeviceId) => void;
  /** Closes the notifications of `target`, which was read. */
  readonly takeBackNotifications: (target: AppTarget) => void;
  /** Calls `listener` with each notification the operator clicks; answers a function that stops it. */
  readonly onNotificationClick: (listener: (click: NotificationClick) => void) => () => void;
  /**
   * Calls `listener` with each reply or Mark as read from a notification;
   * answers a function that stops it.
   */
  readonly onNotificationAction: (listener: (acted: NotificationActed) => void) => () => void;
  /**
   * Calls `listener` with each link to the app the operator follows, starting
   * with one that arrived before; answers a function that stops it.
   */
  readonly onAppLink: (listener: (link: AppLink) => void) => () => void;
  /** Tells the app the language the page shows, which its menus follow. */
  readonly reportLanguage: (language: Language) => void;
  /**
   * Tells the app the appearance the operator chose and the window colors of
   * the theme the page shows (null for the stock ones), which its windows
   * fill with, from the next launch's first paint.
   */
  readonly reportAppearance: (appearance: Appearance, colors: ThemeWindowColors | null) => void;
  /** Tells the app the row its window's controls share, and the color of their symbols. */
  readonly reportWindowControls: (report: WindowControlsReport) => void;
  /**
   * The theme the system draws its notifications in, apart from the app's own,
   * which `prefers-color-scheme` answers with here; `null` when the app gave
   * no answer the page understands.
   */
  readonly systemTheme: () => Promise<Theme | null>;
  /** Tells the app what its tray lists. */
  readonly reportTray: (report: TrayReport) => void;
  /** Calls `listener` with each command from the app's menus, tray or shortcut; answers a function that stops it. */
  readonly onCommand: (listener: (command: ShellCommand) => void) => () => void;
  /** The global shortcut and whether it works; `null` when the app gave no answer the page understands. */
  readonly shortcutStatus: () => Promise<ShortcutStatus | null>;
  /** Changes the global shortcut; `null` when the app gave no answer the page understands. */
  readonly setShortcut: (accelerator: string) => Promise<ShortcutChange | null>;
  /** What quick access reads of the window in front; `null` when the app gave no answer the page understands. */
  readonly lookingAt: () => Promise<LookingAtSettings | null>;
  /** Changes what quick access reads of the window in front, answering what it reads now. */
  readonly setLookingAt: (change: LookingAtChange) => Promise<LookingAtSettings | null>;
  /** Asks the system to let the app read windows (macOS: Screen Recording), answering what it reads now. */
  readonly askScreenAccess: () => Promise<LookingAtSettings | null>;
  /** Whether this computer can run the bots itself. */
  readonly localAvailable: boolean;
  /** In local mode, the server this computer runs as the page loaded; `null` otherwise. */
  readonly localServer: LocalServerState | null;
  /** Whether the app starts, in the tray, as the operator signs in to the system. */
  readonly startWithSystem: boolean;
  /**
   * Runs the bots on this computer, forgetting any server elsewhere; once it
   * has, the app loads the page again. `null` when the app gave no answer the
   * page understands.
   */
  readonly chooseThisComputer: () => Promise<UseThisComputerResult | null>;
  /**
   * Stops the bots on this computer, their data kept, for a server elsewhere;
   * once it has, the app loads the page again on the server address screen.
   */
  readonly connectToServerInstead: () => Promise<ModeChange | null>;
  /**
   * The export the bots on this computer moved away with, while their data
   * is still here and their server stays stopped; `null` while they did not.
   */
  readonly moved: MovedAway | null;
  /**
   * Moves the bots on this computer to another server: asks where to write
   * the export, its secrets sealed under `passphrase`, stops their server and
   * writes it; once it has, the app loads the page again. `null` when the
   * app gave no answer the page understands.
   */
  readonly moveAway: (passphrase: Redacted.Redacted<string>) => Promise<LocalExportResult | null>;
  /** Runs the bots that moved away here again; once it has, the app loads the page again. */
  readonly runHereAgain: () => Promise<ModeChange | null>;
  /**
   * Deletes the data the bots that moved away left on this computer. In local
   * mode the app then loads its first page, which asks where the bots live.
   */
  readonly deleteLocalData: () => Promise<ModeChange | null>;
  /** Starts the server on this computer again now, after it failed or while it waits to. */
  readonly retryLocalServer: () => void;
  /** Tries the update the server on this computer was rolled back from again. */
  readonly retryServerUpdate: () => void;
  /**
   * Calls `listener` with the state of the server on this computer now, then
   * each time it changes; answers a function that stops it.
   */
  readonly onLocalServer: (listener: (state: LocalServerState | null) => void) => () => void;
  /**
   * Signs this computer in to the server it runs, once that is ready. `again`:
   * the operator asked to, after this computer was signed out. `null` when
   * the app gave no answer the page understands.
   */
  readonly localDevice: (again: boolean) => Promise<LocalDeviceResult | null>;
  /** Changes whether the app starts with the system; `null` when the app gave no answer the page understands. */
  readonly setStartWithSystem: (on: boolean) => Promise<StartWithSystemChange | null>;
  /** Whether phones on this network reach the server on this computer, as the page loaded. */
  readonly phoneAccess: PhoneAccess;
  /**
   * Calls `listener` with phone access now, its addresses read again, then
   * each time it changes; answers a function that stops it.
   */
  readonly onPhoneAccess: (listener: (access: PhoneAccess) => void) => () => void;
  /**
   * Turns phone access on or off; `stopWork`: the operator agreed that the
   * server's restart stops the work bots have running. `null` when the app
   * gave no answer the page understands.
   */
  readonly setPhoneAccess: (on: boolean, stopWork: boolean) => Promise<PhoneAccessChange | null>;
  /**
   * A pairing code for a phone; `unlock` lifts the lock wrong codes set
   * first. `null` when the app gave no answer the page understands.
   */
  readonly localPairingLink: (unlock: boolean) => Promise<LocalPairingLink | null>;
  /**
   * Listens on this computer's loopback for the browser's return from a
   * connector's sign-in, in place of any listener before: the port it
   * listens on, or `null` when the app could not listen.
   */
  readonly catchSignIn: (language: Language) => Promise<number | null>;
  /**
   * Tells the listener on `port` the state of the sign-in it waits for, which
   * the only return it takes carries: whether it still listens and took it.
   */
  readonly expectSignIn: (port: number, state: Redacted.Redacted<string>) => Promise<boolean>;
  /** Stops the listener on `port`, if it still listens. */
  readonly stopCatchingSignIn: (port: number) => void;
  /**
   * Calls `listener` with the address the browser came back to from each
   * sign-in the app caught; answers a function that stops it.
   */
  readonly onSignInReturn: (listener: (url: string) => void) => () => void;
  /**
   * Puts a secret's value on the clipboard, which the app takes off after a
   * while if the clipboard still holds it: whether it got there.
   */
  readonly copySecret: (value: Redacted.Redacted<string>) => Promise<boolean>;
  /** What the quick access window's page asks of the app. Any other page is not answered. */
  readonly quickAccess: DesktopQuickAccess;
  /** Recording the screens for a bot (decision 0098), as the main window's page asks. */
  readonly recording: DesktopRecording;
  /** What the recorder's floating control's page asks of the app. Any other page is not answered. */
  readonly recorder: DesktopRecorder;
  /** Shows `target` in a window of its own, made for it or, where it has one, brought forward. */
  readonly openAppWindow: (target: AppWindowTarget) => void;
}

/** Recording the screens, as the main window's page speaks to the app. */
interface DesktopRecording {
  /** What the sheet shows before a recording starts; `null` when the app gave no answer the page understands. */
  readonly check: () => Promise<RecordingCheck | null>;
  /** Opens where the operator gives a permission the check says is needed, answering the check after it. */
  readonly askAccess: (access: "screen" | "keys") => Promise<RecordingCheck | null>;
  /** Starts recording; the app hides its windows and shows its floating control. */
  readonly start: (request: RecordingStart) => Promise<RecordingStartResult>;
  /** From quick access: shows the main window with the sheet open on `target`. */
  readonly openInMain: (target: AppTarget, pairing: DeviceId) => void;
  /**
   * Calls `listener` with each recording that ends, starting with those the
   * app kept from before; answers a function that stops it.
   */
  readonly onRecording: (listener: (delivery: RecordingDelivery) => void) => () => void;
  /** Bytes `[start, end)` of a ready recording's zip; `null` once it is gone or the app could not read it. */
  readonly read: (id: RecordingId, start: number, end: number) => Promise<Uint8Array | null>;
  /**
   * Bytes `[start, end)` of a ready recording's voice as it is kept for its
   * transcript; `null` once it is gone or the app could not read it.
   */
  readonly readSpeech: (id: RecordingId, start: number, end: number) => Promise<Uint8Array | null>;
  /**
   * Puts the transcript in the recording's zip, or settles with `null` that
   * it goes without one: answers the zip's size then, `null` once it is gone.
   */
  readonly keepTranscript: (
    id: RecordingId,
    transcript: RecordingTranscript | null,
  ) => Promise<number | null>;
  /** The page no longer needs the recording: the app deletes it. */
  readonly release: (id: RecordingId) => void;
}

/** The app, as the page of the recorder's floating control speaks to it. */
interface DesktopRecorder {
  /** What to record; `null` when no recording waits for this page. */
  readonly job: () => Promise<RecorderJob | null>;
  readonly started: (report: RecorderStarted) => void;
  readonly chunk: (chunk: RecorderChunk) => void;
  readonly frame: (frame: RecorderFrame) => void;
  readonly control: (action: RecorderControl["action"]) => void;
  readonly failed: (reason: RecorderFailure["reason"]) => void;
  /** Calls `listener` with each cue the app sends; answers a function that stops it. */
  readonly onCue: (listener: (cue: RecorderCue) => void) => () => void;
}

/** The app, as the page of its quick access window speaks to it. */
interface DesktopQuickAccess {
  /**
   * Tells the app whether quick access has what it shows: until it has, the
   * global shortcut shows the main window instead.
   */
  readonly report: (available: boolean) => void;
  /**
   * Calls `listener` each time the app shows the window (`open`), asks the
   * page to go out before it hides it (`leave`), or read the window that
   * was in front as it opened (`seen`); answers a function that stops it.
   */
  readonly onCue: (listener: (cue: QuickAccessCue) => void) => () => void;
  /**
   * Hides the window, once the page has gone out of the showing `opening`
   * numbers (the latest `open` cue's). The app leaves up a window it has
   * shown again since.
   */
  readonly hide: (opening: number) => void;
  /** Shows the main window at `target`, under `pairing`, and hides quick access. */
  readonly openInMain: (target: Destination, pairing: DeviceId) => void;
  /**
   * A picture of the window that was in front as showing `opening` opened;
   * `failed` when the app gave no answer the page understands.
   */
  readonly picture: (opening: number) => Promise<QuickAccessPicture>;
}

const decodeBridge = Schema.decodeUnknownOption(HostedBridge);
const decodeResult = Schema.decodeUnknownOption(ConnectResult);
const decodeForget = Schema.decodeUnknownOption(ForgetResult);
const decodeSeal = Schema.decodeUnknownOption(SealResult);
const decodeOpen = Schema.decodeUnknownOption(OpenResult);
const decodeNetwork = Schema.decodeUnknownOption(NetworkState);
const decodeStatus = Schema.decodeUnknownOption(UpdateStatus);
const decodeAppUpdated = Schema.decodeUnknownOption(Schema.NullOr(AppUpdatedReport));
const decodeClick = Schema.decodeUnknownOption(NotificationClick);
const decodeActed = Schema.decodeUnknownOption(NotificationActed);
const decodeLink = Schema.decodeUnknownOption(AppLink);
const decodeCommand = Schema.decodeUnknownOption(ShellCommand);
const decodeCue = Schema.decodeUnknownOption(QuickAccessCue);
const decodeShortcut = Schema.decodeUnknownOption(ShortcutStatus);
const decodeShortcutChange = Schema.decodeUnknownOption(ShortcutChange);
const decodeLookingAt = Schema.decodeUnknownOption(LookingAtSettings);
const decodePicture = Schema.decodeUnknownOption(QuickAccessPicture);
const decodeTheme = Schema.decodeUnknownOption(Theme);
const decodeModeChange = Schema.decodeUnknownOption(ModeChange);
const decodeUseThisComputer = Schema.decodeUnknownOption(UseThisComputerResult);
const decodeExportResult = Schema.decodeUnknownOption(LocalExportResult);
const decodeLocalServer = Schema.decodeUnknownOption(Schema.NullOr(LocalServerState));
const decodeLocalDevice = Schema.decodeUnknownOption(LocalDeviceResult);
const decodeStartWithSystem = Schema.decodeUnknownOption(StartWithSystemChange);
const decodePhoneAccess = Schema.decodeUnknownOption(PhoneAccess);
const decodePhoneAccessChange = Schema.decodeUnknownOption(PhoneAccessChange);
const decodePairingLink = Schema.decodeUnknownOption(LocalPairingLink);
const decodeRelayStart = Schema.decodeUnknownOption(SignInRelayStart);
const decodeExpected = Schema.decodeUnknownOption(Schema.Boolean);
const decodeSignInReturn = Schema.decodeUnknownOption(SignInReturn);
const decodeRecordingCheck = Schema.decodeUnknownOption(RecordingCheck);
const decodeStartResult = Schema.decodeUnknownOption(RecordingStartResult);
const decodeDelivery = Schema.decodeUnknownOption(RecordingDelivery);
const decodeRecordingBytes = Schema.decodeUnknownOption(Schema.Uint8Array);
const decodeJob = Schema.decodeUnknownOption(RecorderJob);
const decodeRecorderCue = Schema.decodeUnknownOption(RecorderCue);
const encodeStart = Schema.encodeSync(RecordingStart);
const encodeKeep = Schema.encodeSync(RecordingTranscriptKeep);
const decodeZipSize = Schema.decodeUnknownOption(Schema.Int.check(Schema.isGreaterThan(0)));
const decodeBrowserState = Schema.decodeUnknownOption(DesktopBrowserState);
const decodeStill = Schema.decodeUnknownOption(BrowserStill);
const decodeTasks = Schema.decodeUnknownOption(BrowserTasks);
const decodeTabDragOver = Schema.decodeUnknownOption(BrowserTabDragOver);
const decodeFound = Schema.decodeUnknownOption(BrowserFound);
const decodeSelection = Schema.decodeUnknownOption(Schema.String);
const decodeScreenshot = Schema.decodeUnknownOption(BrowserScreenshotTaken);
const decodeContextMenu = Schema.decodeUnknownOption(BrowserContextMenu);
const decodeAutofill = Schema.decodeUnknownOption(BrowserAutofill);
const decodeBrowserShortcut = Schema.decodeUnknownOption(BrowserShortcutPressed);
const decodeGroupId = Schema.decodeUnknownOption(TabGroupId);
const decodeSuggestions = Schema.decodeUnknownOption(Schema.Array(BrowserSuggestion));
const decodeHistoryPage = Schema.decodeUnknownOption(BrowserHistoryPage);
const decodeDownloadsPage = Schema.decodeUnknownOption(BrowserDownloadsPage);
const decodeCertificate = Schema.decodeUnknownOption(BrowserCertificate);
const decodeTabHistory = Schema.decodeUnknownOption(BrowserTabHistory);
const encodeCommand = Schema.encodeSync(DesktopBrowserCommand);
const encodePresence = Schema.encodeSync(BrowserPresence);
const encodeLastBot = Schema.encodeSync(BrowserLastBot);
const decodeAsk = Schema.decodeUnknownOption(BrowserAsk);
const decodeAsked = Schema.decodeUnknownOption(BotId);
const decodeSpelling = Schema.decodeUnknownOption(BrowserSpelling);
const decodeClipboard = Schema.decodeUnknownOption(BrowserClipboard);
const encodeSpelling = Schema.encodeSync(BrowserSpelling);
const decodeConnections = Schema.decodeUnknownOption(BrowserConnections);
const encodeConnections = Schema.encodeSync(BrowserConnections);
const decodeHome = Schema.decodeUnknownOption(BrowserHome);
const encodeHome = Schema.encodeSync(BrowserHome);
const decodeStartup = Schema.decodeUnknownOption(BrowserStartup);
const encodeStartup = Schema.encodeSync(BrowserStartup);
const encodeAppWindow = Schema.encodeSync(AppWindowTarget);
const hosted: unknown = Reflect.get(window, BRIDGE_KEY);

/** Listens through `subscribe` to what `decode` takes; answers a function that stops it. */
/** `subscribe`'s values that decode, to `listener`; answers a function that stops it. */
export const following =
  <A>(
    subscribe: (listener: (value: unknown) => void) => unknown,
    decode: (value: unknown) => Option.Option<A>,
  ) =>
  (listener: (value: A) => void) => {
    const stop = subscribe((value: unknown) => Option.map(decode(value), listener));
    return () => {
      if (typeof stop === "function") stop();
    };
  };

/** What `call` answers, decoded; `null` when it throws, rejects or answers something else. */
export const ask = <A>(call: () => unknown, decode: (answer: unknown) => Option.Option<A>) =>
  Promise.resolve()
    .then(call)
    .then(
      (answer) => Option.getOrNull(decode(answer)),
      () => null,
    );

/**
 * The calls the desktop app's preload script set, when this page runs in it
 * and they decode; in a browser, `null`. Only modules that decode what they
 * answer use it directly.
 */
export const hostedBridge: HostedBridge | null = Option.getOrNull(decodeBridge(hosted));

/** The desktop app's bridge, when this page runs in it. In a browser, `null`. */
export const desktop: Desktop | null = Option.match(Option.fromNullOr(hostedBridge), {
  onNone: () => null,
  onSome: (bridge) => ({
    browser: {
      link: (link) => {
        bridge.linkBrowser(link);
      },
      state: () => ask(() => bridge.browserState(), decodeBrowserState),
      onChange: following((listener) => bridge.onBrowser(listener), decodeBrowserState),
      command: (command) => {
        bridge.browserCommand(encodeCommand(command));
      },
      place: (placement) => {
        bridge.placeBrowser(placement);
      },
      bubbleViews: true,
      placeBubble: (placement) => {
        bridge.placeBubble(placement);
      },
      selection: (tab) =>
        ask(() => bridge.browserSelection(tab), decodeSelection).then((text) => text ?? ""),
      onStill: following((listener) => bridge.onBrowserStill(listener), decodeStill),
      onTabDragOver: following(
        (listener) => bridge.onBrowserTabDragOver(listener),
        decodeTabDragOver,
      ),
      onFound: following((listener) => bridge.onBrowserFound(listener), decodeFound),
      onScreenshot: following((listener) => bridge.onBrowserScreenshot(listener), decodeScreenshot),
      onContextMenu: following(
        (listener) => bridge.onBrowserContextMenu(listener),
        decodeContextMenu,
      ),
      onAutofill: following((listener) => bridge.onBrowserAutofill(listener), decodeAutofill),
      onShortcut: following(
        (listener) => bridge.onBrowserShortcut(listener),
        decodeBrowserShortcut,
      ),
      onEditGroup: following((listener) => bridge.onBrowserEditGroup(listener), decodeGroupId),
      suggest: (request) =>
        ask(() => bridge.browserSuggest(request), decodeSuggestions).then((answer) => answer ?? []),
      history: (request) => ask(() => bridge.browserHistory(request), decodeHistoryPage),
      downloads: (request) => ask(() => bridge.browserDownloads(request), decodeDownloadsPage),
      certificate: (tab) =>
        ask(() => bridge.browserCertificate(tab), decodeCertificate).then((certificate) =>
          certificate === null || certificate.tab !== tab ? null : certificate,
        ),
      tabHistory: (tab) =>
        ask(() => bridge.browserTabHistory(tab), decodeTabHistory).then((history) =>
          history === null || history.tab !== tab ? null : history,
        ),
      presence: (presence) => {
        bridge.browserPresence(encodePresence(presence));
      },
      preview: (tab) =>
        ask(() => bridge.browserPreview(tab), decodeStill).then((still) =>
          still === null || still.tab !== tab ? null : still.image,
        ),
      lastBot: (bot) => {
        bridge.browserLastBot(encodeLastBot(bot));
      },
      onAsk: following((listener) => bridge.onBrowserAsk(listener), decodeAsk),
      onAsked: following((listener) => bridge.onBrowserAsked(listener), decodeAsked),
      clipboard: () =>
        ask(() => bridge.browserClipboard(), decodeClipboard).then((held) => held ?? "none"),
      spelling: () => ask(() => bridge.browserSpelling(), decodeSpelling),
      tasks: () => ask(() => bridge.browserTasks(), decodeTasks),
      setSpelling: (spelling) =>
        ask(() => bridge.setBrowserSpelling(encodeSpelling(spelling)), decodeSpelling),
      connections: () => ask(() => bridge.browserConnections(), decodeConnections),
      setConnections: (connections) =>
        ask(() => bridge.setBrowserConnections(encodeConnections(connections)), decodeConnections),
      home: () => ask(() => bridge.browserHome(), decodeHome),
      setHome: (home) => ask(() => bridge.setBrowserHome(encodeHome(home)), decodeHome),
      startup: () => ask(() => bridge.browserStartup(), decodeStartup),
      setStartup: (startup) =>
        ask(() => bridge.setBrowserStartup(encodeStartup(startup)), decodeStartup),
    },
    server: bridge.state.server === null ? null : new URL(bridge.state.server),
    pairing: bridge.state.pairing,
    mode: bridge.state.mode,
    connect: (address, pairing) =>
      ask(
        () => bridge.connect(pairing === null ? { address } : { address, pairing }),
        decodeResult,
      ),
    forgetServer: () =>
      ask(() => bridge.forgetServer(), decodeForget).then((answer) => answer === "forgotten"),
    sealToken: (token) =>
      ask(() => bridge.sealToken(token), decodeSeal).then((answer) =>
        answer?._tag === "sealed" ? { sealed: answer.sealed, protection: answer.protection } : null,
      ),
    openToken: (sealed) =>
      ask(() => bridge.openToken(sealed), decodeOpen).then(
        (answer): OpenResult => answer ?? { _tag: "unavailable" },
      ),
    online: () =>
      ask(() => bridge.networkStatus(), decodeNetwork).then((answer) => answer?.online ?? null),
    onResumed: (listener) => {
      const stop: unknown = bridge.onResumed((state: unknown) =>
        Option.map(decodeNetwork(state), ({ online }) => listener(online)),
      );
      return () => {
        if (typeof stop === "function") stop();
      };
    },
    relaunch: () => {
      bridge.relaunch();
    },
    updateStatus: () => ask(() => bridge.updateStatus(), decodeStatus),
    onUpdate: (listener) => {
      const stop: unknown = bridge.onUpdate((status: unknown) =>
        Option.map(decodeStatus(status), listener),
      );
      return () => {
        if (typeof stop === "function") stop();
      };
    },
    notify: (request) => {
      bridge.notify(request);
    },
    closeNotifications: (pairing) => {
      bridge.closeNotifications({ pairing });
    },
    takeBackNotifications: (target) => {
      bridge.takeBackNotifications({ target });
    },
    onNotificationClick: (listener) => {
      const stop: unknown = bridge.onNotificationClick((click: unknown) =>
        Option.map(decodeClick(click), listener),
      );
      return () => {
        if (typeof stop === "function") stop();
      };
    },
    onNotificationAction: (listener) => {
      const stop: unknown = bridge.onNotificationAction((acted: unknown) =>
        Option.map(decodeActed(acted), listener),
      );
      return () => {
        if (typeof stop === "function") stop();
      };
    },
    onAppLink: (listener) => {
      const stop: unknown = bridge.onAppLink((link: unknown) =>
        Option.map(decodeLink(link), listener),
      );
      return () => {
        if (typeof stop === "function") stop();
      };
    },
    reportLanguage: (language) => {
      bridge.reportLanguage({ language });
    },
    reportAppearance: (appearance, colors) => {
      bridge.reportAppearance({ appearance, colors });
    },
    reportWindowControls: (report) => {
      bridge.reportWindowControls(report);
    },
    systemTheme: () => ask(() => bridge.systemTheme(), decodeTheme),
    reportTray: (report) => {
      bridge.reportTray(report);
    },
    onCommand: (listener) => {
      const stop: unknown = bridge.onCommand((command: unknown) =>
        Option.map(decodeCommand(command), listener),
      );
      return () => {
        if (typeof stop === "function") stop();
      };
    },
    shortcutStatus: () => ask(() => bridge.shortcutStatus(), decodeShortcut),
    setShortcut: (accelerator) => ask(() => bridge.setShortcut(accelerator), decodeShortcutChange),
    lookingAt: () => ask(() => bridge.lookingAt(), decodeLookingAt),
    setLookingAt: (change) => ask(() => bridge.setLookingAt(change), decodeLookingAt),
    askScreenAccess: () => ask(() => bridge.askScreenAccess(), decodeLookingAt),
    checkForUpdates: () => {
      bridge.checkForUpdates();
    },
    restartToUpdate: () => {
      bridge.restartToUpdate();
    },
    cancelRestartToUpdate: () => {
      bridge.cancelRestartToUpdate();
    },
    setUpdateChannel: (channel) => ask(() => bridge.setUpdateChannel(channel), decodeStatus),
    setAutomaticUpdates: (on) => ask(() => bridge.setAutomaticUpdates(on), decodeStatus),
    reportSaving: (saving) => {
      bridge.reportSaving(saving);
    },
    reportServerCurrent: (current) => {
      bridge.reportServerCurrent(current);
    },
    takeAppUpdated: () => ask(() => bridge.takeAppUpdated(), decodeAppUpdated),
    onReport: (listener) => {
      const stop: unknown = bridge.onReport(listener);
      return () => {
        if (typeof stop === "function") stop();
      };
    },
    localAvailable: bridge.state.localAvailable,
    localServer: bridge.state.localServer,
    startWithSystem: bridge.state.startWithSystem,
    chooseThisComputer: () => ask(() => bridge.useThisComputer(), decodeUseThisComputer),
    connectToServerInstead: () => ask(() => bridge.connectToServerInstead(), decodeModeChange),
    moved: bridge.state.moved ?? null,
    moveAway: (passphrase) =>
      ask(() => bridge.exportLocal({ passphrase: Redacted.value(passphrase) }), decodeExportResult),
    runHereAgain: () => ask(() => bridge.runHereAgain(), decodeModeChange),
    deleteLocalData: () => ask(() => bridge.deleteLocalData(), decodeModeChange),
    retryLocalServer: () => {
      bridge.retryLocalServer();
    },
    retryServerUpdate: () => {
      bridge.retryServerUpdate();
    },
    onLocalServer: (listener) => {
      const stop: unknown = bridge.onLocalServer((state: unknown) =>
        Option.map(decodeLocalServer(state), listener),
      );
      return () => {
        if (typeof stop === "function") stop();
      };
    },
    localDevice: (again) => ask(() => bridge.localDevice({ again }), decodeLocalDevice),
    setStartWithSystem: (on) => ask(() => bridge.setStartWithSystem(on), decodeStartWithSystem),
    phoneAccess: bridge.state.phoneAccess,
    onPhoneAccess: (listener) => {
      const stop: unknown = bridge.onPhoneAccess((access: unknown) =>
        Option.map(decodePhoneAccess(access), listener),
      );
      return () => {
        if (typeof stop === "function") stop();
      };
    },
    catchSignIn: (language) =>
      ask(() => bridge.catchSignIn({ language }), decodeRelayStart).then((answer) =>
        answer?._tag === "listening" ? answer.port : null,
      ),
    expectSignIn: (port, state) =>
      ask(() => bridge.expectSignIn({ port, state: Redacted.value(state) }), decodeExpected).then(
        (taken) => taken === true,
      ),
    stopCatchingSignIn: (port) => {
      bridge.stopCatchingSignIn({ port });
    },
    onSignInReturn: (listener) => {
      const stop: unknown = bridge.onSignInReturn((signInReturn: unknown) =>
        Option.map(decodeSignInReturn(signInReturn), ({ url }) => listener(url)),
      );
      return () => {
        if (typeof stop === "function") stop();
      };
    },
    copySecret: (value) =>
      ask(() => bridge.copySecret({ text: Redacted.value(value) }), decodeExpected).then(
        (copied) => copied === true,
      ),
    setPhoneAccess: (on, stopWork) =>
      ask(() => bridge.setPhoneAccess({ on, stopWork }), decodePhoneAccessChange),
    localPairingLink: (unlock) => ask(() => bridge.localPairingLink({ unlock }), decodePairingLink),
    quickAccess: {
      report: (available) => {
        bridge.reportQuickAccess({ available });
      },
      onCue: (listener) => {
        const stop: unknown = bridge.onQuickAccessCue((cue: unknown) =>
          Option.map(decodeCue(cue), listener),
        );
        return () => {
          if (typeof stop === "function") stop();
        };
      },
      hide: (opening) => {
        bridge.hideQuickAccess({ opening });
      },
      openInMain: (target, pairing) => {
        bridge.openFromQuickAccess({ target, pairing });
      },
      picture: (opening) =>
        ask(() => bridge.quickAccessPicture({ opening }), decodePicture).then(
          (picture): QuickAccessPicture => picture ?? { _tag: "failed" },
        ),
    },
    recording: {
      check: () => ask(() => bridge.recordingCheck(), decodeRecordingCheck),
      askAccess: (access) => ask(() => bridge.recordingAccess({ access }), decodeRecordingCheck),
      start: (request) =>
        ask(() => bridge.startRecording(encodeStart(request)), decodeStartResult).then(
          (result): RecordingStartResult => result ?? "failed",
        ),
      openInMain: (target, pairing) => {
        bridge.openRecorder({ target, pairing });
      },
      onRecording: (listener) => {
        const stop: unknown = bridge.onRecording((delivery: unknown) =>
          Option.map(decodeDelivery(delivery), listener),
        );
        return () => {
          if (typeof stop === "function") stop();
        };
      },
      read: (id, start, end) =>
        ask(() => bridge.readRecording({ id, start, end }), decodeRecordingBytes),
      readSpeech: (id, start, end) =>
        ask(() => bridge.readRecordingSpeech({ id, start, end }), decodeRecordingBytes),
      keepTranscript: (id, transcript) =>
        ask(() => bridge.keepTranscript(encodeKeep({ id, transcript })), decodeZipSize),
      release: (id) => {
        bridge.releaseRecording({ id });
      },
    },
    recorder: {
      job: () => ask(() => bridge.recorderJob(), decodeJob),
      started: (report) => {
        bridge.recorderStarted(report);
      },
      chunk: (chunk) => {
        bridge.recorderChunk(chunk);
      },
      frame: (frame) => {
        bridge.recorderFrame(frame);
      },
      control: (action) => {
        bridge.recorderControl({ action });
      },
      failed: (reason) => {
        bridge.recorderFailed({ reason });
      },
      onCue: (listener) => {
        const stop: unknown = bridge.onRecorderCue((cue: unknown) =>
          Option.map(decodeRecorderCue(cue), listener),
        );
        return () => {
          if (typeof stop === "function") stop();
        };
      },
    },
    openAppWindow: (target) => {
      bridge.openAppWindow(encodeAppWindow(target));
    },
  }),
});
