// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SecretsStatus } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import type { SecretsFailure } from "../stores/Secrets.ts";

/** Why a request about secrets failed, in a sentence. */
export const secretsFailureText = (failure: SecretsFailure, i18n: I18n): string => {
  const { t } = i18n;
  if (failure._tag !== "refused") return t("secrets.failed");
  const { error } = failure;
  switch (error._tag) {
    case "Invalid":
      return error.reason === "totp" ? t("secrets.totpInvalid") : t("secrets.failed");
    case "Conflict":
      return error.reason === "secret-name-taken"
        ? t("secrets.nameTaken")
        : error.reason === "secrets-damaged"
          ? t("secrets.damaged")
          : error.reason === "secrets-unavailable"
            ? t("ask.unavailable")
            : t("secrets.failed");
    case "NotFound":
      return t("secrets.gone");
  }
};

/**
 * Why a secret, its name `name`, was not changed or deleted, for a message
 * away from its page; null when there is nothing to say, as one already gone
 * once it was to go. Where another try may do, it says to try again.
 */
export const secretChangeFailureText = (
  what: "change" | "delete",
  name: string,
  failure: SecretsFailure,
  i18n: I18n,
): string | null => {
  if (failure._tag === "refused") {
    const { error } = failure;
    if (error._tag === "NotFound") return what === "delete" ? null : i18n.t("secrets.gone");
    if (
      error._tag === "Conflict" &&
      (error.reason === "secrets-damaged" || error.reason === "secrets-unavailable")
    ) {
      return secretsFailureText(failure, i18n);
    }
  }
  return i18n.t(what === "delete" ? "secrets.deleteFailed" : "secrets.changeFailed", { name });
};

/**
 * What stands between the operator and their secrets, in a sentence, while
 * their state is not `ready`; null when it is. `old-vault` comes only from a
 * server of 0.12 or earlier, whose own web app takes the vault's password.
 */
export const secretsStateText = (status: SecretsStatus, i18n: I18n): string | null => {
  const { t } = i18n;
  switch (status.state) {
    case "ready":
      return null;
    case "old-vault":
      return t("secrets.oldVault");
    case "unreadable":
      return t("secrets.unreadable");
    case "newer":
      return t("secrets.newer");
  }
};
