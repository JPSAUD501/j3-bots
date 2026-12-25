// SPDX-License-Identifier: AGPL-3.0-or-later
import type { I18n } from "@j3-bots/i18n";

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
