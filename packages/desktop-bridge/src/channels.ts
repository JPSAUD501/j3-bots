// SPDX-License-Identifier: AGPL-3.0-or-later

// The bridge's names and its shape as the preload script builds it, with no
// dependency, so the sandboxed preload script carries nothing else.

/** The property of `window` the preload script sets. Absent in a browser. */
export const BRIDGE_KEY = "j3Desktop";

/** The IPC channels between the preload script and the main process. */
export const IPC_CHANNELS = {
  /** Synchronous, once, as the preload script runs: answers `DesktopState`. */
  state: "j3bots:state",
  /** `ConnectRequest`, answered with `ConnectResult`. */
  connect: "j3bots:connect",
  /** Forgets the server and loads the page again, on the server address screen. Answers `ForgetResult`. */
  forgetServer: "j3bots:forget-server",
  /** `SealRequest`, answered with `SealResult`. */
  sealToken: "j3bots:seal-token",
  /** `OpenRequest`, answered with `OpenResult`. */
  openToken: "j3bots:open-token",
  /** Answers `NetworkState`. */
  network: "j3bots:network",
  /** From the main process, as the system wakes from sleep: `NetworkState`. */
  resumed: "j3bots:resumed",
  /** Restarts the app, its storage kept. Not answered: the page goes with the app. */
  relaunch: "j3bots:relaunch",
  /** Answers `UpdateStatus`. */
  update: "j3bots:update",
  /** From the main process, each time the update's status changes: `UpdateStatus`. */
  updateChanged: "j3bots:update-changed",
  /** Checks for an update now, unless one is being checked, downloaded or ready. Not answered. */
  checkForUpdates: "j3bots:check-for-updates",
  /** Restarts into the downloaded update once no save is under way. Not answered. */
  restartToUpdate: "j3bots:restart-to-update",
  /** Calls off a restart into the update that waits for a save, and offers it again. Not answered. */
  cancelRestartToUpdate: "j3bots:cancel-restart-to-update",
  /**
   * `UpdateChannelRequest`: the releases the app follows from now on, unless a
   * version is on its way or installing. Answers the `UpdateStatus` after it.
   */
  setUpdateChannel: "j3bots:set-update-channel",
  /**
   * `AutomaticUpdatesRequest`: whether a verified version installs by itself,
   * at launch or as the app quits. Answers the `UpdateStatus` after it.
   */
  setAutomaticUpdates: "j3bots:set-automatic-updates",
  /** `SavingReport`: whether a save is under way in the page. Not answered. */
  saving: "j3bots:saving",
  /** `ServerCurrentReport`: whether the page's server runs its newest release. Not answered. */
  serverCurrent: "j3bots:server-current",
  /** Answers the `AppUpdatedReport` of the update the app restarted into, once, or null. */
  takeAppUpdated: "j3bots:take-app-updated",
  /** The main window's page listens for reports now. Not answered. */
  reportsWanted: "j3bots:reports-wanted",
  /** From the main process: a report of the app itself, a `ClientTelemetryEvent` as JSON. */
  report: "j3bots:report",
  /** `NotificationRequest`: shows a notification on the system's screen. Not answered. */
  notify: "j3bots:notify",
  /** `CloseNotificationsRequest`: closes those a pairing that ended received. Not answered. */
  closeNotifications: "j3bots:close-notifications",
  /** `TakeBackNotificationsRequest`: closes those of a conversation or room read. Not answered. */
  takeBackNotifications: "j3bots:take-back-notifications",
  /** From the main process, as the operator clicks a notification: `NotificationClick`. */
  notificationClicked: "j3bots:notification-clicked",
  /** From the main process, as the operator replies or marks read from one: `NotificationActed`. */
  notificationActed: "j3bots:notification-acted",
  /** The page listens for links now: the main process sends what waited. Not answered. */
  appLinksWanted: "j3bots:app-links-wanted",
  /** From the main process, as the operator follows a link to the app: `AppLink`. */
  appLinkOpened: "j3bots:app-link-opened",
  /** `LanguageReport`: the language the page shows, for the app's menus. Not answered. */
  language: "j3bots:language",
  /** `AppearanceReport`: the appearance the operator chose, for the window. Not answered. */
  appearance: "j3bots:appearance",
  /** `WindowControlsReport`: the row the window's own controls share, from its page. Not answered. */
  windowControls: "j3bots:window-controls",
  /** Answers `Theme`: the one the system draws its notifications and tray in. */
  systemTheme: "j3bots:system-theme",
  /** `TrayReport`: what the tray lists, each time it changes. Not answered. */
  tray: "j3bots:tray",
  /** From the main process, from its menus or its tray: `ShellCommand`. */
  command: "j3bots:command",
  /**
   * `QuickAccessReport`, from the quick access window's page only: whether it
   * has a bot to show. Not answered.
   */
  quickAccess: "j3bots:quick-access",
  /** From the main process, to the quick access window's page: `QuickAccessCue`. */
  quickAccessCue: "j3bots:quick-access-cue",
  /**
   * `QuickAccessHide`, from the quick access window's page: it has left the
   * screen, hide the window. Not answered.
   */
  quickAccessHide: "j3bots:quick-access-hide",
  /**
   * `QuickAccessOpen`, from the quick access window's page: shows the main
   * window at that conversation, and hides quick access. Not answered.
   */
  quickAccessOpenMain: "j3bots:quick-access-open-main",
  /**
   * `QuickAccessPictureRequest`, from the quick access window's page only:
   * takes a picture of the window that was in front as that showing opened.
   * Answers `QuickAccessPicture`.
   */
  quickAccessPicture: "j3bots:quick-access-picture",
  /** Answers `LookingAtSettings`. */
  lookingAt: "j3bots:looking-at",
  /** `LookingAtChange`, answered with `LookingAtSettings`. */
  setLookingAt: "j3bots:set-looking-at",
  /**
   * Asks the system for the permission that reading windows needs (macOS:
   * Screen Recording), and opens where the operator gives it. Answers
   * `LookingAtSettings`.
   */
  askScreenAccess: "j3bots:ask-screen-access",
  /** Answers `ShortcutStatus`. */
  shortcut: "j3bots:shortcut",
  /** `ShortcutRequest`, answered with `ShortcutChange`. */
  setShortcut: "j3bots:set-shortcut",
  /** The screen's own shortcut (decision 0192). Answers `ShortcutStatus`. */
  screenShortcut: "j3bots:screen-shortcut",
  /** `ShortcutRequest` for the screen's own shortcut, answered with `ShortcutChange`. */
  setScreenShortcut: "j3bots:set-screen-shortcut",
  /** Runs the bots on this computer, and loads the page again on its server. Answers `UseThisComputerResult`. */
  useThisComputer: "j3bots:use-this-computer",
  /**
   * Stops the server on this computer, its data kept, forgets it, and loads
   * the page again on the server address screen. Answers `ModeChange`.
   */
  connectToServerInstead: "j3bots:connect-to-server-instead",
  /** `LocalDeviceRequest`, answered with `LocalDeviceResult` once the server is ready, or will not be. */
  localDevice: "j3bots:local-device",
  /** Answers `LocalServerState | null`. */
  localServer: "j3bots:local-server",
  /** From the main process, each time the local server's state changes: `LocalServerState | null`. */
  localServerChanged: "j3bots:local-server-changed",
  /** Starts the local server again now, after it failed or while it waits to restart. Not answered. */
  retryLocalServer: "j3bots:retry-local-server",
  /**
   * Tries again the update of the local server that failed and was rolled
   * back (`LocalServerState.update` is `rolled-back`). Not answered.
   */
  retryServerUpdate: "j3bots:retry-server-update",
  /** `PhoneAccessRequest`, answered with `PhoneAccessChange`. */
  setPhoneAccess: "j3bots:set-phone-access",
  /** Answers `PhoneAccess`, its addresses read again from the server. */
  phoneAccess: "j3bots:phone-access",
  /** From the main process, each time phone access changes: `PhoneAccess`. */
  phoneAccessChanged: "j3bots:phone-access-changed",
  /** `LocalPairingRequest`, answered with `LocalPairingLink`. */
  localPairingLink: "j3bots:local-pairing-link",
  /** `StartWithSystemRequest`, answered with `StartWithSystemChange`. */
  setStartWithSystem: "j3bots:set-start-with-system",
  /** `SignInRelayRequest`, answered with `SignInRelayStart`. */
  catchSignIn: "j3bots:catch-sign-in",
  /** `SignInExpectation`, answered with whether a listener on that port takes it. */
  expectSignIn: "j3bots:expect-sign-in",
  /** `SignInRelayStop`: stops catching on that port, if the app still is. Not answered. */
  stopCatchingSignIn: "j3bots:stop-catching-sign-in",
  /** From the main process, as the browser comes back from a sign-in: `SignInReturn`. */
  signInReturned: "j3bots:sign-in-returned",
  /** `SecretCopy`, answered with whether it reached the clipboard. */
  copySecret: "j3bots:copy-secret",
  /**
   * `LocalExportRequest`: asks where to write the export of the bots on this
   * computer, stops their server and writes it. Answers `LocalExportResult`.
   */
  exportLocal: "j3bots:export-local",
  /** Runs the bots that moved away from this computer here again. Answers `ModeChange`. */
  runHereAgain: "j3bots:run-here-again",
  /**
   * Deletes the data of the bots that moved away from this computer, and
   * loads the page again. Answers `ModeChange`.
   */
  deleteLocalData: "j3bots:delete-local-data",
  /** Answers `RecordingCheck`. */
  recordingCheck: "j3bots:recording-check",
  /** `RecordingAccessRequest`, answered with `RecordingCheck`. */
  recordingAccess: "j3bots:recording-access",
  /** `RecordingStart`, answered with `RecordingStartResult`. */
  startRecording: "j3bots:start-recording",
  /** `RecordingOpen`: shows the main window with the sheet on that conversation. Not answered. */
  openRecorder: "j3bots:open-recorder",
  /** The main window's page listens for recordings now: the app sends those it keeps. Not answered. */
  recordingsWanted: "j3bots:recordings-wanted",
  /** From the main process, to the main window's page: `RecordingDelivery`. */
  recording: "j3bots:recording",
  /** `RecordingRead`, answered with the bytes or `null`. */
  readRecording: "j3bots:read-recording",
  /**
   * `RecordingRead` of a recording's voice as it is kept for its transcript
   * (`RecorderChunk` `speech`), answered with the bytes or `null`.
   */
  readRecordingSpeech: "j3bots:read-recording-speech",
  /** `RecordingTranscriptKeep`, answered with the zip's size or `null`. */
  keepTranscript: "j3bots:keep-transcript",
  /** `RecordingRelease`. Not answered. */
  releaseRecording: "j3bots:release-recording",
  /** From the recorder's page only: answers `RecorderJob`, or `null` when nothing is to be recorded. */
  recorderJob: "j3bots:recorder-job",
  /** `RecorderStarted`, from the recorder's page. Not answered. */
  recorderStarted: "j3bots:recorder-started",
  /** `RecorderChunk`, from the recorder's page. Not answered. */
  recorderChunk: "j3bots:recorder-chunk",
  /** `RecorderFrame`, from the recorder's page. Not answered. */
  recorderFrame: "j3bots:recorder-frame",
  /** `RecorderControl`, from the recorder's page. Not answered. */
  recorderControl: "j3bots:recorder-control",
  /** `RecorderFailure`, from the recorder's page. Not answered. */
  recorderFailed: "j3bots:recorder-failed",
  /** From the main process, to the recorder's page: `RecorderCue`. */
  recorderCue: "j3bots:recorder-cue",
  /** `ScreenHome`, from the main window's page, each time it changes. Not answered. */
  screenHome: "j3bots:screen-home",
  /**
   * `ScreenOpen`: puts a bot on the screen. Answers `ScreenTaken`, once the bot
   * began on what was asked or it is certain that it will not.
   */
  openScreen: "j3bots:open-screen",
  /** `ScreenBarSaid`, from the bar's page only. Not answered. */
  screenBarSaid: "j3bots:screen-bar-said",
  /** `ScreenLooked`, from the bar's page only. Not answered. */
  screenLooked: "j3bots:screen-looked",
  /** `ScreenSame`, from the bar's page only. Not answered. */
  screenSame: "j3bots:screen-same",
  /** From the main process, to the bar's page: `ScreenBar`. */
  screenBar: "j3bots:screen-bar",
  /** From the main process, to the bar's page: `ScreenBarCue`. */
  screenBarCue: "j3bots:screen-bar-cue",
  /** The marks' page is loaded and asks for the `ScreenMarks`. Not answered. */
  screenMarksWanted: "j3bots:screen-marks-wanted",
  screenNotes: "j3bots:screen-notes",
  /** From the main process, to the marks' page: `ScreenMarks`. */
  screenMarks: "j3bots:screen-marks",
  /**
   * `BrowserLink`, from the main window's page: the server the browser serves,
   * as the page is signed in to it, or `null`. Not answered.
   */
  browserLink: "j3bots:browser-link",
  /** Answers `DesktopBrowserState`. */
  browserState: "j3bots:browser-state",
  /** From the main process, each time the browser changes: `DesktopBrowserState`. */
  browserChanged: "j3bots:browser-changed",
  /** Answers `DesktopExtensions` (`./extensions`). */
  browserExtensions: "j3bots:browser-extensions",
  /** From the main process, each time the extensions change: `DesktopExtensions`. */
  browserExtensionsChanged: "j3bots:browser-extensions-changed",
  /** A `BrowserExtensionId`; answers its `ExtensionErrors` (`./extensions`). */
  browserExtensionErrors: "j3bots:browser-extension-errors",
  /** From the main process, to the browser's window: a press on an extension's button, asked (`ExtensionPressAsked`). */
  browserExtensionPress: "j3bots:browser-extension-press",
  /** A tab's `extensionTab`: answers `ExtensionButtons` (`./extensions`), as they show on it. */
  browserExtensionButtons: "j3bots:browser-extension-buttons",
  /** From the main process, each time an extension's button changes. */
  browserExtensionButtonsChanged: "j3bots:browser-extension-buttons-changed",
  /**
   * A tab's `extensionTab`: answers `ExtensionSitesHere` (`./extensions`), the
   * extensions' site access on its page. Asked again as the buttons change.
   */
  browserExtensionSites: "j3bots:browser-extension-sites",
  /** `ExtensionPress`, from the browser's window. Not answered. */
  browserExtensionPressed: "j3bots:browser-extension-pressed",
  /** `ExtensionPanelPlacement`: where the browser window's page draws the side panel. Not answered. */
  browserExtensionPanelPlace: "j3bots:browser-extension-panel-place",
  /** From the main process: `ExtensionPanelStill`, while the page covers the side panel. */
  browserExtensionPanelStill: "j3bots:browser-extension-panel-still",
  /** `DesktopBrowserCommand`. Not answered: the browser's state follows. */
  browserCommand: "j3bots:browser-command",
  /** `BrowserPlacement`: where the browser window's page draws the front tab. Not answered. */
  browserPlace: "j3bots:browser-place",
  /** `BrowserBubblePlacement`: where the browser window's page draws one of its bubbles over the tab. Not answered. */
  browserBubble: "j3bots:browser-bubble",
  /** A `BrowserTabRef`, answered with the text selected in that tab's page, or "". */
  browserSelection: "j3bots:browser-selection",
  /** From the main process: `BrowserStill`, while the page covers the tab. */
  browserStill: "j3bots:browser-still",
  browserTabDragOver: "j3bots:browser-tab-drag-over",
  /** From the main process: `BrowserFound`, as finding in a page goes. */
  browserFound: "j3bots:browser-found",
  /** From the main process: `BrowserScreenshotTaken`, once a screenshot is copied or saved. */
  browserScreenshot: "j3bots:browser-screenshot",
  /** `ScreenshotRequest`, answered with a `ScreenshotTaken`: the page's picture, for the editor. */
  browserScreenshotTake: "j3bots:browser-screenshot-take",
  /** `ScreenshotKeep`: the picture the editor made, to copy or save. Not answered. */
  browserScreenshotKeep: "j3bots:browser-screenshot-keep",
  /** From the main process: `BrowserContextMenu`, a page's menu or a tab's for the page to draw. */
  browserContextMenu: "j3bots:browser-context-menu",
  /** From the main process: `BrowserAutofill`, a field's ask for the saved addresses, or the one picked. */
  browserAutofill: "j3bots:browser-autofill",
  /** From the main process: `BrowserShortcutPressed`, a shortcut a tab's page left. */
  browserShortcut: "j3bots:browser-shortcut",
  /** From the main process: a `TabGroupId`, the group whose editor the page opens, as a new one. */
  browserEditGroup: "j3bots:browser-edit-group",
  /** `BrowserSuggestRequest`, answered with the address bar's `BrowserSuggestion`s. */
  browserSuggest: "j3bots:browser-suggest",
  /** `BrowserHistoryRequest`, answered with a `BrowserHistoryPage`. */
  browserHistory: "j3bots:browser-history",
  /** Answered with the system's printers, `BrowserPrinter`s, for the print preview. */
  browserPrinters: "j3bots:browser-printers",
  /** `PrintRequest`, answered with a `PrintPreviewResult` once the preview shows it. */
  browserPrintPreview: "j3bots:browser-print-preview",
  /** `PrintRequest`: prints the page as the print preview set it. Not answered. */
  browserPrint: "j3bots:browser-print",
  /** `PrintPreviewPlace`: where the browser window's page draws the print preview. Not answered. */
  browserPrintPlace: "j3bots:browser-print-place",
  /** From the main process: Escape was pressed in the print preview's pages, which closes it. */
  browserPrintEscape: "j3bots:browser-print-escape",
  /** `BrowserDownloadsRequest`, answered with a `BrowserDownloadsPage`. */
  browserDownloads: "j3bots:browser-downloads",
  /** A `BrowserTabRef`, answered with its page's `BrowserCertificate`, or `null`. */
  browserCertificate: "j3bots:browser-certificate",
  /** A `BrowserTabRef`, answered with its `BrowserTabHistory`, or `null`. */
  browserTabHistory: "j3bots:browser-tab-history",
  /** `ReaderLook`, from a browser window's page: how reader mode's articles look. Not answered. */
  browserReaderLook: "j3bots:browser-reader-look",
  /** Answered with the `ReaderLook` the app keeps. */
  browserReaderLookNow: "j3bots:browser-reader-look-now",
  /** From the main process to every browser window's page, as the look changes: `ReaderLook`. */
  browserReaderLookChanged: "j3bots:browser-reader-look-changed",
  /** `ReaderTextRequest`, answered with a `ReaderTextAnswer`: the article, to read aloud. */
  browserReaderText: "j3bots:browser-reader-text",
  /** `ReaderMark`, from a browser window's page: what of the article is being read aloud. */
  browserReaderMark: "j3bots:browser-reader-mark",
  /** `BrowserPresence`, from the main window's page: who is on the browser's tabs. Not answered. */
  browserPresence: "j3bots:browser-presence",
  /** A `BrowserTabRef`, answered with the last `BrowserStill` the app kept of it, or `null`. */
  browserPreview: "j3bots:browser-preview",
  /** `BrowserLastBot`, from the main window's page: the bot a page's menu offers to ask. Not answered. */
  browserLastBot: "j3bots:browser-last-bot",
  /** From the main process, to the main window's page: `BrowserAsk`, from a page's menu, when quick access did not take it. */
  browserAsk: "j3bots:browser-ask",
  /** From the main process, to the main window's page: the `BotId` whose `BrowserAsk` quick access took. */
  browserAsked: "j3bots:browser-asked",
  /** Answers `BrowserHome`. */
  browserHome: "j3bots:browser-home",
  /** `BrowserHome`, answered with the `BrowserHome` after it. */
  setBrowserHome: "j3bots:set-browser-home",
  /** Answers `BrowserSpelling`. */
  browserSpelling: "j3bots:browser-spelling",
  /** Answers `BrowserTasks`, to a browser window's page: the browser's processes now. */
  browserTasks: "j3bots:browser-tasks",
  /** Answers the `BrowserClipboard`: what the clipboard holds, as the address bar's menu names its paste. */
  browserClipboard: "j3bots:browser-clipboard",
  /** `BrowserSpelling`, answered with the `BrowserSpelling` after it. */
  setBrowserSpelling: "j3bots:set-browser-spelling",
  /** Answers `BrowserConnections`. */
  browserConnections: "j3bots:browser-connections",
  /** `BrowserConnections`, answered with the `BrowserConnections` after it. */
  setBrowserConnections: "j3bots:set-browser-connections",
  /** Answers `BrowserStartup`. */
  browserStartup: "j3bots:browser-startup",
  /** `BrowserStartup`, answered with the `BrowserStartup` after it. */
  setBrowserStartup: "j3bots:set-browser-startup",
  /** Answers the `ImportSource`s: the other browsers' profiles on this computer. */
  importSources: "j3bots:import-sources",
  /** An `ImportSourceId`, answered with its `ImportPreview`. */
  importPreview: "j3bots:import-preview",
  /**
   * An `ImportSourceId`, answered with its `ImportSignIns`: reads the
   * profile's sign-ins, asking the system for the browser's key where it
   * keeps one.
   */
  importSignIns: "j3bots:import-sign-ins",
  /** `ImportRequest`, answered with `ImportResult`. */
  importRun: "j3bots:import-run",
  /** Answers `DefaultBrowserState`. */
  defaultBrowser: "j3bots:default-browser",
  /**
   * Asks the system to make the app its web browser, or opens where the
   * person chooses it. Answers the `DefaultBrowserState` after it.
   */
  makeDefaultBrowser: "j3bots:make-default-browser",
  /** `OpenLinksRequest`, answered with the `DefaultBrowserState` after it. */
  setOpenLinks: "j3bots:set-open-links",
  /** Answers `ComputerLinkState`: whether bots may use this computer (decision 0148). */
  computerLink: "j3bots:computer-link",
  /** `ComputerOnRequest`, answered with the `ComputerLinkState` after it. */
  setComputerLink: "j3bots:set-computer-link",
  /**
   * `AppWindowTarget`: shows that app in a window of its own, made for it or,
   * where it already has one, brought forward. Not answered.
   */
  openAppWindow: "j3bots:open-app-window",
  /** `ChromeLinkRequest` (`./chromeLink`), answered with the `ChromeLinkState` after it. */
  chromeLink: "j3bots:chrome-link",
  /** From the main process, each time J3 Link's state changes: `ChromeLinkState`. */
  chromeLinkChanged: "j3bots:chrome-link-changed",
  /** Answers the `ProtectedMediaState` (`./protectedMedia`). */
  protectedMedia: "j3bots:protected-media",
  /** From the main process, each time protected video's state changes: `ProtectedMediaState`. */
  protectedMediaChanged: "j3bots:protected-media-changed",
} as const;

