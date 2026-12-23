// SPDX-License-Identifier: AGPL-3.0-or-later
import { DeviceId, Language, UpdateChannel } from "@j3-bots/contracts";
import {
  Accelerator,
  Appearance,
  BrowserConnections,
  CustomSearchEngine,
  DEFAULT_SEARCH_ENGINE,
  BrowserCaret,
  BrowserHome,
  BrowserStartup,
  DesktopMode,
  DevToolsDock,
  DevToolsSize,
  MovedAway,
  SearchEngineId,
  ServerOrigin,
  ThemeWindowColors,
} from "@j3-bots/desktop-bridge";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { parseServerAddress } from "./serverAddress.ts";

/** The window's place on screen when it last closed. */
export const WindowState = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
  width: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  height: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  maximized: Schema.Boolean,
});
export type WindowState = typeof WindowState.Type;

/** Where an app's own window last closed, by the key of the app it shows (`appWindowKey`). */
const AppWindowPlace = Schema.Struct({
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  place: WindowState,
});
export type AppWindowPlace = typeof AppWindowPlace.Type;

/**
 * Where quick access was last put on a display, by the display's id: how far
 * its right and bottom edges stand from that display's work area's
 * (`quickAccessPlace.ts`).
 */
const QuickAccessPlace = Schema.Struct({
  display: Schema.String,
  right: Schema.Int,
  bottom: Schema.Int,
});

/**
 * The device this computer was last signed in as on the server it runs: its
 * id, which the next sign-in replaces (revokes), never its token, which only
 * the page keeps; and whether it is `current`, the device of the operator's
 * present choice of this computer. Only a device that is not current is
 * replaced without the operator asking (`LocalDeviceRequest`).
 */
const LocalDevice = Schema.Struct({ id: DeviceId, current: Schema.Boolean });

/**
 * Whether bots may use this computer, over its own link to the server the app
 * is connected to (decision 0148): on unless the person turned it off
 * (`off`), on any server; and the server still owed the `bye` said as bots
 * stop using it from there (`byeTo`), when it could not be reached then, so
 * it forgets the computer once it can.
 */
const ComputerLinkSettings = Schema.Struct({
  off: Schema.Boolean,
  byeTo: Schema.NullOr(ServerOrigin),
});
type ComputerLinkSettings = typeof ComputerLinkSettings.Type;

/**
 * The computer link as 0.21 kept it: the server bots could use the computer
 * from, none until the person turned it on, and the folders its file tools
 * worked in, which only the person added.
 */
const ComputerLinkOf021 = Schema.Struct({
  on: Schema.NullOr(ServerOrigin),
  folders: Schema.Array(Schema.String),
  byeTo: Schema.NullOr(ServerOrigin),
});

/**
 * What the app keeps between launches, besides what the page keeps in its own
 * storage: where the bots live (`mode`, `null` until the operator chose), the
 * server the page runs on (the one the operator named, or the one on this
 * computer), the device this computer was signed in as on its own server,
 * the main window's place and the browser's own window's (`browserWindow`),
 * and those of the apps' own windows, the latest closed last (`appWindows`),
 * the global shortcut the operator chose (`null` for the default), the
 * appearance the page last reported and its theme's window
 * colors (`windowColors`, null for the stock ones), which the windows take
 * before the page paints, whether the app starts with the system, off
 * until the operator turns it on, whether phones on the network may reach
 * the server on this computer (`phoneAccess`), off until the operator turns
 * it on, the releases the app updates to (`updateChannel`), stable ones
 * until the operator chooses nightly builds too, and whether a verified
 * version installs by itself (`automaticUpdates`), at launch or as the app
 * quits, on until the operator turns it off, and the export the bots on this
 * computer moved away with (`moved`), while their data is still here and
 * their server stays stopped, and where quick access was last put on each
 * display it was dragged on, the latest last (`quickAccess`), and what
 * quick access reads of the window in front as it opens: its title, on
 * until the operator turns it off (`windowTitle`), and a picture of it for
 * every message, off until the operator turns it on (`windowPicture`), and
 * whether macOS has asked the operator for Screen Recording on the app's
 * behalf (`screenAsked`), which it does only once, the languages the
 * browser checks spelling in (`browserSpelling`), `null` while they follow
 * the language the app shows, none when the person turned it off, what
 * the browser shows as the app starts (`browserStartup`), the windows it
 * had until the person chooses otherwise, where the browser's developer
 * tools open and the size they are docked at (`browserDevTools`), beside
 * the page on the right at first, as Chrome's, and whether links in
 * conversations open in the app's own browser (`openLinks`), off until the
 * operator turns it on, whether bots may use this computer
 * (`computerLink`), the folder the browser's downloads go to
 * (`downloadFolder`), `null` for the system's downloads folder, whether
 * each download asks where to save it first (`askWhereToSave`), off until
 * the person turns it on, the browser's home button and page
 * (`browserHome`), the button off and home a new tab until the person
 * changes them, caret browsing (`browserCaret`), off, and asking before it
 * turns on until the person says not to, how the app looks sites' names up
 * (`browserConnections`): over an encrypted connection when the computer's
 * DNS service offers one, until the operator chooses otherwise (decision
 * 0161), and the engine the browser's address bar searches with
 * (`browserSearchEngine`), Google until the person picks another, with the
 * engines they added (`browserSearchEngines`), whether what is typed there
 * goes to that engine for the searches it suggests (`browserSearchSuggest`),
 * on until the person turns it off, and whether it shows the whole address
 * while no one types (`browserFullUrls`), off until the person turns it on,
 * the global shortcut that puts a bot on the screen (`screenShortcut`, `null`
 * for the default), whether the person agreed to a bot seeing and using it
 * (`screenAgreed`), and what GNOME gave for the leave to do so, so that it
 * asks the person only once (`screenGrant`). None is a secret: that last one
 * opens nothing for any other app.
 */
