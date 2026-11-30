// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  AppAuthor,
  AppDataFrame,
  AppFields,
  AppRecord,
  AppRecordId,
  AppWriteOp,
  CommandId,
  Sequence,
} from "@j3-bots/contracts";
import type * as DateTime from "effect/DateTime";

/**
 * A bot app's records as one device holds them (decision 0131): what the
 * server confirmed, and the writes of this device still on their way, drawn
 * over them as if they had applied. Pure, so every client keeps it alike.
 */

/** A record as the app draws it: `pending` while a write of this device to it is on its way. */
export interface AppViewRecord extends AppRecord {
  readonly pending: boolean;
}

/** A write of this device the server has not answered yet, its creations' ids chosen here. */
export interface PendingWrite {
  readonly commandId: CommandId;
  /** The version of the app it was made from: a later one may refuse it as `stale`. */
  readonly version: number;
  readonly ops: ReadonlyArray<AppWriteOp>;
  /** When it was made, which a record it creates or changes says until the server answers. */
  readonly at: DateTime.Utc;
}

export interface AppDataModel {
  /** The sequence of the last frame applied: where the subscription resumes. */
  readonly sequence: Sequence | null;
  readonly confirmed: ReadonlyMap<AppRecordId, AppRecord>;
  /**
   * Records a write of this device removed, until a frame says so too: a
   * frame from before that write does not bring them back meanwhile. Ids are
   * never given twice, so one left here does no harm.
   */
  readonly removedHere: ReadonlySet<AppRecordId>;
}

export const emptyAppData: AppDataModel = {
  sequence: null,
  confirmed: new Map(),
  removedHere: new Set(),
};

/** A record from the server, unless the one held is newer: an answer may come before its frame. */
const newer = (held: AppRecord | undefined, next: AppRecord) =>
  held === undefined || next.rev >= held.rev;

/**
 * The model after a frame of the subscription. A snapshot is every record
 * there is, as the stream starts or resumes past what the server replays; a
 * change adds to what is held.
 */
export function applyFrame(model: AppDataModel, frame: AppDataFrame): AppDataModel {
  if (frame._tag === "snapshot") {
    const removedHere = new Set(
      [...model.removedHere].filter((id) => frame.records.some((record) => record.id === id)),
    );
    const confirmed = new Map<AppRecordId, AppRecord>();
    for (const record of frame.records) {
      if (!removedHere.has(record.id)) confirmed.set(record.id, record);
    }
    return { sequence: frame.sequence, confirmed, removedHere };
  }
  const confirmed = new Map(model.confirmed);
  const removedHere = new Set(model.removedHere);
  for (const id of frame.remove) {
    confirmed.delete(id);
    removedHere.delete(id);
  }
  for (const record of frame.upsert) {
    if (!removedHere.has(record.id) && newer(confirmed.get(record.id), record)) {
      confirmed.set(record.id, record);
    }
  }
  return { sequence: frame.sequence, confirmed, removedHere };
}

/** The model once the server applied a write of this device, as its answer says. */
export function applyOutcome(
  model: AppDataModel,
  outcome: {
    readonly records: ReadonlyArray<AppRecord>;
    readonly removed: ReadonlyArray<AppRecordId>;
  },
): AppDataModel {
  const confirmed = new Map(model.confirmed);
  const removedHere = new Set(model.removedHere);
  for (const record of outcome.records) {
    if (newer(confirmed.get(record.id), record)) confirmed.set(record.id, record);
  }
  for (const id of outcome.removed) {
    confirmed.delete(id);
    removedHere.add(id);
  }
  return { ...model, confirmed, removedHere };
}

const OPERATOR: AppAuthor = { _tag: "operator" };