/** What the preload script puts on `window[BRIDGE_KEY]`. Its answers are decoded by the page. */
export interface DesktopBridge {
  readonly state: unknown;
  /** Connects to a server (a `ConnectRequest`). */
  readonly connect: (request: unknown) => Promise<unknown>;
  readonly forgetServer: () => Promise<unknown>;
  readonly sealToken: (token: string) => Promise<unknown>;
  readonly openToken: (sealed: string) => Promise<unknown>;
  readonly networkStatus: () => Promise<unknown>;
  /** Calls `listener` each time the system wakes from sleep; answers a function that stops it. */
  readonly onResumed: (listener: (state: unknown) => void) => () => void;
  /** Restarts the app; the page's storage is kept. */
  readonly relaunch: () => void;
  readonly updateStatus: () => Promise<unknown>;
  /** Calls `listener` each time the update's status changes; answers a function that stops it. */
  readonly onUpdate: (listener: (status: unknown) => void) => () => void;
  readonly checkForUpdates: () => void;
  readonly restartToUpdate: () => void;
  readonly cancelRestartToUpdate: () => void;
  /** Chooses the releases the app follows (an `UpdateChannelRequest`). */
  readonly setUpdateChannel: (channel: string) => Promise<unknown>;
  /** Turns installing a verified version by itself on or off (an `AutomaticUpdatesRequest`). */
  readonly setAutomaticUpdates: (on: boolean) => Promise<unknown>;
  readonly reportSaving: (saving: boolean) => void;
  /** Tells the app whether the page's server runs its newest release (a `ServerCurrentReport`). */
  readonly reportServerCurrent: (current: boolean) => void;
  /** Answers the update the app restarted into (an `AppUpdatedReport`), once, or null. */
  readonly takeAppUpdated: () => Promise<unknown>;
  /**
   * Calls `listener` with each report of the app itself (a
   * `ClientTelemetryEvent`), starting with those it holds, which it lets go;
   * answers a function that stops it.
   */
  readonly onReport: (listener: (report: unknown) => void) => () => void;
  /** Shows a notification (a `NotificationRequest`) on the system's screen. */
  readonly notify: (request: unknown) => void;
  /** Closes the notifications a pairing that ended received (a `CloseNotificationsRequest`). */
  readonly closeNotifications: (request: unknown) => void;
  /** Closes the notifications of a conversation or room that was read (a `TakeBackNotificationsRequest`). */
  readonly takeBackNotifications: (request: unknown) => void;
  /** Calls `listener` with each notification the operator clicks; answers a function that stops it. */
  readonly onNotificationClick: (listener: (click: unknown) => void) => () => void;
  /**
   * Calls `listener` with each reply or Mark as read from a notification (a
   * `NotificationActed`); answers a function that stops it.
   */
  readonly onNotificationAction: (listener: (acted: unknown) => void) => () => void;
  /**
   * Calls `listener` with each link to the app the operator follows, starting
   * with any that arrived before; answers a function that stops it.
   */
  readonly onAppLink: (listener: (link: unknown) => void) => () => void;
  /** Tells the app the language the page shows (a `LanguageReport`). */
  readonly reportLanguage: (report: unknown) => void;
  /** Tells the app the appearance the operator chose (an `AppearanceReport`). */
  readonly reportAppearance: (report: unknown) => void;
  /** Tells the app the row its window's controls share, and their color (a `WindowControlsReport`). */
  readonly reportWindowControls: (report: unknown) => void;
  /** The theme the system is in (a `Theme`), whatever the app's window is set to. */
  readonly systemTheme: () => Promise<unknown>;
  /** Tells the app what the tray lists (a `TrayReport`). */
  readonly reportTray: (report: unknown) => void;
  /** Calls `listener` with each command from the app's menus or its tray; answers a function that stops it. */
  readonly onCommand: (listener: (command: unknown) => void) => () => void;
  /** Tells the app whether quick access has a bot to show (a `QuickAccessReport`). */
  readonly reportQuickAccess: (report: unknown) => void;
  /** Calls `listener` with each cue for quick access (a `QuickAccessCue`); answers a function that stops it. */
  readonly onQuickAccessCue: (listener: (cue: unknown) => void) => () => void;
  /** Hides the quick access window, once its page has left the screen (a `QuickAccessHide`). */
  readonly hideQuickAccess: (request: unknown) => void;
  /** Shows the main window at a conversation, and hides quick access (a `QuickAccessOpen`). */
  readonly openFromQuickAccess: (request: unknown) => void;
  /** A picture of the window that was in front (a `QuickAccessPictureRequest`). */
  readonly quickAccessPicture: (request: unknown) => Promise<unknown>;
  readonly lookingAt: () => Promise<unknown>;
  /** Changes what quick access reads of the window in front (a `LookingAtChange`). */
  readonly setLookingAt: (request: unknown) => Promise<unknown>;
  readonly askScreenAccess: () => Promise<unknown>;
  readonly shortcutStatus: () => Promise<unknown>;
  readonly setShortcut: (accelerator: string) => Promise<unknown>;
  readonly screenShortcutStatus: () => Promise<unknown>;
  readonly setScreenShortcut: (accelerator: string) => Promise<unknown>;
  readonly useThisComputer: () => Promise<unknown>;
  readonly connectToServerInstead: () => Promise<unknown>;
  /** Signs this computer in to its own server (a `LocalDeviceRequest`). */
  readonly localDevice: (request: unknown) => Promise<unknown>;
  /**
   * Calls `listener` with the local server's state now, then each time it
   * changes; answers a function that stops it.
   */
  readonly onLocalServer: (listener: (state: unknown) => void) => () => void;
  readonly retryLocalServer: () => void;
  readonly retryServerUpdate: () => void;
  /** Turns phone access on or off (a `PhoneAccessRequest`). */
  readonly setPhoneAccess: (request: unknown) => Promise<unknown>;
  /**
   * Calls `listener` with phone access now, then each time it changes;
   * answers a function that stops it.
   */
  readonly onPhoneAccess: (listener: (access: unknown) => void) => () => void;
  /** A pairing code for a phone (a `LocalPairingRequest`). */
  readonly localPairingLink: (request: unknown) => Promise<unknown>;
  readonly setStartWithSystem: (on: boolean) => Promise<unknown>;
  /**
   * Listens on this computer's loopback for the browser's return from a
   * connector's sign-in (a `SignInRelayRequest`), in place of any listener before.
   */
  readonly catchSignIn: (request: unknown) => Promise<unknown>;
  /** Tells the listener the sign-in's state (a `SignInExpectation`), before the browser opens it. */
  readonly expectSignIn: (request: unknown) => Promise<unknown>;
  /** Stops the listener on a port (a `SignInRelayStop`). */
  readonly stopCatchingSignIn: (request: unknown) => void;
  /** Calls `listener` with each return from a sign-in (a `SignInReturn`); answers a function that stops it. */
  readonly onSignInReturn: (listener: (signInReturn: unknown) => void) => () => void;
  /** Puts a secret's value on the clipboard, for a while (a `SecretCopy`). */
  readonly copySecret: (request: unknown) => Promise<unknown>;
  /** Moves the bots on this computer to another server (a `LocalExportRequest`). */
  readonly exportLocal: (request: unknown) => Promise<unknown>;
  readonly runHereAgain: () => Promise<unknown>;
  readonly deleteLocalData: () => Promise<unknown>;
  readonly recordingCheck: () => Promise<unknown>;
  /** Opens where the operator gives a permission (a `RecordingAccessRequest`). */
  readonly recordingAccess: (request: unknown) => Promise<unknown>;
  /** Starts recording (a `RecordingStart`). */
  readonly startRecording: (request: unknown) => Promise<unknown>;
  /** Opens the sheet in the main window (a `RecordingOpen`). */
  readonly openRecorder: (request: unknown) => void;
  /**
   * Calls `listener` with each recording for the page (a `RecordingDelivery`),
   * starting with those the app keeps; answers a function that stops it.
   */
  readonly onRecording: (listener: (delivery: unknown) => void) => () => void;
  /** Bytes of a recording (a `RecordingRead`). */
  readonly readRecording: (request: unknown) => Promise<unknown>;
  /** Bytes of a recording's voice kept for its transcript (a `RecordingRead`). */
  readonly readRecordingSpeech: (request: unknown) => Promise<unknown>;
  /** Puts a transcript in a recording, or settles it goes without (a `RecordingTranscriptKeep`). */
  readonly keepTranscript: (request: unknown) => Promise<unknown>;
  /** Lets the app delete a recording (a `RecordingRelease`). */
  readonly releaseRecording: (request: unknown) => void;
  readonly recorderJob: () => Promise<unknown>;
  /** The recorder's encoders started (a `RecorderStarted`). */
  readonly recorderStarted: (report: unknown) => void;
  /** What an encoder wrote (a `RecorderChunk`). */
  readonly recorderChunk: (chunk: unknown) => void;
  /** A picture the app asked for (a `RecorderFrame`). */
  readonly recorderFrame: (frame: unknown) => void;
  /** What the operator pressed on the recorder (a `RecorderControl`). */
  readonly recorderControl: (control: unknown) => void;
  /** The recorder could not record (a `RecorderFailure`). */
  readonly recorderFailed: (failure: unknown) => void;
  /** Calls `listener` with each cue for the recorder (a `RecorderCue`); answers a function that stops it. */
  readonly onRecorderCue: (listener: (cue: unknown) => void) => () => void;
  /** Tells the app which bot its shortcut puts on the screen (a `ScreenHome`). */
  readonly screenHome: (home: unknown) => void;
  /** Puts a bot on the screen (a `ScreenOpen`); answers a `ScreenTaken`. */
  readonly openScreen: (request: unknown) => Promise<unknown>;
  /** What the person did on the bar (a `ScreenBarSaid`). */
  readonly screenBarSaid: (said: unknown) => void;
  /** A picture of the screen the app asked for (a `ScreenLooked`). */
  readonly screenLooked: (looked: unknown) => void;
  /** Whether the screen still looks as it did (a `ScreenSame`). */
  readonly screenSame: (same: unknown) => void;
  /** Calls `listener` with each `ScreenBar`; answers a function that stops it. */
  readonly onScreenBar: (listener: (bar: unknown) => void) => () => void;
  /** Calls `listener` with each `ScreenBarCue`; answers a function that stops it. */
  readonly onScreenBarCue: (listener: (cue: unknown) => void) => () => void;
  /** Asks for the marks, then calls `listener` with each `ScreenMarks`; answers a function that stops it. */
  readonly onScreenMarks: (listener: (marks: unknown) => void) => () => void;
  /** Where the marks' page put its notes (a `ScreenNotes`). */
  readonly screenNotes: (notes: unknown) => void;
  /** Tells the app which server its browser serves (a `BrowserLink`). */
  readonly linkBrowser: (link: unknown) => void;
  readonly browserState: () => Promise<unknown>;
  /** Calls `listener` with each `DesktopBrowserState`; answers a function that stops it. */
  readonly onBrowser: (listener: (state: unknown) => void) => () => void;
  /** A `DesktopBrowserCommand`. */
  readonly browserCommand: (command: unknown) => void;
  /** Where this window draws its front tab (a `BrowserPlacement`). */
  readonly placeBrowser: (placement: unknown) => void;
  /** Where this window draws one of its bubbles over its tab (a `BrowserBubblePlacement`). */
  readonly placeBubble: (placement: unknown) => void;
  /** The text selected in a tab's page (a `BrowserTabRef`), for the find box to start from. */
  readonly browserSelection: (tab: unknown) => Promise<unknown>;
  /** Calls `listener` with each `BrowserStill`; answers a function that stops it. */
  readonly onBrowserStill: (listener: (still: unknown) => void) => () => void;
  /** Calls `listener` with each `BrowserTabDragOver`; answers a function that stops it. */
  readonly onBrowserTabDragOver: (listener: (over: unknown) => void) => () => void;
  /** Calls `listener` with each `BrowserFound`; answers a function that stops it. */
  readonly onBrowserFound: (listener: (found: unknown) => void) => () => void;
  /** Calls `listener` with each `BrowserScreenshotTaken`; answers a function that stops it. */
  readonly onBrowserScreenshot: (listener: (taken: unknown) => void) => () => void;
  /** Takes a picture of a tab's page (a `ScreenshotRequest`), for the screenshot's editor. */
  readonly browserScreenshotTake: (request: unknown) => Promise<unknown>;
  /** Copies or saves the picture the screenshot's editor made (a `ScreenshotKeep`). */
  readonly browserScreenshotKeep: (keep: unknown) => void;
  /** Calls `listener` with each `BrowserContextMenu`; answers a function that stops it. */
  readonly onBrowserContextMenu: (listener: (menu: unknown) => void) => () => void;
  /** Calls `listener` with each `BrowserAutofill`; answers a function that stops it. */
  readonly onBrowserAutofill: (listener: (autofill: unknown) => void) => () => void;
  /** Calls `listener` with each `BrowserShortcutPressed`; answers a function that stops it. */
  readonly onBrowserShortcut: (listener: (shortcut: unknown) => void) => () => void;
  /** Calls `listener` with each group (a `TabGroupId`) to edit; answers a function that stops it. */
  readonly onBrowserEditGroup: (listener: (group: unknown) => void) => () => void;
  /** The address bar's suggestions for what is typed (a `BrowserSuggestRequest`). */
  readonly browserSuggest: (request: unknown) => Promise<unknown>;
  /** The history page's visits (a `BrowserHistoryRequest`). */
  readonly browserHistory: (request: unknown) => Promise<unknown>;
  /** The system's printers (`BrowserPrinter`s). */
  readonly browserPrinters: () => Promise<unknown>;
  /** Shows a tab's page in the print preview as it would print (a `PrintRequest`). */
  readonly browserPrintPreview: (request: unknown) => Promise<unknown>;
  /** Prints a tab's page as the print preview set it (a `PrintRequest`). */
  readonly browserPrint: (request: unknown) => void;
  /** Where this window draws the print preview (a `PrintPreviewPlace`). */
  readonly placePrintPreview: (place: unknown) => void;
  /** Calls `listener` each time Escape is pressed in the print preview's pages; answers a function that stops it. */
  readonly onBrowserPrintEscape: (listener: () => void) => () => void;
  /** The downloads page's downloads (a `BrowserDownloadsRequest`). */
  readonly browserDownloads: (request: unknown) => Promise<unknown>;
  /** The certificate a tab's page came with (a `BrowserTabRef`), for its site's info. */
  readonly browserCertificate: (tab: unknown) => Promise<unknown>;
  /** A tab's own history (a `BrowserTabRef`), for its back and forward lists. */
  readonly browserTabHistory: (tab: unknown) => Promise<unknown>;
  /** Sets how reader mode's articles look (a `ReaderLook`), which the app keeps between launches. */
  readonly browserReaderLook: (look: unknown) => void;
  /** How reader mode's articles look now (a `ReaderLook`). */
  readonly browserReaderLookNow: () => Promise<unknown>;
  /** Calls `listener` with each `ReaderLook` set, in any window; answers a function that stops it. */
  readonly onBrowserReaderLook: (listener: (look: unknown) => void) => () => void;
  /** The sentences of a tab's article, to read aloud (a `ReaderTextRequest`). */
  readonly browserReaderText: (request: unknown) => Promise<unknown>;
  /** Marks what of a tab's article is being read aloud (a `ReaderMark`). */
  readonly browserReaderMark: (mark: unknown) => void;
  /** Tells the app who is on the browser's tabs (a `BrowserPresence`), for their pages to show. */
  readonly browserPresence: (presence: unknown) => void;
  /** The last picture of a tab (a `BrowserTabRef`) the app kept, for its preview. */
  readonly browserPreview: (tab: unknown) => Promise<unknown>;
  /** Tells the app the bot a page's menu offers to ask on a tab no bot is on (a `BrowserLastBot`). */
  readonly browserLastBot: (bot: unknown) => void;
  /** Calls `listener` with each `BrowserAsk`; answers a function that stops it. */
  readonly onBrowserAsk: (listener: (ask: unknown) => void) => () => void;
  /** Calls `listener` with the `BotId` of each ask quick access took; answers a function that stops it. */
  readonly onBrowserAsked: (listener: (bot: unknown) => void) => () => void;
  /** The browser's home button and page (a `BrowserHome`). */
  readonly browserHome: () => Promise<unknown>;
  /** Sets the browser's home button and page (a `BrowserHome`). */
  readonly setBrowserHome: (home: unknown) => Promise<unknown>;
  /** The languages the browser checks spelling in (a `BrowserSpelling`). */
  readonly browserSpelling: () => Promise<unknown>;
  /** The browser's processes now, for its task manager (`BrowserTasks`). */
  readonly browserTasks: () => Promise<unknown>;
  /** What the clipboard holds, as the address bar's menu names its paste (a `BrowserClipboard`). */
  readonly browserClipboard: () => Promise<unknown>;
  /** The extensions of the shared tabs (a `DesktopExtensions`), apart from the browser's state. */
  readonly browserExtensions: () => Promise<unknown>;
  /** Calls `listener` with each `DesktopExtensions`; answers a function that stops it. */
  readonly onBrowserExtensions: (listener: (extensions: unknown) => void) => () => void;
  /** The errors an extension reported (an `ExtensionErrors`), by its id. */
  readonly browserExtensionErrors: (extension: unknown) => Promise<unknown>;
  /**
   * The extensions' toolbar buttons (an `ExtensionButtons`), as they show on
   * the tab whose `extensionTab` is `tab` (decision 0178).
   */
  readonly extensionButtons: (tab: number) => Promise<unknown>;
  /** Calls `listener` each time an extension's button changes; answers a function that stops it. */
  readonly onExtensionButtons: (listener: () => void) => () => void;
  /**
   * The extensions' site access on the page of the tab whose `extensionTab`
   * is `tab` (an `ExtensionSitesHere`, decision 0180).
   */
  readonly extensionSites: (tab: number) => Promise<unknown>;
  /**
   * Presses the button of an extension that shows no popup (an
   * `ExtensionPress`): the extension hears it, on the tab given.
   */
  readonly pressExtension: (press: unknown) => void;
  /**
   * Calls `listener` with each press on an extension's button the main
   * process asks for (an `ExtensionPressAsked`): an extension's own ask to
   * show its popup (`chrome.action.openPopup`), or the person's, from the
   * page's menu; answers a function that stops it.
   */
  readonly onExtensionPressAsked: (listener: (asked: unknown) => void) => () => void;
  /** Where this window draws its side panel's page (an `ExtensionPanelPlacement`). */
  readonly placeExtensionPanel: (placement: unknown) => void;
  /** Calls `listener` with each `ExtensionPanelStill`; answers a function that stops it. */
  readonly onExtensionPanelStill: (listener: (still: unknown) => void) => () => void;
  /** Chooses the languages the browser checks spelling in (a `BrowserSpelling`). */
  readonly setBrowserSpelling: (spelling: unknown) => Promise<unknown>;
  /** How the app connects to sites (a `BrowserConnections`). */
  readonly browserConnections: () => Promise<unknown>;
  /** Chooses how the app connects to sites (a `BrowserConnections`). */
  readonly setBrowserConnections: (connections: unknown) => Promise<unknown>;
  /** What the browser shows as the app starts (a `BrowserStartup`). */
  readonly browserStartup: () => Promise<unknown>;
  /** Chooses what the browser shows as the app starts (a `BrowserStartup`). */
  readonly setBrowserStartup: (startup: unknown) => Promise<unknown>;
  /** The other browsers' profiles on this computer. */
  readonly importSources: () => Promise<unknown>;
  /** What a profile holds (an `ImportSourceId`). */
  readonly importPreview: (source: unknown) => Promise<unknown>;
  /** A profile's sign-ins (an `ImportSourceId`), read once the system lets the app. */
  readonly importSignIns: (source: unknown) => Promise<unknown>;
  /** Brings in what the person chose (an `ImportRequest`). */
  readonly importRun: (request: unknown) => Promise<unknown>;
  readonly defaultBrowser: () => Promise<unknown>;
  readonly makeDefaultBrowser: () => Promise<unknown>;
  /** Whether links in conversations open in the app's browser (an `OpenLinksRequest`). */
  readonly setOpenLinks: (on: boolean) => Promise<unknown>;
  /** Whether bots may use this computer (a `ComputerLinkState`). */
  readonly computerLink: () => Promise<unknown>;
  /** Lets bots use this computer, or stops them (a `ComputerOnRequest`). */
  readonly setComputerLink: (on: boolean) => Promise<unknown>;
  /** Shows an app in a window of its own (an `AppWindowTarget`). */
  readonly openAppWindow: (target: unknown) => void;
  /** Asks J3 Link for Chrome (a `ChromeLinkRequest`); answers its `ChromeLinkState`. */
  readonly chromeLink: (request: unknown) => Promise<unknown>;
  /** Calls `listener` with each `ChromeLinkState`; answers a function that stops it. */
  readonly onChromeLink: (listener: (state: unknown) => void) => () => void;
  /** Whether the browser plays protected video: a `ProtectedMediaState`. */
  readonly protectedMedia: () => Promise<unknown>;
  /** Calls `listener` with each `ProtectedMediaState`; answers a function that stops it. */
  readonly onProtectedMedia: (listener: (state: unknown) => void) => () => void;
}
