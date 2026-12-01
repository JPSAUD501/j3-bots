// SPDX-License-Identifier: AGPL-3.0-or-later
import type { I18n, KeyWith } from "@j3-bots/i18n";
import type { SettingsPage } from "../presentation/settingsPages.ts";

const words: Record<SettingsPage, { readonly title: KeyWith; readonly description: KeyWith }> = {
  you: { title: "settings.you", description: "settings.you.description" },
  notifications: {
    title: "settings.notifications",
    description: "settings.notifications.description",
  },
  phone: { title: "settings.phoneLink", description: "settings.phoneLink.description" },
  computer: { title: "settings.computer", description: "settings.computer.description" },
  appearance: { title: "settings.appearance", description: "settings.appearance.description" },
  voice: { title: "settings.voice", description: "settings.voice.description" },
  providers: { title: "settings.providers", description: "settings.providers.description" },
  usage: { title: "settings.usage", description: "settings.usage.description" },
  connectors: { title: "settings.connectors", description: "settings.connectors.description" },
  t3code: { title: "settings.t3code.title", description: "settings.t3code.description" },
  secrets: { title: "secrets.title", description: "settings.secrets.description" },
  browser: { title: "settings.siteSignIns", description: "settings.siteSignIns.description" },
  devices: { title: "settings.devices", description: "settings.devices.description" },
  telegram: { title: "telegram.settings.title", description: "telegram.settings.description" },
  where: { title: "settings.where", description: "settings.where.description" },
  updates: { title: "settings.about", description: "settings.about.description" },
};

/** A Settings page's name, in its list and over it, and the line under that name. */
export const settingsPageWords = (
  page: SettingsPage,
  { t }: I18n,
): { readonly title: string; readonly description: string } => ({
  title: t(words[page].title),
  description: t(words[page].description),
});

/** The choices of how often the AI accounts are checked, in minutes; 0 for only as J3 Bots starts. */
const PROVIDER_CHECK_CHOICES: ReadonlyArray<number> = [1, 5, 15, 60, 0];

/**
 * The choices offered for how often the accounts are checked: the usual
 * ones, and the one saved when it is none of them.
 */
export const providerCheckChoices = (current: number): ReadonlyArray<number> =>
  PROVIDER_CHECK_CHOICES.includes(current)
    ? PROVIDER_CHECK_CHOICES
    : [...PROVIDER_CHECK_CHOICES.filter((each) => each !== 0), current, 0].toSorted((a, b) =>
        a === 0 ? 1 : b === 0 ? -1 : a - b,
      );

/** How often the AI accounts are checked, as its choice says it. */
export const providerCheckText = (minutes: number, { t }: I18n): string =>
  minutes === 0
    ? t("accounts.checks.onStart")
    : minutes === 1
      ? t("accounts.checks.minute")
      : minutes === 60
        ? t("accounts.checks.hour")
        : t("accounts.checks.minutes", { count: minutes });