export const Settings = Schema.Struct({
  mode: Schema.NullOr(DesktopMode),
  server: Schema.NullOr(ServerOrigin),
  localDevice: Schema.NullOr(LocalDevice),
  window: Schema.NullOr(WindowState),
  browserWindow: Schema.NullOr(WindowState),
  appWindows: Schema.Array(AppWindowPlace),
  shortcut: Schema.NullOr(Accelerator),
  appearance: Appearance,
  windowColors: Schema.NullOr(ThemeWindowColors),
  startWithSystem: Schema.Boolean,
  phoneAccess: Schema.Boolean,
  updateChannel: UpdateChannel,
  automaticUpdates: Schema.Boolean,
  moved: Schema.NullOr(MovedAway),
  quickAccess: Schema.Array(QuickAccessPlace),
  windowTitle: Schema.Boolean,
  windowPicture: Schema.Boolean,
  screenAsked: Schema.Boolean,
  browserSpelling: Schema.NullOr(Schema.Array(Language)),
  browserDevTools: Schema.Struct({ dock: DevToolsDock, size: DevToolsSize }),
  browserStartup: BrowserStartup,
  openLinks: Schema.Boolean,
  computerLink: ComputerLinkSettings,
  browserConnections: BrowserConnections,
  browserSearchEngine: SearchEngineId,
  browserSearchEngines: Schema.Array(CustomSearchEngine),
  browserSearchSuggest: Schema.Boolean,
  browserFullUrls: Schema.Boolean,
  downloadFolder: Schema.NullOr(Schema.String.check(Schema.isMaxLength(4096))),
  askWhereToSave: Schema.Boolean,
  browserHome: BrowserHome,
  browserCaret: BrowserCaret,
  screenShortcut: Schema.NullOr(Accelerator),
  screenAgreed: Schema.Boolean,
  screenGrant: Schema.NullOr(Schema.String.check(Schema.isMaxLength(1024))),
});
export type Settings = typeof Settings.Type;

const EMPTY: Settings = {
  mode: null,
  server: null,
  localDevice: null,
  window: null,
  browserWindow: null,
  appWindows: [],
  shortcut: null,
  appearance: "system",
  windowColors: null,
  startWithSystem: false,
  phoneAccess: false,
  updateChannel: "stable",
  automaticUpdates: true,
  moved: null,
  quickAccess: [],
  windowTitle: true,
  windowPicture: false,
  screenAsked: false,
  browserSpelling: null,
  browserDevTools: { dock: "right", size: { width: 480, height: 320 } },
  browserStartup: { _tag: "continue" },
  openLinks: false,
  computerLink: { off: false, byeTo: null },
  browserConnections: { secureDns: { _tag: "automatic" } },
  browserSearchEngine: DEFAULT_SEARCH_ENGINE,
  browserSearchEngines: [],
  browserSearchSuggest: true,
  browserFullUrls: false,
  downloadFolder: null,
  askWhereToSave: false,
  browserHome: { button: false, page: null },
  browserCaret: { on: false, ask: true },
  screenShortcut: null,
  screenAgreed: false,
  screenGrant: null,
};

