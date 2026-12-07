// SPDX-License-Identifier: AGPL-3.0-or-later
import { dateTimeFormat } from "@j3-bots/client-runtime/presentation";
import { useI18n } from "../../../app/context";

// The days the history and the downloads pages list their rows by.

export interface Day<A> {
  /** The day's own key, as the system's calendar has it. */
  readonly key: string;
  /** A moment in the day. */
  readonly at: number;
  readonly rows: ReadonlyArray<A>;
}

/** `rows`, the latest first, in the days of the system's calendar. */
export const byDay = <A extends { readonly at: number }>(
  rows: ReadonlyArray<A>,
): ReadonlyArray<Day<A>> => {
  const days: Array<{ key: string; at: number; rows: Array<A> }> = [];
  for (const row of rows) {
    const date = new Date(row.at);
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    const last = days.at(-1);
    if (last?.key === key) last.rows.push(row);
    else days.push({ key, at: row.at, rows: [row] });
  }
  return days;
};

/** A day as a page heads it: today, yesterday, or its date. */
export function useDayName() {
  const { t, locale } = useI18n();
  const date = dateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return (at: number) => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const today = start.getTime();
    start.setDate(start.getDate() - 1);
    if (at >= today) return t("desktopBrowser.library.history.today");
    if (at >= start.getTime()) return t("desktopBrowser.library.history.yesterday");
    return date.format(at);
  };
}
