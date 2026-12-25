// SPDX-License-Identifier: AGPL-3.0-or-later
import { installsHarnesses, screenAccounts } from "../presentation/engine.ts";
import type { SettingDefinition, SettingsContext } from "./define.ts";
import type { SettingsPlace } from "./places.ts";

const always = () => true;
const voice = (context: SettingsContext) => context.voice;

const general = { page: "general", sub: null } satisfies SettingsPlace;
const appearance = { page: "appearance", sub: null } satisfies SettingsPlace;
const notifications = { page: "notifications", sub: null } satisfies SettingsPlace;
const dictation = { page: "voice", sub: null } satisfies SettingsPlace;
const words = { page: "voice", sub: { _tag: "words" } } satisfies SettingsPlace;
const accounts = { page: "accounts", sub: null } satisfies SettingsPlace;
const advanced = { page: "accounts", sub: { _tag: "advanced" } } satisfies SettingsPlace;
const connectors = { page: "connectors", sub: null } satisfies SettingsPlace;
const secrets = { page: "secrets", sub: null } satisfies SettingsPlace;
const browser = { page: "browser", sub: null } satisfies SettingsPlace;
const about = { page: "about", sub: null } satisfies SettingsPlace;

/** The settings every client has. */
export const sharedSettings = {
  name: { place: general, label: "settings.name", offered: always },
  timeZone: {
    place: general,
    label: "settings.timeZone",
    hint: "settings.timeZone.hint",
    offered: always,
  },
  language: { place: general, label: "settings.language", offered: always },
  suggestReplies: {
    place: general,
    label: "settings.suggestReplies",
    hint: "settings.suggestReplies.hint",
    offered: ({ settings }) => settings !== null && settings.suggestReplies !== null,
  },

  mode: { place: appearance, label: "settings.mode", offered: always },
  theme: { place: appearance, label: "settings.themes", offered: always },

  notifications: {
    place: notifications,
    label: "settings.notifications.enabled",
    hint: "settings.notifications.enabled.hint",
    offered: always,
  },
  notificationText: {
    place: notifications,
    label: "settings.notifications.previews",
    hint: "settings.notifications.previews.hint",
    offered: ({ settings }) => settings?.notifications.enabled === true,
  },

  voiceService: {
    place: dictation,
    label: "voice.service",
    hint: "voice.service.description",
    offered: voice,
  },
  voiceLanguage: { place: dictation, label: "voice.language", offered: voice },
  voiceOnPhone: { place: dictation, label: "voice.phone", offered: voice },
  voiceWords: {
    place: words,
    label: "voice.words",
    hint: "voice.words.description",
    offered: voice,
  },
  voiceFillers: {
    place: words,
    label: "voice.removeFillers",
    hint: "voice.removeFillers.description",
    offered: voice,
  },

  accounts: { place: accounts, label: "accounts.yours", offered: always },
  harnessUpdates: {
    place: accounts,
    label: "settings.engine.autoUpdate",
    hint: "settings.engine.autoUpdate.body",
    offered: ({ settings, engine }) =>
      settings !== null && engine !== null && installsHarnesses(engine),
  },
  screenAccount: {
    place: accounts,
    label: "accounts.screen",
    hint: "accounts.screen.hint",
    offered: ({ settings, engine }) =>
      settings?.screenProvider !== undefined &&
      screenAccounts(engine, settings.screenProvider).length > 0,
  },
  accountChecks: {
    place: advanced,
    label: "accounts.checks",
    hint: "accounts.checks.hint",
    offered: ({ settings }) => settings?.providerCheckMinutes !== undefined,
  },
  idleCompaction: {
    place: advanced,
    label: "accounts.compaction",
    offered: ({ settings }) => settings?.idleCompaction !== undefined,
  },
  backgroundCompaction: {
    place: advanced,
    label: "accounts.backgroundCompaction",
    hint: "accounts.backgroundCompaction.hint",
    offered: ({ settings }) => settings?.backgroundCompaction !== undefined,
  },

  usage: {
    place: { page: "usage", sub: null },
    label: "settings.page.usage",
    hint: "settings.page.usage.description",
    offered: always,
  },

  connectors: { place: connectors, label: "connectors.yours", offered: always },
  skills: { place: connectors, label: "skills.title", hint: "skills.hint", offered: always },

  secrets: { place: secrets, label: "secrets.yours", offered: always },

  siteData: {
    place: browser,
    label: "settings.siteSignIns.sites",
    offered: (context) => context.siteList,
  },
  clearSiteData: { place: browser, label: "settings.siteSignIns.signOut", offered: always },

  pairedDevices: {
    place: { page: "devices", sub: null },
    label: "settings.devices.paired",
    offered: always,
  },

  telegram: {
    place: { page: "telegram", sub: null },
    label: "settings.page.telegram",
    hint: "settings.page.telegram.description",
    offered: (context) => context.telegram,
  },

  serverVersion: {
    place: about,
    label: "about.server",
    offered: (context) => context.serverUpdate !== null,
  },
  automaticUpdates: {
    place: about,
    label: "serverUpdate.automatic",
    hint: "serverUpdate.automatic.hint",
    offered: ({ settings, serverUpdate }) =>
      settings?.automaticUpdates !== undefined && serverUpdate?.able === true,
  },
  usageData: {
    place: about,
    label: "usageData.switch",
    hint: "usageData.body",
    offered: ({ settings }) => settings?.telemetry !== undefined,
  },
  diagnostics: {
    place: about,
    label: "diagnostics.download",
    hint: "diagnostics.hint",
    offered: (context) => context.diagnostics,
  },
  whatsNew: {
    place: about,
    label: "whatsNew.title",
    hint: "whatsNew.description",
    offered: (context) => context.whatsNew,
  },
  whatsNewAfterUpdate: {
    place: about,
    label: "whatsNew.openAfterUpdate",
    hint: "whatsNew.openAfterUpdateHint",
    offered: (context) => context.whatsNew,
  },
  licenses: {
    place: { page: "about", sub: { _tag: "licenses" } },
    label: "settings.sub.licenses",
    hint: "settings.sub.licenses.description",
    offered: always,
  },
} as const satisfies Record<string, SettingDefinition<SettingsContext>>;
