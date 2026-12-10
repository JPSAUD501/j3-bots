// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  type Entry,
  EntryId,
  type FailureClass,
  type HandoffEntry,
  type HandoffState,
  type MessageDelivery,
  type Notice,
  RoomId,
} from "@j3-bots/contracts";
import { type DispatchDisposition, IdempotencyKey, TurnId, TurnOutcome } from "@j3-bots/engine-t3";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import type * as Statement from "effect/sql/Statement";
import { Entries } from "../entries/Entries.ts";
import { Ids } from "../Ids.ts";
import { ChangeLog } from "../persistence/ChangeLog.ts";
import { json, Time, timeText } from "../persistence/columns.ts";
import { notices, operatorWroteSql } from "./notices.ts";
import { openingUnsentSql } from "./openings.ts";
import { fromBeforeFreshStartSql } from "./rotationRequests.ts";
import {
  AudienceColumn,
  audienceOf,
  DispatchRowId,
  DispatchSeq,
  DispatchStatus,
  SessionRowId,
  WakeFailure,
  WakeKind,
  WakePayload,
  WakeStatus,
} from "./model.ts";

export const DispatchRow = Schema.Struct({
  seq: DispatchSeq,
  id: DispatchRowId,
  bot_id: BotId,
  session_id: SessionRowId,
  audience: AudienceColumn,
  audience_room_id: Schema.NullOr(RoomId),
  delivery: Schema.Literals(["start", "steer"]),
  steer_turn_id: Schema.NullOr(TurnId),
  fresh_context: Schema.BooleanFromBit,
  envelope: Schema.String,
  status: DispatchStatus,
  disposition: Schema.NullOr(Schema.Literals(["started", "queued", "steered", "new-turn"])),
  engine_turn_id: Schema.NullOr(TurnId),
  continuation_resumes_at: Schema.NullOr(Time),
  fenced_by_stop_id: Schema.NullOr(Schema.String),
  outcome_json: Schema.NullOr(json(TurnOutcome)),
  attempts: Schema.Int,
  indeterminate_answers: Schema.Int,
  staging_failures: Schema.Int,
  next_attempt_at: Schema.NullOr(Time),
  closed_by: Schema.NullOr(Schema.Literals(["done", "ask", "handoff"])),
  created_at: Time,
});
export type DispatchRow = typeof DispatchRow.Type;

export const DISPATCH_COLUMNS = `
  seq, id, bot_id, session_id, audience, audience_room_id, delivery, steer_turn_id, fresh_context,
  envelope, status, disposition, engine_turn_id, continuation_resumes_at, fenced_by_stop_id,
  outcome_json, attempts, indeterminate_answers, staging_failures, next_attempt_at, closed_by,
  created_at
`;

export const WakeRow = Schema.Struct({
  id: Schema.String,
  bot_id: BotId,
  kind: WakeKind,
  priority: Schema.Int,
  audience: AudienceColumn,
  audience_room_id: Schema.NullOr(RoomId),
  hops: Schema.Int,
  payload_json: json(WakePayload),
  status: WakeStatus,
  source_entry_id: Schema.NullOr(EntryId),
  cause_room_id: Schema.NullOr(RoomId),
  created_at: Time,
});
export type WakeRow = typeof WakeRow.Type;

export const WAKE_COLUMNS = `
  id, bot_id, kind, priority, audience, audience_room_id, hops, payload_json, status,
  source_entry_id, cause_room_id, created_at
`;

/** What becomes of the wakes of a dispatch that ends undelivered. */
export type WakesAfter =
  /** They wait again, for the next dispatch. */
  | { readonly _tag: "pending" }
  | { readonly _tag: "cancelled" }
  | { readonly _tag: "failed"; readonly reason: WakeFailure };

/**
 * How the notice of an answer or an opening names why it did not reach the
 * bot: a key never resolved is the engine's to blame, and a room's Stop is
 * the operator's.
 */
const unshownFailure: Record<WakeFailure, FailureClass> = {
  rejected: "unknown",
  unresolved: "engine-unavailable",
  stopped: "stopped",
};

const FailedWake = Schema.Struct({
  id: Schema.String,
  bot_id: BotId,
  audience: AudienceColumn,
  audience_room_id: Schema.NullOr(RoomId),
  payload_json: json(WakePayload),
  source_entry_id: Schema.NullOr(EntryId),
});

const encodeOutcome = Schema.encodeEffect(json(TurnOutcome));

/**
 * The dispatches whose failed wakes the engine certainly does not have: a
 * failed wake of any other (one the engine accepted late) may still reach the
 * bot, so its message is not failed, and a retry would send it twice. A
 * released dispatch never has failed wakes: its wakes wait again or are
 * cancelled.
 */
export const UNDELIVERED: ReadonlyArray<DispatchStatus> = ["failed", "dropped"];

/**
 * Whether the teammate message whose received card is `entry` reached its
 * recipient: a turn started with an envelope that carried it, as a wake of
 * the urgent message or its Retry, or as a held message. Such a message is
 * `sent` whatever else became of it, and never offered again. `entry` is
 * often a caller's column, so the tables here have aliases no caller uses:
 * one shared would make `entry` name the inner row.
 */
const handoffReadSql = (sql: SqlClient.SqlClient, entry: Statement.Fragment) => sql`(
  EXISTS (
    SELECT 1 FROM wakes hr_wake LEFT JOIN dispatches hr_wake_dispatch
      ON hr_wake_dispatch.id = hr_wake.dispatch_id
    WHERE hr_wake.source_entry_id = ${entry}
      AND (
        hr_wake.status = 'finished' OR hr_wake_dispatch.status IN ('delivered', 'finished')
      )
  )
  OR EXISTS (
    SELECT 1 FROM held_messages hr_held JOIN dispatches hr_held_dispatch
      ON hr_held_dispatch.id = hr_held.consumed_dispatch_id
    WHERE hr_held.handoff_entry_id = ${entry}
      AND hr_held_dispatch.status IN ('delivered', 'finished')
  )
)`;

/** A dispatch whose recovery gave up: it may have landed, and nothing will tell. */
const mayHaveLandedSql = (sql: SqlClient.SqlClient, dispatch: Statement.Fragment) => sql`
  EXISTS (
    SELECT 1 FROM dispatches ml_dispatch
    WHERE ml_dispatch.id = ${dispatch} AND ml_dispatch.status = 'failed'
      AND ml_dispatch.failure_reason = 'unresolved'
  )
`;

const sameDelivery = (a: MessageDelivery, b: MessageDelivery): boolean => {
  switch (a._tag) {
    case "failed":
      return b._tag === "failed" && a.reason === b.reason;
    case "pending":
      return b._tag === "pending" && a.behindOpening === b.behindOpening;
    case "delivered":
      return b._tag === "delivered" && a.read === b.read;
    default:
      return a._tag === b._tag;
  }
};

/**
 * The state of dispatches and their wakes, and the delivery each message shows
 * because of them. Every write runs in the caller's transaction, so a change
 * to a dispatch, its wakes and the entries that show them commit together.
 */
