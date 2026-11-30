// SPDX-License-Identifier: AGPL-3.0-or-later
import { telegramChatUrl } from "@j3-bots/client-runtime/presentation";
import type { TelegramUsername } from "@j3-bots/contracts";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { ChevronLeft, ExternalLink, MessagesSquare } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Connecting } from "../components/ConnectionLine.tsx";
import { Icon } from "../components/Icon.tsx";
import { Gone } from "../conversation/ConversationView.tsx";
import { useI18n } from "../i18n.ts";
import type { Screens } from "../navigation.tsx";
import { PressScale } from "../press.tsx";
import { openInTelegram } from "../telegram/telegram.ts";
import { TelegramHistory } from "../telegram/TelegramHistory.tsx";
import { Text } from "../text.tsx";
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

/** Back, the speech-bubbles, "{name} on Telegram" over its @, and ↗ to the chat in Telegram. */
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
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top }}>
      <View className="min-h-12 flex-row items-center gap-1 border-b border-border px-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("telegram.history.close")}
          onPress={onBack}
          className="size-11 items-center justify-center"
        >
          <Icon icon={ChevronLeft} size={20} color="accent-foreground" />
        </Pressable>
        <View className="min-w-0 flex-1 flex-row items-center gap-2 px-1.5 py-1">
          <View className="size-7 items-center justify-center rounded-md bg-muted">
            <Icon icon={MessagesSquare} size={16} color="accent-muted-foreground" />
          </View>
          <View className="min-w-0 flex-1">
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              className="text-base font-medium text-foreground"
            >
              {t("telegram.history.title", { name })}
            </Text>
            {username !== null && (
              <Text numberOfLines={1} className="text-2xs text-muted-foreground">
                @{username}
              </Text>
            )}
          </View>
        </View>
        {username !== null && (
          <PressScale
            depth="round"
            accessibilityRole="link"
            accessibilityLabel={t("telegram.history.openInTelegram")}
            onPress={() => openInTelegram(telegramChatUrl(username))}
            className="size-11 items-center justify-center rounded-pill active:bg-muted"
          >
            <Icon icon={ExternalLink} size={20} color="accent-foreground" />
          </PressScale>
        )}
      </View>
    </View>
  );
}
