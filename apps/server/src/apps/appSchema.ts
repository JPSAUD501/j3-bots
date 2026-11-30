// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppAuthor,
  type AppCollectionSpec,
  AppDate,
  AppDateTime,
  type AppFields,
  type AppFieldSpec,
  type AppFieldValue,
  type AppMigrationStep,
  AppRecordId,
  type AppSchema,
  type AppWriteOp,
  type AppWriteRefusal,
  type BotAppManifest,
  type BotId,
  MAX_BOT_APP_COLLECTIONS,
  MAX_BOT_APP_DATA_BYTES,
  MAX_BOT_APP_FIELDS,
  MAX_BOT_APP_RECORD_BYTES,
  MAX_BOT_APP_RECORDS,
  MAX_BOT_APP_TEXT_LENGTH,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// What a bot app's collections take, and how its records change: checked at
// publication (`manifestProblems`, `planMigration`) and at every write
// (`applyWrite`). Everything here is pure; `BotApps` and `AppData` read and
// write the database around it. See docs/architecture/server.md, "Bot apps".

/** A record as the server keeps it: who made and changed it is a bot's id, or null for the operator. */
export interface StoredRecord {
  readonly id: AppRecordId;
  readonly collection: string;
  readonly fields: AppFields;
  readonly rev: number;
  readonly createdAt: DateTime.Utc;
  readonly updatedAt: DateTime.Utc;
  readonly createdBy: BotId | null;
  readonly updatedBy: BotId | null;
}

const isDate = Schema.is(AppDate);
const isDateTime = Schema.is(AppDateTime);
const isRecordId = Schema.is(AppRecordId);

const utf8 = new TextEncoder();

/**
 * `record[key]` when `record` holds it itself. A collection or a field may be
 * named as what every object inherits (`constructor`, `toString`), which a
 * plain lookup would find on any of them.
 */
export const own = <V>(record: Readonly<Record<string, V>>, key: string): V | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** What a record's fields weigh, as the limits count them. */
export const fieldsBytes = (fields: AppFields): number =>
  utf8.encode(JSON.stringify(fields)).length;

const describe = (value: AppFieldValue): string => JSON.stringify(value);

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Whether `date`, of `AppDate`'s shape, names a day the calendar has: `2026-02-30` does not. */
const realDay = (date: string): boolean => {
  const [year = 0, month = 0, day = 0] = date.split("-").map(Number);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = month === 2 && leap ? 29 : (DAYS_IN_MONTH[month - 1] ?? 0);
  return day >= 1 && day <= days;
};

/**
 * Why `value` is not one `field` takes, or null when it is. Null clears a
 * field, which a required one refuses.
 */
export const valueProblem = (field: AppFieldSpec, value: AppFieldValue): string | null => {
  if (value === null) {
    return "required" in field && field.required === true ? "is required" : null;
  }
  switch (field.type) {
    case "text": {
      if (typeof value !== "string") return `takes text, not ${describe(value)}`;
      const limit = field.maxLength ?? MAX_BOT_APP_TEXT_LENGTH;
      return value.length > limit ? `takes at most ${limit} characters` : null;
    }
    case "number":
      if (typeof value !== "number") return `takes a number, not ${describe(value)}`;
      if (field.integer === true && !Number.isInteger(value)) return "takes a whole number";
      if (field.min !== undefined && value < field.min) return `takes at least ${field.min}`;
      if (field.max !== undefined && value > field.max) return `takes at most ${field.max}`;
      return null;
    case "boolean":
      return typeof value === "boolean" ? null : `takes true or false, not ${describe(value)}`;
    case "date":
      return typeof value === "string" && isDate(value) && realDay(value)
        ? null
        : `takes a date as 2026-12-24, not ${describe(value)}`;
    case "datetime":
      return typeof value === "string" &&
        isDateTime(value) &&
        realDay(value.slice(0, 10)) &&
        Option.isSome(DateTime.make(value))
        ? null
        : `takes a moment as 2026-12-24T18:30:00-03:00, not ${describe(value)}`;
    case "choice":
      return typeof value === "string" && field.options.includes(value)
        ? null
        : `takes one of ${field.options.map((option) => JSON.stringify(option)).join(", ")}, not ${describe(value)}`;
    case "money":
      return typeof value === "number" && Number.isSafeInteger(value)
        ? null
        : `takes a whole number of ${field.currency} cents, not ${describe(value)}`;
    case "ref":
      return typeof value === "string" && isRecordId(value)
        ? null
        : `takes a record id of ${field.collection}, not ${describe(value)}`;
  }
};

