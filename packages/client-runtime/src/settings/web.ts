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
  | "tailscale"
  | "appUpdate"
  /** This build of the app installs its updates. */
  | "appAutomaticUpdates"
  | "updateChannel"
  /** The harnesses can be given an endpoint in place of a sign-in. */
  | "endpoint"
  /** There are saved logins, and the server checks them. */
  | "passwordCheckup";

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
export const webSettings = { ...sharedSettings, ...desktopSettings, ...pageSettings };

export type WebSettingId = keyof typeof webSettings;