export class Ledger extends Context.Service<
  Ledger,
  {
    readonly find: (dispatchId: DispatchRowId) => Effect.Effect<Option.Option<DispatchRow>>;
    readonly wakesOf: (dispatchId: DispatchRowId) => Effect.Effect<ReadonlyArray<WakeRow>>;
    /**
     * The engine took the key: an undecided dispatch, or a failed one the
     * engine turns out to have applied, becomes accepted. A first answer's
     * disposition is kept, and only the first, on a dispatch the engine has.
     */
    readonly accept: (
      dispatchId: DispatchRowId,
      disposition: DispatchDisposition | null,
    ) => Effect.Effect<void>;
    /**
     * Its turn started (or, for a steer, it was taken): also after it failed,
     * which a late delivery undoes, and, when no Stop fenced it, after its
     * wakes were cancelled, since the bot read them all the same. The
     * teammate messages it carried were read, so what is left of them goes
     * no more (`settleRead`).
     */
    readonly deliver: (dispatchId: DispatchRowId, turnId: TurnId) => Effect.Effect<void>;
    /**
     * The bot took in what the turn carries, as the turn showed work (a step,
     * a tool call, speech, a request, its plan) or ended completed: the
     * dispatch that owns the turn is read, and so is each steer riding it
     * that the turn had taken (`steer_taken`), and the messages they carry
     * show it. Never before the turn started, and once.
     */
    readonly read: (
      sessionId: SessionRowId,
      turnId: TurnId,
      at: DateTime.Utc,
    ) => Effect.Effect<void>;
    /** Its work is over, with the turn's outcome; its wakes finish. */
    readonly finish: (dispatchId: DispatchRowId, outcome: TurnOutcome) => Effect.Effect<void>;
    /**
     * The bot closed the delivery of the turn a delivered dispatch owns (`say`
     * with `done`, or a card the operator answers: `ask` and
     * `request_browser_help`, both recorded as `ask`): its wakes are
     * finished, and no `undelivered` wake follows its turn. The dispatch
     * itself finishes with that turn.
     */
    readonly closeDelivery: (dispatchId: DispatchRowId, by: "done" | "ask") => Effect.Effect<void>;
    /** Delivered, with the turn's work not over: the engine will continue it at `resumesAt`. */
    readonly awaitContinuation: (
      dispatchId: DispatchRowId,
      outcome: TurnOutcome,
      resumesAt: DateTime.Utc,
    ) => Effect.Effect<void>;
    /**
     * The engine refused to continue the dispatch's turn `turnId` before the
     * reset it armed (`EarlyContinuations`): its own continuation stands, and
     * the server does not ask again for that turn. A later link of the chain
     * may be asked for (`awaitContinuation` clears it).
     */
    readonly refuseEarlyContinuation: (
      dispatchId: DispatchRowId,
      turnId: TurnId,
    ) => Effect.Effect<void>;
    /**
     * The engine resumed the pending continuation of its turn as `turnId`:
     * the dispatch's work goes on in that turn, also one that ends before it
     * starts.
     */
    readonly followContinuation: (dispatchId: DispatchRowId, turnId: TurnId) => Effect.Effect<void>;
    /**
     * A Stop ended it in the engine before delivery: a cancelled waiting turn
     * (`turnId`), a dropped steer (the turn it was to ride). The bot never
     * read its envelope, so its catch-up notes and held messages go to the
     * next one. Also a turn the engine ended before it started for another
     * reason, a provider's failure say, whose `outcome` the dispatch keeps.
     * Whether it was still the engine's to drop.
     */
    readonly drop: (
      dispatchId: DispatchRowId,
      turnId: TurnId,
      wakes: WakesAfter,
      outcome: TurnOutcome | null,
    ) => Effect.Effect<boolean>;
    /**
     * The engine certainly applied nothing: it may be sent again as new
     * dispatches, and the catch-up notes and held messages its envelope
     * carried go to the next one. Whether it was still undecided.
     */
    readonly release: (dispatchId: DispatchRowId, wakes: WakesAfter) => Effect.Effect<boolean>;
    /**
     * It will not be delivered. Terminal, until a late delivery shows
     * otherwise. The catch-up notes and held messages its envelope carried
     * stay consumed: the engine may have them. Whether it was still undecided.
     */
    readonly fail: (
      dispatchId: DispatchRowId,
      reason: "rejected" | "unresolved",
      wakes: WakesAfter,
    ) => Effect.Effect<boolean>;
    /**
     * The engine had it and its session is gone before its turn started: it
     * fails as `unresolved`, as `fail` does. Whether it was still accepted.
     */
    readonly abandon: (dispatchId: DispatchRowId, wakes: WakesAfter) => Effect.Effect<boolean>;
    /**
     * Whether a notice that the dispatch was not delivered may send its answer,
     * the bot's opening, or a member's room wakes, again: the engine has not
     * got the dispatch and never delivered it (it failed, or the engine
     * dropped it before its turn started), and that wake failed and was not
     * sent again yet. An opening is not sent again once the operator has
     * written, nor a room wake once its member left the room.
     */
    readonly undeliveredRetryable: (dispatchId: DispatchRowId) => Effect.Effect<boolean>;
    /**
     * Pending wakes stop waiting: a Stop or an archival ended what they asked
     * for. A teammate's urgent message the recipient's Stop cancelled waits
     * on as a held message (`holdUnread`).
     */
    readonly cancelWakes: (wakeIds: ReadonlyArray<string>) => Effect.Effect<void>;
    /**
     * Shows the delivery of each message the wakes came from, as their wakes
     * now stand: an operator's message, or a teammate's, on both its cards
     * (`handoffStateOf`).
     */
    readonly refreshMessages: (entryIds: ReadonlyArray<EntryId>) => Effect.Effect<void>;
    /**
     * The operator's messages held behind the bot's opening when the
     * dispatch carries it. Whether each shows it waits behind the hello
     * follows whether the engine may have that dispatch (`refreshMessages`):
     * a send that claims it or gives its claim back, and the dispatch's end
     * when it will not run (`release`, `drop`, `fail`, `abandon`), show them
     * again in the same transaction.
     */
    readonly heldBehindOpening: (
      dispatchId: DispatchRowId,
    ) => Effect.Effect<ReadonlyArray<EntryId>>;
    /**
     * The dispatch's wakes of teammate messages that reached the recipient
     * otherwise, as by another wake that landed late: never sent again.
     */
    readonly readHandoffWakes: (dispatchId: DispatchRowId) => Effect.Effect<ReadonlySet<string>>;
    /**
     * Whether the dispatch carries a teammate message the recipient read
     * otherwise, as a wake or a held copy: one never sent is released and
     * planned again without it, so it never goes twice.
     */
    readonly carriesRead: (dispatchId: DispatchRowId) => Effect.Effect<boolean>;
    /**
     * Held teammate messages, by their received cards, that were removed
     * before the recipient read them: both cards of each show `state`, as a
     * Stop's `stopped`, or `not-delivered` for one no envelope could carry,
     * which is recorded so that no later refresh shows it otherwise.
     */
    readonly heldRemoved: (
      entryIds: ReadonlyArray<EntryId>,
      state: "stopped" | "not-delivered",
    ) => Effect.Effect<void>;
    /**
     * The bot's teammate messages it already read wait no more: a pending
     * wake of one, as an operator's Retry queued before the original landed,
     * is cancelled, and a held copy no envelope took is removed. No notice of
     * one offers a Retry, and both its cards show `sent`. Whether it
     * cancelled a wake.
     */
    readonly settleRead: (botId: BotId) => Effect.Effect<boolean>;
    /**
     * The bot is being deleted: each teammate message sent to it that it
     * never read, and that still shows `sent`, shows `not-delivered` on the
     * sender's card, or `unconfirmed` while a dispatch that carried it may
     * still have reached the bot with nothing to tell: sent with no answer,
     * taken by the engine with no turn seen, or given up on by its recovery.
     * The bot's own card goes with its conversation. The operator's room
     * messages to it show their delivery to the other members alone, or,
     * when it was their only recipient and never received one, `cancelled`:
     * it never will, and the operator can write again.
     */
    readonly recipientRemoved: (botId: BotId) => Effect.Effect<void>;
  }
>()("@j3-bots/server/turns/Ledger") {}

