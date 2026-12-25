// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Secret } from "@j3-bots/contracts";
import { useI18n } from "../../app/context";
import { ConfirmRemoval } from "../ui/confirm";

/** Asks before a secret goes. */
export function SecretRemoval(props: {
  readonly about: Secret | null;
  readonly onConfirm: (secret: Secret) => void;
  readonly onClose: () => void;
  readonly focusAfter: () => HTMLElement | null;
}) {
  const { t } = useI18n();
  return (
    <ConfirmRemoval
      {...props}
      question={({ name }) => ({
        title: t("secrets.deleteTitle", { name }),
        body: t("secrets.deleteBody"),
        cancel: t("secrets.cancel"),
        confirm: t("secrets.delete"),
      })}
    />
  );
}