/** One operation drawn over `records`, as the server would apply it to them. */
function predict(records: Map<AppRecordId, AppViewRecord>, op: AppWriteOp, at: DateTime.Utc): void {
  switch (op.op) {
    case "create": {
      // A creation without an id was given one before it was held (`BotApps`).
      if (op.id === undefined || records.has(op.id)) return;
      records.set(op.id, {
        id: op.id,
        collection: op.collection,
        fields: op.fields,
        rev: 1,
        createdAt: at,
        updatedAt: at,
        createdBy: OPERATOR,
        updatedBy: OPERATOR,
        pending: true,
      });
      return;
    }
    case "patch": {
      const record = records.get(op.id);
      if (record === undefined) return;
      records.set(op.id, {
        ...record,
        fields: { ...record.fields, ...op.fields },
        updatedAt: at,
        updatedBy: OPERATOR,
        pending: true,
      });
      return;
    }
    case "increment": {
      const record = records.get(op.id);
      if (record === undefined) return;
      const value = record.fields[op.field] ?? 0;
      if (typeof value !== "number") return;
      records.set(op.id, {
        ...record,
        fields: { ...record.fields, [op.field]: value + op.by },
        updatedAt: at,
        updatedBy: OPERATOR,
        pending: true,
      });
      return;
    }
    case "remove":
      records.delete(op.id);
  }
}

/** The records as the app draws them: the confirmed ones, with the pending writes over them, in order. */
export function viewOf(
  model: AppDataModel,
  pending: ReadonlyArray<PendingWrite>,
): ReadonlyMap<AppRecordId, AppViewRecord> {
  const records = new Map<AppRecordId, AppViewRecord>();
  for (const [id, record] of model.confirmed) records.set(id, { ...record, pending: false });
  for (const write of pending) {
    for (const op of write.ops) predict(records, op, write.at);
  }
  return records;
}

/**
 * One record that changed as drawn: put (made or changed) or removed, by
 * whom, and whether this device's own write, or its refusal, changed it.
 * `fields` are the record's after a put, and before a removal. `by` is null
 * for a removal the stream reports, which does not say who removed it.
 */
export interface AppChange {
  readonly kind: "put" | "remove";
  readonly id: AppRecordId;
  readonly by: AppAuthor | null;
  readonly local: boolean;
  readonly fields: AppFields;
}

/**
 * What changed between two views: the records to put and remove, and the
 * changes among them worth telling. A record that only became confirmed,
 * or whose count of changes alone moved, is put with no change to tell.
 */
export interface AppDataEvent {
  readonly upsert: ReadonlyArray<AppViewRecord>;
  readonly remove: ReadonlyArray<AppRecordId>;
  readonly changes: ReadonlyArray<AppChange>;
}

const sameFields = (a: AppFields, b: AppFields) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
};

const sameDrawn = (a: AppViewRecord, b: AppViewRecord) =>
  a.pending === b.pending &&
  a.rev === b.rev &&
  a.collection === b.collection &&
  a.updatedAt.epochMilliseconds === b.updatedAt.epochMilliseconds &&
  sameFields(a.fields, b.fields);

/**
 * The changes from `before` to `after`. `local` says this device caused
 * them: its write drawn, or undone after the server refused it.
 */
export function diffViews(
  before: ReadonlyMap<AppRecordId, AppViewRecord>,
  after: ReadonlyMap<AppRecordId, AppViewRecord>,
  local: boolean,
): AppDataEvent {
  const upsert: Array<AppViewRecord> = [];
  const remove: Array<AppRecordId> = [];
  const changes: Array<AppChange> = [];
  for (const [id, record] of after) {
    const was = before.get(id);
    if (was !== undefined && sameDrawn(was, record)) continue;
    upsert.push(record);
    if (
      was === undefined ||
      was.collection !== record.collection ||
      !sameFields(was.fields, record.fields)
    ) {
      changes.push({ kind: "put", id, by: record.updatedBy, local, fields: record.fields });
    }
  }
  for (const [id, record] of before) {
    if (after.has(id)) continue;
    remove.push(id);
    changes.push({ kind: "remove", id, by: local ? OPERATOR : null, local, fields: record.fields });
  }
  return { upsert, remove, changes };
}
