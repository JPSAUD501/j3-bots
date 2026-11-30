// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import {
  AppRecordId,
  type AppSchema,
  type AppWriteOp,
  BotAppManifest,
  BotId,
  MAX_BOT_APP_RECORDS,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import {
  applyWrite,
  manifestProblems,
  migrateRecords,
  planMigration,
  type StoredRecord,
  valueProblem,
  type WriteBase,
} from "./appSchema.ts";

const manifest = Schema.decodeUnknownSync(BotAppManifest);
const lia = BotId.make("bot_lia0000000000000");
const at = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");

const shopping: AppSchema = {
  items: {
    fields: {
      name: { type: "text", required: true, maxLength: 80 },
      qty: { type: "number", integer: true, min: 0, default: 1 },
      done: { type: "boolean", default: false },
      aisle: { type: "choice", options: ["fruit", "bakery"] },
    },
    order: { field: "createdAt", direction: "asc" },
  },
};

const record = (
  id: string,
  fields: StoredRecord["fields"],
  collection = "items",
): StoredRecord => ({
  id: AppRecordId.make(id),
  collection,
  fields,
  rev: 1,
  createdAt: at,
  updatedAt: at,
  createdBy: null,
  updatedBy: null,
});

const base = (records: ReadonlyArray<StoredRecord> = [], schema = shopping): WriteBase => ({
  schema,
  found: new Map(records.map((r) => [r.id, r])),
  count: records.length,
  dataBytes: 0,
});

let next = 0;
const newId = () => AppRecordId.make(`rec_new${String(++next).padStart(10, "0")}`);
const write = (
  ops: ReadonlyArray<AppWriteOp>,
  records: ReadonlyArray<StoredRecord> = [],
  schema = shopping,
) => applyWrite(base(records, schema), ops, { _tag: "bot", botId: lia }, at, newId);

describe("valueProblem", () => {
  it("takes a real day and refuses one the calendar lacks", () => {
    assert.isNull(valueProblem({ type: "date" }, "2028-02-29"));
    assert.isNotNull(valueProblem({ type: "date" }, "2026-02-29"));
    assert.isNotNull(valueProblem({ type: "date" }, "2026-04-31"));
  });

  it("takes money as whole cents only", () => {
    assert.isNull(valueProblem({ type: "money", currency: "BRL" }, 1990));
    assert.isNotNull(valueProblem({ type: "money", currency: "BRL" }, 19.9));
  });
});

describe("manifestProblems", () => {
  it("names a default outside its choices, a reference to no collection and an order by no field", () => {
    const problems = manifestProblems(
      manifest({
        format: 1,
        name: "Trip",
        icon: "plane",
        collections: {
          stops: {
            fields: {
              kind: { type: "choice", options: ["city", "beach"], default: "mountain" },
              day: { type: "ref", collection: "days" },
            },
            order: { field: "when", direction: "asc" },
          },
        },
      }),
    );
    assert.strictEqual(problems.length, 3);
    assert.include(problems.join("\n"), "collections.stops.fields.kind.default");
    assert.include(problems.join("\n"), "refers to days");
    assert.include(problems.join("\n"), "order names when");
  });
});