const fieldDefault = (field: AppFieldSpec): AppFieldValue | undefined =>
  "default" in field ? field.default : undefined;

const isRequired = (field: AppFieldSpec): boolean => "required" in field && field.required === true;

// ---- The manifest ---------------------------------------------------------------------

/**
 * What is wrong with a manifest its schema decoded, beyond its shape: the
 * limits, and what one part says of another. Empty when nothing is.
 */
export const manifestProblems = (manifest: BotAppManifest): ReadonlyArray<string> => {
  const problems: Array<string> = [];
  const collections = Object.entries(manifest.collections);
  if (collections.length > MAX_BOT_APP_COLLECTIONS) {
    problems.push(
      `declares ${collections.length} collections, of at most ${MAX_BOT_APP_COLLECTIONS}`,
    );
  }
  for (const [name, collection] of collections) {
    const fields = Object.entries(collection.fields);
    const at = `collections.${name}`;
    if (fields.length === 0) problems.push(`${at} declares no field`);
    if (fields.length > MAX_BOT_APP_FIELDS) {
      problems.push(`${at} declares ${fields.length} fields, of at most ${MAX_BOT_APP_FIELDS}`);
    }
    if (
      collection.order !== undefined &&
      !Object.hasOwn(collection.fields, collection.order.field) &&
      collection.order.field !== "createdAt" &&
      collection.order.field !== "updatedAt"
    ) {
      problems.push(`${at}.order names ${collection.order.field}, which is not a field`);
    }
    for (const [fieldName, field] of fields) {
      const where = `${at}.fields.${fieldName}`;
      if (field.type === "number" && field.min !== undefined && field.max !== undefined) {
        if (field.min > field.max) problems.push(`${where} has a min above its max`);
      }
      if (field.type === "choice" && new Set(field.options).size !== field.options.length) {
        problems.push(`${where} names an option twice`);
      }
      if (field.type === "ref" && !Object.hasOwn(manifest.collections, field.collection)) {
        problems.push(`${where} refers to ${field.collection}, which is not a collection`);
      }
      const fallback = fieldDefault(field);
      if (fallback !== undefined) {
        const problem = valueProblem(field, fallback);
        if (problem !== null) problems.push(`${where}.default ${problem}`);
      }
    }
  }
  return problems;
};

/**
 * What a field is, as its records are checked against it: its type and its
 * constraints, never its label or default. Two versions whose collections
 * have the same structure take the same records.
 */
const fieldStructure = (field: AppFieldSpec) => {
  switch (field.type) {
    case "text":
      return { type: field.type, required: isRequired(field), maxLength: field.maxLength ?? null };
    case "number":
      return {
        type: field.type,
        required: isRequired(field),
        integer: field.integer === true,
        min: field.min ?? null,
        max: field.max ?? null,
      };
    case "boolean":
      return { type: field.type };
    case "date":
    case "datetime":
      return { type: field.type, required: isRequired(field) };
    case "choice":
      return { type: field.type, required: isRequired(field), options: [...field.options] };
    case "money":
      return { type: field.type, required: isRequired(field), currency: field.currency };
    case "ref":
      return { type: field.type, required: isRequired(field), collection: field.collection };
  }
};

