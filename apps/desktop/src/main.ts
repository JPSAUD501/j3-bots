// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  ConnectRequest,
  type ConnectResult,
  DesktopState,
  type ForgetResult,
  IPC_CHANNELS,
  LocalDeviceRequest,
  LocalDeviceResult,
  LocalExportRequest,
  LocalExportResult,
  LocalPairingLink,
  LocalPairingRequest,
  LocalServerState,
  type ModeChange,
  type UseThisComputerResult,
  NetworkState,
  OpenRequest,
  type OpenResult,
  PhoneAccess,
  PhoneAccessChange,
  PhoneAccessRequest,
  SealRequest,
  type SealResult,
  SecretCopy,
  CONTROLS_ROW,
  type BrowserAppId,
} from "@j3-bots/desktop-bridge";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  nativeImage,
  net,
  powerMonitor,
  screen,
  session,
  type WebContents,
} from "electron";
import { telemetryMillis } from "@j3-bots/contracts";
import { secretClipboard } from "@j3-bots/client-runtime/presentation";
import { desktopIcon, renderAppIcon } from "@j3-bots/design-tokens/raster";
import { opensApp, opensBrowser } from "./browserSwitch.ts";
import * as Appearance from "./appearance.ts";
import * as AppFields from "./appFields.ts";
import * as AppWindows from "./appWindows.ts";
import * as AppLinks from "./appLinks.ts";
import * as DefaultBrowser from "./defaultBrowser.ts";
import * as Autostart from "./autostart.ts";
import * as BrowserLaunch from "./browserLaunch.ts";
import { type BrowserApp, serveBrowser } from "./browser/app.ts";
import { serveProtectedMediaPage, startProtectedMedia } from "./browser/protectedMedia.ts";
import * as Computer from "./computer/serve.ts";
import { hideLocalAddress, isBrowserSession, setBrowserSwitches } from "./browser/host.ts";
import { isPrintPreviewSession } from "./browser/printPreview.ts";
import { trustSystemCertificates } from "./browser/link.ts";
import { serveChromeLinkPage } from "./chromeLink/page.ts";
import { serveChromeLink } from "./chromeLink/service.ts";
import { commandSender } from "./commands.ts";
import { transparencyHere } from "./compositing.ts";
import { onWayland } from "./displayServer.ts";
import { appIsUp, failed, notes, updateBegins, updateFailed } from "./crash/guard.ts";
import { serveNotes } from "./crash/page.ts";
import { keepsPage, noteEnd, watchHelpers, watchTab } from "./crash/windows.ts";
import { electronFetch } from "./electronFetch.ts";
import { APP_ID, userDataFolder } from "./identity.ts";
import { startsHidden } from "./hiddenStart.ts";
import * as LinkHandler from "./linkHandler.ts";
import * as LocalHost from "./localServer/localHost.ts";
import { readerHere } from "./lookingAt/index.ts";
import * as PhoneAccessControl from "./localServer/phoneAccess.ts";
import { quitGate } from "./localServer/quitGate.ts";
import { thisComputer } from "./localServer/thisComputer.ts";
import * as Language from "./language.ts";
import * as Menus from "./menus.ts";
import * as Notifier from "./notifier.ts";
import {
  allowPages,
  APP_ORIGIN,
  fromApp,
  lockNavigation,
  registerScheme,
  SCHEME,
  servePages,
} from "./pages.ts";
import * as QuickAccess from "./quickAccess.ts";
import * as Recorder from "./recording/recorder.ts";
import * as ScreenHere from "./screen/here.ts";
import * as OnScreen from "./screen/serve.ts";
import { xServerHere } from "./x11.ts";
import {
  dropRestartState,
  keepRestartState,
  pageToRestore,
  RESTART_FILE,
  type RestartState,
  takeRestartState,
  updatedReport,
} from "./restartState.ts";
import { showSplash } from "./splash.ts";
import * as SignInRelay from "./signInRelay.ts";
import * as ServerChoice from "./serverChoice.ts";
import { checkServer } from "./serverCheck.ts";
import * as Settings from "./settings.ts";
import { webLinksIn } from "./webLinkArgs.ts";
import * as WebLinks from "./webLinks.ts";
import { makeTokenSeal } from "./tokenSeal.ts";
import * as Updater from "./updater.ts";
import { MIN_SIZE, openingBounds } from "./window.ts";
import * as WindowControls from "./windowControls.ts";

// The desktop app: a window on the web client's own build, served from a
// privileged custom scheme, which reaches the server the operator named at
// that server's origin (decision 0012).

/** Links to the app, taken from as early as the system hands them over. */
const links = AppLinks.start(SCHEME);
const webLinks = WebLinks.start();

registerScheme();

app.setPath("userData", userDataFolder(app.getPath("appData"), app.isPackaged));
if (process.platform === "win32") app.setAppUserModelId(APP_ID);
/** The agent of the app's own windows; the browser's tabs name themselves as Chromium does. */
const appAgent = setBrowserSwitches();

const encodeState = Schema.encodeSync(DesktopState);
const encodeNetwork = Schema.encodeSync(NetworkState);
const decodeConnectRequest = Schema.decodeUnknownOption(ConnectRequest);
const decodeSealRequest = Schema.decodeUnknownOption(SealRequest);
const decodeSecretCopy = Schema.decodeUnknownOption(SecretCopy);
const decodeOpenRequest = Schema.decodeUnknownOption(OpenRequest);
const decodeLocalDeviceRequest = Schema.decodeUnknownOption(LocalDeviceRequest);
const decodePhoneAccessRequest = Schema.decodeUnknownOption(PhoneAccessRequest);
const decodePairingRequest = Schema.decodeUnknownOption(LocalPairingRequest);
const decodeExportRequest = Schema.decodeUnknownOption(LocalExportRequest);
const encodeExportResult = Schema.encodeSync(LocalExportResult);
const encodeLocalDevice = Schema.encodeSync(LocalDeviceResult);
const encodeLocalServer = Schema.encodeSync(Schema.NullOr(LocalServerState));
const encodePhoneAccess = Schema.encodeSync(PhoneAccess);
const encodePhoneAccessChange = Schema.encodeSync(PhoneAccessChange);
const encodePairingLink = Schema.encodeSync(LocalPairingLink);

