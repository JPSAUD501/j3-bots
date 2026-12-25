// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineStatus, ProviderId } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import { screenAccounts } from "../presentation/engine.ts";
import { aiAccountName } from "./aiAccount.ts";

/** An account a bot on the screen can run on; `id` null lets the server choose. */
export interface ScreenAccountChoice {
  readonly id: ProviderId | null;
  readonly name: string;
}

/**
 * What Settings offers for a bot on the screen: the server's choice first,
 * then each account it can run on (`screenAccounts`). None while there is no
 * account to choose.
 */
export const screenAccountChoices = (
  engine: EngineStatus | null,
  chosen: ProviderId | null,
  { t }: I18n,
): ReadonlyArray<ScreenAccountChoice> => {
  const accounts = screenAccounts(engine, chosen).map((account) => ({
    id: account.providerId,
    name: aiAccountName(engine, account),
  }));
  return accounts.length === 0
    ? []
    : [{ id: null, name: t("accounts.screen.automatic") }, ...accounts];
};
