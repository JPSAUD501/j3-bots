// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ProviderId, ProviderStatus } from "@j3-bots/contracts";
import type { ScreenModel } from "@j3-bots/screen-models";

/** An AI account a bot on the screen can run on, with its model there. */
export interface ScreenAccount {
  readonly provider: ProviderStatus;
  readonly model: ScreenModel;
}

/** Whether the account could answer: its plan may have no allowance left, which it then says. */
export const answers = ({ status }: ProviderStatus): boolean =>
  status._tag === "ready" || status._tag === "limited";

/**
 * The accounts a bot on the screen can run on (`Settings.screenProvider`),
 * best first: the one the operator chose, alone; or, left to the server,
 * those with allowance left before any without, then the bot's own, then in
 * their order. Empty when there is none, or the one chosen cannot.
 */
export const accountsFor = (
  accounts: ReadonlyArray<ScreenAccount>,
  { chosen, own }: { readonly chosen: ProviderId | null; readonly own: ProviderId },
): ReadonlyArray<ScreenAccount> => {
  if (chosen !== null) return accounts.filter(({ provider }) => provider.id === chosen);
  const rank = ({ provider }: ScreenAccount): number =>
    (provider.status._tag === "ready" ? 0 : 2) + (provider.id === own ? 0 : 1);
  return accounts.toSorted((one, other) => rank(one) - rank(other));
};
