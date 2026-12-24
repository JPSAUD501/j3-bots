// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId, HandoffState, ScreenRunEntry } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import type {
  EventLine,
  RoutineChange,
  RoutineChanges,
  TeammateRun,
} from "../presentation/eventLine.ts";
import { teamNoticeLine } from "./pairs.ts";
import { pinsLine } from "./pins.ts";
import {
  eventInWords,
  eventStopText,
  pageInWords,
  pageStopText,
  scheduleInWords,
} from "./schedule.ts";
import type { PresentationContext } from "./status.ts";
import { dividerTime } from "./time.ts";
import { listFormat, numberFormat } from "../presentation/intl.ts";
import { millisBetween, shortDuration } from "../presentation/time.ts";

/** The glyph a line leads with when no bot's face does. */
export type EventIcon =
  | "routine"
  | "webhook"
  | "paused"
  | "deleted"
  | "message"
  | "room"
  | "app"
  | "pin"
  | "screen";

/** What a line leads with: the other bot's face, or a glyph. */
export type EventLead =
  | { readonly _tag: "bot"; readonly botId: BotId }
  | { readonly _tag: "icon"; readonly icon: EventIcon };

/** A stretch of the sentence; a name or a title is `strong`, drawn in medium weight. */
export interface EventRun {
  readonly text: string;
  readonly strong: boolean;
  /** Where it starts in the sentence, which tells it from the other runs. */
  readonly at: number;
}

/** A word on how something stands, after the sentence: `blocked` when it went wrong. */
export interface EventMark {
  readonly text: string;
  readonly tone: "waiting" | "blocked" | "quiet";
}

export interface EventLineWords {
  readonly lead: EventLead;
  /** The sentence, in runs. */
  readonly runs: ReadonlyArray<EventRun>;
  /** How it stands, when that is worth a word on the line itself. */
  readonly status: EventMark | null;
  /** A second line under the sentence, such as what a new version of an app changed. */
  readonly detail: string | null;
  /** The sentence and its status as one, as a screen reader reads the line. */
  readonly label: string;
}

/** Where a sentence's value goes, so it comes back apart from the words around it. */
interface Slot<K extends string> {
  readonly key: K;
}
const NAME: Slot<"name"> = { key: "name" };
const BOT: Slot<"bot"> = { key: "bot" };
const TARGET: Slot<"target"> = { key: "target" };
const VERSION: Slot<"version"> = { key: "version" };
const EXTENSION: Slot<"extension"> = { key: "extension" };
const SITE: Slot<"site"> = { key: "site" };

/** A sentence split around its values, each value a strong run but those named `plain`. */
const runsOf = <K extends string>(
  parts: ReadonlyArray<string | Slot<K>>,
  values: Readonly<Record<K, string>>,
  plain: ReadonlyArray<K> = [],
): ReadonlyArray<EventRun> => {
  const runs: EventRun[] = [];
  let at = 0;
  for (const part of parts) {
    const text = typeof part === "string" ? part : values[part.key];
    runs.push({ text, strong: typeof part !== "string" && !plain.includes(part.key), at });
    at += text.length;
  }
  return runs;
};

const textOf = (runs: ReadonlyArray<EventRun>) => runs.map((run) => run.text).join("");

/** Where a teammate message stands, when that is anything but sent. */
function stateMark(state: HandoffState, i18n: I18n): EventMark | null {
  switch (state) {
    case "sent":
      return null;
    case "not-delivered":
      return { text: i18n.t("handoff.notDelivered"), tone: "blocked" };
    case "stopped":
      return { text: i18n.t("handoff.stopped"), tone: "quiet" };
    case "unconfirmed":
      return { text: i18n.t("handoff.unconfirmed"), tone: "quiet" };
  }
}

/**
 * The marks a teammate message carries: where it stands (`stateMark`). An
 * urgent message carries none: `urgent` only says it woke the teammate.
 */
export function handoffMarks(
  message: { readonly state: HandoffState },
  i18n: I18n,
): ReadonlyArray<EventMark> {
  const state = stateMark(message.state, i18n);
  return state === null ? [] : [state];
}

/**
 * A routine of a line that tells several, as their list says it under its
 * name: when it runs, as the change saved it, in words, or the expression
 * itself when there are none. Null for one deleted, which runs no more.
 */