describe("applyWrite", () => {
  it("fills in defaults on create", () => {
    const outcome = write([{ op: "create", collection: "items", fields: { name: "Bread" } }]);
    assert.strictEqual(outcome._tag, "applied");
    if (outcome._tag !== "applied") return;
    assert.deepStrictEqual(outcome.upserts[0]?.fields, { name: "Bread", qty: 1, done: false });
    assert.strictEqual(outcome.upserts[0]?.createdBy, lia);
    assert.isAbove(outcome.dataBytes, 0);
  });

  it("applies all operations or none: a later refusal leaves the earlier ones unapplied", () => {
    const bread = record("rec_bread00000000", { name: "Bread", qty: 1, done: false });
    const outcome = write(
      [
        { op: "patch", id: bread.id, fields: { done: true } },
        { op: "patch", id: bread.id, fields: { qty: -2 } },
      ],
      [bread],
    );
    assert.strictEqual(outcome._tag, "refused");
    if (outcome._tag !== "refused") return;
    assert.strictEqual(outcome.reason, "invalid");
    assert.include(outcome.detail, "ops[1]");
  });

  it("refuses a patch whose ifRev is behind, as a conflict", () => {
    const bread = { ...record("rec_bread00000000", { name: "Bread" }), rev: 3 };
    const outcome = write(
      [{ op: "patch", id: bread.id, fields: { done: true }, ifRev: 2 }],
      [bread],
    );
    assert.strictEqual(outcome._tag === "refused" ? outcome.reason : outcome._tag, "conflict");
  });

  it("clears a field patched to null, and refuses clearing a required one", () => {
    const bread = record("rec_bread00000000", { name: "Bread", aisle: "bakery" });
    const cleared = write([{ op: "patch", id: bread.id, fields: { aisle: null } }], [bread]);
    assert.strictEqual(cleared._tag, "applied");
    if (cleared._tag === "applied") assert.notProperty(cleared.upserts[0]?.fields, "aisle");
    const refused = write([{ op: "patch", id: bread.id, fields: { name: null } }], [bread]);
    assert.strictEqual(refused._tag, "refused");
  });

  it("increments from nothing as from zero, and keeps within the field's bounds", () => {
    const bread = record("rec_bread00000000", { name: "Bread" });
    const up = write([{ op: "increment", id: bread.id, field: "qty", by: 2 }], [bread]);
    assert.strictEqual(up._tag === "applied" ? up.upserts[0]?.fields["qty"] : null, 2);
    const down = write([{ op: "increment", id: bread.id, field: "qty", by: -1 }], [bread]);
    assert.strictEqual(down._tag, "refused");
  });

  it("finds no collection or field named as what every object inherits unless the app has it", () => {
    const outcome = write([{ op: "create", collection: "toString", fields: {} }]);
    assert.deepInclude(outcome, { _tag: "refused", reason: "invalid" });
    const named = write([
      { op: "create", collection: "items", fields: { name: "Bread", constructor: 1 } },
    ]);
    assert.deepInclude(named, { _tag: "refused", reason: "invalid" });
  });

  it("counts every collection's records against the app's one limit", () => {
    const schema: AppSchema = { ...shopping, notes: { fields: { text: { type: "text" } } } };
    // The app holds all but one record it may, none of them items.
    const full: WriteBase = {
      schema,
      found: new Map(),
      count: MAX_BOT_APP_RECORDS - 1,
      dataBytes: 0,
    };
    const create = (name: string): AppWriteOp => ({
      op: "create",
      collection: "items",
      fields: { name },
    });
    const author = { _tag: "bot", botId: lia } as const;
    assert.strictEqual(applyWrite(full, [create("Bread")], author, at, newId)._tag, "applied");
    assert.deepInclude(applyWrite(full, [create("Bread"), create("Milk")], author, at, newId), {
      _tag: "refused",
      reason: "quota",
    });
  });

  it("refuses a bot's write to a collection only the operator writes", () => {
    const outcome = write([{ op: "create", collection: "notes", fields: { text: "hi" } }], [], {
      notes: { fields: { text: { type: "text" } }, writers: "operator" },
    });
    assert.strictEqual(outcome._tag === "refused" ? outcome.reason : outcome._tag, "not-allowed");
  });

  it("removes a record it created in the same write without reporting either", () => {
    const id = AppRecordId.make("rec_temp00000000");
    const outcome = write([
      { op: "create", collection: "items", id, fields: { name: "Temp" } },
      { op: "remove", id },
    ]);
    assert.strictEqual(outcome._tag, "applied");
    if (outcome._tag !== "applied") return;
    assert.lengthOf(outcome.upserts, 0);
    assert.lengthOf(outcome.removed, 0);
  });
});