const decodeStored = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeMode = Schema.decodeUnknownOption(DesktopMode);
const decodeServer = Schema.decodeUnknownOption(ServerOrigin);
const decodeLocalDevice = Schema.decodeUnknownOption(LocalDevice);
const decodeWindow = Schema.decodeUnknownOption(WindowState);
const decodeAppWindows = Schema.decodeUnknownOption(Schema.Array(AppWindowPlace));
const decodeShortcut = Schema.decodeUnknownOption(Accelerator);
const decodeAppearance = Schema.decodeUnknownOption(Appearance);
const decodeWindowColors = Schema.decodeUnknownOption(ThemeWindowColors);
const decodeFlag = Schema.decodeUnknownOption(Schema.Boolean);
const decodeChannel = Schema.decodeUnknownOption(UpdateChannel);
const decodeMoved = Schema.decodeUnknownOption(MovedAway);
const decodeQuickAccess = Schema.decodeUnknownOption(Schema.Array(QuickAccessPlace));
const decodeSpelling = Schema.decodeUnknownOption(Schema.Array(Language));
const decodeDevTools = Schema.decodeUnknownOption(Settings.fields.browserDevTools);
const decodeFolder = Schema.decodeUnknownOption(Settings.fields.downloadFolder);
const decodeHome = Schema.decodeUnknownOption(BrowserHome);
const decodeCaret = Schema.decodeUnknownOption(BrowserCaret);
const decodeStartup = Schema.decodeUnknownOption(BrowserStartup);
const decodeComputerLinkNow = Schema.decodeUnknownOption(ComputerLinkSettings);
const decodeComputerLinkOf021 = Schema.decodeUnknownOption(ComputerLinkOf021);
const decodeConnections = Schema.decodeUnknownOption(BrowserConnections);
const decodeSearchEngine = Schema.decodeUnknownOption(SearchEngineId);
const decodeGrant = Schema.decodeUnknownOption(Settings.fields.screenGrant);
const decodeSearchEngines = Schema.decodeUnknownOption(Schema.Array(CustomSearchEngine));

/**
 * The computer link as kept now, or as 0.21 kept it: on, as it is now by
 * default, unless it was off there with folders added, which only someone
 * who had it on did, before turning it off or leaving that server.
 */
const decodeComputerLink = (stored: unknown): Option.Option<ComputerLinkSettings> =>
  Option.orElse(decodeComputerLinkNow(stored), () =>
    Option.map(decodeComputerLinkOf021(stored), ({ on, folders, byeTo }) => ({
      off: on === null && folders.length > 0,
      byeTo,
    })),
  );
const encodeFile = Schema.encodeEffect(Schema.fromJsonString(Settings));

/**
 * Whether bots may use this computer now: the app is connected to a server,
 * not running the bots itself, on this computer, where they already work as
 * the person, and the person did not turn it off.
 */
export const computerLinkOn = (settings: Settings): boolean =>
  settings.mode === "remote" && settings.server !== null && !settings.computerLink.off;

/**
 * `after`, owing the `bye` to the server bots used this computer from in
 * `before`, once they no longer may from there: the person turned it off, or
 * the app left that server, for another or for the bots on this computer. So
 * it forgets the computer rather than keep it out of reach. Unchanged
 * otherwise.
 */
export const leftComputerLink = (before: Settings, after: Settings): Settings => {
  if (!computerLinkOn(before) || before.server === null) return after;
  if (computerLinkOn(after) && after.server === before.server) return after;
  return { ...after, computerLink: { ...after.computerLink, byeTo: before.server } };
};

/**
 * The settings `text` holds, each entry read on its own: an entry that cannot
 * be read is dropped and the others kept. A server is kept only if the server
 * address screen would accept it now, so plain HTTP to a public host never
 * comes back from a file. `dropped` names the entries that were there and
 * were not kept.
 */
