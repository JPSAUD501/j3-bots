// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, type BotMoment, type BotState, EntryId } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { at } from "../../test/fixtures.ts";
import {
  avatarWork,
  botMood,
  closeTeammates,
  finishedAnswering,
  momentToPlay,
  pairKey,
  roomGlances,
} from "./personality.ts";

const start = at("2026-11-20T10:00:00Z");
const minutes = (n: number) => DateTime.toEpochMillis(start) + n * 60_000;
const idle: BotState = { _tag: "idle" };
const working: BotState = {
  _tag: "working",
  since: start,
  stalled: false,
  typing: false,
  retrying: false,
  activity: null,
  activityKind: null,
  tool: null,
  littleOnes: 0,
};
const finished = (fields: Partial<NonNullable<BotMoment["finished"]>>): BotMoment => ({
  finished: { at: start, asked: true, worked: 900, count: 3, ...fields },
  recovered: null,
});

describe("botMood", () => {
  it("is proud after work the operator asked for, and fades to calm, then sleepy", () => {
    const moment = finished({});
    const at = (n: number) => botMood({ state: idle, moment }, minutes(n))?.name ?? null;
    expect(at(0)).toBe("proud");
    expect(at(10)).toBe(null);
    expect(at(25)).toBe("calm");
    expect(at(100)).toBe("sleepy");
  });

  it("is only content after a turn nobody asked for, or one that only answered", () => {
    expect(botMood({ state: idle, moment: finished({ asked: false }) }, minutes(1))?.name).toBe(
      "content",
    );
    expect(botMood({ state: idle, moment: finished({ worked: 0 }) }, minutes(1))?.name).toBe(
      "content",
    );
  });

  it("fades as the event behind it grows old", () => {
    const moment = finished({});
    const soon = botMood({ state: idle, moment }, minutes(1))?.strength ?? 0;
    const later = botMood({ state: idle, moment }, minutes(5))?.strength ?? 0;
    expect(later).toBeLessThan(soon);
    expect(later).toBeGreaterThan(0);
  });

  it("is relieved once a turn sets off again after a failure", () => {
    const moment: BotMoment = { finished: null, recovered: start };
    expect(botMood({ state: working, moment }, minutes(1))?.name).toBe("relieved");
    expect(botMood({ state: idle, moment }, minutes(5))).toBe(null);
  });

  it("grows focused deep in long work", () => {
    expect(botMood({ state: working, moment: null }, minutes(1))).toBe(null);
    expect(botMood({ state: working, moment: null }, minutes(10))).toEqual({
      name: "focused",
      strength: 1,
    });
  });

  it("shows none while it waits on the operator or is blocked", () => {
    const waiting: BotState = { _tag: "waiting", entryId: EntryId.make("q"), since: null };
    const blocked: BotState = { _tag: "blocked", failure: "usage-limit", retryAt: null };
    expect(botMood({ state: waiting, moment: finished({}) }, minutes(1))).toBe(null);
    expect(botMood({ state: blocked, moment: finished({}) }, minutes(1))).toBe(null);
  });
});

describe("avatarWork", () => {
  it("tells the work apart by the step the bot is on", () => {
    const on = (
      activityKind: Extract<BotState, { _tag: "working" }>["activityKind"],
      tool: Extract<BotState, { _tag: "working" }>["tool"] = null,
    ) => avatarWork({ ...working, activityKind, tool });
    expect(on("edit")).toBe("writing");
    expect(on("read")).toBe("reading");
    expect(on("command")).toBe("running");
    expect(on("search")).toBe("searching");
    expect(on("web")).toBe("browsing");
    expect(on("tool", "browser")).toBe("browsing");
    expect(on("tool", "schedule")).toBe(null);
    expect(avatarWork(idle)).toBe(null);
  });
});

describe("momentToPlay", () => {
  it("marks a first task, a milestone and a big task, only while fresh", () => {
    expect(momentToPlay(finished({ count: 1 }), minutes(0))?.poke).toBe("first");
    expect(momentToPlay(finished({ count: 25, asked: false }), minutes(0))?.poke).toBe("milestone");
    expect(momentToPlay(finished({}), minutes(0))?.poke).toBe("done");
    expect(momentToPlay(finished({}), minutes(2))).toBe(null);
  });

  it("marks no small task, and nothing for a turn that only answered", () => {
    expect(momentToPlay(finished({ worked: 60 }), minutes(0))).toBe(null);
    expect(momentToPlay(finished({ worked: 0, count: 10 }), minutes(0))).toBe(null);
  });

  it("composes the bot as it sets off again after a failure", () => {
    expect(momentToPlay({ finished: null, recovered: start }, minutes(0))).toEqual({
      key: `composed:${minutes(0)}`,
      poke: "composed",
    });
  });
});

describe("a room's members", () => {
  const [ana, bia, caio] = [BotId.make("ana"), BotId.make("bia"), BotId.make("caio")];

  it("look at the first member answering other than themselves", () => {
    expect(roomGlances([ana, bia, caio], [bia])).toEqual(
      new Map([
        [ana, bia],
        [caio, bia],
      ]),
    );
    expect(roomGlances([ana, bia], [ana, bia]).get(ana)).toBe(bia);
    expect(finishedAnswering([ana, bia], [bia])).toEqual([ana]);
  });

  it("greet the teammates they share two rooms with", () => {
    const close = closeTeammates([
      { members: [ana, bia, caio] },
      { members: [bia, ana] },
      { members: [caio, ana] },
      { members: [bia] },
    ]);
    expect([...close].toSorted()).toEqual([pairKey(ana, bia), pairKey(ana, caio)].toSorted());
  });
});
