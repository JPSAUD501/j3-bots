// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ShellData, ShellIntents } from "../../shell/data";

/** What Settings asks of the shell. */
export type SettingsIntents = Pick<
  ShellIntents,
  | "updateSettings"
  | "settingNotSaved"
  | "setSettingsOpen"
  | "showSettingsPlace"
  | "connectorActions"
  | "skillActions"
  | "startPairing"
  | "tailscale"
  | "revokeDevice"
  | "refreshSettings"
  | "refreshDevices"
  | "loadMoreTurns"
  | "retryTurns"
  | "signOut"
  | "signOutSite"
  | "signOutBrowser"
  | "providerActions"
  | "server"
  | "computer"
  | "local"
  | "update"
  | "serverUpdate"
  | "updateChannel"
  | "updatePrompt"
  | "diagnostics"
  | "whatsNew"
  | "usageData"
  | "carriedLicenses"
  | "shortcut"
  | "screenShortcut"
  | "browserImport"
  | "lookingAt"
  | "spelling"
  | "connections"
  | "home"
  | "startup"
  | "openSiteSettings"
  | "browserSearch"
  | "browserExtensions"
  | "browserDownloads"
  | "providerSetup"
  | "secrets"
  | "telegram"
  | "voice"
>;

/** What Settings shows. */
export type SettingsData = Pick<
  ShellData,
  | "engine"
  | "engineStale"
  | "signIns"
  | "settings"
  | "settingsSaves"
  | "settingsOpen"
  | "settingsPlace"
  | "devices"
  | "connected"
  | "roster"
  | "recentTurns"
  | "browserSignIns"
  | "signInUnencrypted"
  | "serverVersion"
  | "secrets"
  | "personLogins"
  | "passwordCheckup"
  | "addresses"
  | "cards"
  | "connectors"
  | "connectorsStale"
  | "skills"
  | "telegram"
>;

/** What each page of Settings is given; it takes what it shows. */
export interface SettingsProps {
  readonly data: SettingsData;
  readonly intents: SettingsIntents;
}