const sortedEntries = <V>(record: { readonly [key: string]: V }): Array<[string, V]> =>
  Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/**
 * The structure of an app's collections, as one string: two schemas take
 * the same records exactly when their structures are equal. A version is
 * writable while its structure is the app's.
 */
export const schemaStructure = (schema: AppSchema): string =>
  JSON.stringify(
    sortedEntries(schema).map(([name, collection]) => [
      name,
      collection.writers ?? "everyone",
      sortedEntries(collection.fields).map(([field, spec]) => [field, fieldStructure(spec)]),
    ]),
  );

// ---- Migrations -----------------------------------------------------------------------

/** How each record of a collection is carried to the new schema. */
interface CollectionMove {
  /** Its name in the new schema. */
  readonly to: string;
  /** For each field of the new schema, where its value comes from. */
  readonly fields: ReadonlyArray<FieldMove>;
}

type FieldMove =
  | { readonly _tag: "keep"; readonly to: string; readonly from: string }
  | { readonly _tag: "fill"; readonly to: string; readonly value: AppFieldValue | undefined }
  | {
      readonly _tag: "change";
      readonly to: string;
      readonly from: string;
      readonly map: { readonly [option: string]: string };
      readonly otherwise: "clear" | "refuse";
    };

/** How records are carried from one schema to the next: by collection of the old one, or dropped. */
export interface MigrationPlan {
  readonly collections: ReadonlyMap<string, CollectionMove | null>;
}

export type Planned =
  | { readonly _tag: "same" }
  | { readonly _tag: "migrate"; readonly plan: MigrationPlan }
  | { readonly _tag: "refused"; readonly problems: ReadonlyArray<string> };

/**
 * Whether every value `before` takes, `after` takes too: a field may relax,
 * never narrow, without a step that checks its records again.
 */
const relaxes = (before: AppFieldSpec, after: AppFieldSpec): boolean => {
  if (isRequired(after) && !isRequired(before)) return false;
  switch (before.type) {
    case "text":
      return (
        after.type === "text" &&
        (after.maxLength ?? MAX_BOT_APP_TEXT_LENGTH) >=
          (before.maxLength ?? MAX_BOT_APP_TEXT_LENGTH)
      );
    case "number":
      return (
        after.type === "number" &&
        (after.integer !== true || before.integer === true) &&
        (after.min === undefined || (before.min !== undefined && after.min <= before.min)) &&
        (after.max === undefined || (before.max !== undefined && after.max >= before.max))
      );
    case "choice":
      return (
        after.type === "choice" && before.options.every((option) => after.options.includes(option))
      );
    case "money":
      return after.type === "money" && after.currency === before.currency;
    case "ref":
      return after.type === "ref" && after.collection === before.collection;
    case "boolean":
    case "date":
    case "datetime":
      return after.type === before.type;
  }
};

/** An old field, as the steps move it: its name in the new schema, or null once removed. */
interface FieldState {
  readonly from: string;
  readonly spec: AppFieldSpec;
  name: string | null;
  change: {
    readonly map: { readonly [option: string]: string };
    readonly otherwise: "clear" | "refuse";
  } | null;
}

/** An old collection, as the steps move it. */
interface CollectionState {
  readonly from: string;
  name: string | null;
  readonly fields: Array<FieldState>;
  /** Fields `addField` declared, with what fills them in. */
  readonly added: Map<string, AppFieldValue | undefined>;
}

/**
 * How records written under `before` become records of `after`, by the
 * steps the new version declares (`migrations.steps`, from the version before it
 * to this one). A collection or field it adds needs no step when nothing
 * has to be filled in, and a field whose values it relaxes needs none
 * either. What loses data, renames, narrows what a field takes or must be
 * filled in needs its step, or the publication is refused, naming each step
 * that is missing.
 */
