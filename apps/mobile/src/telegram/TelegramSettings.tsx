// SPDX-License-Identifier: AGPL-3.0-or-later
import type { IntentResult } from "@j3-bots/client-runtime";
import { hubNeedsYou } from "@j3-bots/client-runtime/presentation";
import { useJ3Client } from "@j3-bots/client-runtime/react";
import type { TelegramAccount, TelegramBot, TelegramHub, TelegramStatus } from "@j3-bots/contracts";
import { useState } from "react";
import { View } from "react-native";
import { BotAvatar } from "../components/avatar/BotAvatar.tsx";
import { Quiet, Section, SkeletonRows } from "../components/form.tsx";
import { AfterRows, Rows } from "../components/Rows.tsx";
import { useConfirm } from "../confirm.tsx";
import { useBots, usePresentation } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { useSay } from "../toast.tsx";
import { Button } from "../ui.tsx";
import { stateWord, useTelegram } from "./telegram.ts";
import { TelegramSetup } from "./TelegramSetup.tsx";
import { TokenForm } from "./TokenForm.tsx";

/**
 * Settings' Telegram page, on a server that has Telegram: setting it up,
 * step by step (`TelegramSetup`), until the account is linked; then the hub,
 * the account it links, the bots on Telegram with how each fares, and
 * turning Telegram off, which asks first since it forgets every token at once.
 */
export function TelegramSettings() {
  const telegram = useTelegram();
  if (telegram === null) return null;
  if (telegram._tag === "loading") {
    return (
      <Section>
        <SkeletonRows />
      </Section>
    );
  }
  const { hub, account, bots, miniApps } = telegram.value;
  const setUp = hub !== null && account !== null;
  return (
    <>
      {setUp ? (
        <>
          <HubSection hub={hub} />
          <AccountSection account={account} />
        </>
      ) : (
        <SetupSection hub={hub} />
      )}
      {(setUp || bots.length > 0) && <BotsSection bots={bots} miniApps={miniApps} />}
      {isSetUp(telegram.value) && (
        <AfterRows>
          <TurnOffSection />
        </AfterRows>
      )}
    </>
  );
}

const isSetUp = (status: TelegramStatus): boolean =>
  status.hub !== null || status.account !== null || status.bots.length > 0;

/** An intent that says, in a toast, when it did not go through. */
function useRun() {
  const { t } = usePresentation().i18n;
  const say = useSay();
  return <A,>(result: IntentResult<A>): A | null => {
    if (result._tag === "done") return result.value;
    say(t("telegram.failed"));
    return null;
  };
}

/** Setting Telegram up, while the account is not linked. */
function SetupSection({ hub }: { readonly hub: TelegramHub | null }) {
  const { t } = usePresentation().i18n;
  return (
    <Section title={t("telegram.setup.title")}>
      <TelegramSetup hub={hub} />
    </Section>
  );
}

/**
 * The hub: its @, whether it creates the bots' Telegram bots, how it fares
 * when it does not work, with the token field open when a new token fixes
 * it, and otherwise Use another hub, which opens it.
 */
function HubSection({ hub }: { readonly hub: TelegramHub }) {
  const i18n = usePresentation().i18n;
  const { t } = i18n;
  const client = useJ3Client();
  const [replacing, setReplacing] = useState(false);
  const save = client.telegram.setHub;
  const trouble =
    hub.state === "active" ? null : stateWord({ state: hub.state, blocked: false }, i18n);
  return (
    <Section title={t("telegram.settings.hub")}>
      <View className="gap-0.5">
        <Text className="text-base text-foreground">
          {t("telegram.settings.hubIs", { username: hub.username })}
        </Text>
        <Text className={`text-sm ${hub.canManageBots ? "text-muted-foreground" : "text-blocked"}`}>
          {hub.canManageBots ? t("telegram.settings.managed") : t("telegram.settings.unmanaged")}
        </Text>
        {trouble !== null && <Text className="text-sm text-blocked">{trouble}</Text>}
      </View>
      {replacing || hubNeedsYou(hub) ? (
        <TokenForm
          hint={t("telegram.settings.hubHelp")}
          save={save}
          onSaved={() => setReplacing(false)}
        />
      ) : (
        <View className="items-start">
          <Button
            variant="secondary"
            label={t("telegram.settings.replaceHub")}
            onPress={() => setReplacing(true)}
          />
        </View>
      )}
    </Section>
  );
}