export function routineChangeDetail(
  change: RoutineChange,
  ctx: PresentationContext,
): string | null {
  if (change.change === "deleted") return null;
  if (change._tag === "event-routine-change") {
    return eventInWords(change.trigger, change.connector, ctx.i18n);
  }
  if (change._tag === "watch-routine-change") return pageInWords(change.trigger, ctx.i18n);
  const { trigger } = change;
  return scheduleInWords(trigger, ctx) ?? (trigger._tag === "schedule" ? trigger.cron : null);
}

type RunKey = "teammates.wrote" | "teammates.heard" | "teammates.heardSeveral" | "teammates.talked";

/** The sentence a run's line says, by what the bot did in it. */
const runKey = (run: TeammateRun): RunKey => {
  switch (run.direction) {
    case "sent":
      return "teammates.wrote";
    case "received":
      return run.pairs.length === 1 ? "teammates.heard" : "teammates.heardSeveral";
    case "both":
      return "teammates.talked";
  }
};
const NAMES: Slot<"names"> = { key: "names" };

/**
 * A run of teammate messages: "Wrote to Wren", "Wren wrote", "Talked with
 * Wren and Pip · 4 messages", each teammate's name strong, led by the first
 * one's face. Its status counts the messages that never reached their
 * teammate.
 */
function teammateWords(run: TeammateRun, ctx: PresentationContext): Pieces {
  const { i18n } = ctx;
  const [first] = run.pairs;
  const sentence = i18n.pluralParts<RunKey, Slot<"names">>(runKey(run), run.entries.length, {
    names: NAMES,
  });
  // A deleted teammate that opens the sentence is named as a sentence starts.
  const opens = sentence[0] === NAMES;
  const names = run.pairs.map(
    (pair, index) =>
      ctx.botName(pair.peer) ??
      i18n.t(opens && index === 0 ? "bot.unknown" : "eventLine.deletedBot"),
  );
  const list = listFormat(i18n.locale, { type: "conjunction" }).formatToParts(names);
  const runs: EventRun[] = [];
  let at = 0;
  const add = (text: string, strong: boolean) => {
    runs.push({ text, strong, at });
    at += text.length;
  };
  for (const part of sentence) {
    if (typeof part === "string") add(part, false);
    else for (const item of list) add(item.value, item.type === "element");
  }
  return {
    // A deleted teammate has no face to show.
    lead:
      ctx.botName(first.peer) === null
        ? { _tag: "icon", icon: "message" }
        : { _tag: "bot", botId: first.peer },
    runs,
    status:
      run.undelivered === 0
        ? null
        : { text: i18n.plural("teammates.undelivered", run.undelivered), tone: "blocked" },
  };
}

function routineWords(changes: RoutineChanges, ctx: PresentationContext): Pieces {
  const { i18n } = ctx;
  const [first, ...rest] = changes;
  const { change, trigger, name } = first;
  const icon: EventIcon =
    change === "deleted"
      ? "deleted"
      : change === "paused"
        ? "paused"
        : rest.length === 0 && trigger._tag === "webhook"
          ? "webhook"
          : "routine";
  const lead = { _tag: "icon", icon } as const;
  if (rest.length === 0) {
    const key = {
      created: "eventLine.routineCreated",
      updated: "eventLine.routineUpdated",
      paused: "eventLine.routinePaused",
      resumed: "eventLine.routineResumed",
      deleted: "eventLine.routineDeleted",
    } as const satisfies Record<typeof change, string>;
    const parts = i18n.parts<(typeof key)[typeof change], Slot<"name">>(key[change], {
      name: NAME,
    });
    return { lead, runs: runsOf(parts, { name }), status: null };
  }
  const key = {
    created: "eventLine.routinesCreated",
    updated: "eventLine.routinesUpdated",
    paused: "eventLine.routinesPaused",
    resumed: "eventLine.routinesResumed",
    deleted: "eventLine.routinesDeleted",
  } as const satisfies Record<typeof change, string>;
  // A run is two routines or more. Several have no one name to stand out; the line opens them, named.
  return {
    lead,
    runs: [{ text: i18n.plural(key[change], changes.length), strong: false, at: 0 }],
    status: null,
  };
}

