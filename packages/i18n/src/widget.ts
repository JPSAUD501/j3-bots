// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TelegramWidget } from "@j3-bots/contracts";
import type { I18n } from "./i18n.ts";

/** What a widget holds, in words: a title and its lines. */
export interface WidgetSummary {
  readonly title: string;
  readonly lines: ReadonlyArray<string>;
}

/**
 * A widget of a bot's Telegram message (decision 0137) as words: what the
 * apps show of it in the Telegram conversation's history, and what Telegram
 * shows instead where it refuses the widget.
 */
export function widgetSummary(widget: TelegramWidget, { locale, t }: I18n): WidgetSummary {
  const number = new Intl.NumberFormat(locale);
  switch (widget._tag) {
    case "routine":
      return { title: widget.name, lines: [t("telegram.widget.summary.routine")] };
    case "app":
      return { title: widget.name, lines: [t("telegram.widget.summary.app")] };
    case "chart": {
      const unit = widget.unit === undefined ? "" : `${widget.unit} `;
      return {
        title: widget.title,
        lines: widget.bars.map((bar) => `${bar.label}: ${unit}${number.format(bar.value)}`),
      };
    }
    case "scoreboard":
      return {
        title: widget.title,
        lines: widget.rows.map((row) => `${row.name}: ${number.format(row.score)}`),
      };
    case "search":
      return {
        title: widget.query,
        lines: widget.results.map((result) => `${result.title} · ${result.url}`),
      };
    case "route": {
      const lines: Array<string> = [];
      if (widget.from !== undefined && widget.to !== undefined) {
        lines.push(t("telegram.widget.summary.ends", { from: widget.from, to: widget.to }));
      }
      if (widget.note !== undefined) lines.push(widget.note);
      lines.push(t("telegram.widget.summary.route"));
      return { title: widget.title, lines };
    }
  }
}
