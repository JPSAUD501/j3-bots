// SPDX-License-Identifier: AGPL-3.0-or-later
import { MAX_WIDGET_DATA_BYTES } from "@j3-bots/channel-telegram";
import type {
  AppCollectionSpec,
  AppRecord,
  Routine,
  TelegramWidget,
  WidgetPoint,
} from "@j3-bots/contracts";
import { botPalette, hexColor, resolveAvatar } from "@j3-bots/design-tokens";
import type { I18n } from "@j3-bots/i18n";
import * as DateTime from "effect/DateTime";

// What a widget's template draws from (decision 0137): its chat state, JSON
// of at most `MAX_WIDGET_DATA_BYTES`, which the server writes when it sends
// the widget and after a tap changes what a live one shows, and the answers
// to its queries, which carry a live widget's fields again as they are now.
// Pure: the bytes Telegram is given are tested apart from the Bot API. The
// state holds what the widget shows and nothing else: never a secret, and
// never words of the conversation.

/** A value of a widget's state, as JSON. */
type Value =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<Value>
  | { readonly [k: string]: Value };

/** A widget's state, or one of its answers. */
export type WidgetState = { readonly [field: string]: Value };

/** How many bytes `text` is in UTF-8, as Telegram counts a widget's data. */
export const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length;

/** `state` as the chat state or answer Telegram is given. */
export const stateText = (state: WidgetState): string => JSON.stringify(state);

/** Whether `state` fits a widget's chat state, and an answer. */
export const fits = (state: WidgetState): boolean =>
  utf8Bytes(stateText(state)) <= MAX_WIDGET_DATA_BYTES;

/** The bot's color in the light and the dark scheme, as hex, which a widget takes. */
export const botColors = (avatarColor: string): readonly [string, string] => {
  const themed = botPalette[resolveAvatar({ shape: "dome", color: avatarColor }).color];
  return [hexColor(themed.light), hexColor(themed.dark)];
};

/** The labels a live widget shows, in the person's language. */
const routineLabels = ({ t }: I18n): WidgetState => ({
  run: t("telegram.widget.run"),
  pause: t("telegram.widget.pause"),
  resume: t("telegram.widget.resume"),
  next: t("telegram.widget.next"),
  paused: t("telegram.widget.paused"),
  never: t("telegram.widget.never"),
  no: t("telegram.widget.refused"),
  gone: t("telegram.widget.gone"),
  late: t("telegram.widget.late"),
  err: t("telegram.failed"),
});

const appLabels = ({ t }: I18n): WidgetState => ({
  no: t("telegram.widget.refused"),
  gone: t("telegram.widget.gone"),
  late: t("telegram.widget.late"),
  err: t("telegram.failed"),
});

const iso = (time: DateTime.Utc | null): string | null =>
  time === null ? null : DateTime.formatIso(time);

/** A routine's fields as its widget shows them now. */
export const routineFields = (routine: Routine, { t }: I18n): WidgetState => {
  const last = routine.lastRun;
  return {
    n: routine.name,
    on: routine.enabled,
    nx: iso(routine.nextRunAt),
    lt: last === null ? null : iso(last.startedAt),
    ls: last === null ? "" : t(`telegram.widget.lastRun.${last.status}`),
  };
};

/** A record's value of `field` to order by: a field of its own, or when it was made or changed. */
const orderValue = (record: AppRecord, field: string): string | number | boolean | null => {
  if (field === "createdAt") return record.createdAt.epochMilliseconds;
  if (field === "updatedAt") return record.updatedAt.epochMilliseconds;
  return record.fields[field] ?? null;
};

/**
 * A collection's records in the order its app lists them (`AppCollectionSpec.order`,
 * as the app's page sorts them): by its field, records without one last,
 * then by when they were made, then by id.
 */
