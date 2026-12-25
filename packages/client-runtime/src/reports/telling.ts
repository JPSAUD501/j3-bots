// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BotId, type ClientTelemetryEvent, roundedMillis } from "@j3-bots/contracts";
import type { J3Client } from "../client.ts";
import type { Readable } from "../Store.ts";
import type { Synced } from "../stores/synced.ts";
import type { ClientReport } from "./errorReport.ts";

// Telling the server how this client runs: the errors it met and how its
// processes ended, held on the device until the server says usage data is
// on, and how long the person waited. Whether anything goes is the store's
// to say (`UsageData.record`): off, what is held is deleted unsent. The web
// page loads this once it is up, so a schema imported here would split the
// code its first load shares: the client reads a report (`usageEvent`).

/** Where a device holds reports, as JSON, until its server says whether it takes them. */
export interface HeldReports {
  /** Takes all of them out: none is left behind, told or not. */
  readonly take: () => ReadonlyArray<unknown>;
  /** Calls `listener` as one more is held; answers a function that stops it. */
  readonly onHeld: (listener: () => void) => () => void;
}

type Timed = Extract<ClientTelemetryEvent, { readonly event: "client.timed" }>;
type Measure = Timed["properties"]["measure"];

/** The most a device tells of one measure in a day: enough to say what is slow, and no diary. */
const MOST_A_DAY = 20;
const DAY = 24 * 60 * 60_000;
/** A bot that shows no sign for this long was not slow to react: something else happened. */
const REACTION_WITHIN = 2 * 60_000;
/** What is measured before the server's settings are read waits, no more than this. */
const MOST_WAITING = 10;

export interface Telling {
  /** The person waited `ms` for `measure`; `cold` when nothing was kept from before. */
  readonly took: (measure: Measure, ms: number, cold: boolean) => void;
  /** Tells `report`, as JSON, when it is a wait another part of the app measured; else false. */
  readonly timed: (report: unknown) => boolean;
  /** The person sent `botId` a message now: its first sign of life is timed. */
  readonly sent: (botId: BotId) => void;
  /** The person left: what they were waiting for is no longer timed. */
  readonly left: () => void;
  readonly stop: () => void;
}

/**
 * Tells `j3`'s server what `held` holds and what this client measures, for as
 * long as the client runs. `now` is a clock that only goes forward, in
 * milliseconds.
 */
export const tellReports = (
  j3: Pick<J3Client, "connection" | "roster" | "recordUsage" | "usageEvent"> & {
    readonly settings: Readable<Synced<unknown>>;
  },
  held: HeldReports,
  now: () => number,
): Telling => {
  let waiting: ReadonlyArray<Timed> = [];
  const days = new Map<Measure, { readonly since: number; readonly told: number }>();
  const reacting = new Map<BotId, number>();
  /** When the network, or the app itself, came back, until the roster is current again. */
  let back: number | null = null;
  const connection = () => j3.connection.get()._tag;
  const away = () => connection() === "offline" || connection() === "background";
  let wasAway = away();

  const settled = () => {
    const settings = j3.settings.get();
    return settings._tag === "ready" && !settings.stale;
  };
  const tell = () => {
    if (!settled()) return;
    for (const report of held.take()) {
      const event = j3.usageEvent(report);
      if (event !== null) j3.recordUsage(event);
    }
    const measured = waiting;
    waiting = [];
    for (const each of measured) j3.recordUsage(each);
  };

  const wait = (event: Timed) => {
    const { measure } = event.properties;
    const at = now();
    const day = days.get(measure);
    const current = day !== undefined && at - day.since < DAY ? day : { since: at, told: 0 };
    if (current.told >= MOST_A_DAY || waiting.length >= MOST_WAITING) return;
    days.set(measure, { ...current, told: current.told + 1 });
    waiting = [...waiting, event];
    tell();
  };
  /** Whether `report` is a wait, which then waits with the others. */
  const timed: Telling["timed"] = (report) => {
    const event = j3.usageEvent(report);
    if (event?.event !== "client.timed") return false;
    wait(event);
    return true;
  };
  const took: Telling["took"] = (measure, ms, cold) => {
    timed({
      event: "client.timed",
      properties: { measure, ms: roundedMillis(ms), cold },
    } satisfies ClientReport);
  };

  const stateOf = (botId: BotId) => {
    const roster = j3.roster.get();
    if (roster._tag !== "ready") return undefined;
    const item = roster.value.find((each) => each._tag === "bot" && each.bot.id === botId);
    return item?._tag === "bot" ? item.bot.state._tag : undefined;
  };

  const left = () => {
    reacting.clear();
    back = null;
  };

  const look = () => {
    const isAway = away();
    if (isAway) left();
    else if (wasAway) back = now();
    wasAway = isAway;
    const roster = j3.roster.get();
    if (back !== null && connection() === "connected" && roster._tag === "ready" && !roster.stale) {
      took("reconnect", now() - back, false);
      back = null;
    }
    for (const [botId, at] of reacting) {
      const state = stateOf(botId);
      const passed = now() - at;
      if (state === "idle" && passed < REACTION_WITHIN) continue;
      reacting.delete(botId);
      if ((state === "thinking" || state === "working") && passed < REACTION_WITHIN) {
        took("first-reaction", passed, false);
      }
    }
  };

  const stops = [
    j3.settings.subscribe(tell),
    held.onHeld(tell),
    j3.connection.subscribe(look),
    j3.roster.subscribe(look),
  ];
  tell();
  return {
    took,
    timed,
    sent: (botId) => {
      // A bot at work already shows a sign of life: there is nothing to wait for.
      if (connection() === "connected" && stateOf(botId) === "idle") reacting.set(botId, now());
    },
    left,
    stop: () => {
      for (const stop of stops) stop();
    },
  };
};
