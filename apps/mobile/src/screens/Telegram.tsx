// SPDX-License-Identifier: AGPL-3.0-or-later
import { telegramChatUrl } from "@j3-bots/client-runtime/presentation";
import type { TelegramUsername } from "@j3-bots/contracts";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { ExternalLink, MessagesSquare } from "lucide-react-native";
import { View } from "react-native";
import { Connecting } from "../components/ConnectionLine.tsx";
import { Icon } from "../components/Icon.tsx";
import { HeaderButton, ScreenHeader } from "../components/ScreenHeader.tsx";
import { Gone } from "../conversation/ConversationView.tsx";
import { useI18n } from "../i18n.ts";
import type { Screens } from "../navigation.tsx";
import { openInTelegram } from "../telegram/telegram.ts";
import { TelegramHistory } from "../telegram/TelegramHistory.tsx";
import { useRosterItem } from "./rosterItem.ts";

type Props = NativeStackScreenProps<Screens, "telegram">;

/**
 * A bot's Telegram conversation on its own screen, over the bot's
 * conversation as its details are: Back returns to it. Its header names the
 * bot on Telegram, with its @, and opens the chat in Telegram.
 */
export function TelegramScreen({ navigation, route }: Props) {
  const { botId, at } = route.params;
  const found = useRosterItem({ _tag: "bot", botId });
  if (found._tag === "loading") return <Connecting />;
  if (found._tag === "gone" || found.item._tag !== "bot") {
    return (
      <View className="flex-1 bg-background">
        <Gone onBack={() => navigation.popTo("roster")} />
      </View>
    );
  }
  const { bot, telegram } = found.item;
  return (
    <View className="flex-1 bg-background">
      <TelegramHeader
        name={bot.profile.name}
        username={telegram?.username ?? null}
        onBack={navigation.goBack}
      />
      <TelegramHistory key={bot.id} bot={bot} summary={telegram ?? null} at={at} />
    </View>
  );
}

/** Back, the speech bubbles, "{name} on Telegram" over its @, and ↗ to the chat in Telegram. */
function TelegramHeader({
  name,
  username,
  onBack,
}: {
  readonly name: string;
  /** Null once the bot is off Telegram: its history stays, and there is no chat to open. */
  readonly username: TelegramUsername | null;
  readonly onBack: () => void;
}) {
  const { t } = useI18n();
  return (
    <ScreenHeader
      title={t("telegram.history.title", { name })}
      subtitle={username === null ? null : `@${username}`}
      picture={
        <View className="size-7 items-center justify-center rounded-md bg-muted">
          <Icon icon={MessagesSquare} color="accent-muted-foreground" />
        </View>
      }
      onBack={onBack}
      backLabel={t("telegram.history.close")}
      actions={
        username !== null && (
          <HeaderButton
            role="link"
            icon={ExternalLink}
            label={t("telegram.history.openInTelegram")}
            onPress={() => openInTelegram(telegramChatUrl(username))}
          />
        )
      }
    />
  );
}
