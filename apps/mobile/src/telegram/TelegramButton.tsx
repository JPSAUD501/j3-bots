// SPDX-License-Identifier: AGPL-3.0-or-later
import { type TelegramButton as Shown, telegramButton } from "@j3-bots/client-runtime/presentation";
import type { BotId, TelegramSummary } from "@j3-bots/contracts";
import { useNavigation } from "@react-navigation/native";
import { MessagesSquare } from "lucide-react-native";
import { View } from "react-native";
import { Icon } from "../components/Icon.tsx";
import { useI18n } from "../i18n.ts";
import { useReducedMotion, useStep } from "../motion.ts";
import type { Navigation } from "../navigation.tsx";
import { PressScale } from "../press.tsx";

/** The dot's color for each state that has one. */
const dots = {
  unread: "bg-accent",
  live: "bg-success",
  waiting: "bg-waiting",
  stopped: "bg-blocked",
} as const satisfies Record<Exclude<Shown, "quiet">, string>;

/**
 * In a bot's conversation header while the bot is on Telegram: its
 * speech-bubbles, which open its Telegram conversation over this one. There
 * is no room for a label on a phone, so its dot says what is there: new from
 * the bot, the bot answering there now (it breathes), a card waiting for the
 * person (the bubbles take the waiting color too), or Telegram stopped
 * reaching it. Nothing new, no dot. A screen reader hears the same in words.
 */
export function TelegramButton({
  botId,
  name,
  summary,
}: {
  readonly botId: BotId;
  readonly name: string;
  readonly summary: TelegramSummary;
}) {
  const { t } = useI18n();
  const navigation = useNavigation<Navigation>();
  const shown = telegramButton(summary);
  const hint = {
    quiet: null,
    unread: t("telegram.button.unread", { name }),
    live: t("telegram.button.live", { name }),
    waiting: t("telegram.button.waiting", { name }),
    stopped: t("telegram.button.stopped", { name }),
  }[shown];
  return (
    <PressScale
      depth="round"
      accessibilityRole="button"
      accessibilityLabel={t("telegram.button.open", { name })}
      {...(hint === null ? {} : { accessibilityHint: hint })}
      onPress={() => navigation.push("telegram", { botId })}
      className="size-11 items-center justify-center rounded-pill active:bg-muted"
    >
      <Icon
        icon={MessagesSquare}
        size={20}
        color={
          shown === "waiting"
            ? "accent-waiting"
            : shown === "stopped"
              ? "accent-muted-foreground"
              : "accent-foreground"
        }
      />
      {shown !== "quiet" && <Dot className={dots[shown]} breathes={shown === "live"} />}
    </PressScale>
  );
}

function Dot({ className, breathes }: { readonly className: string; readonly breathes: boolean }) {
  const reduced = useReducedMotion();
  const step = useStep(1400, 8, breathes && !reduced);
  // 0 at rest, 1 at the breath's deepest, halfway through.
  const depth = breathes ? 1 - Math.abs(step - 4) / 4 : 0;
  return (
    <View
      style={{ opacity: 1 - 0.5 * depth, transform: [{ scale: 1 - 0.25 * depth }] }}
      className={`absolute end-2 top-2 size-2.5 rounded-pill border-2 border-background ${className}`}
    />
  );
}
