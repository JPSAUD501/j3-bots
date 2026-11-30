// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TelegramWidget } from "@j3-bots/contracts";
import { widgetSummary } from "@j3-bots/i18n";
import { View } from "react-native";
import { useI18n } from "../i18n.ts";
import { Text } from "../text.tsx";

/**
 * A widget a bot drew in its Telegram message (decision 0137), as the
 * conversation's history keeps it: its title and what it held, in words.
 * Telegram alone draws and answers it, so here it is read, not tapped.
 */
export function WidgetSummaryCard({
  widget,
  maxWidth,
}: {
  readonly widget: TelegramWidget;
  readonly maxWidth: number;
}) {
  const i18n = useI18n();
  const { title, lines } = widgetSummary(widget, i18n);
  return (
    <View
      accessible
      style={{ maxWidth }}
      className="gap-1 self-start rounded-bubble border border-border bg-surface px-3.5 py-2.5"
    >
      <Text className="text-xs text-muted-foreground">{i18n.t("telegram.widget.label")}</Text>
      <Text className="text-sm font-medium text-foreground">{title}</Text>
      {lines.length > 0 && (
        <Text className="text-sm text-muted-foreground">{lines.join("\n")}</Text>
      )}
    </View>
  );
}
