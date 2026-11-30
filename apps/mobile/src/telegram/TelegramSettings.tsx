// SPDX-License-Identifier: AGPL-3.0-or-later
import type { IntentResult } from "@j3-bots/client-runtime";
import { useJ3Client } from "@j3-bots/client-runtime/react";
import type {
  TelegramAccount,
  TelegramBot,
  TelegramHub,
  TelegramLink,
  TelegramStatus,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { useState } from "react";
import { View } from "react-native";
import { BotAvatar } from "../components/avatar/BotAvatar.tsx";
import { PendingButton, Quiet, Section, SkeletonRows } from "../components/form.tsx";
import { useConfirm } from "../confirm.tsx";
import { useBots, usePresentation } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { useSay } from "../toast.tsx";
import { Button } from "../ui.tsx";
import { hubNeedsYou, openInTelegram, stateWord, useTelegram } from "./telegram.ts";
import { TokenForm } from "./TokenForm.tsx";

/**
 * Settings' Telegram page, on a server that has Telegram: the hub, made in
 * BotFather and pasted here; then, once there is one, the account it links,
 * the bots on Telegram with how each fares, and turning Telegram off, which
 * asks first since it forgets every token at once.
 */
export function TelegramSettings() {
  const telegram = useTelegram();
  if (telegram === null) return null;
  if (telegram._tag === "loading") {
    return (
      <Section open>
        <SkeletonRows />
      </Section>
    );
  }
  const status = telegram.value;
  return (
    <>
      <HubSection hub={status.hub} />
      {status.hub !== null && (
        <>
          {/* A link works once: linking, or unlinking, starts from no link. */}
          <AccountSection
            key={status.account === null ? "unlinked" : "linked"}
            account={status.account}
          />
          <BotsSection bots={status.bots} miniApps={status.miniApps} />
        </>
      )}
      {isSetUp(status) && <TurnOffSection />}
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

/**
 * The hub: how to make one and its token while there is none; then its @,
 * whether it creates the bots' Telegram bots, how it fares when it does not
 * work, with the token field open when a new token fixes it, and otherwise
 * Use another hub, which opens it.
 */
function HubSection({ hub }: { readonly hub: TelegramHub | null }) {
  const i18n = usePresentation().i18n;
  const { t } = i18n;
  const client = useJ3Client();
  const [replacing, setReplacing] = useState(false);
  const save = client.telegram.setHub;
  if (hub === null) {
    return (
      <Section open title={t("telegram.settings.hub")}>
        <Quiet>{t("telegram.settings.hubHelp")}</Quiet>
        <TokenForm save={save} />
      </Section>
    );
  }
  const trouble =
    hub.state === "active" ? null : stateWord({ state: hub.state, blocked: false }, i18n);
  return (
    <Section open title={t("telegram.settings.hub")}>
      <View className="gap-0.5">
        <Text className="text-base text-foreground">
          {t("telegram.settings.hubIs", { username: hub.username })}
        </Text>
        <Text className="text-sm text-muted-foreground">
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

/**
 * The person's account: Link my account makes a link, which a second button
 * opens in Telegram (a link past its ten minutes is made again first); once
 * linked, who it is and Unlink, which asks first.
 */
function AccountSection({ account }: { readonly account: TelegramAccount | null }) {
  const { t } = usePresentation().i18n;
  const client = useJ3Client();
  const confirm = useConfirm();
  const run = useRun();
  const [link, setLink] = useState<TelegramLink | null>(null);
  const startLink = () =>
    client.telegram.startLink().then((result) => {
      const started = run(result);
      if (started !== null) setLink(started);
      return started;
    });
  const openLink = async (): Promise<void> => {
    const current =
      link !== null && DateTime.toEpochMillis(link.expiresAt) > Date.now()
        ? link
        : await startLink();
    if (current !== null) openInTelegram(current.url);
  };
  if (account !== null) {
    return (
      <Section open title={t("telegram.settings.account")}>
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
  return (
    <Section open title={t("telegram.settings.account")}>
      <Quiet>{t("telegram.settings.linkHelp")}</Quiet>
      <View className="items-start">
        {link === null ? (
          <PendingButton
            variant="primary"
            label={t("telegram.settings.link")}
            onPress={() => startLink().then(() => undefined)}
          />
        ) : (
          <PendingButton
            variant="primary"
            label={t("telegram.settings.linkOpen")}
            onPress={openLink}
          />
        )}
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
    <Section open title={t("telegram.settings.bots")}>
      {bots.length === 0 ? (
        <Quiet>{t("telegram.settings.noBots")}</Quiet>
      ) : (
        bots.map((bot) => <BotRow key={bot.botId} telegram={bot} />)
      )}
      <Quiet>{t(miniApps ? "telegram.settings.miniApps" : "telegram.settings.noMiniApps")}</Quiet>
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