export const planMigration = (
  before: AppSchema,
  after: AppSchema,
  steps: ReadonlyArray<AppMigrationStep>,
): Planned => {
  if (schemaStructure(before) === schemaStructure(after)) return { _tag: "same" };
  const problems: Array<string> = [];
  const states: Array<CollectionState> = Object.entries(before).map(([name, collection]) => ({
    from: name,
    name,
    fields: Object.entries(collection.fields).map(([field, spec]) => ({
      from: field,
      spec,
      name: field,
      change: null,
    })),
    added: new Map(),
  }));
  const collectionNamed = (name: string) => states.find((state) => state.name === name);
  const fieldNamed = (state: CollectionState, name: string) =>
    state.fields.find((field) => field.name === name);

  for (const [index, step] of steps.entries()) {
    const at = `migrations.steps[${index}] (${step.step})`;
    switch (step.step) {
      case "addCollection":
        if (collectionNamed(step.collection) !== undefined) {
          problems.push(`${at}: ${step.collection} is already a collection`);
        } else if (!Object.hasOwn(after, step.collection)) {
          problems.push(`${at}: ${step.collection} is not a collection of this version`);
        }
        break;
      case "renameCollection": {
        const state = collectionNamed(step.from);
        if (state === undefined) problems.push(`${at}: ${step.from} is not a collection`);
        else if (collectionNamed(step.to) !== undefined) {
          problems.push(`${at}: ${step.to} is already a collection`);
        } else state.name = step.to;
        break;
      }
      case "removeCollection": {
        const state = collectionNamed(step.collection);
        if (state === undefined) problems.push(`${at}: ${step.collection} is not a collection`);
        else state.name = null;
        break;
      }
      case "addField": {
        const state = collectionNamed(step.collection);
        const into = own(after, step.collection);
        const spec = into === undefined ? undefined : own(into.fields, step.field);
        if (state === undefined) problems.push(`${at}: ${step.collection} is not a collection`);
        else if (fieldNamed(state, step.field) !== undefined || state.added.has(step.field)) {
          problems.push(`${at}: ${step.collection}.${step.field} is already a field`);
        } else if (spec === undefined) {
          problems.push(`${at}: ${step.collection}.${step.field} is not a field of this version`);
        } else {
          const value = step.fill ?? fieldDefault(spec);
          const problem = value === undefined ? null : valueProblem(spec, value);
          if (problem !== null) problems.push(`${at}: its fill ${problem}`);
          state.added.set(step.field, value);
        }
        break;
      }
      case "renameField":
      case "removeField":
      case "changeField": {
        const state = collectionNamed(step.collection);
        if (state === undefined) {
          problems.push(`${at}: ${step.collection} is not a collection`);
          break;
        }
        const named = step.step === "renameField" ? step.from : step.field;
        const field = fieldNamed(state, named);
        if (field === undefined) {
          problems.push(`${at}: ${step.collection}.${named} is not a field`);
        } else if (step.step === "renameField") {
          if (fieldNamed(state, step.to) !== undefined || state.added.has(step.to)) {
            problems.push(`${at}: ${step.collection}.${step.to} is already a field`);
          } else field.name = step.to;
        } else if (step.step === "removeField") {
          field.name = null;
        } else {
          field.change = { map: step.map ?? {}, otherwise: step.otherwise };
        }
        break;
      }
    }
  }

  const collections = new Map<string, CollectionMove | null>();
  for (const state of states) {
    if (state.name === null) {
      collections.set(state.from, null);
      continue;
    }
    const target = own(after, state.name);
    if (target === undefined) {
      problems.push(
        `${state.name} is not a collection of this version: a step removeCollection (with drop: true) or renameCollection is missing`,
      );
      continue;
    }
    for (const field of state.fields) {
      if (field.name !== null && !Object.hasOwn(target.fields, field.name)) {
        problems.push(
          `${state.name}.${field.name} is not a field of this version: a step removeField (with drop: true) or renameField is missing`,
        );
      }
    }
    const moves: Array<FieldMove> = [];
    for (const [name, spec] of Object.entries(target.fields)) {
      const field = fieldNamed(state, name);
      if (field !== undefined) {
        if (field.change !== null)
          moves.push({ _tag: "change", to: name, from: field.from, ...field.change });
        else if (relaxes(field.spec, spec))
          moves.push({ _tag: "keep", to: name, from: field.from });
        else
          problems.push(
            `${state.name}.${name} takes other values than before: a step changeField is missing`,
          );
        continue;
      }
      const value = state.added.has(name) ? state.added.get(name) : fieldDefault(spec);
      if (isRequired(spec) && value === undefined) {
        problems.push(`${state.name}.${name} is required: a step addField with a fill is missing`);
      }
      moves.push({ _tag: "fill", to: name, value });
    }
    collections.set(state.from, { to: state.name, fields: moves });
  }
  return problems.length > 0
    ? { _tag: "refused", problems }
    : { _tag: "migrate", plan: { collections } };
};