/** Whether the system has a network, as the page is told. */
const networkState = () => encodeNetwork({ online: net.isOnline() });

/** Whether a failed load was cut short by another navigation. */
const isAborted = (error: unknown): boolean =>
  error instanceof Error && Reflect.get(error, "code") === "ERR_ABORTED";

/**
 * Takes the other windows' pages away, once there are any: quick access's off
 * its window, and the apps' windows closed. They share the main window's
 * storage, and a page left on one would write to what is being cleared.
 */
let unloadOtherPages: Effect.Effect<void> = Effect.void;

/** The page that sent `event`, as the server choice acts on it. */
const pageOf = (event: IpcMainInvokeEvent): ServerChoice.Page => ({
  // The credential, drafts and unsent messages, all in IndexedDB. Preferences
  // in local storage (appearance, language) belong to the device and stay.
  clearStorage: Effect.suspend(() => unloadOtherPages).pipe(
    Effect.andThen(
      Effect.tryPromise({
        try: () => event.sender.session.clearStorageData({ storages: ["indexdb"] }),
        catch: (cause) => new ServerChoice.StorageNotCleared({ cause }),
      }),
    ),
  ),
  // Not awaited: the page that asked is the one going away. A load the page
  // cuts short by navigating first (`ERR_ABORTED`) leaves it where it went;
  // any other failure is logged.
  openHome: Effect.forkDetach(
    Effect.promise(() =>
      event.sender.loadURL(`${APP_ORIGIN}/`).then(
        () => null,
        (error: unknown) => ({ error }),
      ),
    ).pipe(
      Effect.flatMap((notLoaded) =>
        notLoaded === null || isAborted(notLoaded.error)
          ? Effect.void
          : Effect.logError("Opening the app's first page failed", notLoaded.error),
      ),
    ),
  ).pipe(Effect.asVoid),
});

/**
 * Brings the app's window forward, once there is one. Until then, a second
 * launch is remembered and the window is focused as it first shows.
 */
let bringForward: (() => void) | null = null;
let launchedWhileStarting = false;
/**
 * Opens the browser's own window, once the browser is there (J3 Browser,
 * `browserLaunch.ts`). Until then, a launch that asked for it is remembered.
 */
let openBrowserWindow: (() => void) | null = null;
let browserWhileStarting = false;
/**
 * Opens an installed app's window (decision 0175), once the browser is there.
 * Until then, the apps a launch asked for are remembered.
 */
let launchBrowserApp: ((app: BrowserAppId) => void) | null = null;
const appsWhileStarting: Array<BrowserAppId> = [];