/** The linked account: who it is, and Unlink, which asks first. */
function AccountSection({ account }: { readonly account: TelegramAccount }) {
  const { t } = usePresentation().i18n;
  const client = useJ3Client();
  const confirm = useConfirm();
  const run = useRun();
  return (
    <Section title={t("telegram.settings.account")}>
      <Text className="text-base text-foreground">
        {account.username === null
          ? t("telegram.settings.linkedAs", { name: account.name })
          : t("telegram.settings.linkedAsUsername", {
              name: account.name,
              username: account.username,
            })}
      </Text>
      <View className="items-start">
        <Button
          variant="secondary"
          label={t("telegram.settings.unlink")}
          onPress={() =>
            confirm({
              title: t("telegram.settings.unlink"),
              body: t("telegram.settings.unlinkConfirm"),
              cancel: t("telegram.cancel"),
              confirm: t("telegram.settings.unlink"),
              onConfirm: () => void client.telegram.unlink().then(run),
            })
          }
        />
      </View>
    </Section>
  );
}

/**
 * Each bot on Telegram, by its name and @, with how its Telegram bot fares;
 * and the address Telegram opens their panels and apps from, or why it can't.
 */
function BotsSection({
  bots,
  miniApps,
}: {
  readonly bots: ReadonlyArray<TelegramBot>;
  readonly miniApps: boolean;
}) {
  const { t } = usePresentation().i18n;
  return (
    <Section title={t("telegram.settings.bots")}>
      <Rows
        items={bots}
        keyOf={(bot) => bot.botId}
        empty={<Quiet>{t("telegram.settings.noBots")}</Quiet>}
      >
        {(bot) => <BotRow telegram={bot} />}
      </Rows>
      <AfterRows>
        <Quiet>{t(miniApps ? "telegram.settings.miniApps" : "telegram.settings.noMiniApps")}</Quiet>
      </AfterRows>
    </Section>
  );
}

function BotRow({ telegram }: { readonly telegram: TelegramBot }) {
  const i18n = usePresentation().i18n;
  const bot = useBots().get(telegram.botId);
  const working = telegram.state === "active" && !telegram.blocked;
  return (
    <View className="flex-row items-center gap-3 rounded-md border border-border px-3 py-2">
      {bot !== undefined && (
        <BotAvatar avatar={bot.profile.avatar} seed={bot.id} state="idle" size={32} />
      )}
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-base text-foreground">
          {bot?.profile.name ?? `@${telegram.username}`}
        </Text>
        <Text
          numberOfLines={1}
          className={`text-sm ${working ? "text-muted-foreground" : "text-blocked"}`}
        >
          {bot === undefined
            ? stateWord(telegram, i18n)
            : `@${telegram.username} · ${stateWord(telegram, i18n)}`}
        </Text>
      </View>
    </View>
  );
}

/** Turn off Telegram, ruled off below the rest: it forgets the hub, the account and every token. */
function TurnOffSection() {
  const { t } = usePresentation().i18n;
  const client = useJ3Client();
  const confirm = useConfirm();
  const run = useRun();
  return (
    <Section apart>
      <View className="items-start">
        <Button
          variant="destructive"
          label={t("telegram.settings.turnOff")}
          onPress={() =>
            confirm({
              title: t("telegram.settings.turnOff"),
              body: t("telegram.settings.turnOffConfirm"),
              cancel: t("telegram.cancel"),
              confirm: t("telegram.settings.turnOff"),
              onConfirm: () => void client.telegram.disconnect().then(run),
            })
          }
        />
      </View>
    </Section>
  );
}
