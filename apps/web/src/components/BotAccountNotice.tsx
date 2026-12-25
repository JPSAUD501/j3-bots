// SPDX-License-Identifier: AGPL-3.0-or-later
import { botAccountState } from "@j3-bots/client-runtime/presentation";
import type { Bot, EngineStatus } from "@j3-bots/contracts";
import { useI18n } from "../app/context";
import { Fold } from "./Fold";
import { Banner } from "./ui/banner";
import { Button } from "./ui/button";

/**
 * Above a bot's composer, while the AI account it runs on was removed or is
 * turned off (decision 0108): that it cannot work, and, where the bot can be
 * edited, a way to put it on another AI. Nothing while its account runs.
 */
export function BotAccountNotice({
  bot,
  engine,
  onChoose,
}: {
  readonly bot: Bot;
  readonly engine: EngineStatus | null;
  /** Opens the bot's form with the model picker open; absent where there is no form. */
  readonly onChoose: (() => void) | undefined;
}) {
  const { t } = useI18n();
  const state = botAccountState(engine, bot.model);
  const { name } = bot.profile;
  const account =
    engine?.providers.find((provider) => provider.id === bot.model.providerId)?.name ??
    bot.model.providerId;
  return (
    <div role="status">
      <Fold key={bot.id}>
        {state !== "ok" && (
          <div className="pb-2">
            <Banner
              place="inset"
              actions={
                onChoose === undefined ? undefined : (
                  <Button size="sm" onClick={onChoose}>
                    {t("botAccount.choose")}
                  </Button>
                )
              }
            >
              {state === "gone"
                ? t("botAccount.gone", { name })
                : t("botAccount.off", { account, name })}
            </Banner>
          </div>
        )}
      </Fold>
    </div>
  );
}