const program = Effect.gen(function* () {
  yield* Effect.promise(() => app.whenReady());
  // A site that asks a tab for a certificate of the person's is answered there, by them
  // (`browser/app.ts`). Any other request, as a worker's or the app's own, has nowhere to ask:
  // Electron would send the first certificate that fits, so it is cancelled, as Chrome does.
  app.on("select-client-certificate", (asked, _contents, _site, _offered, send) => {
    if (asked.defaultPrevented) return;
    asked.preventDefault();
    // Sent none, Chromium would keep that for the site, and its tab would not ask. Electron has no
    // call to cancel: it lets the request go once called with a certificate it cannot read
    // (**Verified** on Linux, Electron 44.11.6).
    Reflect.apply(send, undefined, [{}]);
  });
  // Protected video in the browser (decision 0177): set up meanwhile, as the window opens.
  const protectedMedia = yield* startProtectedMedia();
  session.defaultSession.setUserAgent(appAgent);
  yield* trustSystemCertificates;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Restarted a moment ago, into an update or after an error: its windows come
  // back as they were (`restartState.ts`). Otherwise null.
  const restartFile = path.join(app.getPath("userData"), RESTART_FILE);
  const restored = yield* takeRestartState(restartFile);
  // Started by the system as the operator signed in: the app opens in the
  // tray, its window shown only when they ask for it. A restart into an
  // update keeps the window as it was.
  const hidden = restored === null ? Autostart.launchedHidden() : restored.main === "hidden";
  // Started as J3 Browser, or with a web link: the browser's window opens, and the main one stays away.
  const startedWithLinks = webLinks.waiting();
  const startedApp = opensApp(process.argv);
  const asBrowser = opensBrowser(process.argv) || startedWithLinks || startedApp !== null;
  const settings = yield* Settings.DesktopSettings;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const runPromise = Effect.runPromiseWith(context);
  const runSync = Effect.runSyncWith(context);

  const webRoot = yield* servePages(Effect.map(settings.get, ({ server }) => server));

  // The server this computer runs for its bots, in local mode.
  const computer = thisComputer();
  const localHost = yield* LocalHost.make({
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    userData: app.getPath("userData"),
    webClient: webRoot,
    platform: process.platform,
    arch: process.arch,
    env: process.env,
    homeDirectory: app.getPath("home"),
    hostname: computer.hostname,
    loginShell: computer.loginShell,
  });
  const { supervisor } = localHost;
  // Asked once, before any window: whether a window can be see-through here,
  // which the quick access window is made by.
  const wayland = onWayland();
  const transparent = yield* transparencyHere({
    platform: process.platform,
    wayland,
    env: process.env,
    homeDirectory: app.getPath("home"),
    hostname: computer.hostname,
  });
  /** The server this computer runs, as the page and the tray are told: `null` outside local mode. */
  const localServerNow = Effect.gen(function* () {
    if ((yield* settings.get).mode !== "local") return null;
    return yield* localHost.state;
  });
  const localServerChanges = localHost.changes.pipe(Stream.mapEffect(() => localServerNow));

  const choice = yield* ServerChoice.make(
    (origin) =>
      checkServer(origin).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, electronFetch),
      ),
    localHost.local,
  );

  // Phones on this computer's network reaching its server. A move of the
  // server is one step with the changes of where the bots live: it never
  // starts a server the operator just left.
  const phone = yield* PhoneAccessControl.serve({
    listening: localHost.phone,
    supervisor,
    whileLocal: choice.whileLocal,
  });

  const setPhoneAccess = Effect.fn("desktop.setPhoneAccess")(function* (
    event: IpcMainInvokeEvent,
    request: unknown,
  ) {
    const decoded = decodePhoneAccessRequest(request);
    if (!fromApp(event) || Option.isNone(decoded)) return null;
    return encodePhoneAccessChange(yield* phone.set(decoded.value));
  });

  const localPairingLink = Effect.fn("desktop.localPairingLink")(function* (
    event: IpcMainInvokeEvent,
    request: unknown,
  ) {
    const decoded = decodePairingRequest(request);
    if (!fromApp(event) || Option.isNone(decoded)) return null;
    return encodePairingLink(yield* phone.pairingLink(decoded.value.unlock));
  });

  const connect = Effect.fn("desktop.connect")(function* (
    event: IpcMainInvokeEvent,
    request: unknown,
  ): Effect.fn.Return<ConnectResult> {
    const decoded = decodeConnectRequest(request);
    // Only the server address screen connects.
    if (!fromApp(event) || Option.isNone(decoded)) return { _tag: "refused", reason: "invalid" };
    const { address, pairing } = decoded.value;
    const result = yield* choice.connect(address, pageOf(event));
    if (result._tag === "connected" && pairing !== undefined) links.carry(pairing);
    return result;
  });

  const tokens = makeTokenSeal();
  /** The main window's page, once the window is made: what only it is given is told apart by it. */
  let mainContents: WebContents | null = null;

  // The main process copies a secret's value, not the page: it alone can read
  // the clipboard back, to take the value off only if it is still there.
  const secretCopies = secretClipboard({
    write: (text) => clipboard.writeText(text).then(() => true),
    read: () => clipboard.readText(),
    clear: () => Promise.resolve(clipboard.clear()),
  });

  const sealToken = Effect.fn("desktop.sealToken")(function* (
    event: IpcMainInvokeEvent,
    request: unknown,
  ): Effect.fn.Return<SealResult> {
    const decoded = decodeSealRequest(request);
    if (!fromApp(event) || Option.isNone(decoded)) return { _tag: "failed" };
    return yield* tokens.seal(decoded.value.token);
  });

  const openToken = Effect.fn("desktop.openToken")(function* (
    event: IpcMainInvokeEvent,
    request: unknown,
  ): Effect.fn.Return<OpenResult> {
    const decoded = decodeOpenRequest(request);
    // Not opened, which is not the same as opened to something not the app's:
    // only that reads as not paired, and deletes what is kept for the pairing.
    if (!fromApp(event) || Option.isNone(decoded)) return { _tag: "unavailable" };
    return yield* tokens.open(decoded.value.sealed);
  });

  const forgetServer = Effect.fn("desktop.forgetServer")(function* (
    event: IpcMainInvokeEvent,
  ): Effect.fn.Return<ForgetResult> {
    if (!fromApp(event)) return "failed";
    return yield* choice.forget(pageOf(event));
  });

  const useThisComputer = Effect.fn("desktop.useThisComputer")(function* (
    event: IpcMainInvokeEvent,
  ): Effect.fn.Return<UseThisComputerResult> {
    if (!fromApp(event)) return "failed";
    return yield* choice.useThisComputer(pageOf(event));
  });

  const connectToServerInstead = Effect.fn("desktop.connectToServerInstead")(function* (
    event: IpcMainInvokeEvent,
  ): Effect.fn.Return<ModeChange> {
    if (!fromApp(event)) return "failed";
    return yield* choice.connectToServerInstead(pageOf(event));
  });

  /**
   * Moves the bots on this computer to another server: asks where to write
   * the export, then has the server choice write it. A name already taken is
   * refused before their server stops: the export never writes over a file.
   * The name offered carries the minute, so a second move the same day is
   * not offered the first one's file to replace.
   */
  const exportLocal = Effect.fn("desktop.exportLocal")(function* (
    event: IpcMainInvokeEvent,
    request: unknown,
  ): Effect.fn.Return<LocalExportResult> {
    const decoded = decodeExportRequest(request);
    if (!fromApp(event) || Option.isNone(decoded)) return { _tag: "failed" };
    const owner = BrowserWindow.fromWebContents(event.sender);
    // The operator's own clock, to the minute.
    const now = DateTime.toParts(DateTime.setZone(yield* DateTime.now, DateTime.zoneMakeLocal()));
    const two = (n: number) => String(n).padStart(2, "0");
    const stamp = `${now.year}-${two(now.month)}-${two(now.day)}-${two(now.hour)}${two(now.minute)}`;
    const options = {
      defaultPath: path.join(app.getPath("documents"), `j3-bots-export-${stamp}.tar.gz`),
      filters: [{ name: "J3 Bots export", extensions: ["gz"] }],
      properties: ["createDirectory" as const],
    };
    const chosen = yield* Effect.promise(() =>
      owner === null ? dialog.showSaveDialog(options) : dialog.showSaveDialog(owner, options),
    );
    if (chosen.canceled || chosen.filePath === undefined || chosen.filePath === "") {
      return { _tag: "cancelled" };
    }
    const file = chosen.filePath;
    if (yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))) {
      return { _tag: "refused", reason: "taken" };
    }
    return yield* choice.moveAway(pageOf(event), file, Redacted.make(decoded.value.passphrase));
  });

  const runHereAgain = Effect.fn("desktop.runHereAgain")(function* (
    event: IpcMainInvokeEvent,
  ): Effect.fn.Return<ModeChange> {
    if (!fromApp(event)) return "failed";
    return yield* choice.runHereAgain(pageOf(event));
  });

  const deleteLocalData = Effect.fn("desktop.deleteLocalData")(function* (
    event: IpcMainInvokeEvent,
  ): Effect.fn.Return<ModeChange> {
    if (!fromApp(event)) return "failed";
    return yield* choice.deleteLocalData(pageOf(event));
  });

  // Only the app's own top frame is given a device token.
  const localDevice = Effect.fn("desktop.localDevice")(function* (
    event: IpcMainInvokeEvent,
    request: unknown,
  ) {
    const decoded = decodeLocalDeviceRequest(request);
    if (!fromApp(event) || Option.isNone(decoded)) return encodeLocalDevice({ _tag: "failed" });
    return encodeLocalDevice(yield* localHost.signIn(decoded.value));
  });

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      ipcMain.on(IPC_CHANNELS.state, (event) => {
        if (!fromApp(event)) {
          event.returnValue = null;
          return;
        }
        const { server, mode, startWithSystem, moved } = runSync(settings.get);
        event.returnValue = encodeState({
          server,
          // Pairing is the main window's: a pairing carried to it is not
          // spent on another window's page, as quick access's.
          pairing:
            mainContents !== null && event.sender === mainContents
              ? links.takeCarried(server)
              : null,
          mode,
          localAvailable: localHost.available,
          localServer: runSync(localServerNow),
          phoneAccess: runSync(phone.current),
          startWithSystem,
          ...(moved === null ? {} : { moved }),
        });
      });
      ipcMain.handle(IPC_CHANNELS.connect, (event, request: unknown) =>
        runPromise(connect(event, request)),
      );
      ipcMain.handle(IPC_CHANNELS.forgetServer, (event) => runPromise(forgetServer(event)));
      ipcMain.handle(IPC_CHANNELS.sealToken, (event, request: unknown) =>
        runPromise(sealToken(event, request)),
      );
      ipcMain.handle(IPC_CHANNELS.openToken, (event, request: unknown) =>
        runPromise(openToken(event, request)),
      );
      ipcMain.handle(IPC_CHANNELS.network, (event) => (fromApp(event) ? networkState() : null));
      ipcMain.handle(IPC_CHANNELS.useThisComputer, (event) => runPromise(useThisComputer(event)));
      ipcMain.handle(IPC_CHANNELS.connectToServerInstead, (event) =>
        runPromise(connectToServerInstead(event)),
      );
      ipcMain.handle(IPC_CHANNELS.localDevice, (event, request: unknown) =>
        runPromise(localDevice(event, request)),
      );
      ipcMain.handle(IPC_CHANNELS.localServer, (event) =>
        fromApp(event) ? encodeLocalServer(runSync(localServerNow)) : null,
      );
      ipcMain.on(IPC_CHANNELS.retryLocalServer, (event) => {
        if (fromApp(event)) {
          void runPromise(
            choice.whileLocal(Effect.andThen(phone.tryNetworkAgain, supervisor.retry)),
          );
        }
      });
      ipcMain.on(IPC_CHANNELS.retryServerUpdate, (event) => {
        if (fromApp(event)) void runPromise(choice.whileLocal(localHost.retryUpdate));
      });
      ipcMain.handle(IPC_CHANNELS.setPhoneAccess, (event, request: unknown) =>
        runPromise(setPhoneAccess(event, request)),
      );
      ipcMain.handle(IPC_CHANNELS.phoneAccess, (event) =>
        fromApp(event) ? runPromise(phone.refresh.pipe(Effect.map(encodePhoneAccess))) : null,
      );
      ipcMain.handle(IPC_CHANNELS.localPairingLink, (event, request: unknown) =>
        runPromise(localPairingLink(event, request)),
      );
      ipcMain.handle(IPC_CHANNELS.copySecret, (event, request: unknown) => {
        const decoded = decodeSecretCopy(request);
        if (!fromApp(event) || Option.isNone(decoded)) return false;
        return secretCopies.copy(decoded.value.text);
      });
      ipcMain.handle(IPC_CHANNELS.exportLocal, (event, request: unknown) =>
        runPromise(exportLocal(event, request).pipe(Effect.map(encodeExportResult))),
      );
      ipcMain.handle(IPC_CHANNELS.runHereAgain, (event) => runPromise(runHereAgain(event)));
      ipcMain.handle(IPC_CHANNELS.deleteLocalData, (event) => runPromise(deleteLocalData(event)));
    }),
    () =>
      Effect.sync(() => {
        ipcMain.removeAllListeners(IPC_CHANNELS.state);
        ipcMain.removeHandler(IPC_CHANNELS.connect);
        ipcMain.removeHandler(IPC_CHANNELS.forgetServer);
        ipcMain.removeHandler(IPC_CHANNELS.sealToken);
        ipcMain.removeHandler(IPC_CHANNELS.openToken);
        ipcMain.removeHandler(IPC_CHANNELS.network);
        ipcMain.removeHandler(IPC_CHANNELS.useThisComputer);
        ipcMain.removeHandler(IPC_CHANNELS.connectToServerInstead);
        ipcMain.removeHandler(IPC_CHANNELS.localDevice);
        ipcMain.removeHandler(IPC_CHANNELS.localServer);
        ipcMain.removeAllListeners(IPC_CHANNELS.retryLocalServer);
        ipcMain.removeAllListeners(IPC_CHANNELS.retryServerUpdate);
        ipcMain.removeHandler(IPC_CHANNELS.setPhoneAccess);
        ipcMain.removeHandler(IPC_CHANNELS.phoneAccess);
        ipcMain.removeHandler(IPC_CHANNELS.localPairingLink);
        ipcMain.removeHandler(IPC_CHANNELS.copySecret);
        ipcMain.removeHandler(IPC_CHANNELS.exportLocal);
        ipcMain.removeHandler(IPC_CHANNELS.runHereAgain);
        ipcMain.removeHandler(IPC_CHANNELS.deleteLocalData);
      }),
  );

  // The screens go only to the recorder's control, while it records, and to
  // the bar of a bot on the screen.
  let capturesScreens: (contents: WebContents) => boolean = () => false;
  allowPages(session.defaultSession, (contents) => capturesScreens(contents));
  // The browser's tabs keep their own rules (`browser/tab.ts`): they show the
  // web, not the app. So does the print preview (`browser/printPreview.ts`),
  // whose PDF viewer draws the pages in frames of its own.
  app.on("web-contents-created", (_event, contents) => {
    if (isBrowserSession(contents.session)) {
      hideLocalAddress(contents);
      watchTab(notes, contents);
    } else if (!isPrintPreviewSession(contents.session)) lockNavigation(contents);
  });

  const placeKept = (yield* settings.get).window;
  const placed = openingBounds(
    placeKept,
    screen.getAllDisplays().map((display) => display.workArea),
  );
  // Before the window: its controls and background take the appearance kept
  // from the last launch, so nothing shows in the other theme before the page paints.
  const appearance = yield* Appearance.start();
  // Linux shows a window with the icon it is given. Windows takes the
  // executable's, the icon file with each size it draws; macOS the bundle's.
  const windowIcon =
    process.platform === "linux"
      ? nativeImage.createFromBuffer(Buffer.from(renderAppIcon(desktopIcon(256))))
      : null;
  const window = WindowControls.windowWithControls(CONTROLS_ROW.main, {
    ...placed.bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: "J3 Bots",
    backgroundColor: appearance.windowBackground(),
    ...(windowIcon === null ? {} : { icon: windowIcon }),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(app.getAppPath(), "dist", "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  mainContents = window.webContents;
  // Maximizing shows a window: one that opens out of sight does so as it first shows, and
  // stays maximized in the settings until then.
  let maximizesOnShow = placed.maximized && (hidden || asBrowser);
  if (maximizesOnShow) {
    window.once("show", () => {
      maximizesOnShow = false;
      window.maximize();
    });
  } else if (placed.maximized) window.maximize();
  yield* Appearance.serve({ window, appearance, fromApp });
  yield* WindowControls.serve({ fromApp });
  // A restart the page asks for, as once a keyring is unlocked (Chromium
  // keeps the encryption it set up for the process, so only a new one sees
  // the unlocked keyring), is the updater's: it may be into an update.
  const language = yield* Language.serve(fromApp);
  yield* AppFields.serve({ appOrigin: APP_ORIGIN, language });
  // Filled in once each is there: the other windows a restart opens again, and
  // what it would cut short: a recording, a bot on the screen, and the
  // browser's pages with work not saved.
  let otherWindows = (): Pick<RestartState, "browser" | "appWindows"> => ({
    browser: false,
    appWindows: [],
  });
  let recording = () => false;
  let inUse = () => false;
  let pages: Pick<BrowserApp, "mayQuit" | "stays" | "holdsWork"> = {
    mayQuit: Effect.succeed(true),
    stays: Effect.void,
    holdsWork: Effect.succeed(false),
  };
  /** Calls `go` unless the person stays on a page with work not saved. For a quit they ask: the system's is not held. */
  const ifMayQuit = (go: () => void, stays?: () => void) => {
    void runPromise(pages.mayQuit).then((may) => {
      if (may) go();
      else stays?.();
    });
  };
  /**
   * The windows as they are, for the app to come back with once it starts
   * again. A recording, which starts from the main window, hides it only until
   * it ends.
   */
  const windowsNow = (asked: boolean, update: RestartState["update"]): RestartState => ({
    installStartedAt: runSync(Clock.currentTimeMillis),
    main: window.isMinimized()
      ? "minimized"
      : window.isVisible() || recording()
        ? "shown"
        : "hidden",
    asked,
    page: pageToRestore(window.webContents.getURL(), APP_ORIGIN),
    ...otherWindows(),
    update,
  });
  /** The page is ready, and the window shows, or stays out of sight as the app was started. */
  let opened = false;
  const mainPage = keepsPage(window, {
    i18n: language.i18n,
    leave: {
      label: ({ t }) => t("desktop.menu.quit"),
      go: () =>
        ifMayQuit(
          () => app.quit(),
          () => mainPage.bringBack(),
        ),
    },
    awaited: () => !opened && (launchedWhileStarting || !(hidden || asBrowser)),
    onEnd: (reason, ranFor) => {
      // Its page is the one that would tell it: the next one does.
      notes.tell(null);
      noteEnd(notes, "main-window", reason, ranFor);
    },
  });
  watchHelpers(notes);
  yield* serveNotes({ notes, window, fromApp });
  // "Updating J3 Bots…" while it shows, and the windows it took the place of.
  let closeSplash: (() => void) | null = null;
  let hiddenForInstall: ReadonlyArray<BrowserWindow> = [];
  yield* Updater.serve(window, fromApp, {
    beforeInstall: Effect.fn("desktop.beforeInstall")(
      function* ({ update, asked }) {
        updateBegins();
        yield* keepRestartState(restartFile, windowsNow(asked, update));
        // Shown where the operator may be looking, or asked for it.
        const inSight = BrowserWindow.getAllWindows().filter(
          (each) => !each.isDestroyed() && each.isVisible() && !each.isMinimized(),
        );
        const shows = asked || inSight.length > 0;
        if (shows) {
          const { t } = language.i18n();
          closeSplash = showSplash(
            { title: t("update.splash"), hint: t("update.splash.hint") },
            windowIcon,
          );
          hiddenForInstall = inSight;
          for (const each of inSight) each.hide();
        }
        // A move under way ends first: its export holds the data, and once it
        // is kept the server does not start again.
        yield* choice.settled.pipe(Effect.andThen(supervisor.stop));
        return shows;
      },
      Effect.provideService(FileSystem.FileSystem, fs),
    ),
    installFailed: Effect.gen(function* () {
      closeSplash?.();
      closeSplash = null;
      for (const each of hiddenForInstall) if (!each.isDestroyed()) each.show();
      hiddenForInstall = [];
      yield* pages.stays;
      yield* dropRestartState(restartFile);
      yield* choice.whileLocal(supervisor.start);
      updateFailed();
    }).pipe(Effect.provideService(FileSystem.FileSystem, fs)),
    // The bots of the server this computer runs, when it answers; one that
    // cannot say may have work running. Asked only right before a restart:
    // a server with none holds new work back for a moment. The browser's pages
    // come first, as asking them may take a moment itself.
    workRunning: Effect.gen(function* () {
      if (yield* pages.holdsWork) return true;
      if ((yield* supervisor.state).state !== "ready") return false;
      const server = yield* supervisor.ready.pipe(Effect.option);
      if (Option.isNone(server)) return false;
      return yield* server.value.admin.runningWork.pipe(
        Effect.map((bots) => bots > 0),
        Effect.catch((error) =>
          Effect.logWarning("Asking the server for its running work failed", error).pipe(
            Effect.as(true),
          ),
        ),
      );
    }),
    busy: () => inUse(),
    mayRestart: Effect.suspend(() => pages.mayQuit),
    stays: Effect.suspend(() => pages.stays),
  });
  // The update the app restarted into, for its page to tell the server once.
  let updateToTell = restored;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      ipcMain.handle(IPC_CHANNELS.takeAppUpdated, (event) => {
        if (!fromApp(event) || event.sender !== window.webContents || updateToTell === null) {
          return null;
        }
        const report = updatedReport(
          updateToTell,
          app.getVersion(),
          runSync(Clock.currentTimeMillis),
        );
        updateToTell = null;
        return report;
      }),
    ),
    () => Effect.sync(() => ipcMain.removeHandler(IPC_CHANNELS.takeAppUpdated)),
  );
  yield* Autostart.serve(fromApp);
  const preload = path.join(app.getAppPath(), "dist", "preload.cjs");
  // The bots run on this computer, or may use it from their server: the app outlives its windows.
  const staysInTray = () => {
    const now = runSync(settings.get);
    return (now.mode === "local" && now.moved === null) || Settings.computerLinkOn(now);
  };
  /** Whether a bot is on the screen, once that is served: it may have hidden the window. */
  let botOnScreen = () => false;
  const closesWithBrowser = () =>
    !window.isDestroyed() && !window.isVisible() && !staysInTray() && !botOnScreen();
  /** Quick access takes what is asked about a page, once that is served. */
  let askOverPage: QuickAccess.QuickAccess["ask"] = () => false;
  const browserApp = yield* serveBrowser({
    main: window,
    appOrigin: APP_ORIGIN,
    preload,
    drawing: path.join(app.getAppPath(), "dist", "presence.js"),
    reader: path.join(app.getAppPath(), "dist", "reader.js"),
    fromApp,
    server: Effect.map(settings.get, ({ server }) => server),
    servers: Stream.map(settings.changes, ({ server }) => server),
    fill: appearance,
    language,
    appIcon: path.join(webRoot, "icon-192.png"),
    protectedMedia,
    closesWithBrowser,
    takeAsk: (asked, over) => askOverPage(asked, over),
  });
  pages = browserApp;
  yield* serveProtectedMediaPage({ protectedMedia, main: window, fromApp });
  // J3 Link for Chrome (decision 0141): the person's own browsers, linked from Settings → Browser.
  const chromeLink = yield* serveChromeLink({
    main: window,
    language,
    serverLink: browserApp.serverLink,
    bundled: path.join(app.getAppPath(), "..", "chrome-link", "dist"),
    history: browserApp.history,
  });
  yield* serveChromeLinkPage({ chromeLink, main: window, fromApp });
  // Bots on the person's server use this computer while they let them, the window closed or not.
  yield* Computer.serve({ fromApp, serverLink: browserApp.serverLink });

  // Quit, from the tray, the menu or the system, waits for the server this
  // computer runs to stop, and for a move under way to end, its export kept
  // or undone; nothing is left running behind the app.
  let quitting = false;
  const holdQuit = quitGate({
    serverRuns: () => runSync(supervisor.state).state !== "stopped" || runSync(choice.moving),
    stopServer: () => runPromise(choice.settled.pipe(Effect.andThen(supervisor.stop))),
    quit: () => app.quit(),
  });
  const beforeQuit = (event: { readonly preventDefault: () => void }) => {
    quitting = true;
    holdQuit(event);
  };
  app.on("before-quit", beforeQuit);
  // Linux and macOS say when the system shuts down: the app quits, which the
  // gate holds while the server stops. (Electron's types give this event no
  // argument, so the app cannot ask the system to wait; the system's own
  // SIGTERM and the server's stdin lifeline end the server if it is cut short.)
  powerMonitor.on("shutdown", () => app.quit());

  const saveBounds = () => {
    const bounds = window.getNormalBounds();
    const state = { ...bounds, maximized: maximizesOnShow || window.isMaximized() };
    return runPromise(
      settings
        .update((current) => ({ ...current, window: state }))
        .pipe(
          Effect.catch((error) => Effect.logWarning("Saving the window's place failed", error)),
        ),
    );
  };

  // The window's place is saved as it closes, before it goes. While the bots
  // run on this computer, or may use it from their server, closing the window
  // only hides it: the app stays in the tray, and the bots keep working, until
  // the operator quits. While the browser's own window is open it only hides
  // too, as the browser needs its page; the app closes with the browser's
  // window once neither shows.
  let saved = false;
  window.on("close", (event) => {
    if (saved) return;
    event.preventDefault();
    if (!quitting && (staysInTray() || browserApp.windowOpen())) {
      void saveBounds();
      window.hide();
      return;
    }
    const close = () => {
      void saveBounds().finally(() => {
        saved = true;
        if (!window.isDestroyed()) window.close();
      });
    };
    // The app closes with it, and the browser's tabs with the app.
    if (quitting) close();
    else ifMayQuit(close);
  });
  /** The browser's window closed while a bot was on the screen, which may have hidden this one. */
  let closedMeanwhile = false;
  const browserClosed = () => {
    closedMeanwhile = botOnScreen();
    if (!quitting && closesWithBrowser() && !browserApp.windowOpen()) window.close();
  };
  browserApp.onWindowClosed(browserClosed);

  const forward = () => {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };
  bringForward = forward;
  yield* Notifier.listen({
    window,
    fromApp,
    bringForward: forward,
    appIcon: path.join(webRoot, "icon-192.png"),
  });
  yield* links.serve({ window, fromApp, bringForward: forward });
  yield* DefaultBrowser.serve(fromApp);
  webLinks.serve(browserApp.openFromSystem);
  yield* BrowserLaunch.serve(browserApp.openWindow, browserApp);
  openBrowserWindow = browserApp.openWindow;
  launchBrowserApp = browserApp.launchApp;
  // A web link opens the browser's window by itself, and an app's shortcut opens the app's alone.
  if ((asBrowser && !startedWithLinks && startedApp === null) || browserWhileStarting) {
    browserApp.openWindow();
  }
  if (startedApp !== null) browserApp.launchApp(startedApp);
  for (const asked of appsWhileStarting.splice(0)) browserApp.launchApp(asked);
  yield* SignInRelay.serve({ window, fromApp, bringForward: forward });
  yield* LinkHandler.register(SCHEME).pipe(Effect.forkScoped);
  const sendCommand = commandSender(window);
  const reader = yield* readerHere({
    platform: process.platform,
    wayland,
    env: process.env,
    homeDirectory: app.getPath("home"),
    hostname: computer.hostname,
    locale: app.getLocale(),
    ownProcess: process.pid,
  });
  const quickAccess = yield* QuickAccess.serve({
    appearance,
    main: window,
    appOrigin: APP_ORIGIN,
    preload,
    fromApp,
    transparent,
    wayland,
    showMain: () => {
      forward();
      sendCommand({ _tag: "focus" });
    },
    openInMain: (target, pairing) => {
      forward();
      sendCommand({ _tag: "open", target, pairing });
    },
    reader,
    onEnd: (reason, ranFor) => noteEnd(notes, "quick-access", reason, ranFor),
  });
  askOverPage = quickAccess.ask;
  const appWindows = yield* AppWindows.serve({
    appOrigin: APP_ORIGIN,
    preload,
    fromApp,
    fill: appearance,
    icon: windowIcon,
    i18n: language.i18n,
  });
  const recorder = yield* Recorder.serve({
    main: window,
    appOrigin: APP_ORIGIN,
    preload,
    fromApp,
    transparent,
    wayland,
    reader,
    bringMain: forward,
    sendCommand,
    folder: path.join(app.getPath("userData"), "recordings"),
  });
  // A bot on this computer's screen (decision 0192).
  const botScreen = yield* ScreenHere.serve({
    main: window,
    preload,
    transparent,
    wayland,
    solidBackground: appearance.cardBackground,
    server:
      process.platform === "linux" && !wayland
        ? yield* xServerHere({
            env: process.env,
            homeDirectory: app.getPath("home"),
            hostname: computer.hostname,
          })
        : null,
  });
  const onScreen = yield* OnScreen.serve({
    fromApp,
    serverLink: browserApp.serverLink,
    here: botScreen.here,
    ownsWindow: botScreen.owns,
    staysInSight: recorder.owns,
    browserWindows: browserApp.windows,
    comesAndGoes: quickAccess.owns,
    putAway: quickAccess.putAway,
    showMain: forward,
    left: () => {
      if (closedMeanwhile) browserClosed();
    },
  });
  botOnScreen = onScreen.open;
  unloadOtherPages = Effect.all(
    [
      quickAccess.unload,
      appWindows.closeAll,
      onScreen.close.pipe(Effect.andThen(botScreen.unprepare)),
    ],
    { discard: true },
  );
  capturesScreens = (contents) =>
    recorder.capturesScreens(contents) || botScreen.capturesScreens(contents);
  recording = recorder.recording;
  inUse = () => recording() || onScreen.open();
  otherWindows = () => ({
    browser: browserApp.windowOpen(),
    appWindows: appWindows.openTargets(),
  });
  // A restart opens again what was open beside the main window.
  if (restored !== null) {
    if (restored.browser && !asBrowser) browserApp.openWindow();
    for (const target of restored.appWindows) appWindows.open(target);
  }
  yield* Menus.serve({
    window,
    appearance,
    language,
    fromApp,
    bringForward: forward,
    toggleQuickAccess: quickAccess.toggle,
    quickAccessTakes: quickAccess.take,
    summonToScreen: onScreen.summon,
    openBrowserWindow: browserApp.openWindow,
    quit: () => ifMayQuit(() => app.quit()),
    localServer: localServerChanges,
    phoneAccess: phone.changes,
  });
  // The page follows the server this computer runs.
  yield* localServerChanges.pipe(
    Stream.runForEach((state) =>
      Effect.sync(() => {
        if (!window.isDestroyed()) {
          window.webContents.send(IPC_CHANNELS.localServerChanged, encodeLocalServer(state));
        }
      }),
    ),
    Effect.forkScoped,
  );
  // The page follows phone access.
  yield* phone.changes.pipe(
    Stream.runForEach((access) =>
      Effect.sync(() => {
        if (!window.isDestroyed()) {
          window.webContents.send(IPC_CHANNELS.phoneAccessChanged, encodePhoneAccess(access));
        }
      }),
    ),
    Effect.forkScoped,
  );
  // After sleep the network may have changed under the page: it is told, so
  // the client tries again at once rather than when its backoff ends.
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const resumed = () => {
        if (!window.isDestroyed()) window.webContents.send(IPC_CHANNELS.resumed, networkState());
        // The server was frozen with the system, not stopped: it should
        // answer at once, and is started again if it does not. The network
        // it is reached at may be another now.
        void runPromise(Effect.andThen(supervisor.ping, phone.refresh));
      };
      powerMonitor.on("resume", resumed);
      return resumed;
    }),
    (resumed) => Effect.sync(() => powerMonitor.off("resume", resumed)),
  );

  window.once("ready-to-show", () => {
    // From here its windows are as the person has them. An error before this
    // starts the app plainly: kept, a window not shown yet would stay hidden.
    opened = true;
    appIsUp({
      i18n: language.i18n,
      state: () => windowsNow(window.isFocused(), null),
      moving: () => (runSync(choice.moving) ? runPromise(choice.settled) : null),
    });
    // Back from a restart: as it was, and in front only when the operator
    // asked for it or was in it.
    if (restored !== null && restored.main !== "hidden" && !asBrowser && !launchedWhileStarting) {
      if (restored.asked) window.show();
      else window.showInactive();
      if (restored.main === "minimized") window.minimize();
      return;
    }
    if ((hidden || asBrowser) && !launchedWhileStarting) return;
    window.show();
    const began = process.getCreationTime();
    if (began !== null) {
      notes.add({
        event: "client.timed",
        properties: {
          measure: "start-app",
          ms: telemetryMillis(runSync(Clock.currentTimeMillis) - began),
          cold: placeKept === null,
        },
      });
    }
    if (launchedWhileStarting) window.focus();
  });
  app.on("window-all-closed", () => app.quit());
  // The browser keeps a window no one sees: the main window closing is the app closing.
  window.on("closed", () => app.quit());
  // macOS: a click on the dock's icon brings back a window that was hidden.
  app.on("activate", forward);

  // The server this computer runs starts at once, before the page loads,
  // unless the bots moved away from this computer. An update the app finds
  // meanwhile downloads beside it and waits for the operator's restart.
  const { mode, moved } = yield* settings.get;
  if (mode === "local" && moved === null && localHost.available) yield* supervisor.start;

  // A load that fails (the page navigating away first, or a build that will
  // not load) leaves the window open on what it shows: the app keeps running.
  const notLoaded = yield* Effect.promise(() =>
    window.loadURL(`${APP_ORIGIN}${restored?.page ?? "/"}`).then(
      () => null,
      (error: unknown) => ({ error }),
    ),
  );
  if (notLoaded !== null) yield* Effect.logError("Loading the app's page failed", notLoaded.error);
  return yield* Effect.never;
});