/** Why a record could not be carried to the new schema. */
export interface MigrationRefusal {
  readonly record: AppRecordId;
  readonly detail: string;
}

/**
 * The records of the old schema, carried to the new one by `plan`: renamed,
 * filled in, changed or dropped. A value a changed field does not take is
 * cleared, or refuses the whole migration, as its step says.
 */
export const migrateRecords = (
  records: ReadonlyArray<StoredRecord>,
  plan: MigrationPlan,
  after: AppSchema,
):
  | { readonly _tag: "migrated"; readonly records: ReadonlyArray<StoredRecord> }
  | ({ readonly _tag: "refused" } & MigrationRefusal) => {
  const out: Array<StoredRecord> = [];
  for (const record of records) {
    const move = plan.collections.get(record.collection);
    if (move === undefined || move === null) continue;
    const target = own(after, move.to);
    if (target === undefined) continue;
    const fields: Record<string, AppFieldValue> = {};
    for (const field of move.fields) {
      const spec = own(target.fields, field.to);
      if (spec === undefined) continue;
      switch (field._tag) {
        case "keep": {
          const value = own(record.fields, field.from);
          if (value !== undefined && value !== null) fields[field.to] = value;
          break;
        }
        case "fill":
          if (field.value !== undefined && field.value !== null) fields[field.to] = field.value;
          break;
        case "change": {
          const old = own(record.fields, field.from);
          if (old === undefined || old === null) break;
          const value = typeof old === "string" ? (own(field.map, old) ?? old) : old;
          const problem = valueProblem(spec, value);
          if (problem === null) fields[field.to] = value;
          else if (field.otherwise === "refuse") {
            return {
              _tag: "refused",
              record: record.id,
              detail: `${move.to}.${field.to} ${problem}`,
            };
          }
          break;
        }
      }
    }
    for (const [name, spec] of Object.entries(target.fields)) {
      if (isRequired(spec) && own(fields, name) === undefined) {
        return {
          _tag: "refused",
          record: record.id,
          detail: `${move.to}.${name} is required and has no value`,
        };
      }
    }
    out.push({ ...record, collection: move.to, fields });
  }
  return { _tag: "migrated", records: out };
};

/**
 * The records kept from an earlier version, fitted to its collections again
 * when it is restored: fields its collections do not declare are dropped,
 * and so are records of collections it does not have.
 */
export const fitRecords = (
  records: ReadonlyArray<StoredRecord>,
  schema: AppSchema,
): ReadonlyArray<StoredRecord> =>
  records.flatMap((record) => {
    const collection = own(schema, record.collection);
    if (collection === undefined) return [];
    const fields = Object.fromEntries(
      Object.entries(record.fields).filter(([name]) => Object.hasOwn(collection.fields, name)),
    );
    return [{ ...record, fields }];
  });

// ---- Writes ---------------------------------------------------------------------------

