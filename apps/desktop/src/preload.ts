// SPDX-License-Identifier: AGPL-3.0-or-later
import { BRIDGE_KEY, type DesktopBridge, IPC_CHANNELS } from "@j3-bots/desktop-bridge/channels";
import { contextBridge, ipcRenderer } from "electron";

// The page's one way to the main process. It passes values through as they
// are: the main process decodes what the page asks, and the page decodes what
// comes back (`HostedBridge`). It runs sandboxed, with no Node.js.

/** Calls `listener` with each message on `channel`; answers a function that stops it. */
const listen = (channel: string, listener: (value: unknown) => void) => {
  const forward = (_event: unknown, value: unknown) => listener(value);
  ipcRenderer.on(channel, forward);
  return () => {
    ipcRenderer.removeListener(channel, forward);
  };
};

const bridge: DesktopBridge = {
  // Read once, before any script of the page runs, so the page knows its server as it starts.
  state: ipcRenderer.sendSync(IPC_CHANNELS.state),
  connect: (request) => ipcRenderer.invoke(IPC_CHANNELS.connect, request),
  forgetServer: () => ipcRenderer.invoke(IPC_CHANNELS.forgetServer),
  sealToken: (token) => ipcRenderer.invoke(IPC_CHANNELS.sealToken, { token }),
  openToken: (sealed) => ipcRenderer.invoke(IPC_CHANNELS.openToken, { sealed }),
  networkStatus: () => ipcRenderer.invoke(IPC_CHANNELS.network),
  onResumed: (listener) => {
    const forward = (_event: unknown, state: unknown) => listener(state);
    ipcRenderer.on(IPC_CHANNELS.resumed, forward);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.resumed, forward);
    };
  },
  relaunch: () => ipcRenderer.send(IPC_CHANNELS.relaunch),
  updateStatus: () => ipcRenderer.invoke(IPC_CHANNELS.update),
  onUpdate: (listener) => {
    const forward = (_event: unknown, status: unknown) => listener(status);
    ipcRenderer.on(IPC_CHANNELS.updateChanged, forward);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.updateChanged, forward);
    };
  },
  checkForUpdates: () => ipcRenderer.send(IPC_CHANNELS.checkForUpdates),
  restartToUpdate: () => ipcRenderer.send(IPC_CHANNELS.restartToUpdate),
  cancelRestartToUpdate: () => ipcRenderer.send(IPC_CHANNELS.cancelRestartToUpdate),
  setUpdateChannel: (channel) => ipcRenderer.invoke(IPC_CHANNELS.setUpdateChannel, { channel }),
  setAutomaticUpdates: (on) => ipcRenderer.invoke(IPC_CHANNELS.setAutomaticUpdates, { on }),
  reportSaving: (saving) => ipcRenderer.send(IPC_CHANNELS.saving, { saving }),
  reportServerCurrent: (current) => ipcRenderer.send(IPC_CHANNELS.serverCurrent, { current }),
  takeAppUpdated: () => ipcRenderer.invoke(IPC_CHANNELS.takeAppUpdated),
  onReport: (listener) => {
    const forward = (_event: unknown, report: unknown) => listener(report);
    ipcRenderer.on(IPC_CHANNELS.report, forward);
    // Listening now: the main process sends the reports it holds.
    ipcRenderer.send(IPC_CHANNELS.reportsWanted);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.report, forward);
    };
  },
  notify: (request) => ipcRenderer.send(IPC_CHANNELS.notify, request),
  closeNotifications: (request) => ipcRenderer.send(IPC_CHANNELS.closeNotifications, request),
  takeBackNotifications: (request) => ipcRenderer.send(IPC_CHANNELS.takeBackNotifications, request),
  onNotificationClick: (listener) => {
    const forward = (_event: unknown, click: unknown) => listener(click);
    ipcRenderer.on(IPC_CHANNELS.notificationClicked, forward);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.notificationClicked, forward);
    };
  },
  onNotificationAction: (listener) => {
    const forward = (_event: unknown, acted: unknown) => listener(acted);
    ipcRenderer.on(IPC_CHANNELS.notificationActed, forward);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.notificationActed, forward);
    };
  },
  onAppLink: (listener) => {
    const forward = (_event: unknown, link: unknown) => listener(link);
    ipcRenderer.on(IPC_CHANNELS.appLinkOpened, forward);
    // Listening now: the main process sends the link that waited, if one did.
    ipcRenderer.send(IPC_CHANNELS.appLinksWanted);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.appLinkOpened, forward);
    };
  },
  reportLanguage: (report) => ipcRenderer.send(IPC_CHANNELS.language, report),
  reportAppearance: (report) => ipcRenderer.send(IPC_CHANNELS.appearance, report),
  reportWindowControls: (report) => ipcRenderer.send(IPC_CHANNELS.windowControls, report),
  systemTheme: () => ipcRenderer.invoke(IPC_CHANNELS.systemTheme),
  reportTray: (report) => ipcRenderer.send(IPC_CHANNELS.tray, report),
  onCommand: (listener) => {
    const forward = (_event: unknown, command: unknown) => listener(command);
    ipcRenderer.on(IPC_CHANNELS.command, forward);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.command, forward);
    };
  },
  reportQuickAccess: (report) => ipcRenderer.send(IPC_CHANNELS.quickAccess, report),
  onQuickAccessCue: (listener) => {
    const forward = (_event: unknown, cue: unknown) => listener(cue);
    ipcRenderer.on(IPC_CHANNELS.quickAccessCue, forward);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.quickAccessCue, forward);
    };
  },
  hideQuickAccess: (request) => ipcRenderer.send(IPC_CHANNELS.quickAccessHide, request),
  openFromQuickAccess: (request) => ipcRenderer.send(IPC_CHANNELS.quickAccessOpenMain, request),
  quickAccessPicture: (request) => ipcRenderer.invoke(IPC_CHANNELS.quickAccessPicture, request),
  lookingAt: () => ipcRenderer.invoke(IPC_CHANNELS.lookingAt),
  setLookingAt: (request) => ipcRenderer.invoke(IPC_CHANNELS.setLookingAt, request),
  askScreenAccess: () => ipcRenderer.invoke(IPC_CHANNELS.askScreenAccess),
  shortcutStatus: () => ipcRenderer.invoke(IPC_CHANNELS.shortcut),
  setShortcut: (accelerator) => ipcRenderer.invoke(IPC_CHANNELS.setShortcut, { accelerator }),
  screenShortcutStatus: () => ipcRenderer.invoke(IPC_CHANNELS.screenShortcut),
  setScreenShortcut: (accelerator) =>
    ipcRenderer.invoke(IPC_CHANNELS.setScreenShortcut, { accelerator }),
  useThisComputer: () => ipcRenderer.invoke(IPC_CHANNELS.useThisComputer),
  connectToServerInstead: () => ipcRenderer.invoke(IPC_CHANNELS.connectToServerInstead),
  localDevice: (request) => ipcRenderer.invoke(IPC_CHANNELS.localDevice, request),
  onLocalServer: (listener) => {
    const forward = (_event: unknown, state: unknown) => listener(state);
    ipcRenderer.on(IPC_CHANNELS.localServerChanged, forward);
    // Then the state now, so a change between the two is never missed: the
    // listener may hear one state twice, never a stale one last.
    void ipcRenderer.invoke(IPC_CHANNELS.localServer).then(listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.localServerChanged, forward);
    };
  },
  retryLocalServer: () => ipcRenderer.send(IPC_CHANNELS.retryLocalServer),
  retryServerUpdate: () => ipcRenderer.send(IPC_CHANNELS.retryServerUpdate),
  setPhoneAccess: (request) => ipcRenderer.invoke(IPC_CHANNELS.setPhoneAccess, request),
  onPhoneAccess: (listener) => {
    const forward = (_event: unknown, access: unknown) => listener(access);
    ipcRenderer.on(IPC_CHANNELS.phoneAccessChanged, forward);
    // Then phone access now, its addresses read again, as `onLocalServer` does.
    void ipcRenderer.invoke(IPC_CHANNELS.phoneAccess).then(listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.phoneAccessChanged, forward);
    };
  },
  localPairingLink: (request) => ipcRenderer.invoke(IPC_CHANNELS.localPairingLink, request),
  setStartWithSystem: (on) => ipcRenderer.invoke(IPC_CHANNELS.setStartWithSystem, { on }),
  catchSignIn: (request) => ipcRenderer.invoke(IPC_CHANNELS.catchSignIn, request),
  expectSignIn: (request) => ipcRenderer.invoke(IPC_CHANNELS.expectSignIn, request),
  stopCatchingSignIn: (request) => ipcRenderer.send(IPC_CHANNELS.stopCatchingSignIn, request),
  onSignInReturn: (listener) => {
    const forward = (_event: unknown, signInReturn: unknown) => listener(signInReturn);
    ipcRenderer.on(IPC_CHANNELS.signInReturned, forward);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.signInReturned, forward);
    };
  },
  copySecret: (request) => ipcRenderer.invoke(IPC_CHANNELS.copySecret, request),
  exportLocal: (request) => ipcRenderer.invoke(IPC_CHANNELS.exportLocal, request),
  runHereAgain: () => ipcRenderer.invoke(IPC_CHANNELS.runHereAgain),
  deleteLocalData: () => ipcRenderer.invoke(IPC_CHANNELS.deleteLocalData),
  recordingCheck: () => ipcRenderer.invoke(IPC_CHANNELS.recordingCheck),
  recordingAccess: (request) => ipcRenderer.invoke(IPC_CHANNELS.recordingAccess, request),
  startRecording: (request) => ipcRenderer.invoke(IPC_CHANNELS.startRecording, request),
  openRecorder: (request) => ipcRenderer.send(IPC_CHANNELS.openRecorder, request),
  onRecording: (listener) => {
    const forward = (_event: unknown, delivery: unknown) => listener(delivery);
    ipcRenderer.on(IPC_CHANNELS.recording, forward);
    // Listening now: the main process sends the recordings it keeps.
    ipcRenderer.send(IPC_CHANNELS.recordingsWanted);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.recording, forward);
    };
  },
  readRecording: (request) => ipcRenderer.invoke(IPC_CHANNELS.readRecording, request),
  readRecordingSpeech: (request) => ipcRenderer.invoke(IPC_CHANNELS.readRecordingSpeech, request),
  keepTranscript: (request) => ipcRenderer.invoke(IPC_CHANNELS.keepTranscript, request),
  releaseRecording: (request) => ipcRenderer.send(IPC_CHANNELS.releaseRecording, request),
  recorderJob: () => ipcRenderer.invoke(IPC_CHANNELS.recorderJob),
  recorderStarted: (report) => ipcRenderer.send(IPC_CHANNELS.recorderStarted, report),
  recorderChunk: (chunk) => ipcRenderer.send(IPC_CHANNELS.recorderChunk, chunk),
  recorderFrame: (frame) => ipcRenderer.send(IPC_CHANNELS.recorderFrame, frame),
  recorderControl: (control) => ipcRenderer.send(IPC_CHANNELS.recorderControl, control),
  recorderFailed: (failure) => ipcRenderer.send(IPC_CHANNELS.recorderFailed, failure),
  onRecorderCue: (listener) => {
    const forward = (_event: unknown, cue: unknown) => listener(cue);
    ipcRenderer.on(IPC_CHANNELS.recorderCue, forward);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.recorderCue, forward);
    };
  },
  screenHome: (home) => ipcRenderer.send(IPC_CHANNELS.screenHome, home),
  openScreen: (request) => ipcRenderer.invoke(IPC_CHANNELS.openScreen, request),
  screenBarSaid: (said) => ipcRenderer.send(IPC_CHANNELS.screenBarSaid, said),
  screenLooked: (looked) => ipcRenderer.send(IPC_CHANNELS.screenLooked, looked),
  screenSame: (same) => ipcRenderer.send(IPC_CHANNELS.screenSame, same),
  onScreenBar: (listener) => listen(IPC_CHANNELS.screenBar, listener),
  onScreenBarCue: (listener) => listen(IPC_CHANNELS.screenBarCue, listener),
  onScreenMarks: (listener) => {
    const stop = listen(IPC_CHANNELS.screenMarks, listener);
    // Listening now: the main process sends the marks as they are.
    ipcRenderer.send(IPC_CHANNELS.screenMarksWanted);
    return stop;
  },
  screenNotes: (notes) => ipcRenderer.send(IPC_CHANNELS.screenNotes, notes),
  linkBrowser: (link) => ipcRenderer.send(IPC_CHANNELS.browserLink, link),
  browserState: () => ipcRenderer.invoke(IPC_CHANNELS.browserState),
  onBrowser: (listener) => listen(IPC_CHANNELS.browserChanged, listener),
  browserCommand: (command) => ipcRenderer.send(IPC_CHANNELS.browserCommand, command),
  placeBrowser: (placement) => ipcRenderer.send(IPC_CHANNELS.browserPlace, placement),
  placeBubble: (placement) => ipcRenderer.send(IPC_CHANNELS.browserBubble, placement),
  browserSelection: (tab) => ipcRenderer.invoke(IPC_CHANNELS.browserSelection, tab),
  onBrowserStill: (listener) => listen(IPC_CHANNELS.browserStill, listener),
  onBrowserTabDragOver: (listener) => listen(IPC_CHANNELS.browserTabDragOver, listener),
  onBrowserFound: (listener) => listen(IPC_CHANNELS.browserFound, listener),
  onBrowserScreenshot: (listener) => listen(IPC_CHANNELS.browserScreenshot, listener),
  browserScreenshotTake: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.browserScreenshotTake, request),
  browserScreenshotKeep: (keep) => ipcRenderer.send(IPC_CHANNELS.browserScreenshotKeep, keep),
  onBrowserContextMenu: (listener) => listen(IPC_CHANNELS.browserContextMenu, listener),
  onBrowserAutofill: (listener) => listen(IPC_CHANNELS.browserAutofill, listener),
  onBrowserShortcut: (listener) => listen(IPC_CHANNELS.browserShortcut, listener),
  onBrowserEditGroup: (listener) => listen(IPC_CHANNELS.browserEditGroup, listener),
  browserSuggest: (request) => ipcRenderer.invoke(IPC_CHANNELS.browserSuggest, request),
  browserHistory: (request) => ipcRenderer.invoke(IPC_CHANNELS.browserHistory, request),
  browserPrinters: () => ipcRenderer.invoke(IPC_CHANNELS.browserPrinters),
  browserPrintPreview: (request) => ipcRenderer.invoke(IPC_CHANNELS.browserPrintPreview, request),
  browserPrint: (request) => ipcRenderer.send(IPC_CHANNELS.browserPrint, request),
  placePrintPreview: (place) => ipcRenderer.send(IPC_CHANNELS.browserPrintPlace, place),
  onBrowserPrintEscape: (listener) => listen(IPC_CHANNELS.browserPrintEscape, () => listener()),
  browserDownloads: (request) => ipcRenderer.invoke(IPC_CHANNELS.browserDownloads, request),
  browserCertificate: (tab) => ipcRenderer.invoke(IPC_CHANNELS.browserCertificate, tab),
  browserTabHistory: (tab) => ipcRenderer.invoke(IPC_CHANNELS.browserTabHistory, tab),
  browserReaderLook: (look) => ipcRenderer.send(IPC_CHANNELS.browserReaderLook, look),
  browserReaderLookNow: () => ipcRenderer.invoke(IPC_CHANNELS.browserReaderLookNow),
  onBrowserReaderLook: (listener) => listen(IPC_CHANNELS.browserReaderLookChanged, listener),
  browserReaderText: (request) => ipcRenderer.invoke(IPC_CHANNELS.browserReaderText, request),
  browserReaderMark: (mark) => ipcRenderer.send(IPC_CHANNELS.browserReaderMark, mark),
  browserPresence: (presence) => ipcRenderer.send(IPC_CHANNELS.browserPresence, presence),
  browserPreview: (tab) => ipcRenderer.invoke(IPC_CHANNELS.browserPreview, tab),
  browserLastBot: (bot) => ipcRenderer.send(IPC_CHANNELS.browserLastBot, bot),
  onBrowserAsk: (listener) => listen(IPC_CHANNELS.browserAsk, listener),
  onBrowserAsked: (listener) => listen(IPC_CHANNELS.browserAsked, listener),
  browserSpelling: () => ipcRenderer.invoke(IPC_CHANNELS.browserSpelling),
  browserTasks: () => ipcRenderer.invoke(IPC_CHANNELS.browserTasks),
  browserClipboard: () => ipcRenderer.invoke(IPC_CHANNELS.browserClipboard),
  browserHome: () => ipcRenderer.invoke(IPC_CHANNELS.browserHome),
  setBrowserHome: (home) => ipcRenderer.invoke(IPC_CHANNELS.setBrowserHome, home),
  browserExtensions: () => ipcRenderer.invoke(IPC_CHANNELS.browserExtensions),
  onBrowserExtensions: (listener) => listen(IPC_CHANNELS.browserExtensionsChanged, listener),
  browserExtensionErrors: (extension) =>
    ipcRenderer.invoke(IPC_CHANNELS.browserExtensionErrors, extension),
  extensionButtons: (tab) => ipcRenderer.invoke(IPC_CHANNELS.browserExtensionButtons, tab),
  onExtensionButtons: (listener) =>
    listen(IPC_CHANNELS.browserExtensionButtonsChanged, () => listener()),
  extensionSites: (tab) => ipcRenderer.invoke(IPC_CHANNELS.browserExtensionSites, tab),
  pressExtension: (press) => ipcRenderer.send(IPC_CHANNELS.browserExtensionPressed, press),
  onExtensionPressAsked: (listener) => listen(IPC_CHANNELS.browserExtensionPress, listener),
  placeExtensionPanel: (placement) =>
    ipcRenderer.send(IPC_CHANNELS.browserExtensionPanelPlace, placement),
  onExtensionPanelStill: (listener) => listen(IPC_CHANNELS.browserExtensionPanelStill, listener),
  setBrowserSpelling: (spelling) => ipcRenderer.invoke(IPC_CHANNELS.setBrowserSpelling, spelling),
  browserConnections: () => ipcRenderer.invoke(IPC_CHANNELS.browserConnections),
  setBrowserConnections: (connections) =>
    ipcRenderer.invoke(IPC_CHANNELS.setBrowserConnections, connections),
  browserStartup: () => ipcRenderer.invoke(IPC_CHANNELS.browserStartup),
  setBrowserStartup: (startup) => ipcRenderer.invoke(IPC_CHANNELS.setBrowserStartup, startup),
  importSources: () => ipcRenderer.invoke(IPC_CHANNELS.importSources),
  importPreview: (source) => ipcRenderer.invoke(IPC_CHANNELS.importPreview, source),
  importSignIns: (source) => ipcRenderer.invoke(IPC_CHANNELS.importSignIns, source),
  importRun: (request) => ipcRenderer.invoke(IPC_CHANNELS.importRun, request),
  defaultBrowser: () => ipcRenderer.invoke(IPC_CHANNELS.defaultBrowser),
  makeDefaultBrowser: () => ipcRenderer.invoke(IPC_CHANNELS.makeDefaultBrowser),
  setOpenLinks: (on) => ipcRenderer.invoke(IPC_CHANNELS.setOpenLinks, { on }),
  computerLink: () => ipcRenderer.invoke(IPC_CHANNELS.computerLink),
  setComputerLink: (on) => ipcRenderer.invoke(IPC_CHANNELS.setComputerLink, { on }),
  openAppWindow: (target) => ipcRenderer.send(IPC_CHANNELS.openAppWindow, target),
  chromeLink: (request) => ipcRenderer.invoke(IPC_CHANNELS.chromeLink, request),
  onChromeLink: (listener) => listen(IPC_CHANNELS.chromeLinkChanged, listener),
  protectedMedia: () => ipcRenderer.invoke(IPC_CHANNELS.protectedMedia),
  onProtectedMedia: (listener) => listen(IPC_CHANNELS.protectedMediaChanged, listener),
};

contextBridge.exposeInMainWorld(BRIDGE_KEY, bridge);
