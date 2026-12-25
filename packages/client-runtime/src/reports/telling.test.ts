// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotState, ClientTelemetryEvent, RosterItem } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at, bot } from "../../test/fixtures.ts";
import type { ConnectionState } from "../connection/Connection.ts";
import { Cell } from "../Store.ts";
import { loading, markStale, ready, type Synced } from "../stores/synced.ts";
import { usageEvent } from "../stores/UsageData.ts";
import { type HeldReports, tellReports } from "./telling.ts";

const roster = (state?: BotState): Synced<ReadonlyArray<RosterItem>> =>
  ready([
    { _tag: "bot", bot: bot("Scout", state), lastEntry: null, lastActivityAt: null, unread: false },
  ]);

const ended = {
  event: "process.ended",
  properties: { process: "main-window", reason: "oom", ranFor: "1-24h", repeats: "0" },
};

/** A client whose stores and clock the test sets, holding `reports`, and what it told its server. */
const telling = (reports: ReadonlyArray<unknown> = []) => {
  const told: Array<ClientTelemetryEvent> = [];
  let kept = reports;
  let now = 0;
  const held: HeldReports = {
    take: () => {
      const all = kept;
      kept = [];
      return all;
    },
    onHeld: () => () => undefined,
  };
  const j3 = {
    connection: new Cell<ConnectionState>({ _tag: "connected" }),
    roster: new Cell(roster()),
    settings: new Cell<Synced<unknown>>(loading),
    recordUsage: (event: ClientTelemetryEvent) => void told.push(event),
    usageEvent,
  };
  return {
    j3,
    told,
    held: () => kept,
    after: (ms: number) => (now += ms),
    ...tellReports(j3, held, () => now),
  };
};

describe("telling the server how a client runs", () => {
  it("holds everything until the server has said what it takes, then lets go of all of it", () => {
    const here = telling([ended, { event: "error.caught", properties: { message: "Ana's" } }]);
    here.took("start", 812, true);
    // One that is a wait waits with the others; what is not is the caller's to hold.
    const shown = {
      event: "client.timed",
      properties: { measure: "start-app", ms: 640, cold: false },
    };
    expect([here.timed(shown), here.timed(ended)]).toEqual([true, false]);
    here.j3.settings.set(markStale(ready(null)));
    expect(here.told).toEqual([]);
    expect(here.held()).toHaveLength(2);

    here.j3.settings.set(ready(null));
    expect(here.told).toEqual([
      ended,
      { event: "client.timed", properties: { measure: "start", ms: 810, cold: true } },
      shown,
    ]);
    expect(here.held()).toEqual([]);
  });

  it("times a reconnection from the network's return to a roster that is current", () => {
    const here = telling();
    here.j3.settings.set(ready(null));
    here.j3.roster.set(markStale(roster()));
    here.j3.connection.set({ _tag: "offline" });
    here.after(60_000);
    here.j3.connection.set({ _tag: "connecting", attempt: 1 });
    here.after(300);
    here.j3.connection.set({ _tag: "connected" });
    here.after(100);
    here.j3.roster.set(roster());
    expect(here.told).toEqual([
      { event: "client.timed", properties: { measure: "reconnect", ms: 400, cold: false } },
    ]);
  });

  it("times a bot's first sign, and nothing for one already at work", () => {
    const here = telling();
    here.j3.settings.set(ready(null));
    const scout = bot("Scout").id;
    const since = at("2026-12-01T10:00:00Z");
    const thinking: BotState = {
      _tag: "thinking",
      since,
      stalled: false,
      typing: false,
      retrying: false,
    };
    here.sent(scout);
    here.after(250);
    here.j3.roster.set(roster(thinking));
    here.sent(scout);
    here.after(5_000);
    here.j3.roster.set(roster({ ...thinking, typing: true }));
    expect(here.told).toEqual([
      { event: "client.timed", properties: { measure: "first-reaction", ms: 250, cold: false } },
    ]);
  });
});