/** Why a write applied nothing, in the bot's or the app's words. */
export interface WriteRefused {
  readonly _tag: "refused";
  readonly reason: AppWriteRefusal;
  readonly detail: string;
}

/** What a write changed: each record as it is now, and each removed. */
export interface WriteApplied {
  readonly _tag: "applied";
  readonly upserts: ReadonlyArray<StoredRecord>;
  readonly removed: ReadonlyArray<StoredRecord>;
  /** The app's records' weight after the write. */
  readonly dataBytes: number;
}

/** What a write starts from: the records it names, read with the counts and weight it changes. */
export interface WriteBase {
  readonly schema: AppSchema;
  /** The records the operations name by id, as they are now. */
  readonly found: ReadonlyMap<string, StoredRecord>;
  /** How many records the app holds now, in all its collections. */
  readonly count: number;
  readonly dataBytes: number;
}

const writes = (collection: AppCollectionSpec, author: AppAuthor): boolean => {
  const writers = collection.writers ?? "everyone";
  return writers === "everyone" || (writers === "operator") === (author._tag === "operator");
};

const authorId = (author: AppAuthor): BotId | null => (author._tag === "bot" ? author.botId : null);

/** The ids every operation names, which a write reads before it applies. */
export const namedIds = (ops: ReadonlyArray<AppWriteOp>): ReadonlyArray<AppRecordId> =>
  ops.flatMap((op) => (op.op === "create" ? (op.id === undefined ? [] : [op.id]) : [op.id]));

/**
 * Applies a write's operations, in order, to the records they name: all of
 * them, or none when one is refused. A later operation sees what an earlier
 * one did, so a write may create a record and change it again.
 */
