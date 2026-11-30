// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TelegramWidget } from "@j3-bots/contracts";
import { widgetSummary } from "@j3-bots/i18n";
import { useI18n } from "../app/context";

/**
 * A widget a bot drew in its Telegram message (decision 0137), as the
 * conversation's history keeps it: its title and what it held, in words.
 * Telegram alone draws and answers it, so here it is read, not tapped.
 */
export function WidgetSummaryCard({ widget }: { readonly widget: TelegramWidget }) {
  const i18n = useI18n();
  const { title, lines } = widgetSummary(widget, i18n);
  return (
    <figure className="flex w-(--layout-card-width) max-w-full flex-col gap-1 rounded-bubble border border-border bg-surface px-3.5 py-2.5">
      <figcaption className="text-2xs text-muted-foreground">
        {i18n.t("telegram.widget.label")}
      </figcaption>
      <p className="text-sm font-medium break-words">{title}</p>
      {lines.length > 0 && (
        <p className="text-sm whitespace-pre-line break-words text-muted-foreground">
          {lines.join("\n")}
        </p>
      )}
    </figure>
  );
}
