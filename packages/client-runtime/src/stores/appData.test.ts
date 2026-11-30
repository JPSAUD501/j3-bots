// SPDX-License-Identifier: AGPL-3.0-or-later
import { type AppRecord, AppRecordId, BotId, CommandId, Sequence } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at } from "../../test/fixtures.ts";
import {
  applyFrame,
  applyOutcome,
  diffViews,
  emptyAppData,
  type PendingWrite,
  viewOf,
} from "./appData.ts";

const milk = AppRecordId.make("rec_milk00000000");
const eggs = AppRecordId.make("rec_eggs00000000");
const lia = { _tag: "bot", botId: BotId.make("lia") } as const;

const record = (id: AppRecordId, fields: AppRecord["fields"], rev = 1): AppRecord => ({
  id,
  collection: "items",
  fields,
  rev,
  createdAt: at("2026-11-20T10:00:00Z"),
  updatedAt: at("2026-11-20T10:00:00Z"),
  createdBy: lia,
  updatedBy: lia,
});

const write = (ops: PendingWrite["ops"], commandId = "write-1"): PendingWrite => ({
  commandId: CommandId.make(commandId),
  version: 1,
  ops,
  at: at("2026-11-20T11:00:00Z"),
});

const snapshot = (sequence: number, records: ReadonlyArray<AppRecord>) =>
  applyFrame(emptyAppData, { _tag: "snapshot", sequence: Sequence.make(sequence), records });

describe("applyFrame", () => {
  it("keeps the last sequence to resume after, and adds each change to what it holds", () => {
    const start = snapshot(4, [record(milk, { name: "Milk", done: false })]);
    const next = applyFrame(start, {
      _tag: "changed",
      sequence: Sequence.make(5),
      upsert: [record(eggs, { name: "Eggs" })],
      remove: [],
    });
    expect(next.sequence).toBe(5);
    expect([...next.confirmed.keys()]).toEqual([milk, eggs]);
  });

  it("starts over from a snapshot past a gap: what it no longer has is gone", () => {
    const held = snapshot(4, [record(milk, { name: "Milk" }), record(eggs, { name: "Eggs" })]);
    const after = applyFrame(held, {
      _tag: "snapshot",
      sequence: Sequence.make(90),
      records: [record(eggs, { name: "Eggs" }, 3)],
    });
    expect(after.sequence).toBe(90);
    expect([...after.confirmed.values()].map(({ id, rev }) => [id, rev])).toEqual([[eggs, 3]]);
  });

  it("keeps the newer record when an answer came before its frame", () => {
    const answered = applyOutcome(snapshot(4, [record(milk, { done: false })]), {
      records: [record(milk, { done: true }, 2)],
      removed: [],
    });
    const late = applyFrame(answered, {
      _tag: "changed",
      sequence: Sequence.make(5),
      upsert: [record(milk, { done: false, name: "Milk" }, 1)],
      remove: [],
    });
    expect(late.confirmed.get(milk)?.fields).toEqual({ done: true });
  });

  it("does not bring back a record this device removed until a frame removes it too", () => {
    const removed = applyOutcome(snapshot(4, [record(milk, {})]), { records: [], removed: [milk] });
    const older = applyFrame(removed, {
      _tag: "changed",
      sequence: Sequence.make(5),
      upsert: [record(milk, { name: "Milk" }, 2)],
      remove: [],
    });
    expect(older.confirmed.has(milk)).toBe(false);
    const confirmed = applyFrame(older, {
      _tag: "changed",
      sequence: Sequence.make(6),
      upsert: [],
      remove: [milk],
    });
    expect(confirmed.removedHere.size).toBe(0);
  });
});

describe("viewOf", () => {
  it("draws pending writes over what the server confirmed, as the server would apply them", () => {
    const model = snapshot(1, [record(milk, { name: "Milk", count: 1 }), record(eggs, {})]);
    const view = viewOf(model, [
      write([
        { op: "increment", id: milk, field: "count", by: 2 },
        {
          op: "create",
          collection: "items",
          id: AppRecordId.make("rec_bread0000000"),
          fields: { name: "Bread" },
        },
        { op: "remove", id: eggs },
      ]),
    ]);
    expect([...view.values()].map(({ id, fields, pending }) => [id, fields, pending])).toEqual([
      [milk, { name: "Milk", count: 3 }, true],
      ["rec_bread0000000", { name: "Bread" }, true],
    ]);
    expect(view.get(milk)?.updatedBy).toEqual({ _tag: "operator" });
  });
});

describe("diffViews", () => {
  const model = snapshot(1, [record(milk, { done: false })]);
  const patch = write([{ op: "patch", id: milk, fields: { done: true } }]);

  it("tells a change of this device's as its own, and its confirmation as no change", () => {
    const before = viewOf(model, []);
    const drawn = viewOf(model, [patch]);
    expect(diffViews(before, drawn, true).changes).toEqual([
      { kind: "put", id: milk, by: { _tag: "operator" }, local: true, fields: { done: true } },
    ]);
    const answered = applyOutcome(model, {
      records: [{ ...record(milk, { done: true }, 2), updatedBy: { _tag: "operator" } }],
      removed: [],
    });
    const confirmed = diffViews(drawn, viewOf(answered, []), true);
    expect(confirmed.changes).toEqual([]);
    expect(confirmed.upsert.map(({ pending, rev }) => [pending, rev])).toEqual([[false, 2]]);
  });

  it("undoes a refused write as a change of this device's", () => {
    const drawn = viewOf(model, [patch]);
    expect(diffViews(drawn, viewOf(model, []), true).changes).toEqual([
      { kind: "put", id: milk, by: lia, local: true, fields: { done: false } },
    ]);
  });

  it("names nobody for a removal the stream reports", () => {
    const gone = applyFrame(model, {
      _tag: "changed",
      sequence: Sequence.make(2),
      upsert: [],
      remove: [milk],
    });
    expect(diffViews(viewOf(model, []), viewOf(gone, []), false).changes).toEqual([
      { kind: "remove", id: milk, by: null, local: false, fields: { done: false } },
    ]);
  });
});