export const applyWrite = (
  base: WriteBase,
  ops: ReadonlyArray<AppWriteOp>,
  author: AppAuthor,
  at: DateTime.Utc,
  newId: () => AppRecordId,
): WriteApplied | WriteRefused => {
  const records = new Map(base.found);
  let count = base.count;
  const removed = new Map<string, StoredRecord>();
  const touched = new Set<string>();
  let dataBytes = base.dataBytes;
  const refuse = (reason: AppWriteRefusal, detail: string): WriteRefused => ({
    _tag: "refused",
    reason,
    detail,
  });

  /** The fields as a record keeps them, null ones left out, or why the collection refuses them. */
  const checked = (
    collection: AppCollectionSpec,
    name: string,
    fields: AppFields,
    index: number,
  ): { readonly _tag: "checked"; readonly fields: AppFields } | WriteRefused => {
    const out: Record<string, AppFieldValue> = {};
    for (const [field, value] of Object.entries(fields)) {
      const spec = own(collection.fields, field);
      if (spec === undefined)
        return refuse("invalid", `ops[${index}]: ${name} has no field ${field}`);
      if (value === null) continue;
      const problem = valueProblem(spec, value);
      if (problem !== null) return refuse("invalid", `ops[${index}]: ${name}.${field} ${problem}`);
      out[field] = value;
    }
    for (const [field, spec] of Object.entries(collection.fields)) {
      if (isRequired(spec) && own(out, field) === undefined) {
        return refuse("invalid", `ops[${index}]: ${name}.${field} is required`);
      }
    }
    return { _tag: "checked", fields: out };
  };
  const notWritten = (index: number, collection: string): WriteRefused =>
    refuse(
      "not-allowed",
      `ops[${index}]: ${collection} is not written by ${author._tag === "bot" ? "bots" : "the operator"}`,
    );

  const weigh = (before: AppFields | null, after: AppFields | null, index: number) => {
    const next = after === null ? 0 : fieldsBytes(after);
    if (next > MAX_BOT_APP_RECORD_BYTES) {
      return refuse(
        "quota",
        `ops[${index}]: a record weighs at most ${MAX_BOT_APP_RECORD_BYTES} bytes`,
      );
    }
    dataBytes += next - (before === null ? 0 : fieldsBytes(before));
    return null;
  };

  for (const [index, op] of ops.entries()) {
    if (op.op === "create") {
      const collection = own(base.schema, op.collection);
      if (collection === undefined) {
        return refuse("invalid", `ops[${index}]: the app has no collection ${op.collection}`);
      }
      if (!writes(collection, author)) return notWritten(index, op.collection);
      const id = op.id ?? newId();
      if (records.has(id)) return refuse("exists", `ops[${index}]: a record has the id ${id}`);
      const withDefaults: Record<string, AppFieldValue> = {};
      for (const [field, spec] of Object.entries(collection.fields)) {
        const fallback = fieldDefault(spec);
        if (fallback !== undefined) withDefaults[field] = fallback;
      }
      const result = checked(collection, op.collection, { ...withDefaults, ...op.fields }, index);
      if (result._tag === "refused") return result;
      if (count + 1 > MAX_BOT_APP_RECORDS) {
        return refuse(
          "quota",
          `ops[${index}]: an app holds at most ${MAX_BOT_APP_RECORDS} records`,
        );
      }
      count += 1;
      const weighed = weigh(null, result.fields, index);
      if (weighed !== null) return weighed;
      records.set(id, {
        id,
        collection: op.collection,
        fields: result.fields,
        rev: 1,
        createdAt: at,
        updatedAt: at,
        createdBy: authorId(author),
        updatedBy: authorId(author),
      });
      touched.add(id);
      continue;
    }
    const record = records.get(op.id);
    if (record === undefined)
      return refuse("missing", `ops[${index}]: no record has the id ${op.id}`);
    const collection = own(base.schema, record.collection);
    if (collection === undefined) {
      return refuse("invalid", `ops[${index}]: the app has no collection ${record.collection}`);
    }
    if (!writes(collection, author)) return notWritten(index, record.collection);
    if (
      (op.op === "patch" || op.op === "remove") &&
      op.ifRev !== undefined &&
      op.ifRev !== record.rev
    ) {
      return refuse("conflict", `ops[${index}]: ${op.id} is at rev ${record.rev}, not ${op.ifRev}`);
    }
    if (op.op === "remove") {
      const weighed = weigh(record.fields, null, index);
      if (weighed !== null) return weighed;
      records.delete(op.id);
      touched.delete(op.id);
      if (base.found.has(op.id)) removed.set(op.id, record);
      count -= 1;
      continue;
    }
    let next: AppFields;
    if (op.op === "patch") {
      const result = checked(
        collection,
        record.collection,
        { ...record.fields, ...op.fields },
        index,
      );
      if (result._tag === "refused") return result;
      next = result.fields;
    } else {
      const spec = own(collection.fields, op.field);
      if (spec?.type !== "number") {
        return refuse(
          "invalid",
          `ops[${index}]: ${record.collection}.${op.field} is not a number field`,
        );
      }
      const old = own(record.fields, op.field);
      const value = (typeof old === "number" ? old : 0) + op.by;
      const problem = valueProblem(spec, value);
      if (problem !== null)
        return refuse("invalid", `ops[${index}]: ${record.collection}.${op.field} ${problem}`);
      next = { ...record.fields, [op.field]: value };
    }
    const weighed = weigh(record.fields, next, index);
    if (weighed !== null) return weighed;
    records.set(op.id, {
      ...record,
      fields: next,
      rev: record.rev + 1,
      updatedAt: at,
      updatedBy: authorId(author),
    });
    touched.add(op.id);
  }
  if (dataBytes > MAX_BOT_APP_DATA_BYTES) {
    return refuse(
      "quota",
      `the app's records weigh at most ${MAX_BOT_APP_DATA_BYTES} bytes together`,
    );
  }
  return {
    _tag: "applied",
    upserts: [...touched].flatMap((id) => {
      const record = records.get(id);
      return record === undefined ? [] : [record];
    }),
    removed: [...removed.values()],
    dataBytes,
  };
};