describe("planMigration", () => {
  it("needs no step to add an optional field or relax one", () => {
    const after: AppSchema = {
      items: {
        fields: {
          ...shopping["items"]!.fields,
          name: { type: "text", required: true, maxLength: 200 },
          note: { type: "text" },
        },
      },
    };
    assert.strictEqual(planMigration(shopping, after, [])._tag, "migrate");
  });

  it("refuses a removed field, a renamed one and a narrowed one, naming each missing step", () => {
    const after: AppSchema = {
      items: {
        fields: {
          title: { type: "text", required: true, maxLength: 80 },
          qty: { type: "number", integer: true, min: 1 },
          done: { type: "boolean" },
        },
      },
    };
    const planned = planMigration(shopping, after, []);
    assert.strictEqual(planned._tag, "refused");
    if (planned._tag !== "refused") return;
    const text = planned.problems.join("\n");
    assert.include(text, "items.name is not a field of this version");
    assert.include(text, "items.aisle is not a field of this version");
    assert.include(text, "items.title is required");
    assert.include(text, "items.qty takes other values than before");
  });

  it("carries records through a rename, a fill and a changed choice", () => {
    const after: AppSchema = {
      items: {
        fields: {
          title: { type: "text", required: true, maxLength: 80 },
          qty: { type: "number", integer: true, min: 0 },
          done: { type: "boolean" },
          aisle: { type: "choice", options: ["produce", "bakery"] },
          store: { type: "text", required: true },
        },
      },
    };
    const planned = planMigration(shopping, after, [
      { step: "renameField", collection: "items", from: "name", to: "title" },
      { step: "addField", collection: "items", field: "store", fill: "Corner shop" },
      {
        step: "changeField",
        collection: "items",
        field: "aisle",
        map: { fruit: "produce" },
        otherwise: "clear",
      },
    ]);
    assert.strictEqual(planned._tag, "migrate");
    if (planned._tag !== "migrate") return;
    const migrated = migrateRecords(
      [record("rec_apple00000000", { name: "Apples", qty: 3, aisle: "fruit" })],
      planned.plan,
      after,
    );
    assert.strictEqual(migrated._tag, "migrated");
    if (migrated._tag !== "migrated") return;
    assert.deepStrictEqual(migrated.records[0]?.fields, {
      title: "Apples",
      qty: 3,
      aisle: "produce",
      store: "Corner shop",
    });
  });

  it("refuses the whole migration when a changed field's step says so and a record does not fit", () => {
    const after: AppSchema = {
      items: {
        fields: { ...shopping["items"]!.fields, aisle: { type: "choice", options: ["bakery"] } },
      },
    };
    const planned = planMigration(shopping, after, [
      { step: "changeField", collection: "items", field: "aisle", otherwise: "refuse" },
    ]);
    assert.strictEqual(planned._tag, "migrate");
    if (planned._tag !== "migrate") return;
    const migrated = migrateRecords(
      [record("rec_apple00000000", { name: "Apples", aisle: "fruit" })],
      planned.plan,
      after,
    );
    assert.strictEqual(migrated._tag, "refused");
    if (migrated._tag === "refused") assert.strictEqual(migrated.record, "rec_apple00000000");
  });

  it("keeps a choice named as what every object inherits when the step maps others", () => {
    const before: AppSchema = {
      items: { fields: { aisle: { type: "choice", options: ["fruit", "constructor"] } } },
    };
    const after: AppSchema = {
      items: { fields: { aisle: { type: "choice", options: ["produce", "constructor"] } } },
    };
    const planned = planMigration(before, after, [
      {
        step: "changeField",
        collection: "items",
        field: "aisle",
        map: { fruit: "produce" },
        otherwise: "refuse",
      },
    ]);
    assert.strictEqual(planned._tag, "migrate");
    if (planned._tag !== "migrate") return;
    const migrated = migrateRecords(
      [
        record("rec_apple00000000", { aisle: "fruit" }),
        record("rec_build00000000", { aisle: "constructor" }),
      ],
      planned.plan,
      after,
    );
    assert.strictEqual(migrated._tag, "migrated");
    if (migrated._tag !== "migrated") return;
    assert.deepStrictEqual(
      migrated.records.map((each) => each.fields),
      [{ aisle: "produce" }, { aisle: "constructor" }],
    );
  });

  it("drops a removed collection's records", () => {
    const before: AppSchema = { ...shopping, old: { fields: { text: { type: "text" } } } };
    const planned = planMigration(before, shopping, [
      { step: "removeCollection", collection: "old", drop: true },
    ]);
    assert.strictEqual(planned._tag, "migrate");
    if (planned._tag !== "migrate") return;
    const migrated = migrateRecords(
      [record("rec_old000000000", { text: "x" }, "old")],
      planned.plan,
      shopping,
    );
    assert.deepStrictEqual(migrated._tag === "migrated" ? migrated.records : null, []);
  });
});