export const decodeSettings = (
  text: string,
): { readonly settings: Settings; readonly dropped: ReadonlyArray<keyof Settings> } => {
  const stored = decodeStored(text);
  if (Option.isNone(stored)) return { settings: EMPTY, dropped: [] };
  const {
    mode,
    server,
    localDevice,
    window,
    browserWindow,
    appWindows,
    shortcut,
    appearance,
    windowColors,
    startWithSystem,
    phoneAccess,
    updateChannel,
    automaticUpdates,
    moved,
    quickAccess,
    windowTitle,
    windowPicture,
    screenAsked,
    browserSpelling,
    browserDevTools,
    browserStartup,
    openLinks,
    computerLink,
    browserConnections,
    browserSearchEngine,
    browserSearchEngines,
    browserSearchSuggest,
    browserFullUrls,
    downloadFolder,
    askWhereToSave,
    browserHome,
    browserCaret,
    screenShortcut,
    screenAgreed,
    screenGrant,
  } = stored.value;
  const keptServer = Option.flatMap(decodeServer(server), (origin) => {
    const checked = parseServerAddress(origin);
    return Result.isSuccess(checked) && checked.success === origin
      ? Option.some(origin)
      : Option.none();
  });
  const keptMode = decodeMode(mode);
  const keptLocalDevice = decodeLocalDevice(localDevice);
  const keptWindow = decodeWindow(window);
  const keptBrowserWindow = decodeWindow(browserWindow);
  const keptAppWindows = decodeAppWindows(appWindows);
  const keptShortcut = decodeShortcut(shortcut);
  const keptAppearance = decodeAppearance(appearance);
  const keptWindowColors = decodeWindowColors(windowColors);
  const keptStartWithSystem = decodeFlag(startWithSystem);
  const keptPhoneAccess = decodeFlag(phoneAccess);
  const keptChannel = decodeChannel(updateChannel);
  const keptAutomaticUpdates = decodeFlag(automaticUpdates);
  const keptMoved = decodeMoved(moved);
  const keptQuickAccess = decodeQuickAccess(quickAccess);
  const keptWindowTitle = decodeFlag(windowTitle);
  const keptWindowPicture = decodeFlag(windowPicture);
  const keptScreenAsked = decodeFlag(screenAsked);
  const keptSpelling = decodeSpelling(browserSpelling);
  const keptDevTools = decodeDevTools(browserDevTools);
  const keptStartup = decodeStartup(browserStartup);
  const keptOpenLinks = decodeFlag(openLinks);
  const keptComputerLink = decodeComputerLink(computerLink);
  const keptConnections = decodeConnections(browserConnections);
  const keptSearchEngine = decodeSearchEngine(browserSearchEngine);
  const keptSearchEngines = decodeSearchEngines(browserSearchEngines);
  const keptSearchSuggest = decodeFlag(browserSearchSuggest);
  const keptFullUrls = decodeFlag(browserFullUrls);
  const keptDownloadFolder = decodeFolder(downloadFolder);
  const keptAskWhereToSave = decodeFlag(askWhereToSave);
  const keptHome = decodeHome(browserHome);
  const keptCaret = decodeCaret(browserCaret);
  const keptScreenShortcut = decodeShortcut(screenShortcut);
  const keptScreenAgreed = decodeFlag(screenAgreed);
  const keptScreenGrant = decodeGrant(screenGrant);
  const dropped: Array<keyof Settings> = [];
  if (mode !== undefined && mode !== null && Option.isNone(keptMode)) dropped.push("mode");
  if (server !== undefined && server !== null && Option.isNone(keptServer)) dropped.push("server");
  if (localDevice !== undefined && localDevice !== null && Option.isNone(keptLocalDevice)) {
    dropped.push("localDevice");
  }
  if (window !== undefined && window !== null && Option.isNone(keptWindow)) dropped.push("window");
  if (browserWindow !== undefined && browserWindow !== null && Option.isNone(keptBrowserWindow)) {
    dropped.push("browserWindow");
  }
  if (appWindows !== undefined && Option.isNone(keptAppWindows)) dropped.push("appWindows");
  if (shortcut !== undefined && shortcut !== null && Option.isNone(keptShortcut)) {
    dropped.push("shortcut");
  }
  if (appearance !== undefined && Option.isNone(keptAppearance)) dropped.push("appearance");
  if (windowColors !== undefined && windowColors !== null && Option.isNone(keptWindowColors)) {
    dropped.push("windowColors");
  }
  if (startWithSystem !== undefined && Option.isNone(keptStartWithSystem)) {
    dropped.push("startWithSystem");
  }
  if (phoneAccess !== undefined && Option.isNone(keptPhoneAccess)) dropped.push("phoneAccess");
  if (updateChannel !== undefined && Option.isNone(keptChannel)) dropped.push("updateChannel");
  if (automaticUpdates !== undefined && Option.isNone(keptAutomaticUpdates)) {
    dropped.push("automaticUpdates");
  }
  if (moved !== undefined && moved !== null && Option.isNone(keptMoved)) dropped.push("moved");
  if (quickAccess !== undefined && Option.isNone(keptQuickAccess)) dropped.push("quickAccess");
  if (windowTitle !== undefined && Option.isNone(keptWindowTitle)) dropped.push("windowTitle");
  if (windowPicture !== undefined && Option.isNone(keptWindowPicture)) {
    dropped.push("windowPicture");
  }
  if (screenAsked !== undefined && Option.isNone(keptScreenAsked)) dropped.push("screenAsked");
  if (browserSpelling !== undefined && browserSpelling !== null && Option.isNone(keptSpelling)) {
    dropped.push("browserSpelling");
  }
  if (browserDevTools !== undefined && Option.isNone(keptDevTools)) {
    dropped.push("browserDevTools");
  }
  if (browserStartup !== undefined && Option.isNone(keptStartup)) dropped.push("browserStartup");
  if (openLinks !== undefined && Option.isNone(keptOpenLinks)) dropped.push("openLinks");
  if (computerLink !== undefined && Option.isNone(keptComputerLink)) dropped.push("computerLink");
  if (browserConnections !== undefined && Option.isNone(keptConnections)) {
    dropped.push("browserConnections");
  }
  if (browserSearchEngine !== undefined && Option.isNone(keptSearchEngine)) {
    dropped.push("browserSearchEngine");
  }
  if (browserSearchEngines !== undefined && Option.isNone(keptSearchEngines)) {
    dropped.push("browserSearchEngines");
  }
  if (browserSearchSuggest !== undefined && Option.isNone(keptSearchSuggest)) {
    dropped.push("browserSearchSuggest");
  }
  if (browserFullUrls !== undefined && Option.isNone(keptFullUrls)) dropped.push("browserFullUrls");
  if (
    downloadFolder !== undefined &&
    downloadFolder !== null &&
    Option.isNone(keptDownloadFolder)
  ) {
    dropped.push("downloadFolder");
  }
  if (askWhereToSave !== undefined && Option.isNone(keptAskWhereToSave)) {
    dropped.push("askWhereToSave");
  }
  if (browserHome !== undefined && Option.isNone(keptHome)) dropped.push("browserHome");
  if (browserCaret !== undefined && Option.isNone(keptCaret)) dropped.push("browserCaret");
  if (
    screenShortcut !== undefined &&
    screenShortcut !== null &&
    Option.isNone(keptScreenShortcut)
  ) {
    dropped.push("screenShortcut");
  }
  if (screenAgreed !== undefined && Option.isNone(keptScreenAgreed)) dropped.push("screenAgreed");
  if (screenGrant !== undefined && Option.isNone(keptScreenGrant)) dropped.push("screenGrant");
  return {
    settings: {
      mode: Option.getOrNull(keptMode),
      server: Option.getOrNull(keptServer),
      localDevice: Option.getOrNull(keptLocalDevice),
      window: Option.getOrNull(keptWindow),
      browserWindow: Option.getOrNull(keptBrowserWindow),
      appWindows: Option.getOrElse(keptAppWindows, () => EMPTY.appWindows),
      shortcut: Option.getOrNull(keptShortcut),
      appearance: Option.getOrElse(keptAppearance, () => EMPTY.appearance),
      windowColors: Option.getOrNull(keptWindowColors),
      startWithSystem: Option.getOrElse(keptStartWithSystem, () => EMPTY.startWithSystem),
      phoneAccess: Option.getOrElse(keptPhoneAccess, () => EMPTY.phoneAccess),
      updateChannel: Option.getOrElse(keptChannel, () => EMPTY.updateChannel),
      automaticUpdates: Option.getOrElse(keptAutomaticUpdates, () => EMPTY.automaticUpdates),
      moved: Option.getOrNull(keptMoved),
      quickAccess: Option.getOrElse(keptQuickAccess, () => EMPTY.quickAccess),
      windowTitle: Option.getOrElse(keptWindowTitle, () => EMPTY.windowTitle),
      windowPicture: Option.getOrElse(keptWindowPicture, () => EMPTY.windowPicture),
      screenAsked: Option.getOrElse(keptScreenAsked, () => EMPTY.screenAsked),
      browserSpelling: Option.getOrNull(keptSpelling),
      browserDevTools: Option.getOrElse(keptDevTools, () => EMPTY.browserDevTools),
      browserStartup: Option.getOrElse(keptStartup, () => EMPTY.browserStartup),
      openLinks: Option.getOrElse(keptOpenLinks, () => EMPTY.openLinks),
      computerLink: Option.getOrElse(keptComputerLink, () => EMPTY.computerLink),
      browserConnections: Option.getOrElse(keptConnections, () => EMPTY.browserConnections),
      browserSearchEngine: Option.getOrElse(keptSearchEngine, () => EMPTY.browserSearchEngine),
      browserSearchEngines: Option.getOrElse(keptSearchEngines, () => EMPTY.browserSearchEngines),
      browserSearchSuggest: Option.getOrElse(keptSearchSuggest, () => EMPTY.browserSearchSuggest),
      browserFullUrls: Option.getOrElse(keptFullUrls, () => EMPTY.browserFullUrls),
      downloadFolder: Option.getOrNull(keptDownloadFolder),
      askWhereToSave: Option.getOrElse(keptAskWhereToSave, () => EMPTY.askWhereToSave),
      browserHome: Option.getOrElse(keptHome, () => EMPTY.browserHome),
      browserCaret: Option.getOrElse(keptCaret, () => EMPTY.browserCaret),
      screenShortcut: Option.getOrNull(keptScreenShortcut),
      screenAgreed: Option.getOrElse(keptScreenAgreed, () => EMPTY.screenAgreed),
      screenGrant: Option.getOrElse(keptScreenGrant, () => EMPTY.screenGrant),
    },
    dropped,
  };
};

