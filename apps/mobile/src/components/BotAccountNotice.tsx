// SPDX-License-Identifier: AGPL-3.0-or-later
import { botAccountState, modelPicker } from "@j3-bots/client-runtime/presentation";
import type { EngineStatus, ModelChoice } from "@j3-bots/contracts";
import { useI18n } from "../i18n.ts";
import { Banner, BannerAction } from "./Banner.tsx";

/**
 * That the AI account a bot runs on was removed or turned off, so it cannot
 * answer, and a way to choose another AI. Nothing while its account runs
 * (`botAccountState`).
 */
export function BotAccountNotice(props: {
  readonly engine: EngineStatus | null;
  readonly model: ModelChoice;
  readonly name: string;
  readonly onChoose: () => void;
}) {
  const { t } = useI18n();
  const state = botAccountState(props.engine, props.model);
  if (state === "ok") return null;
  const account =
    modelPicker(props.engine, []).accounts.find(
      (candidate) => candidate.providerId === props.model.providerId,
    )?.name ?? props.model.providerId;
  return (
    <Banner
      place="inset"
      actions={<BannerAction label={t("botAccount.choose")} onPress={props.onChoose} />}
    >
      {state === "gone"
        ? t("botAccount.gone", { name: props.name })
        : t("botAccount.off", { account, name: props.name })}
    </Banner>
  );
}
