// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MessageEntry } from "@j3-bots/contracts";
import { springs } from "@j3-bots/design-tokens";
import type { LucideIcon } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/Icon.tsx";
import { useI18n } from "../i18n.ts";
import { settleIn } from "../motion.ts";
import { useBotProfiles } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { OVERLAY_ELEVATION } from "../theme.ts";
import { Button } from "../ui.tsx";
import { AnimatedView } from "./animated.ts";
import { MessageText } from "./MessageText.tsx";

// What every app's frame on Android has around it, a connector's
// (`ConnectorAppCard.tsx`) or a bot's (`BotAppCard.tsx`): the buttons of its
// header, the line under it where it asks the person something, and the
// bots' new reply over it while it is full screen.

/** How far a pinned app sits from the conversation's top and sides, and how wide it gets, in dp. */
export const PIN_MARGIN = 8;
export const PIN_WIDTH = 560;

/** A button of an app's header, an icon at the touch target's size. */
export function HeaderButton({
  icon,
  label,
  onPress,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="size-11 items-center justify-center"
    >
      <Icon icon={icon} size="lg" color="accent-muted-foreground" />
    </Pressable>
  );
}

/** What an app asked of the person, and the two buttons that answer it. The app cannot reach this line. */
export function AskLine({
  text,
  yes,
  no,
  onAnswer,
}: {
  readonly text: string;
  readonly yes: string;
  readonly no: string;
  readonly onAnswer: (yes: boolean) => void;
}) {
  return (
    <View className="gap-2 border-t border-border px-3 py-2.5">
      <Text className="text-sm text-foreground">{text}</Text>
      <View className="flex-row justify-end gap-2">
        <Button label={no} variant="plain" onPress={() => onAnswer(false)} />
        <Button label={yes} variant="primary" onPress={() => onAnswer(true)} />
      </View>
    </View>
  );
}

/**
 * What the bots said since the app went full screen, over its lower part and
 * riding up with the composer, so the person reads it without closing the
 * app. Hidden until the next.
 */
export function ReplySheet({ replies }: { readonly replies: ReadonlyArray<MessageEntry> }) {
  const { t } = useI18n();
  const bots = useBotProfiles();
  const insets = useSafeAreaInsets();
  const latest = replies.at(-1) ?? null;
  const [hidden, setHidden] = useState<string | null>(null);
  if (latest === null || hidden === latest.id) return null;
  const name =
    latest.author._tag === "bot"
      ? (bots.get(latest.author.botId)?.profile.name ?? t("bot.unknown"))
      : null;
  return (
    <KeyboardStickyView
      offset={{ closed: 0, opened: insets.bottom }}
      style={{ position: "absolute", left: 12, right: 12, bottom: 12 }}
      pointerEvents="box-none"
    >
      <AnimatedView
        key={latest.id}
        entering={settleIn(springs.slide)}
        accessibilityLiveRegion="polite"
        style={{ elevation: OVERLAY_ELEVATION }}
        className="max-h-60 gap-1 rounded-bubble border border-border bg-surface p-3"
      >
        <View className="flex-row items-center gap-2">
          {name !== null && (
            <Text numberOfLines={1} className="flex-1 text-xs font-medium text-foreground">
              {name}
            </Text>
          )}
          <Button
            label={t("connectorApp.hideReply")}
            variant="quiet"
            onPress={() => setHidden(latest.id)}
          />
        </View>
        <ScrollView>
          <MessageText text={latest.text} mentionable={[]} className="text-foreground" />
        </ScrollView>
      </AnimatedView>
    </KeyboardStickyView>
  );
}
