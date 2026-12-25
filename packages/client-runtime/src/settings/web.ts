// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingDefinition, SettingsContext } from "./define.ts";
import type { SettingsPlace } from "./places.ts";
import { sharedSettings } from "./shared.ts";

/** What this window can do that depends on where it runs and on the server it faces. */
export type WebAbility =
  | "quickAccessShortcut"
  /** Quick access can read the window the person was in. */
  | "windowReading"
  | "screenShortcut"
  /** Bots on a server can use this computer. */
  | "computerForBots"
  /** The server reads the operator's Tailscale; one older than that does not answer. */
  | "tailscale"
  | "appUpdate"
  /** This build of the app installs its updates. */
  | "appAutomaticUpdates"
  | "updateChannel"
  /** The harnesses can be given an endpoint in place of a sign-in. */
  | "endpoint"
  /** There are saved logins, and the server checks them. */
  | "passwordCheckup"
  /** This app can be the system's web browser, and take in another browser's data. */
  | "browserImport"
  /** This build carries J3 Link for the person's own Chrome. */
  | "chromeLink"
  | "browserSearch"
  | "browserHome"
  | "browserStartup"
  | "browserSpelling"
  | "browserDownloads"
  | "browserExtensions"
  | "siteSettings"
  | "secureDns";

export interface WebSettingsContext extends SettingsContext {
  /** Where the desktop app's bots run: on this computer, or on a server. Null in a browser. */
  readonly desktop: "here" | "server" | null;
  readonly can: Readonly<Record<WebAbility, boolean>>;
}

const always = () => true;
const here = (context: WebSettingsContext) => context.desktop === "here";
const onServer = (context: WebSettingsContext) => context.desktop === "server";
const can = (ability: WebAbility) => (context: WebSettingsContext) => context.can[ability];

const computer = { page: "computer", sub: null } satisfies SettingsPlace;
const secrets = { page: "secrets", sub: null } satisfies SettingsPlace;
const checkup = { page: "secrets", sub: { _tag: "checkup" } } satisfies SettingsPlace;
const devices = { page: "devices", sub: null } satisfies SettingsPlace;
const where = { page: "where", sub: null } satisfies SettingsPlace;
const about = { page: "about", sub: null } satisfies SettingsPlace;

const bringIn = { page: "browser", sub: { _tag: "import" } } satisfies SettingsPlace;
const defaultBrowser = {
  page: "browser",
  sub: { _tag: "defaultBrowser" },
} satisfies SettingsPlace;
const privacy = { page: "browser", sub: { _tag: "privacy" } } satisfies SettingsPlace;
const searchEngine = { page: "browser", sub: { _tag: "searchEngine" } } satisfies SettingsPlace;
const startup = { page: "browser", sub: { _tag: "startup" } } satisfies SettingsPlace;
const downloads = { page: "browser", sub: { _tag: "downloads" } } satisfies SettingsPlace;

/** The sites' data: beside J3 Browser's own privacy settings, and the whole page where there is no J3 Browser. */
const sites = ({ desktop }: WebSettingsContext): SettingsPlace =>
  desktop === null ? { page: "browser", sub: null } : privacy;

/** What the desktop app alone offers. */
const desktopSettings = {
  startWithSystem: {
    place: computer,
    label: "settings.startWithSystem",
    hint: "settings.startWithSystem.hint",
    offered: here,
  },
  quickAccessShortcut: {
    place: computer,
    label: "settings.shortcut",
    offered: can("quickAccessShortcut"),
  },
  windowTitle: {
    place: computer,
    label: "settings.lookingAt.title",
    hint: "settings.lookingAt.title.hint",
    offered: can("windowReading"),
  },
  windowPicture: {
    place: computer,
    label: "settings.lookingAt.picture",
    hint: "settings.lookingAt.picture.hint",
    offered: can("windowReading"),
  },
  screenShortcut: {
    place: computer,
    label: "settings.screenShortcut",
    offered: can("screenShortcut"),
  },
  computerForBots: {
    place: computer,
    label: "computer.switch",
    hint: "computer.warning",
    offered: can("computerForBots"),
  },
  endpoint: {
    place: { page: "accounts", sub: { _tag: "advanced" } },
    label: "providers.endpoint.title",
    hint: "providers.endpoint.body",
    offered: can("endpoint"),
  },
  phoneAccess: {
    place: devices,
    label: "settings.phone",
    hint: "settings.phone.hint",
    offered: here,
  },
  botsHere: {
    place: where,
    label: "settings.where.local",
    hint: "where.thisComputer.hint",
    offered: here,
  },
  moveBots: { place: where, label: "local.move", offered: here },
  stopUsingComputer: { place: where, label: "local.stop", offered: here },
  botsOnServer: { place: where, label: "settings.where.server", offered: onServer },
  changeServer: { place: where, label: "server.change", offered: onServer },
  appVersion: { place: about, label: "about.thisApp", offered: can("appUpdate") },
  appAutomaticUpdates: {
    place: about,
    label: "update.automatic",
    hint: "update.automatic.hint",
    offered: can("appAutomaticUpdates"),
  },
} as const satisfies Record<string, SettingDefinition<WebSettingsContext>>;

