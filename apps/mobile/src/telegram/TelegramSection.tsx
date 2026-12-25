// SPDX-License-Identifier: AGPL-3.0-or-later
import type { IntentResult } from "@j3-bots/client-runtime";
import {
  type TelegramPlace,
  telegramChatUrl,
  telegramPlace,
} from "@j3-bots/client-runtime/presentation";
import { useJ3Client } from "@j3-bots/client-runtime/react";
import type { Bot, TelegramBot, TelegramLink } from "@j3-bots/contracts";
import { useNavigation } from "@react-navigation/native";
import { Ban, type LucideIcon, MessagesSquare, Unlink } from "lucide-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";
import { PendingButton, Section, SkeletonRows } from "../components/form.tsx";
import { Icon } from "../components/Icon.tsx";
import { useConfirm } from "../confirm.tsx";
import type { Navigation } from "../navigation.tsx";
import { usePresentation } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { useSay } from "../toast.tsx";
import { Button } from "../ui.tsx";
import { openInTelegram, useTelegram } from "./telegram.ts";
import { TokenForm } from "./TokenForm.tsx";

/**
 * The bot's place on Telegram, in its details, on a server that has
 * Telegram: always there, even while the conversation's header has no
 * Telegram button, with the one step that moves it on (`telegramPlace`).
 */
export function TelegramSection({ bot }: { readonly bot: Bot }) {
  const { t } = usePresentation().i18n;
  const telegram = useTelegram();
  if (telegram === null) return null;
  return (
    <Section title={t("telegram.name")}>
      {telegram._tag === "loading" ? (
        <SkeletonRows count={1} />
      ) : (
        <Place bot={bot} place={telegramPlace(telegram.value, bot.id)} />
      )}
    </Section>
  );
}

/** A link the hub made, opened in Telegram, or the usual failure. */
function useOpenLink() {
  const { t } = usePresentation().i18n;
  const say = useSay();
  return (result: IntentResult<TelegramLink>) => {
    if (result._tag === "failed") say(t("telegram.failed"));
    else openInTelegram(result.value.url);
  };
}

/** An intent that says, in a toast, when it did not go through. */
function useRun() {
  const { t } = usePresentation().i18n;
  const say = useSay();
  return (result: IntentResult) => {
    if (result._tag === "failed") say(t("telegram.failed"));
  };
}

function Place({ bot, place }: { readonly bot: Bot; readonly place: TelegramPlace }) {
  const { t } = usePresentation().i18n;
  const client = useJ3Client();
  const navigation = useNavigation<Navigation>();
  const openLink = useOpenLink();
  const name = bot.profile.name;
  const toSettings = () => navigation.navigate("settingsPage", { page: "telegram", sub: null });
  switch (place._tag) {
    case "not-set-up":
      return (
        <Line icon={MessagesSquare} text={t("telegram.details.notSetUp")}>
          <Button variant="secondary" label={t("telegram.details.setUp")} onPress={toSettings} />
        </Line>
      );
    case "not-linked":
      return (
        <Line icon={MessagesSquare} text={t("telegram.details.notLinked")}>
          <Button variant="secondary" label={t("telegram.details.link")} onPress={toSettings} />
        </Line>
      );
    case "not-on":
      return place.managed ? (
        <Line icon={MessagesSquare} text={t("telegram.details.notOn", { name })}>
          <PendingButton
            variant="primary"
            label={t("telegram.details.add", { name })}
            onPress={() => client.telegram.addBot(bot.id).then(openLink)}
          />
        </Line>
      ) : (
        <>
          <Line
            icon={MessagesSquare}
            text={t("telegram.details.notOn", { name })}
            under={t("telegram.details.unmanaged", { name })}
          />
          <TokenForm save={(token) => client.telegram.setBotToken(bot.id, token)} />
        </>
      );
    case "creating":
      return (
        <Line icon={MessagesSquare} text={t("telegram.details.creating")}>
          <PendingButton
            label={t("telegram.details.openAgain")}
            onPress={() => client.telegram.addBot(bot.id).then(openLink)}
          />
        </Line>
      );
    case "on":
      return <OnTelegram bot={bot} telegram={place.bot} />;
  }
}

