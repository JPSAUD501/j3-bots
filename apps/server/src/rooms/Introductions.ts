// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, RoomId } from "@j3-bots/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Entries } from "../entries/Entries.ts";
import { Flag, Time, timeText } from "../persistence/columns.ts";
import { transactional } from "../persistence/transaction.ts";
import { onePassAtATime, passOutcome, reconcileWithoutEngine } from "../turns/reconciler.ts";
import { Signals } from "../turns/Signals.ts";
import { Wakes } from "../turns/Wakes.ts";
import { liveRoom } from "./liveRoom.ts";

const Due = Schema.Struct({ room_id: RoomId, bot_id: BotId, formed: Flag });

/**
 * The introductions of the bots the operator put in a room with a gesture
 * (`Rooms.form`, `Rooms.join`; `docs/architecture/server.md`, Rooms): once
 * Undo has passed (`ROOM_UNDO_SECONDS`), each such bot still in its room is
 * woken there, in a `system` turn that says in one sentence what it brings and
 * names a formed room that waits for its name. A bot that joined shows a
 * `member-joined` notice there as it is woken. An undone room or join left
 * nothing to wake; a room archived or left meanwhile has its introduction
 * dropped. Each wake is written once, with its introduction marked woken in
 * the same transaction.
 */
export class Introductions extends Context.Service<
  Introductions,
  {
    /** One pass of the worker that wakes the introductions that came due. */
    readonly wakeDue: Effect.Effect<void>;
  }
>()("@j3-bots/server/rooms/Introductions") {}

export const layer = Layer.effect(
  Introductions,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const transaction = transactional(sql);
    const entries = yield* Entries;
    const wakes = yield* Wakes;
    const signals = yield* Signals;
    const roomOf = liveRoom(sql);

    const dueIntroductions = SqlSchema.findAll({
      Request: Schema.String,
      Result: Due,
      execute: (at) => sql`
        SELECT room_id, bot_id, formed FROM room_introductions
        WHERE woken_at IS NULL AND due_at <= ${at}
        ORDER BY due_at, room_id
      `,
    });

    const nextDue = SqlSchema.findOne({
      Request: Schema.Void,
      Result: Schema.Struct({ due: Schema.NullOr(Time) }),
      execute: () => sql`SELECT MIN(due_at) AS due FROM room_introductions WHERE woken_at IS NULL`,
    });

    /** Wakes one bot to introduce itself, or drops its introduction where it has no room left. */
    const introduce = Effect.fn("Introductions.introduce")(function* (
      due: typeof Due.Type,
      at: DateTime.Utc,
    ) {
      yield* transaction(
        Effect.gen(function* () {
          const taken = yield* sql`
            UPDATE room_introductions SET woken_at = ${timeText(at)}
            WHERE room_id = ${due.room_id} AND bot_id = ${due.bot_id} AND woken_at IS NULL
            RETURNING room_id
          `;
          if (taken.length === 0) return;
          const room = yield* roomOf(due.room_id);
          if (Option.isNone(room) || !room.value.members.includes(due.bot_id)) return;
          if (!due.formed) {
            yield* entries.append({
              target: { _tag: "room", roomId: due.room_id },
              entry: {
                _tag: "notice",
                author: { _tag: "system" },
                notice: { _tag: "member-joined", botId: due.bot_id },
                retryable: false,
              },
            });
          }
          const [wakeId] = yield* wakes.record([
            {
              botId: due.bot_id,
              kind: "system",
              audience: { _tag: "room", roomId: due.room_id },
              payload: {
                _tag: "room-introduction",
                roomId: due.room_id,
                how: due.formed ? "formed" : "joined",
              },
              sourceEntryId: null,
              hops: 0,
              retryOf: null,
              cause: { _tag: "operator" },
            },
          ]);
          if (wakeId !== undefined) {
            yield* sql`
              UPDATE room_introductions SET wake_id = ${wakeId}
              WHERE room_id = ${due.room_id} AND bot_id = ${due.bot_id}
            `;
          }
        }),
      ).pipe(Effect.orDie);
    });

    const pass = yield* onePassAtATime(
      Effect.gen(function* () {
        const outcome = passOutcome();
        const at = yield* DateTime.now;
        for (const due of yield* dueIntroductions(timeText(at)).pipe(Effect.orDie)) {
          // One introduction's defect is logged, and the others go on; it waits for a later pass.
          yield* introduce(due, at).pipe(
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) =>
                Effect.andThen(
                  Effect.logError("A bot could not be woken to introduce itself", cause),
                  Effect.sync(outcome.defer),
                ),
            ),
          );
        }
        outcome.until((yield* nextDue(undefined).pipe(Effect.orDie)).due);
        return outcome.done();
      }).pipe(Effect.withSpan("Introductions.wakeDue")),
    );

    yield* Effect.forkScoped(
      reconcileWithoutEngine({
        name: "The introduction worker",
        pass,
        signal: signals.introductions,
      }),
    );

    return Introductions.of({ wakeDue: Effect.asVoid(pass) });
  }),
);
