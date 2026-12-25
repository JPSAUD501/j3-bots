// SPDX-License-Identifier: AGPL-3.0-or-later
import { aiAccountNames, setUpAccounts } from "@j3-bots/client-runtime/presentation";
import { useEngineStatus, useListedEngine } from "@j3-bots/client-runtime/react";
import {
  isNamedSubPage,
  type SettingsPlace,
  settingsPageWords,
  settingsSubPageWords,
} from "@j3-bots/client-runtime/settings";
import { aiAccountName } from "@j3-bots/client-runtime/wording";
import { useI18n } from "../i18n.ts";

/** What a place of Settings is called, and the line that says what it holds. */
export function usePlaceWords({ page, sub }: SettingsPlace): {
  readonly title: string;
  readonly description: string;
} {
  const i18n = useI18n();
  const status = useEngineStatus();
  const engine = useListedEngine(status._tag === "ready" ? status.value : null);
  if (sub !== null && isNamedSubPage(sub)) return settingsSubPageWords(sub._tag, i18n);
  const entry =
    sub?._tag === "account"
      ? setUpAccounts(engine).find(({ provider }) => provider.id === sub.providerId)
      : undefined;
  if (entry === undefined) return settingsPageWords(page, i18n);
  const { name, product } = aiAccountNames[entry.account.harness];
  return {
    title: aiAccountName(engine, entry.account),
    description: i18n.t("accounts.page.description", { name, product }),
  };
}