export const layer = Layer.effect(
  Ledger,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const entries = yield* Entries;
    const ids = yield* Ids;
    const changes = yield* ChangeLog;
    const { notify } = notices(sql, entries);

    const findRow = SqlSchema.findOneOption({
      Request: DispatchRowId,
      Result: DispatchRow,
      execute: (id) =>
        sql`SELECT ${sql.literal(DISPATCH_COLUMNS)} FROM dispatches WHERE id = ${id}`,
    });
    const find = (dispatchId: DispatchRowId) => findRow(dispatchId).pipe(Effect.orDie);

    /**
     * The roster is told about the room a dispatch was for: its work may have
     * ended with the dispatch's (`RoomStates`).
     */
    const roomWorkChanged = Effect.fn("Ledger.roomWorkChanged")(function* (
      dispatchId: DispatchRowId,
    ) {
      const dispatch = yield* find(dispatchId);
      if (Option.isSome(dispatch) && dispatch.value.audience_room_id !== null) {
        yield* changes.touch({ _tag: "room", roomId: dispatch.value.audience_room_id });
      }
    });

    const wakeRows = SqlSchema.findAll({
      Request: DispatchRowId,
      Result: WakeRow,
      execute: (id) => sql`
        SELECT ${sql.literal(WAKE_COLUMNS)} FROM wakes WHERE dispatch_id = ${id}
        ORDER BY priority, rowid
      `,
    });
    const wakesOf = (dispatchId: DispatchRowId) => wakeRows(dispatchId).pipe(Effect.orDie);

    const now = Effect.map(DateTime.now, timeText);

    const sourcesOf = Effect.fn("Ledger.sourcesOf")(function* (dispatchId: DispatchRowId) {
      const rows = yield* sql<{ readonly source_entry_id: string }>`
        SELECT DISTINCT source_entry_id FROM wakes
        WHERE dispatch_id = ${dispatchId} AND source_entry_id IS NOT NULL
      `;
      return rows.map((row) => EntryId.make(row.source_entry_id));
    }, Effect.orDie);

    const DeliveryRow = Schema.Struct({
      bot_id: BotId,
      status: WakeStatus,
      failure_reason: Schema.NullOr(WakeFailure),
      dispatch_status: Schema.NullOr(DispatchStatus),
      dispatch_read: Schema.BooleanFromBit,
      recipient_left: Schema.BooleanFromBit,
      waits_for_provider: Schema.BooleanFromBit,
    });
    const deliveryRows = SqlSchema.findAll({
      Request: EntryId,
      Result: DeliveryRow,
      execute: (entryId) => sql`
        SELECT w.bot_id, w.status, w.failure_reason, d.status AS dispatch_status,
          d.read_at IS NOT NULL AS dispatch_read, w.recipient_left,
          w.status = 'pending' AND w.behind_opening_id IS NOT NULL
            AND ${openingUnsentSql(sql, { wakeId: sql.literal("w.behind_opening_id") })}
            AS waits_for_provider
        FROM wakes w LEFT JOIN dispatches d ON d.id = w.dispatch_id
        WHERE w.source_entry_id = ${entryId}
          AND NOT EXISTS (SELECT 1 FROM wakes r WHERE r.retry_of = w.id)
      `,
    });

    /**
     * Whether the recipient's turn started with the wake: the engine started
     * it, or the steer that carried it settled as taken.
     */
    const started = (row: typeof DeliveryRow.Type) =>
      row.status === "finished" ||
      (row.status === "dispatched" &&
        (row.dispatch_status === "delivered" || row.dispatch_status === "finished"));

    /**
     * Whether the recipient's session has the wake: its turn started, or the
     * engine took the dispatch that carries it, which it may still hold
     * behind another turn or ride as a steer.
     */
    const received = (row: typeof DeliveryRow.Type) =>
      started(row) || (row.status === "dispatched" && row.dispatch_status === "accepted");

    /**
     * A message's delivery, from the wakes that carry it and nothing has
     * retried: `delivered` once every recipient's session has it, and `read`
     * once every recipient's bot took it in (`Ledger.read`).
     */
    const deliveryOf = (
      rows: ReadonlyArray<typeof DeliveryRow.Type>,
    ): MessageDelivery | undefined => {
      if (rows.length === 0) return undefined;
      let delivered = 0;
      let read = 0;
      let cancelled = 0;
      for (const row of rows) {
        if (
          row.status === "failed" &&
          row.failure_reason !== null &&
          row.dispatch_status !== null &&
          UNDELIVERED.includes(row.dispatch_status)
        ) {
          return { _tag: "failed", reason: row.failure_reason };
        }
        if (row.status === "cancelled") cancelled++;
        else if (received(row)) {
          delivered++;
          if (row.dispatch_read) read++;
        }
      }
      if (delivered === rows.length) {
        return read === rows.length ? { _tag: "delivered", read: true } : { _tag: "delivered" };
      }
      if (delivered + cancelled === rows.length) return { _tag: "cancelled" };
      return rows.some((row) => row.waits_for_provider)
        ? { _tag: "pending", behindOpening: true }
        : { _tag: "pending" };
    };

    /**
     * The rows of recipients an operator's message still counts: one that
     * left the room before its wake ran counts no more, as a deleted one.
     */
    const counted = (rows: ReadonlyArray<typeof DeliveryRow.Type>) =>
      rows.filter((row) => !row.recipient_left);

    const sentCardRow = SqlSchema.findOneOption({
      Request: EntryId,
      Result: Schema.Struct({ sent_entry_id: Schema.NullOr(EntryId) }),
      execute: (received) => sql`
        SELECT sent_entry_id FROM handoffs WHERE received_entry_id = ${received}
      `,
    });

    /** The sender's card of the teammate message whose received card this is. */
    const sentCardOf = Effect.fn("Ledger.sentCardOf")(function* (received: EntryId) {
      const row = yield* sentCardRow(received);
      if (Option.isNone(row) || row.value.sent_entry_id === null) return null;
      const found = yield* entries.find(row.value.sent_entry_id);
      return Option.isSome(found) && found.value.entry._tag === "handoff"
        ? found.value.entry
        : null;
    }, Effect.orDie);

    /** Both cards of the teammate message whose received card this is show `state`. */
    const showHandoff = Effect.fn("Ledger.showHandoff")(function* (
      received: HandoffEntry,
      state: HandoffState,
    ) {
      for (const card of [received, yield* sentCardOf(received.id)]) {
        if (card !== null && card.state !== state) yield* entries.update({ ...card, state });
      }
    });

    const HandoffFacts = Schema.Struct({
      read: Schema.BooleanFromBit,
      held: Schema.BooleanFromBit,
      held_unconfirmed: Schema.BooleanFromBit,
      stopped: Schema.BooleanFromBit,
      too_long: Schema.BooleanFromBit,
      cancelled_unconfirmed: Schema.BooleanFromBit,
    });
    const handoffFacts = SqlSchema.findAll({
      Request: EntryId,
      Result: HandoffFacts,
      execute: (received) => sql`
        SELECT
          ${handoffReadSql(sql, sql`${received}`)} AS read,
          EXISTS (SELECT 1 FROM held_messages WHERE handoff_entry_id = ${received}) AS held,
          EXISTS (
            SELECT 1 FROM held_messages m
            WHERE m.handoff_entry_id = ${received}
              AND ${mayHaveLandedSql(sql, sql.literal("m.consumed_dispatch_id"))}
          ) AS held_unconfirmed,
          EXISTS (
            SELECT 1 FROM handoffs WHERE received_entry_id = ${received} AND stop_id IS NOT NULL
          ) AS stopped,
          EXISTS (
            SELECT 1 FROM handoffs WHERE received_entry_id = ${received} AND too_long = 1
          ) AS too_long,
          EXISTS (
            SELECT 1 FROM wakes c
            WHERE c.source_entry_id = ${received} AND c.status = 'cancelled'
              AND ${mayHaveLandedSql(sql, sql.literal("c.dispatch_id"))}
          ) AS cancelled_unconfirmed
      `,
    });

    /**
     * Where a teammate message stands, the same on both its cards; `null`
     * when nothing of it is left to tell, as for a held message a Stop
     * removed (`heldRemoved`). Read: `sent`. Held, and so not lost: `sent`,
     * or `unconfirmed` once the dispatch that carried it ended with nothing
     * to tell whether the engine took it; it is not carried again. A held
     * copy no envelope could carry was removed: `not-delivered`. Otherwise
     * from the wakes of the urgent message no Retry replaced: failed
     * undelivered is `not-delivered`; all cancelled is `stopped` when the
     * sender's Stop ended it, `unconfirmed` when one went in such a dispatch.
     */
    const handoffStateOf = Effect.fn("Ledger.handoffStateOf")(function* (received: EntryId) {
      const [facts] = yield* handoffFacts(received);
      if (facts === undefined) return null;
      if (facts.read) return "sent";
      if (facts.held) return facts.held_unconfirmed ? "unconfirmed" : "sent";
      if (facts.too_long) return "not-delivered";
      const delivery = deliveryOf(yield* deliveryRows(received));
      if (delivery === undefined) return null;
      switch (delivery._tag) {
        case "pending":
        case "delivered":
          return "sent";
        case "failed":
          return "not-delivered";
        case "cancelled":
          return !facts.stopped && facts.cancelled_unconfirmed ? "unconfirmed" : "stopped";
      }
    }, Effect.orDie);

    const refreshMessages = Effect.fn("Ledger.refreshMessages")(function* (
      entryIds: ReadonlyArray<EntryId>,
    ) {
      for (const entryId of new Set(entryIds)) {
        const found = yield* entries.find(entryId);
        if (Option.isNone(found)) continue;
        const shown = found.value.entry;
        if (shown._tag === "handoff") {
          const state = yield* handoffStateOf(entryId);
          if (state !== null) yield* showHandoff(shown, state);
          continue;
        }
        // A bot's room message wakes the other members, but it was
        // delivered when it was said: only the operator's waits on its wakes.
        if (shown._tag !== "message" || shown.author._tag !== "operator") continue;
        // It shows the delivery of the recipients it still counts, and
        // `cancelled` when every one left the room before receiving it.
        const rows = yield* deliveryRows(entryId).pipe(Effect.orDie);
        const delivery: MessageDelivery | undefined =
          deliveryOf(counted(rows)) ?? (rows.length > 0 ? { _tag: "cancelled" } : undefined);
        if (delivery !== undefined && !sameDelivery(delivery, shown.delivery)) {
          yield* entries.update({ ...shown, delivery });
        }
      }
    });

    const heldBehindOpening = Effect.fn("Ledger.heldBehindOpening")(function* (
      dispatchId: DispatchRowId,
    ) {
      const rows = yield* sql<{ readonly source_entry_id: string }>`
        SELECT DISTINCT h.source_entry_id FROM wakes h JOIN wakes o ON o.id = h.behind_opening_id
        WHERE o.dispatch_id = ${dispatchId} AND h.source_entry_id IS NOT NULL
      `;
      return rows.map((row) => EntryId.make(row.source_entry_id));
    }, Effect.orDie);

    /** The received cards of the held messages the dispatch's envelope carried. */
    const heldCarried = Effect.fn("Ledger.heldCarried")(function* (dispatchId: DispatchRowId) {
      const rows = yield* sql<{ readonly handoff_entry_id: string }>`
        SELECT handoff_entry_id FROM held_messages
        WHERE consumed_dispatch_id = ${dispatchId} AND handoff_entry_id IS NOT NULL
      `;
      return rows.map((row) => EntryId.make(row.handoff_entry_id));
    }, Effect.orDie);

    /** Shows where each held message the dispatch's envelope carried stands. */
    const refreshHeld = Effect.fn("Ledger.refreshHeld")(function* (dispatchId: DispatchRowId) {
      yield* refreshMessages(yield* heldCarried(dispatchId));
    });

    /**
     * A teammate's urgent message whose wake was cancelled before the engine
     * had it, by the recipient's Stop and not the sender's, waits on as a
     * held message: the recipient's next envelope carries it, once, and its
     * cards stay `sent`. So does the operator's Retry of one, whatever Stop
     * of the sender came before, and its held copy stays through any that
     * comes after (`retried`). Not one a turn read already, nor one held
     * already.
     */
    const holdUnread = Effect.fn("Ledger.holdUnread")(function* (wakes: Statement.Fragment) {
      const rows = yield* SqlSchema.findAll({
        Request: Schema.Void,
        Result: Schema.Struct({
          bot_id: BotId,
          hops: Schema.Int,
          received_entry_id: EntryId,
          retried: Schema.BooleanFromBit,
        }),
        execute: () => sql`
          SELECT w.bot_id, MAX(w.hops) AS hops, h.received_entry_id,
            MAX(w.retry_of IS NOT NULL) AS retried
          FROM wakes w JOIN handoffs h ON h.received_entry_id = w.source_entry_id
          WHERE ${wakes} AND w.status = 'cancelled' AND w.kind = 'bot'
            AND json_extract(w.payload_json, '$._tag') = 'teammate'
            AND (h.stop_id IS NULL OR w.retry_of IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM held_messages m WHERE m.handoff_entry_id = h.received_entry_id)
            AND NOT ${handoffReadSql(sql, sql.literal("h.received_entry_id"))}
          GROUP BY w.bot_id, h.received_entry_id
        `,
      })(undefined);
      for (const row of rows) {
        const found = yield* entries.find(row.received_entry_id);
        if (Option.isNone(found) || found.value.entry._tag !== "handoff") continue;
        const card = found.value.entry;
        yield* sql`
          INSERT INTO held_messages (
            id, recipient_bot_id, sender_bot_id, handoff_entry_id, text, hops, created_at, retried
          ) VALUES (
            ${yield* ids.make("held")}, ${row.bot_id}, ${card.author.botId}, ${card.id},
            ${card.text}, ${row.hops}, ${timeText(card.createdAt)}, ${row.retried ? 1 : 0}
          )
        `;
      }
    }, Effect.orDie);

    const heldRemoved = Effect.fn("Ledger.heldRemoved")(function* (
      entryIds: ReadonlyArray<EntryId>,
      state: "stopped" | "not-delivered",
    ) {
      const unique = [...new Set(entryIds)];
      if (unique.length === 0) return;
      if (state === "not-delivered") {
        yield* sql`UPDATE handoffs SET too_long = 1 WHERE ${sql.in("received_entry_id", unique)}`;
      }
      for (const entryId of unique) {
        const found = yield* entries.find(entryId);
        if (Option.isSome(found) && found.value.entry._tag === "handoff") {
          yield* showHandoff(found.value.entry, state);
        }
      }
    }, Effect.orDie);

    const undeliveredRetryable = Effect.fn("Ledger.undeliveredRetryable")(function* (
      dispatchId: DispatchRowId,
    ) {
      const rows = yield* sql<{ readonly n: number }>`
        SELECT 1 AS n FROM dispatches d
        WHERE d.id = ${dispatchId} AND ${sql.in("d.status", UNDELIVERED)}
          AND EXISTS (
            SELECT 1 FROM wakes w
            WHERE w.dispatch_id = d.id AND w.status = 'failed'
              AND (
                json_extract(w.payload_json, '$._tag') = 'answer'
                OR (w.kind = 'room' AND w.recipient_left = 0)
                OR (
                  json_extract(w.payload_json, '$._tag') = 'teammate'
                  AND NOT ${handoffReadSql(sql, sql.literal("w.source_entry_id"))}
                )
                OR (
                  json_extract(w.payload_json, '$._tag') = 'first-run'
                  AND NOT ${operatorWroteSql(sql, sql.literal("w.bot_id"))}
                )
              )
              AND NOT EXISTS (SELECT 1 FROM wakes r WHERE r.retry_of = w.id)
          )
      `;
      return rows.length > 0;
    }, Effect.orDie);

    /** The notices that offer a retry of the dispatch's undelivered wakes. */
    const undeliveredNotices = Effect.fn("Ledger.undeliveredNotices")(function* (
      dispatchId: DispatchRowId,
    ) {
      const rows = yield* sql<{ readonly entry_id: string }>`
        SELECT entry_id FROM notice_retries
        WHERE dispatch_id = ${dispatchId} AND reason = 'undelivered'
      `;
      const shown: Array<Extract<Entry, { readonly _tag: "notice" }>> = [];
      for (const row of rows) {
        const found = yield* entries.find(EntryId.make(row.entry_id));
        if (Option.isSome(found) && found.value.entry._tag === "notice") {
          shown.push(found.value.entry);
        }
      }
      return shown;
    }, Effect.orDie);

    /**
     * A notice that the dispatch was not delivered offers a retry exactly
     * while `undeliveredRetryable` holds, read again after every change to the
     * dispatch or its wakes: never while the engine may still have the
     * answer or once it delivered it, which would send it twice, and again
     * once the engine dropped it undelivered.
     */
    const refreshNotices = Effect.fn("Ledger.refreshNotices")(function* (
      dispatchId: DispatchRowId,
    ) {
      const shown = yield* undeliveredNotices(dispatchId);
      if (shown.length === 0) return;
      const retryable = yield* undeliveredRetryable(dispatchId);
      for (const entry of shown) {
        if (entry.retryable !== retryable) yield* entries.update({ ...entry, retryable });
      }
    }, Effect.orDie);

    /**
     * Every notice that offers a retry of the messages' wakes, the original's
     * and each Retry's, reads `undeliveredRetryable` again, and their cards
     * show where they stand.
     */
    const refreshRead = Effect.fn("Ledger.refreshRead")(function* (
      entryIds: ReadonlyArray<EntryId>,
    ) {
      const unique = [...new Set(entryIds)];
      if (unique.length === 0) return;
      const rows = yield* sql<{ readonly dispatch_id: string }>`
        SELECT DISTINCT n.dispatch_id FROM notice_retries n JOIN wakes w ON w.dispatch_id = n.dispatch_id
        WHERE n.reason = 'undelivered' AND ${sql.in("w.source_entry_id", unique)}
      `;
      for (const row of rows) yield* refreshNotices(DispatchRowId.make(row.dispatch_id));
      yield* refreshMessages(unique);
    }, Effect.orDie);

    /**
     * Cancels and removes what is left of the bot's read teammate messages:
     * the received cards of the wakes it cancelled and of the held copies it
     * removed.
     */
    const dropRead = Effect.fn("Ledger.dropRead")(function* (botId: BotId) {
      const cancelled = yield* sql<{ readonly source_entry_id: string }>`
        UPDATE wakes SET status = 'cancelled', failure_reason = NULL, updated_at = ${yield* now}
        WHERE bot_id = ${botId} AND status = 'pending' AND kind = 'bot'
          AND json_extract(payload_json, '$._tag') = 'teammate'
          AND ${handoffReadSql(sql, sql.literal("wakes.source_entry_id"))}
        RETURNING source_entry_id
      `;
      const removed = yield* sql<{ readonly handoff_entry_id: string }>`
        DELETE FROM held_messages
        WHERE recipient_bot_id = ${botId} AND consumed_dispatch_id IS NULL
          AND handoff_entry_id IS NOT NULL
          AND ${handoffReadSql(sql, sql.literal("held_messages.handoff_entry_id"))}
        RETURNING handoff_entry_id
      `;
      return {
        cancelled: cancelled.map((row) => EntryId.make(row.source_entry_id)),
        removed: removed.map((row) => EntryId.make(row.handoff_entry_id)),
      };
    }, Effect.orDie);

    const settleRead = Effect.fn("Ledger.settleRead")(function* (botId: BotId) {
      const { cancelled, removed } = yield* dropRead(botId);
      yield* refreshRead([...cancelled, ...removed]);
      return cancelled.length > 0;
    });

    const failedWakes = SqlSchema.findAll({
      Request: Schema.Struct({ dispatchId: DispatchRowId, reason: WakeFailure, at: Schema.String }),
      Result: FailedWake,
      execute: ({ dispatchId, reason, at }) => sql`
        UPDATE wakes SET status = 'failed', failure_reason = ${reason}, updated_at = ${at}
        WHERE dispatch_id = ${dispatchId} AND status IN ('dispatched', 'failed')
        RETURNING id, bot_id, audience, audience_room_id, payload_json, source_entry_id
      `,
    });

    /**
     * The failure notice of a teammate's urgent messages, in the recipient's
     * conversation, naming each sender: `null` when the wakes carry none.
     */
    const handoffNotice = Effect.fn("Ledger.handoffNotice")(function* (
      wakes: ReadonlyArray<typeof FailedWake.Type>,
    ) {
      const senders: Array<BotId> = [];
      for (const wake of wakes) {
        if (wake.payload_json._tag !== "teammate") continue;
        const card = yield* entries.find(wake.payload_json.entryId);
        if (Option.isNone(card) || card.value.entry._tag !== "handoff") continue;
        const sender = card.value.entry.author.botId;
        if (!senders.includes(sender)) senders.push(sender);
      }
      const [first, ...rest] = senders;
      return first === undefined
        ? null
        : ({ _tag: "handoff-failed", senders: [first, ...rest] } satisfies Notice);
    });

    /**
     * Wakes of the dispatch that a teammate's Stopped work caused are
     * cancelled instead of waiting again or failing: the Stop that covered
     * the sender's work covers what it sent (`Stops.record`). The operator's
     * Retry of one is the operator's own word, which no Stop of the sender
     * cancels.
     */
    const cancelStoppedHandoffs = (dispatchId: DispatchRowId, at: string) =>
      sql`
        UPDATE wakes SET status = 'cancelled', failure_reason = NULL, updated_at = ${at}
        WHERE dispatch_id = ${dispatchId} AND status IN ('dispatched', 'failed')
          AND retry_of IS NULL AND source_entry_id IN (
            SELECT received_entry_id FROM handoffs WHERE stop_id IS NOT NULL
          )
      `;

    /**
     * Wakes of the dispatch that a bot's work for a room caused outside it
     * (`cause_room_id`: a post in another room, a room of bots only's pause), whose
     * room's Stop was recorded once the dispatch was written, so once the
     * wake was: they are cancelled instead of waiting again or failing, as
     * that Stop cancelled the ones still waiting (`Stops.record`). The order
     * is the dispatch's, never a time: a wake written after the Stop goes in
     * a later dispatch, above the Stop's mark.
     */
    const cancelStoppedRoomPosts = (dispatchId: DispatchRowId, at: string) =>
      sql`
        UPDATE wakes SET status = 'cancelled', failure_reason = NULL, updated_at = ${at}
        WHERE dispatch_id = ${dispatchId} AND status IN ('dispatched', 'failed')
          AND cause_room_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM stops sr_stop JOIN dispatches sr_dispatch ON sr_dispatch.id = ${dispatchId}
            WHERE sr_stop.bot_id = wakes.cause_bot_id AND sr_stop.scope = 'room'
              AND sr_stop.room_id = wakes.cause_room_id AND sr_stop.engine_turn_id IS NULL
              AND sr_stop.dispatch_mark >= sr_dispatch.seq
          )
      `;

    /**
     * Wakes of a dispatch that will not run to its end, as `after` says.
     * `unread`: the engine certainly never applied it, so a teammate's urgent
     * message it cancels waits on as a held one (`holdUnread`).
     */
    const setWakes = Effect.fn("Ledger.setWakes")(function* (
      dispatchId: DispatchRowId,
      after: WakesAfter,
      unread: boolean,
    ) {
      const at = yield* now;
      const sources = yield* sourcesOf(dispatchId);
      // Read before the wakes are unlinked: an opening going back unsent
      // shows the messages behind it wait behind the hello again.
      const held = yield* heldBehindOpening(dispatchId);
      yield* roomWorkChanged(dispatchId);
      if (after._tag !== "cancelled") {
        yield* cancelStoppedHandoffs(dispatchId, at);
        yield* cancelStoppedRoomPosts(dispatchId, at);
      }
      switch (after._tag) {
        case "pending":
          yield* sql`
            UPDATE wakes SET status = 'pending', failure_reason = NULL, dispatch_id = NULL,
              updated_at = ${at}
            WHERE dispatch_id = ${dispatchId} AND status = 'dispatched'
          `;
          break;
        case "cancelled":
          yield* sql`
            UPDATE wakes SET status = 'cancelled', failure_reason = NULL, updated_at = ${at}
            WHERE dispatch_id = ${dispatchId} AND status IN ('dispatched', 'failed')
          `;
          if (unread) yield* holdUnread(sql`w.dispatch_id = ${dispatchId}`);
          break;
        case "failed": {
          // A member woken by a room entry that is not the operator's
          // message (a bot's mention, also one the operator retried) has no
          // message of the operator's to show the failure on: the room shows,
          // once, that the member's turn did not run, with a Retry that sends
          // its wakes again while the room is live. One that failed before,
          // when the engine took it late, showed it then. When the dispatch
          // carries the operator's room message too, that message shows the
          // failure, with its Retry, and the room nothing. What decides is the
          // entry that caused the wake, never the wake's priority.
          const operatorMessage = (source: Statement.Fragment) => sql`EXISTS (
            SELECT 1 FROM entries om_entry
            WHERE om_entry.id = ${source} AND om_entry.kind = 'message'
              AND om_entry.author_kind = 'operator'
          )`;
          const [roomWake] = yield* SqlSchema.findAll({
            Request: DispatchRowId,
            Result: FailedWake,
            execute: (id) => sql`
              SELECT id, bot_id, audience, audience_room_id, payload_json, source_entry_id
              FROM wakes
              WHERE dispatch_id = ${id} AND status = 'dispatched' AND kind = 'room'
                AND NOT ${operatorMessage(sql`wakes.source_entry_id`)}
                AND NOT EXISTS (
                  SELECT 1 FROM wakes fo_wake
                  WHERE fo_wake.dispatch_id = ${id} AND fo_wake.kind = 'room'
                    AND ${operatorMessage(sql`fo_wake.source_entry_id`)}
                )
              ORDER BY rowid LIMIT 1
            `,
          })(dispatchId);
          if (roomWake !== undefined) {
            yield* notify(
              roomWake.bot_id,
              audienceOf(roomWake),
              { _tag: "turn-failed", failure: unshownFailure[after.reason] },
              { dispatchId, reason: "undelivered" },
            );
          }
          // Wakes the dispatch failed with before, when the engine took it
          // late, fail again with this reason.
          const all = yield* failedWakes({ dispatchId, reason: after.reason, at });
          // A teammate's message another wake or its held copy brought to the
          // recipient is not shown as failed, nor offered again.
          const read = yield* readHandoffWakes(dispatchId);
          const failed = all.filter((wake) => !read.has(wake.id));
          // An answer, a new bot's opening, or a teammate's urgent message
          // has no message of the operator's to show its failure on: a
          // retryable notice does, where it was for. One that failed before
          // keeps the notice it has, which now shows this failure.
          const unshown = failed.find(
            (wake) =>
              wake.payload_json._tag === "answer" ||
              wake.payload_json._tag === "first-run" ||
              wake.payload_json._tag === "teammate",
          );
          if (unshown !== undefined) {
            const notice: Notice = (yield* handoffNotice(failed)) ?? {
              _tag: "turn-failed",
              failure: unshownFailure[after.reason],
            };
            const shown = yield* undeliveredNotices(dispatchId);
            if (shown.length === 0) {
              yield* notify(unshown.bot_id, audienceOf(unshown), notice, {
                dispatchId,
                reason: "undelivered",
              });
            }
            for (const entry of shown) yield* entries.update({ ...entry, notice });
          }
          break;
        }
      }
      yield* refreshNotices(dispatchId);
      yield* refreshMessages([...sources, ...held]);
      yield* refreshHeld(dispatchId);
    }, Effect.orDie);

    const carriesRead = Effect.fn("Ledger.carriesRead")(function* (dispatchId: DispatchRowId) {
      const rows = yield* sql`
        SELECT 1 FROM wakes w
        WHERE w.dispatch_id = ${dispatchId}
          AND json_extract(w.payload_json, '$._tag') = 'teammate'
          AND ${handoffReadSql(sql, sql.literal("w.source_entry_id"))}
        UNION ALL
        SELECT 1 FROM held_messages m
        WHERE m.consumed_dispatch_id = ${dispatchId} AND m.handoff_entry_id IS NOT NULL
          AND ${handoffReadSql(sql, sql.literal("m.handoff_entry_id"))}
        LIMIT 1
      `;
      return rows.length > 0;
    }, Effect.orDie);

    const recipientRemoved = Effect.fn("Ledger.recipientRemoved")(function* (botId: BotId) {
      const unread = yield* SqlSchema.findAll({
        Request: Schema.Void,
        Result: Schema.Struct({ sent_entry_id: EntryId, undecided: Schema.BooleanFromBit }),
        execute: () => sql`
          SELECT h.sent_entry_id, EXISTS (
            SELECT 1 FROM dispatches d
            WHERE d.id IN (
              SELECT w.dispatch_id FROM wakes w WHERE w.source_entry_id = h.received_entry_id
              UNION ALL
              SELECT m.consumed_dispatch_id FROM held_messages m
              WHERE m.handoff_entry_id = h.received_entry_id
            )
              AND (
                d.status = 'accepted'
                OR (d.status = 'intended' AND d.attempts > 0)
                OR (d.status = 'failed' AND d.failure_reason = 'unresolved')
              )
          ) AS undecided
          FROM handoffs h
          WHERE h.recipient_bot_id = ${botId} AND h.sent_entry_id IS NOT NULL
            AND NOT ${handoffReadSql(sql, sql.literal("h.received_entry_id"))}
        `,
      })(undefined);
      for (const row of unread) {
        const found = yield* entries.find(row.sent_entry_id);
        if (Option.isNone(found)) continue;
        const card = found.value.entry;
        if (card._tag === "handoff" && card.state === "sent") {
          yield* entries.update({
            ...card,
            state: row.undecided ? "unconfirmed" : "not-delivered",
          });
        }
      }
      // Its wakes go with it, so what the operator's room messages show
      // is read now from the other members' wakes, as it will be from then on.
      const messages = yield* SqlSchema.findAll({
        Request: Schema.Void,
        Result: Schema.Struct({ id: EntryId }),
        execute: () => sql`
          SELECT DISTINCT rr_entry.id FROM wakes rr_wake
          JOIN entries rr_entry ON rr_entry.id = rr_wake.source_entry_id
          WHERE rr_wake.bot_id = ${botId} AND rr_entry.room_id IS NOT NULL
            AND rr_entry.kind = 'message' AND rr_entry.author_kind = 'operator'
        `,
      })(undefined);
      for (const { id } of messages) {
        const found = yield* entries.find(id);
        if (Option.isNone(found) || found.value.entry._tag !== "message") continue;
        const shown = found.value.entry;
        const rows = yield* deliveryRows(id);
        // It received the message only if its turn started with it: what its
        // session held, it will never run.
        const own = rows.filter((row) => row.bot_id === botId);
        const delivery: MessageDelivery =
          deliveryOf(counted(rows.filter((row) => row.bot_id !== botId))) ??
          (own.length > 0 && own.every(started)
            ? (deliveryOf(own) ?? { _tag: "cancelled" })
            : { _tag: "cancelled" });
        if (!sameDelivery(delivery, shown.delivery)) yield* entries.update({ ...shown, delivery });
      }
    }, Effect.orDie);

    const readHandoffWakes = Effect.fn("Ledger.readHandoffWakes")(function* (
      dispatchId: DispatchRowId,
    ) {
      const rows = yield* sql<{ readonly id: string }>`
        SELECT w.id FROM wakes w
        WHERE w.dispatch_id = ${dispatchId}
          AND json_extract(w.payload_json, '$._tag') = 'teammate'
          AND ${handoffReadSql(sql, sql.literal("w.source_entry_id"))}
      `;
      return new Set(rows.map((row) => row.id));
    }, Effect.orDie);

    /**
     * The catch-up notes, held messages and apps' contexts its envelope
     * carried go to the next one: the engine certainly never applied it. A digest is for the session
     * its dispatch was written into: once
     * that session is lost or retired, the rotation that replaces it writes
     * the digest for the next one (or, for a fresh start, none), so the one
     * carried here is dropped, and a bot never has two waiting. A note of what
     * was said before the bot's latest fresh start is dropped too.
     */
    const returnConsumed = Effect.fn("Ledger.returnConsumed")(function* (
      dispatchId: DispatchRowId,
    ) {
      yield* sql`
        DELETE FROM catch_up_notes
        WHERE consumed_dispatch_id = ${dispatchId}
          AND json_extract(note_json, '$._tag') = 'session-rotated'
          AND EXISTS (
            SELECT 1 FROM dispatches d JOIN sessions s ON s.id = d.session_id
            WHERE d.id = ${dispatchId} AND (s.retired_at IS NOT NULL OR s.lost_at IS NOT NULL)
          )
      `;
      yield* sql`
        DELETE FROM catch_up_notes
        WHERE consumed_dispatch_id = ${dispatchId} AND ${fromBeforeFreshStartSql(sql)}
      `;
      yield* sql`UPDATE catch_up_notes SET consumed_dispatch_id = NULL WHERE consumed_dispatch_id = ${dispatchId}`;
      yield* sql`
        UPDATE connector_app_contexts SET consumed_dispatch_id = NULL
        WHERE consumed_dispatch_id = ${dispatchId}
      `;
      // A message whose sender's work a Stop covered since waits no more,
      // unless the operator's Retry sent it.
      const stopped = yield* sql<{ readonly handoff_entry_id: string }>`
        DELETE FROM held_messages
        WHERE consumed_dispatch_id = ${dispatchId} AND retried = 0 AND handoff_entry_id IN (
          SELECT received_entry_id FROM handoffs WHERE stop_id IS NOT NULL
        )
        RETURNING handoff_entry_id
      `;
      yield* heldRemoved(
        stopped.map((row) => EntryId.make(row.handoff_entry_id)),
        "stopped",
      );
      const returned = yield* sql<{ readonly handoff_entry_id: string | null }>`
        UPDATE held_messages SET consumed_dispatch_id = NULL WHERE consumed_dispatch_id = ${dispatchId}
        RETURNING handoff_entry_id
      `;
      yield* refreshMessages(
        returned.flatMap((row) =>
          row.handoff_entry_id === null ? [] : [EntryId.make(row.handoff_entry_id)],
        ),
      );
    }, Effect.orDie);

    const accept = Effect.fn("Ledger.accept")(function* (
      dispatchId: DispatchRowId,
      disposition: DispatchDisposition | null,
    ) {
      const at = yield* now;
      yield* sql`
        UPDATE dispatches SET status = 'accepted', failure_reason = NULL,
          next_attempt_at = NULL, updated_at = ${at}
        WHERE id = ${dispatchId} AND status IN ('intended', 'failed')
      `;
      yield* refreshNotices(dispatchId);
      yield* refreshMessages(yield* sourcesOf(dispatchId));
      yield* refreshHeld(dispatchId);
      if (disposition !== null) {
        // The first answer only, and only on a dispatch the engine has: the
        // events may already have moved the turn on, or a Stop ended it.
        yield* sql`
          UPDATE dispatches SET disposition = ${disposition._tag},
            disposition_turn_id = ${disposition.turnId},
            engine_turn_id = COALESCE(engine_turn_id, ${disposition.turnId})
          WHERE id = ${dispatchId} AND disposition IS NULL
            AND status IN ('accepted', 'delivered', 'finished', 'dropped')
        `;
      }
    }, Effect.orDie);

    const deliver = Effect.fn("Ledger.deliver")(function* (
      dispatchId: DispatchRowId,
      turnId: TurnId,
    ) {
      const at = yield* now;
      yield* sql`
        UPDATE dispatches SET status = 'delivered', failure_reason = NULL, engine_turn_id = ${turnId},
          next_attempt_at = NULL, updated_at = ${at}
        WHERE id = ${dispatchId} AND status IN ('intended', 'accepted', 'failed')
      `;
      // A late delivery: the wakes it failed with were delivered after all.
      // So were those cancelled while it was undecided, when no Stop fenced
      // it: the engine started its turn, so its wakes were read, and nothing
      // ends that turn. A Stop that fenced it ends that turn, and its wakes
      // stay cancelled; a teammate's message among them was read all the
      // same, and shows `sent` (`handoffReadSql`).
      yield* sql`
        UPDATE wakes SET status = 'dispatched', failure_reason = NULL, updated_at = ${at}
        WHERE dispatch_id = ${dispatchId} AND (
          status = 'failed' OR (
            status = 'cancelled' AND EXISTS (
              SELECT 1 FROM dispatches WHERE id = ${dispatchId} AND fenced_by_stop_id IS NULL
            )
          )
        )
      `;
      yield* refreshNotices(dispatchId);
      // The teammate messages it carried were read: what is left of them, as
      // a Retry queued before this landing, goes no more, and no notice of
      // them offers a Retry.
      const dispatch = yield* find(dispatchId);
      const settled =
        Option.isSome(dispatch) && dispatch.value.status === "delivered"
          ? yield* dropRead(dispatch.value.bot_id)
          : { cancelled: [], removed: [] };
      yield* refreshRead([
        ...(yield* sourcesOf(dispatchId)),
        ...(yield* heldCarried(dispatchId)),
        ...settled.cancelled,
        ...settled.removed,
      ]);
    }, Effect.orDie);

    const read = Effect.fn("Ledger.read")(function* (
      sessionId: SessionRowId,
      turnId: TurnId,
      at: DateTime.Utc,
    ) {
      // The turn's own dispatch, once its turn started (`dispatches_turn`), and
      // the steers riding it that it took: one it has not taken may yet be
      // requeued as a turn of its own.
      const owned = yield* sql<{ readonly id: string }>`
        UPDATE dispatches SET read_at = ${timeText(at)}
        WHERE session_id = ${sessionId} AND engine_turn_id = ${turnId} AND read_at IS NULL
          AND NOT (delivery = 'steer' AND engine_turn_id = steer_turn_id)
          AND status IN ('delivered', 'finished')
        RETURNING id
      `;
      const riding = yield* sql<{ readonly id: string }>`
        UPDATE dispatches SET read_at = ${timeText(at)}
        WHERE session_id = ${sessionId} AND status = 'accepted' AND delivery = 'steer'
          AND steer_turn_id = ${turnId} AND steer_taken = 1 AND read_at IS NULL
        RETURNING id
      `;
      for (const row of [...owned, ...riding]) {
        yield* refreshMessages(yield* sourcesOf(DispatchRowId.make(row.id)));
      }
    }, Effect.orDie);

    const finish = Effect.fn("Ledger.finish")(function* (
      dispatchId: DispatchRowId,
      outcome: TurnOutcome,
    ) {
      const at = yield* now;
      const encoded = yield* encodeOutcome(outcome);
      yield* sql`
        UPDATE dispatches SET status = 'finished', outcome_json = ${encoded},
          continuation_resumes_at = NULL, updated_at = ${at}
        WHERE id = ${dispatchId}
      `;
      yield* sql`
        UPDATE wakes SET status = 'finished', failure_reason = NULL, updated_at = ${at}
        WHERE dispatch_id = ${dispatchId} AND status IN ('dispatched', 'failed')
      `;
      yield* refreshNotices(dispatchId);
      yield* refreshMessages(yield* sourcesOf(dispatchId));
      yield* roomWorkChanged(dispatchId);
    }, Effect.orDie);

    const closeDelivery = Effect.fn("Ledger.closeDelivery")(function* (
      dispatchId: DispatchRowId,
      by: "done" | "ask",
    ) {
      const at = yield* now;
      // Only a delivered dispatch: a steer still riding undecided may yet be dropped.
      const closed = yield* sql`
        UPDATE dispatches SET closed_by = COALESCE(closed_by, ${by}), updated_at = ${at}
        WHERE id = ${dispatchId} AND status = 'delivered'
        RETURNING id
      `;
      if (closed.length === 0) return;
      yield* sql`
        UPDATE wakes SET status = 'finished', failure_reason = NULL, updated_at = ${at}
        WHERE dispatch_id = ${dispatchId} AND status IN ('dispatched', 'failed')
      `;
      yield* refreshMessages(yield* sourcesOf(dispatchId));
    }, Effect.orDie);

    const awaitContinuation = Effect.fn("Ledger.awaitContinuation")(function* (
      dispatchId: DispatchRowId,
      outcome: TurnOutcome,
      resumesAt: DateTime.Utc,
    ) {
      yield* sql`
        UPDATE dispatches SET outcome_json = ${yield* encodeOutcome(outcome)},
          continuation_resumes_at = ${timeText(resumesAt)}, early_continuation_refused = 0,
          updated_at = ${yield* now}
        WHERE id = ${dispatchId} AND status = 'delivered'
      `;
    }, Effect.orDie);

    const refuseEarlyContinuation = Effect.fn("Ledger.refuseEarlyContinuation")(function* (
      dispatchId: DispatchRowId,
      turnId: TurnId,
    ) {
      yield* sql`
        UPDATE dispatches SET early_continuation_refused = 1, updated_at = ${yield* now}
        WHERE id = ${dispatchId} AND engine_turn_id = ${turnId}
          AND continuation_resumes_at IS NOT NULL
      `;
    }, Effect.orDie);

    const followContinuation = Effect.fn("Ledger.followContinuation")(function* (
      dispatchId: DispatchRowId,
      turnId: TurnId,
    ) {
      yield* sql`
        UPDATE dispatches SET engine_turn_id = ${turnId}, continuation_resumes_at = NULL,
          updated_at = ${yield* now}
        WHERE id = ${dispatchId} AND status = 'delivered' AND continuation_resumes_at IS NOT NULL
      `;
    }, Effect.orDie);

    const drop = Effect.fn("Ledger.drop")(function* (
      dispatchId: DispatchRowId,
      turnId: TurnId,
      wakes: WakesAfter,
      outcome: TurnOutcome | null,
    ) {
      const encoded = outcome === null ? null : yield* encodeOutcome(outcome);
      const dropped = yield* sql`
        UPDATE dispatches SET status = 'dropped', engine_turn_id = COALESCE(engine_turn_id, ${turnId}),
          outcome_json = ${encoded}, next_attempt_at = NULL, updated_at = ${yield* now}
        WHERE id = ${dispatchId} AND status IN ('accepted', 'delivered')
        RETURNING id
      `;
      if (dropped.length === 0) return false;
      yield* returnConsumed(dispatchId);
      yield* setWakes(dispatchId, wakes, true);
      return true;
    }, Effect.orDie);

    const release = Effect.fn("Ledger.release")(function* (
      dispatchId: DispatchRowId,
      wakes: WakesAfter,
    ) {
      const released = yield* sql`
        UPDATE dispatches SET status = 'released', next_attempt_at = NULL, updated_at = ${yield* now}
        WHERE id = ${dispatchId} AND status = 'intended'
        RETURNING id
      `;
      if (released.length === 0) return false;
      yield* returnConsumed(dispatchId);
      yield* setWakes(dispatchId, wakes, true);
      return true;
    }, Effect.orDie);

    const fail = Effect.fn("Ledger.fail")(function* (
      dispatchId: DispatchRowId,
      reason: "rejected" | "unresolved",
      wakes: WakesAfter,
    ) {
      const failed = yield* sql`
        UPDATE dispatches SET status = 'failed', failure_reason = ${reason}, next_attempt_at = NULL,
          updated_at = ${yield* now}
        WHERE id = ${dispatchId} AND status = 'intended'
        RETURNING id
      `;
      if (failed.length === 0) return false;
      // A rejected dispatch was never applied, so what it carried was never
      // seen; an unresolved one may have been.
      if (reason === "rejected") yield* returnConsumed(dispatchId);
      yield* setWakes(dispatchId, wakes, reason === "rejected");
      return true;
    }, Effect.orDie);

    const abandon = Effect.fn("Ledger.abandon")(function* (
      dispatchId: DispatchRowId,
      wakes: WakesAfter,
    ) {
      const failed = yield* sql`
        UPDATE dispatches SET status = 'failed', failure_reason = 'unresolved',
          next_attempt_at = NULL, updated_at = ${yield* now}
        WHERE id = ${dispatchId} AND status = 'accepted'
        RETURNING id
      `;
      if (failed.length === 0) return false;
      yield* setWakes(dispatchId, wakes, false);
      return true;
    }, Effect.orDie);

    const cancelWakes = Effect.fn("Ledger.cancelWakes")(function* (wakeIds: ReadonlyArray<string>) {
      if (wakeIds.length === 0) return;
      const sources = yield* sql<{
        readonly id: string;
        readonly source_entry_id: string | null;
        readonly audience_room_id: string | null;
      }>`
        UPDATE wakes SET status = 'cancelled', updated_at = ${yield* now}
        WHERE ${sql.in("id", wakeIds)} AND status = 'pending'
        RETURNING id, source_entry_id, audience_room_id
      `;
      // The rooms they waited for may have no work left (`RoomStates`).
      const rooms = new Set(sources.flatMap((row) => row.audience_room_id ?? []));
      for (const roomId of rooms) {
        yield* changes.touch({ _tag: "room", roomId: RoomId.make(roomId) });
      }
      if (sources.length > 0) {
        yield* holdUnread(
          sql.in(
            "w.id",
            sources.map((row) => row.id),
          ),
        );
      }
      yield* refreshMessages(
        sources.flatMap((row) =>
          row.source_entry_id === null ? [] : [EntryId.make(row.source_entry_id)],
        ),
      );
    }, Effect.orDie);

    return Ledger.of({
      find,
      wakesOf,
      accept,
      deliver,
      read,
      finish,
      closeDelivery,
      awaitContinuation,
      refuseEarlyContinuation,
      followContinuation,
      drop,
      release,
      fail,
      abandon,
      undeliveredRetryable,
      cancelWakes,
      refreshMessages,
      heldBehindOpening,
      readHandoffWakes,
      carriesRead,
      heldRemoved,
      settleRead,
      recipientRemoved,
    });
  }),
);

/** The engine key of a dispatch: its id, which the adapter derives every engine id from. */
export const keyOf = (dispatchId: DispatchRowId): IdempotencyKey => IdempotencyKey.make(dispatchId);

/**
 * The dispatch a key the engine reports names, if it is one: keys are global,
 * so a key that is not a dispatch id finds no row.
 */
export const dispatchOfKey = (key: IdempotencyKey): DispatchRowId => DispatchRowId.make(key);