/** J3 Browser's, in the order its page lists them. */
const browserSettings = {
  defaultBrowser: {
    place: defaultBrowser,
    label: "settings.sub.defaultBrowser",
    offered: can("browserImport"),
  },
  conversationLinks: {
    place: defaultBrowser,
    label: "desktopBrowser.import.links",
    hint: "desktopBrowser.import.links.hint",
    offered: can("browserImport"),
  },
  importBrowser: {
    place: bringIn,
    label: "settings.sub.import",
    offered: can("browserImport"),
  },
  chromeLink: {
    place: bringIn,
    label: "desktopBrowser.chromeLink.title",
    hint: "desktopBrowser.chromeLink.lead",
    offered: can("chromeLink"),
  },
  siteSettings: {
    place: privacy,
    label: "desktopBrowser.permissions.settings",
    hint: "desktopBrowser.permissions.settings.hint",
    offered: can("siteSettings"),
  },
  secureDns: {
    place: privacy,
    label: "desktopBrowser.connections.secureDns",
    hint: "desktopBrowser.connections.secureDns.hint",
    offered: can("secureDns"),
  },
  siteData: { ...sharedSettings.siteData, place: sites },
  clearSiteData: { ...sharedSettings.clearSiteData, place: sites },
  searchEngine: {
    place: searchEngine,
    label: "desktopBrowser.search.setting.label",
    offered: can("browserSearch"),
  },
  searchSuggestions: {
    place: searchEngine,
    label: "desktopBrowser.search.suggest",
    hint: "desktopBrowser.search.suggest.hint",
    offered: can("browserSearch"),
  },
  startupPages: {
    place: startup,
    label: "settings.sub.startup",
    offered: can("browserStartup"),
  },
  homeButton: {
    place: startup,
    label: "desktopBrowser.home.setting",
    hint: "desktopBrowser.home.setting.hint",
    offered: can("browserHome"),
  },
  spelling: {
    place: { page: "browser", sub: { _tag: "languages" } },
    label: "desktopBrowser.inPage.spelling",
    hint: "desktopBrowser.inPage.spelling.hint",
    offered: can("browserSpelling"),
  },
  downloadFolder: {
    place: downloads,
    label: "desktopBrowser.downloads.location",
    offered: can("browserDownloads"),
  },
  askWhereToSave: {
    place: downloads,
    label: "desktopBrowser.downloads.ask",
    hint: "desktopBrowser.downloads.askHint",
    offered: can("browserDownloads"),
  },
  extensions: {
    place: { page: "browser", sub: { _tag: "extensions" } },
    label: "settings.sub.extensions",
    offered: can("browserExtensions"),
  },
} as const satisfies Record<string, SettingDefinition<WebSettingsContext>>;

/** What the web page and the desktop app, which shows it, have in common and the phone app does not. */
const pageSettings = {
  t3code: {
    place: { page: "connectors", sub: { _tag: "t3code" } },
    label: "settings.sub.t3code",
    hint: "settings.sub.t3code.description",
    offered: always,
  },
  passwordCheckup: {
    place: checkup,
    label: "settings.sub.checkup",
    hint: "settings.sub.checkup.description",
    offered: can("passwordCheckup"),
  },
  leakDetection: {
    place: checkup,
    label: "secrets.checkup.leakDetection",
    hint: "secrets.checkup.leakDetection.hint",
    offered: (context) =>
      context.can.passwordCheckup && context.settings?.passwordLeakDetection !== undefined,
  },
  passwordsFile: {
    place: secrets,
    label: "desktopBrowser.import.passwords.title",
    hint: "desktopBrowser.import.passwords.intro",
    offered: always,
  },
  tailscale: { place: devices, label: "tailscale.title", offered: can("tailscale") },
  apps: { place: devices, label: "settings.apps", offered: always },
  signOut: {
    place: devices,
    label: "settings.signOut",
    hint: "settings.signOut.hint",
    // Bots that run here are not signed out of: they are stopped, where they live.
    offered: ({ desktop }) => desktop !== "here",
  },
  updateChannel: {
    place: { page: "about", sub: { _tag: "channel" } },
    label: "updateChannel.shared",
    offered: can("updateChannel"),
  },
} as const satisfies Record<string, SettingDefinition<WebSettingsContext>>;

/** Every setting of the web page and the desktop app. */
export const webSettings = {
  ...sharedSettings,
  ...desktopSettings,
  ...browserSettings,
  ...pageSettings,
};

export type WebSettingId = keyof typeof webSettings;