export const ordered = (
  records: ReadonlyArray<AppRecord>,
  order: AppCollectionSpec["order"],
): ReadonlyArray<AppRecord> =>
  records.toSorted((a, b) => {
    if (order !== undefined) {
      const x = orderValue(a, order.field);
      const y = orderValue(b, order.field);
      if (x === null && y !== null) return 1;
      if (y === null && x !== null) return -1;
      if (x !== null && y !== null && x !== y) {
        const by =
          typeof x === "string" && typeof y === "string" ? x.localeCompare(y) : x < y ? -1 : 1;
        if (by !== 0) return order.direction === "desc" ? -by : by;
      }
    }
    const made = a.createdAt.epochMilliseconds - b.createdAt.epochMilliseconds;
    return made !== 0 ? made : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

/** The longest an item's label is in an app's widget, in characters. */
const ITEM_LABEL_LENGTH = 40;

/** The most items an app's widget lists. */
const MAX_ITEMS = 8;

/**
 * An app's fields as its widget shows them now: the collection's first
 * records by `label`, each checked by `check`, as many as fit beside
 * `around` (the rest of the chat state), and the words for its counts.
 */
export const appFields = (
  input: {
    readonly name: string;
    readonly records: ReadonlyArray<AppRecord>;
    readonly label: string;
    readonly check: string;
    readonly around: WidgetState;
  },
  i18n: I18n,
): WidgetState => {
  const { records, label, check } = input;
  const done = records.filter((record) => record.fields[check] === true).length;
  const items = records.slice(0, MAX_ITEMS).map((record): Value => {
    const text = record.fields[label];
    const shown = typeof text === "string" && text.trim() !== "" ? text.trim() : "…";
    return [
      record.id,
      [...shown].slice(0, ITEM_LABEL_LENGTH).join(""),
      record.fields[check] === true,
    ];
  });
  const counts =
    records.length === 0
      ? i18n.t("telegram.widget.empty")
      : i18n.t("telegram.widget.itemsDone", {
          items: i18n.plural("telegram.widget.items", records.length),
          done: String(done),
        });
  const fieldsOf = (shown: number): WidgetState => {
    const left = records.length - shown;
    return {
      n: input.name,
      s: counts,
      k: items.slice(0, shown),
      m: left > 0 ? i18n.plural("telegram.widget.more", left) : "",
    };
  };
  let shown = items.length;
  while (shown > 0 && !fits({ ...input.around, ...fieldsOf(shown) })) shown -= 1;
  return fieldsOf(shown);
};

/** The box a route's sketch is drawn in, as the template's `viewBox` frames it. */
const ROUTE_WIDTH = 1000;
const ROUTE_HEIGHT = 600;

/**
 * A route's points in the sketch's box, as `[x, y, …]` in whole units: the
 * map's own proportions at the route's latitude (equirectangular), fit and
 * centred, north up. A route of one place sits in the middle.
 */
const projectRoute = (points: ReadonlyArray<WidgetPoint>): ReadonlyArray<number> => {
  const meanLat = points.reduce((sum, point) => sum + point.lat, 0) / points.length;
  const shrink = Math.cos((meanLat * Math.PI) / 180);
  const xs = points.map((point) => point.lon * shrink);
  const ys = points.map((point) => -point.lat);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  const scale =
    spanX === 0 && spanY === 0
      ? 0
      : Math.min(
          spanX === 0 ? Infinity : ROUTE_WIDTH / spanX,
          spanY === 0 ? Infinity : ROUTE_HEIGHT / spanY,
        );
  const offsetX = (ROUTE_WIDTH - spanX * scale) / 2;
  const offsetY = (ROUTE_HEIGHT - spanY * scale) / 2;
  return xs.flatMap((x, index) => [
    Math.round(offsetX + (x - minX) * scale),
    Math.round(offsetY + ((ys[index] ?? 0) - minY) * scale),
  ]);
};

/** What a widget's state holds besides its fields: the bot's colors and its labels. */
export const envelopeOf = (
  widget: TelegramWidget,
  colors: readonly [string, string],
  i18n: I18n,
): WidgetState => {
  switch (widget._tag) {
    case "routine":
      return { c: colors, l: routineLabels(i18n) };
    case "app":
      return { c: colors, l: appLabels(i18n) };
    case "search":
      return { c: colors, l: { open: i18n.t("telegram.widget.open") } };
    default:
      return { c: colors };
  }
};

/** The fields of a widget that holds its data, as its template reads them. */
export const staticFields = (
  widget: Exclude<TelegramWidget, { readonly _tag: "routine" | "app" }>,
): WidgetState => {
  switch (widget._tag) {
    case "chart":
      return {
        t: widget.title,
        ...(widget.unit === undefined ? {} : { u: widget.unit }),
        b: widget.bars.map((bar) => [bar.label, bar.value]),
      };
    case "scoreboard":
      return { t: widget.title, r: widget.rows.map((row) => [row.name, row.score]) };
    case "search":
      return {
        t: widget.query,
        r: widget.results.map((result) => [result.title, result.url, result.snippet ?? ""]),
      };
    case "route":
      return {
        t: widget.title,
        ...(widget.note === undefined ? {} : { n: widget.note }),
        ...(widget.from === undefined ? {} : { f: widget.from }),
        ...(widget.to === undefined ? {} : { o: widget.to }),
        p: projectRoute(widget.points),
      };
  }
};