/** The settings file could not be written; the settings are as they were. */
export class SettingsNotSaved extends Schema.TaggedError<SettingsNotSaved>()("SettingsNotSaved", {
  cause: Schema.Defect(),
}) {}

export class DesktopSettings extends Context.Service<
  DesktopSettings,
  {
    readonly get: Effect.Effect<Settings>;
    /** The settings now, then each time a change is written. */
    readonly changes: Stream.Stream<Settings>;
    /**
     * Applies `change` and writes the result. The change takes effect only
     * once written: a write that fails leaves the settings as they were.
     */
    readonly update: (
      change: (settings: Settings) => Settings,
    ) => Effect.Effect<Settings, SettingsNotSaved>;
  }
>()("@j3-bots/desktop/settings/DesktopSettings") {}

/**
 * The settings in `file`. A file that is missing starts the app as on its
 * first launch; an entry in it that cannot be read is dropped, with a
 * warning. Each write replaces the file whole, through a temporary file
 * renamed over it.
 */
export const layer = (file: string) =>
  Layer.effect(
    DesktopSettings,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const text = yield* fs.readFileString(file).pipe(Effect.option);
      const loaded = Option.match(text, {
        onNone: () => ({ settings: EMPTY, dropped: [] }),
        onSome: decodeSettings,
      });
      if (loaded.dropped.length > 0) {
        yield* Effect.logWarning("Dropped desktop settings that could not be read", loaded.dropped);
      }
      const current = yield* SubscriptionRef.make(loaded.settings);
      const writing = yield* Semaphore.make(1);
      const write = Effect.fn("DesktopSettings.write")(
        function* (settings: Settings) {
          const encoded = yield* encodeFile(settings);
          yield* fs.makeDirectory(path.dirname(file), { recursive: true });
          const temporary = `${file}.tmp`;
          yield* fs.writeFileString(temporary, encoded);
          yield* fs.rename(temporary, file);
        },
        Effect.mapError((cause) => new SettingsNotSaved({ cause })),
      );
      const update = Effect.fn("DesktopSettings.update")(
        (change: (settings: Settings) => Settings) =>
          writing.withPermits(1)(
            Effect.gen(function* () {
              const next = change(yield* SubscriptionRef.get(current));
              yield* write(next);
              yield* SubscriptionRef.set(current, next);
              return next;
            }),
          ),
      );
      return DesktopSettings.of({
        get: SubscriptionRef.get(current),
        changes: SubscriptionRef.changes(current),
        update,
      });
    }),
  );
