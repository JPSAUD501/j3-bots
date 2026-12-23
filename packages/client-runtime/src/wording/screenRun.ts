// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineStatus, ProviderId } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import { aiAccountName } from "./aiAccount.ts";

/** An account a bot on the screen can run on; `id` null lets the server choose. */
export interface ScreenAccountChoice {
  readonly id: ProviderId | null;
  readonly name: string;
}

/**
 * The accounts Settings offers a bot on the screen, with the one it runs on,
 * `chosen`, among them even while it is turned off: the server's choice
 * first, then every Claude and ChatGPT account that is on. None while there
 * is no account to choose.
 */
export const screenAccountChoices = (
  engine: EngineStatus | null,
  chosen: ProviderId | null,
  { t }: I18n,
): ReadonlyArray<ScreenAccountChoice> => {
  const accounts = (engine?.providers ?? []).flatMap(({ id, harness, setup }) =>
    harness !== "other" && (setup?.enabled !== false || id === chosen)
      ? [{ id, name: aiAccountName(engine, { harness, providerId: id }) }]
      : [],
  );
  return accounts.length === 0
    ? []
    : [{ id: null, name: t("accounts.screen.automatic") }, ...accounts];
};