/**
 * The bot on Telegram: its @, how it fares there with what fixes it, its
 * conversation there, the chat in Telegram, and taking it off, which asks
 * first.
 */
function OnTelegram({ bot, telegram }: { readonly bot: Bot; readonly telegram: TelegramBot }) {
  const { t } = usePresentation().i18n;
  const client = useJ3Client();
  const navigation = useNavigation<Navigation>();
  const confirm = useConfirm();
  const run = useRun();
  const name = bot.profile.name;
  const chat = telegramChatUrl(telegram.username);
  const revoked = !telegram.blocked && telegram.state === "token-revoked";
  const trouble = telegram.blocked
    ? { icon: Ban, text: t("telegram.details.blocked") }
    : telegram.state === "token-revoked"
      ? {
          icon: Unlink,
          text: telegram.managed
            ? t("telegram.details.revokedManaged")
            : t("telegram.details.revokedOwn"),
        }
      : telegram.state === "conflict"
        ? { icon: Unlink, text: t("telegram.details.conflict") }
        : telegram.state === "unreachable"
          ? { icon: Unlink, text: t("telegram.details.unreachable") }
          : null;
  return (
    <>
      <Line
        icon={trouble?.icon ?? MessagesSquare}
        blocked={trouble !== null}
        text={t("telegram.details.on", { username: telegram.username })}
        under={trouble?.text ?? null}
      >
        {revoked && telegram.managed && (
          <PendingButton
            variant="primary"
            label={t("telegram.details.reconnect")}
            onPress={() => client.telegram.reconnectBot(bot.id).then(run)}
          />
        )}
        <Button
          variant="secondary"
          label={t("telegram.details.see")}
          onPress={() => navigation.navigate("telegram", { botId: bot.id })}
        />
        <Button
          variant="secondary"
          label={t("telegram.history.openInTelegram")}
          onPress={() => openInTelegram(chat)}
        />
      </Line>
      {revoked && !telegram.managed && (
        <TokenForm save={(token) => client.telegram.setBotToken(bot.id, token)} />
      )}
      <View className="items-start">
        <Button
          variant="quiet"
          label={t("telegram.details.remove")}
          onPress={() =>
            confirm({
              title: t("telegram.details.remove"),
              body: t(
                telegram.managed
                  ? "telegram.details.removeConfirm"
                  : "telegram.details.removeConfirmOwn",
                { name, username: telegram.username },
              ),
              cancel: t("telegram.cancel"),
              confirm: t("telegram.details.remove"),
              onConfirm: () => void client.telegram.removeBot(bot.id).then(run),
            })
          }
        />
      </View>
    </>
  );
}

/**
 * One state of the bot on Telegram: its icon, what it is, why it stopped
 * when it did, and what moves it on.
 */
function Line({
  icon,
  text,
  under = null,
  blocked = false,
  children,
}: {
  readonly icon: LucideIcon;
  readonly text: string;
  readonly under?: string | null;
  /** Telegram stopped reaching the bot: the icon and `under` take the blocked color. */
  readonly blocked?: boolean;
  readonly children?: ReactNode;
}) {
  return (
    <View className="flex-row items-start gap-3">
      <View className="pt-0.5">
        <Icon icon={icon} color={blocked ? "accent-blocked" : "accent-muted-foreground"} />
      </View>
      <View className="min-w-0 flex-1 gap-2">
        <View className="gap-0.5">
          <Text className="text-base text-foreground">{text}</Text>
          {under !== null && (
            <Text className={`text-sm ${blocked ? "text-blocked" : "text-muted-foreground"}`}>
              {under}
            </Text>
          )}
        </View>
        {children !== undefined && <View className="flex-row flex-wrap gap-2">{children}</View>}
      </View>
    </View>
  );
}
