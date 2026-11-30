// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Synced } from "@j3-bots/client-runtime";
import { useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import type {
  TelegramAccountState,
  TelegramHub,
  TelegramStatus,
  TelegramTokenRefusal,
} from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import { Linking } from "react-native";

/**
 * Opens a link to Telegram (`https://t.me/…`) outside the app: Android hands
 * it to Telegram's app, or to the browser without it.
 */
export const openInTelegram = (url: string): void =>
  void Linking.openURL(url).catch(() => undefined);

/** Telegram as the server has it, while it has Telegram: null where it has none. */
export function useTelegram(): Synced<TelegramStatus> | null {
  const { telegram } = useJ3Client();
  const supported = useReadable(telegram.supported);
  const state = useReadable(telegram.state);
  return supported ? state : null;
}

/** Why Telegram did not take a pasted token, in a sentence that says what to do. */
export const refusalText = (reason: TelegramTokenRefusal, { t }: I18n): string => {
  switch (reason) {
    case "not-a-token":
      return t("telegram.refusal.notAToken");
    case "unauthorized":
      return t("telegram.refusal.unauthorized");
    case "unreachable":
      return t("telegram.refusal.unreachable");
    case "in-use":
      return t("telegram.refusal.inUse");
  }
};

/** How a Telegram bot is doing, in a word: blocked by the person first, which only they undo. */
export const stateWord = (
  bot: { readonly state: TelegramAccountState; readonly blocked: boolean },
  { t }: I18n,
): string => {
  if (bot.blocked) return t("telegram.state.blocked");
  switch (bot.state) {
    case "active":
      return t("telegram.state.active");
    case "token-revoked":
      return t("telegram.state.tokenRevoked");
    case "conflict":
      return t("telegram.state.conflict");
    case "unreachable":
      return t("telegram.state.unreachable");
  }
};

/**
 * Whether the hub waits on the person in Settings: its token was revoked, or
 * something else reads its messages, and a new token fixes either. Telegram
 * not answering mends by itself; each bot's Telegram bot is fixed from its
 * details.
 */
export const hubNeedsYou = (hub: TelegramHub | null): boolean =>
  hub !== null && (hub.state === "token-revoked" || hub.state === "conflict");