/** What a line says and leads with. */
export function eventLineWords(line: EventLine, ctx: PresentationContext): EventLineWords {
  const words = linePieces(line, ctx);
  const sentence = textOf(words.runs);
  const detail = line._tag === "app-version" ? line.entry.app.note : null;
  const said =
    words.status === null
      ? sentence
      : ctx.i18n.t("eventLine.withStatus", { line: sentence, status: words.status.text });
  return {
    ...words,
    detail,
    label: detail === null ? said : ctx.i18n.t("eventLine.withDetail", { line: said, detail }),
  };
}

type Pieces = Omit<EventLineWords, "label" | "detail">;

function linePieces(line: EventLine, ctx: PresentationContext): Pieces {
  const { i18n } = ctx;
  switch (line._tag) {
    case "teammates":
      return teammateWords(line.run, ctx);
    case "routines":
      return routineWords(line.changes, ctx);
    case "routine-paused": {
      const parts = i18n.parts<"eventLine.routineUnreadable", Slot<"name">>(
        "eventLine.routineUnreadable",
        { name: NAME },
      );
      return {
        lead: { _tag: "icon", icon: "paused" },
        runs: runsOf(parts, { name: line.entry.notice.name }),
        status: null,
      };
    }
    case "event-routine": {
      const { entry } = line;
      if (entry.change !== "stopped") {
        // A change this client does not know: the routine changed, in some way.
        const parts = i18n.parts<"eventLine.routineUpdated", Slot<"name">>(
          "eventLine.routineUpdated",
          { name: NAME },
        );
        return {
          lead: { _tag: "icon", icon: "routine" },
          runs: runsOf(parts, { name: entry.name }),
          status: null,
        };
      }
      const parts = i18n.parts<"eventLine.routineStopped", Slot<"name">>(
        "eventLine.routineStopped",
        { name: NAME },
      );
      const reason =
        entry._tag === "event-routine-change"
          ? eventStopText(entry.stopped ?? "unknown", entry.connector, i18n)
          : pageStopText(entry.stopped ?? "unknown", i18n);
      return {
        lead: { _tag: "icon", icon: "paused" },
        runs: runsOf(parts, { name: entry.name }),
        status: reason === null ? null : { text: reason, tone: "blocked" },
      };
    }
    case "operator-named": {
      const { botId, name } = line.entry.notice;
      const bot = ctx.botName(botId);
      const parts = i18n.parts<"eventLine.operatorNamed", Slot<"bot" | "name">>(
        "eventLine.operatorNamed",
        { bot: BOT, name: NAME },
      );
      return {
        lead: bot === null ? { _tag: "icon", icon: "message" } : { _tag: "bot", botId },
        runs: runsOf(parts, { name, bot: bot ?? i18n.t("bot.unknown") }),
        status: null,
      };
    }
    case "look-changed": {
      // "Davi changed Pedro's look": the new look leads, both names strong.
      const { botId, targetId } = line.entry.notice;
      const parts = i18n.parts<"eventLine.lookChanged", Slot<"bot" | "target">>(
        "eventLine.lookChanged",
        { bot: BOT, target: TARGET },
      );
      return {
        lead:
          ctx.botName(targetId) === null
            ? { _tag: "icon", icon: "message" }
            : { _tag: "bot", botId: targetId },
        runs: runsOf(parts, {
          bot: ctx.botName(botId) ?? i18n.t("bot.unknown"),
          target: ctx.botName(targetId) ?? i18n.t("bot.unknown"),
        }),
        status: null,
      };
    }
    case "team": {
      // "Scout started Support", "Made by Scout for Support": the bot's and the room's names strong.
      const { notice } = line.entry;
      const runs: EventRun[] = [];
      let at = 0;
      for (const part of teamNoticeLine(notice, ctx).parts) {
        const text = typeof part === "string" ? part : part.name;
        runs.push({ text, strong: typeof part !== "string", at });
        at += text.length;
      }
      return {
        lead:
          notice.botId === null || ctx.botName(notice.botId) === null
            ? { _tag: "icon", icon: "room" }
            : { _tag: "bot", botId: notice.botId },
        runs,
        status: null,
      };
    }
    case "app-version": {
      // "Lia published version 3 of Shopping list", the bot's and the app's names strong.
      const { author, app } = line.entry;
      const bot = ctx.botName(author.botId);
      const parts = i18n.parts<"eventLine.appVersion", Slot<"bot" | "name" | "version">>(
        "eventLine.appVersion",
        { bot: BOT, name: NAME, version: VERSION },
      );
      return {
        lead: bot === null ? { _tag: "icon", icon: "app" } : { _tag: "bot", botId: author.botId },
        runs: runsOf(
          parts,
          {
            bot: bot ?? i18n.t("bot.unknown"),
            name: app.name,
            version: numberFormat(i18n.locale).format(app.version),
          },
          ["version"],
        ),
        status: null,
      };
    }
    case "pins": {
      const { notice } = line.entry;
      const runs: EventRun[] = [];
      let at = 0;
      for (const run of pinsLine(notice, ctx).runs) {
        runs.push({ ...run, at });
        at += run.text.length;
      }
      return {
        lead:
          ctx.botName(notice.botId) === null
            ? { _tag: "icon", icon: "pin" }
            : { _tag: "bot", botId: notice.botId },
        runs,
        status: null,
      };
    }
    case "extension-site": {
      const { botId, extension, site, on } = line.entry.notice;
      const bot = ctx.botName(botId);
      const key = on ? "eventLine.extensionSiteOn" : "eventLine.extensionSiteOff";
      const parts = i18n.parts<typeof key, Slot<"bot" | "extension" | "site">>(key, {
        bot: BOT,
        extension: EXTENSION,
        site: SITE,
      });
      return {
        lead: bot === null ? { _tag: "icon", icon: "message" } : { _tag: "bot", botId },
        runs: runsOf(parts, { bot: bot ?? i18n.t("bot.unknown"), extension, site }),
        status: null,
      };
    }
    case "screen-runs": {
      // "Helping Hand · 4 min", as a call is told of, or "Helping Hand · 3 times · 12 min".
      const { runs } = line;
      const duration = shortDuration(
        runs.reduce((total, run) => total + (screenRunLasted(run) ?? 0), 0),
        i18n,
      );
      const text = runs.some(({ status }) => status._tag === "live")
        ? i18n.t("eventLine.onScreenNow")
        : runs.length === 1
          ? i18n.t("eventLine.onScreen", { duration })
          : i18n.plural("eventLine.onScreenTimes", runs.length, { duration });
      return {
        lead: { _tag: "icon", icon: "screen" },
        runs: [{ text, strong: false, at: 0 }],
        status: null,
      };
    }
    case "member-joined": {
      // "Lia joined": the newcomer's face leads, its name strong.
      const { botId } = line.entry.notice;
      const bot = ctx.botName(botId);
      const parts = i18n.parts<"eventLine.memberJoined", Slot<"bot">>("eventLine.memberJoined", {
        bot: BOT,
      });
      return {
        lead: bot === null ? { _tag: "icon", icon: "room" } : { _tag: "bot", botId },
        runs: runsOf(parts, { bot: bot ?? i18n.t("bot.unknown") }),
        status: null,
      };
    }
    case "room-named": {
      // "Scout named the room Launch crew", both names strong.
      const { botId, name } = line.entry.notice;
      const bot = ctx.botName(botId);
      const parts = i18n.parts<"eventLine.roomNamed", Slot<"bot" | "name">>("eventLine.roomNamed", {
        bot: BOT,
        name: NAME,
      });
      return {
        lead: bot === null ? { _tag: "icon", icon: "room" } : { _tag: "bot", botId },
        runs: runsOf(parts, { bot: bot ?? i18n.t("bot.unknown"), name }),
        status: null,
      };
    }
  }
}

/** How long a time on the person's screen took, in ms; null while it goes on. */
const screenRunLasted = ({ startedAt, status }: ScreenRunEntry): number | null =>
  status._tag === "live" ? null : millisBetween(startedAt, status.at);

/** One of the times a line lists the bot was on the person's screen: when, and for how long. */
export function screenRunRow(
  run: ScreenRunEntry,
  ctx: PresentationContext,
): { readonly when: string; readonly lasted: string } {
  const lasted = screenRunLasted(run);
  return {
    when: dividerTime(run.startedAt, ctx),
    lasted:
      lasted === null ? ctx.i18n.t("eventLine.screenRunNow") : shortDuration(lasted, ctx.i18n),
  };
}
