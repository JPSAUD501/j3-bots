// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { RoutineId } from "./base.ts";
import { AppCollectionName, AppFieldName, BotAppId, BotAppName } from "./botApp.ts";

// ---------------------------------------------------------------------------
// A widget: a small block Telegram draws inside a bot's message in its
// Telegram conversation (decision 0137), from one of J3 Bots' fixed
// templates and the data the bot gave. The message's words stand beside it;
// the apps, which only read that conversation, show what the widget holds
// as a summary. A live widget (a routine, an app's list) names what it shows
// and reads it again when Telegram asks; the others hold their data.
// ---------------------------------------------------------------------------

/** The most characters of a widget's title, and of the search a result list answers. */
export const MAX_WIDGET_TITLE_LENGTH = 80;
/** The most bars of a chart. */
export const MAX_WIDGET_BARS = 12;
/** The most rows of a scoreboard. */
export const MAX_WIDGET_ROWS = 8;
/** The most results of a search. */
export const MAX_WIDGET_RESULTS = 5;
/** The most points of a route's sketch, and the fewest. */
export const MAX_WIDGET_POINTS = 60;
export const MIN_WIDGET_POINTS = 2;
/** The longest address a widget opens (Telegram's `openLink`, **Read** in Widgets, "Links"). */
export const MAX_WIDGET_LINK_LENGTH = 256;

const words = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));

/**
 * Telegram's own hosts, which `openLink` refuses, since `openTelegramLink`
 * opens them; their subdomains are refused with them.
 */
const TELEGRAM_HOSTS = ["t.me", "telegram.me", "telegram.dog"];

/**
 * An address a widget opens on a tap, after the person confirms it: https,
 * at most 256 characters, with no user name or password, not Telegram's own.
 */
export const WidgetLink = Schema.String.check(
  Schema.isMaxLength(MAX_WIDGET_LINK_LENGTH),
  Schema.makeFilter((value: string) => {
    if (!URL.canParse(value)) return "an absolute address";
    const url = new URL(value);
    if (url.protocol !== "https:") return "an https address";
    if (url.username !== "" || url.password !== "")
      return "an address with no user name or password";
    const host = url.hostname.toLowerCase();
    return (
      !TELEGRAM_HOSTS.some((telegram) => host === telegram || host.endsWith(`.${telegram}`)) ||
      "an address that is not Telegram's"
    );
  }),
);

export const WidgetBar = Schema.Struct({
  label: words(16),
  value: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type WidgetBar = typeof WidgetBar.Type;

export const WidgetScore = Schema.Struct({ name: words(24), score: Schema.Finite });
export type WidgetScore = typeof WidgetScore.Type;

export const WidgetResult = Schema.Struct({
  title: words(MAX_WIDGET_TITLE_LENGTH),
  url: WidgetLink,
  snippet: Schema.optionalKey(words(120)),
});
export type WidgetResult = typeof WidgetResult.Type;

/** A point of a route, in degrees. */
export const WidgetPoint = Schema.Struct({
  lat: Schema.Finite.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  lon: Schema.Finite.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
});
export type WidgetPoint = typeof WidgetPoint.Type;

/**
 * A widget, as its message keeps it. `routine` and `app` are live: the
 * widget shows the routine, or the first records of the app's collection,
 * as they are when Telegram asks, and a tap there runs or pauses the
 * routine, or checks a record. The routine's and the app's names are as
 * they were when it was sent, for the summary.
 */
export const TelegramWidget = Schema.Union([
  Schema.TaggedStruct("routine", { routineId: RoutineId, name: Schema.String }),
  Schema.TaggedStruct("chart", {
    title: words(MAX_WIDGET_TITLE_LENGTH),
    /** What the values count, as `R$` or `km`, shown with the largest. */
    unit: Schema.optionalKey(words(8)),
    bars: Schema.Array(WidgetBar).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_WIDGET_BARS)),
  }),
  Schema.TaggedStruct("scoreboard", {
    title: words(MAX_WIDGET_TITLE_LENGTH),
    rows: Schema.Array(WidgetScore).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_WIDGET_ROWS),
    ),
  }),
  Schema.TaggedStruct("search", {
    query: words(MAX_WIDGET_TITLE_LENGTH),
    results: Schema.Array(WidgetResult).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_WIDGET_RESULTS),
    ),
  }),
  Schema.TaggedStruct("route", {
    title: words(MAX_WIDGET_TITLE_LENGTH),
    points: Schema.Array(WidgetPoint).check(
      Schema.isMinLength(MIN_WIDGET_POINTS),
      Schema.isMaxLength(MAX_WIDGET_POINTS),
    ),
    from: Schema.optionalKey(words(24)),
    to: Schema.optionalKey(words(24)),
    /** A line under the title, as the time it takes. */
    note: Schema.optionalKey(words(80)),
  }),
  Schema.TaggedStruct("app", {
    appId: BotAppId,
    name: BotAppName,
    collection: AppCollectionName,
    /** The text field each item is shown by. */
    label: AppFieldName,
    /** The boolean field a tap turns on or off. */
    check: AppFieldName,
  }),
]);
export type TelegramWidget = typeof TelegramWidget.Type;
