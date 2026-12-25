// SPDX-License-Identifier: AGPL-3.0-or-later
import type { OfferedSettings as Offered, SettingsPlace } from "@j3-bots/client-runtime/settings";
import type { WebSettingId, WebSettingsContext } from "@j3-bots/client-runtime/settings/web";
import { createContext, use } from "react";
import { savedLogins } from "../secrets/Checkup";
import type { SettingsProps } from "./props";

/** What Settings asks by itself as it opens. */
interface Asked {
  /** The server reads the operator's Tailscale. */
  readonly tailscale: boolean;
  /** This build of the desktop app carries J3 Link. */
  readonly chromeLink: boolean;
}

/** What decides which settings this window offers, read from what the shell gives it. */
export const webSettingsContext = (
  { data, intents }: SettingsProps,
  asked: Asked,
): WebSettingsContext => {
  const { serverUpdate, lookingAt } = intents;
  const view = serverUpdate?.view;
  const status =
    view?._tag === "status" ? view.status : view?._tag === "unread" ? null : view?.last;
  return {
    settings: data.settings,
    engine: data.engine,
    telegram: data.telegram.supported,
    // A browser has no recognizer of its own: without a server that dictates, nothing to set.
    voice: intents.voice !== undefined && data.settings?.voice?.provider !== undefined,
    siteList: data.browserSignIns?._tag !== "unsupported",
    serverUpdate: serverUpdate === undefined ? null : { able: status?.canUpdate._tag === "able" },
    diagnostics: intents.diagnostics !== undefined,
    whatsNew: intents.whatsNew.view.versions.length > 0,
    desktop: intents.local !== undefined ? "here" : intents.server !== undefined ? "server" : null,
    can: {
      quickAccessShortcut: intents.shortcut !== undefined,
      windowReading: lookingAt !== undefined && lookingAt.settings.reach !== "none",
      screenShortcut: intents.screenShortcut !== undefined,
      computerForBots: intents.computer !== undefined,
      tailscale: asked.tailscale,
      appUpdate: intents.update !== undefined,
      appAutomaticUpdates: intents.update !== undefined && intents.update.status.automatic !== null,
      updateChannel: intents.updateChannel !== undefined,
      endpoint: intents.providerSetup !== undefined,
      passwordCheckup: data.passwordCheckup && (savedLogins(data.secrets) ?? []).length > 0,
      browserImport: intents.browserImport !== undefined,
      chromeLink: asked.chromeLink,
      browserSearch: intents.browserSearch !== undefined,
      browserHome: intents.home !== undefined,
      browserStartup: intents.startup !== undefined,
      browserSpelling: intents.spelling !== undefined,
      browserDownloads: intents.browserDownloads !== undefined,
      browserExtensions: intents.browserExtensions !== undefined,
      siteSettings: intents.openSiteSettings !== undefined,
      secureDns: intents.connections !== undefined,
    },
  };
};

/** The settings the open panel offers; null outside one, where a row shows as it is given. */
export const OfferedSettings = createContext<Offered<WebSettingId> | null>(null);

export const useOffered = (setting: WebSettingId): boolean =>
  use(OfferedSettings)?.has(setting) ?? true;

/** Where `setting` is in this window; null where it is not offered. */
export const useSettingPlace = (setting: WebSettingId): SettingsPlace | null =>
  use(OfferedSettings)?.get(setting) ?? null;