// One app per profile: a second launch brings the first one's window forward,
// or, while the app is still starting, as soon as it has one, and hands over
// the link it was started with, if any.
if (app.requestSingleInstanceLock()) {
  app.on("second-instance", (_event, argv) => {
    links.receive(argv);
    webLinks.receive(argv);
    // The system starting the app again as the operator signs in shows nothing,
    // and a web link shows the browser's window, in front of this one.
    if (startsHidden(argv) || webLinksIn(argv).length > 0) return;
    // An installed app's shortcut opens a window of the app, and leaves the main one where it is.
    const asked = opensApp(argv);
    if (asked !== null) {
      if (launchBrowserApp === null) appsWhileStarting.push(asked);
      else launchBrowserApp(asked);
      return;
    }
    // J3 Browser opens the browser's window, or brings it forward, and leaves the main one where it is.
    if (opensBrowser(argv)) {
      if (openBrowserWindow === null) browserWhileStarting = true;
      else openBrowserWindow();
      return;
    }
    if (bringForward === null) launchedWhileStarting = true;
    else bringForward();
  });
  NodeRuntime.runMain(
    program.pipe(
      Effect.scoped,
      Effect.provide(
        Settings.layer(`${app.getPath("userData")}/desktop.json`).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
      // A signal to end interrupts it, which is no failure.
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) =>
          Effect.sync(() => failed(Cause.squash(cause))).pipe(Effect.andThen(Effect.never)),
      ),
    ),
  );
} else {
  app.quit();
}
