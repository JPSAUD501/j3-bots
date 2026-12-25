// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Skill } from "@j3-bots/contracts";
import { useI18n } from "../../app/context";
import { ConfirmRemoval } from "../ui/confirm";

/** Asks before a skill and its folder go. */
export function SkillRemoval(props: {
  readonly about: Skill | null;
  readonly onConfirm: (skill: Skill) => void;
  readonly onClose: () => void;
  readonly focusAfter: () => HTMLElement | null;
}) {
  const { t } = useI18n();
  return (
    <ConfirmRemoval
      {...props}
      question={({ name }) => ({
        title: t("skills.remove.title", { name }),
        body: t("skills.remove.body"),
        cancel: t("skills.remove.cancel"),
        confirm: t("skills.remove"),
      })}
    />
  );
}
