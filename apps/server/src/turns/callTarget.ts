// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BotId, type EntryTarget, RoomId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { CallPlace } from "./ConnectorSteps.ts";
import { liveTarget } from "./liveTarget.ts";
import { AudienceColumn, audienceOf } from "./model.ts";

const TurnPlace = Schema.Struct({
  purpose: Schema.Literals(["main", "side"]),
  audience: AudienceColumn,
  audience_room_id: Schema.NullOr(RoomId),
  finished_at: Schema.NullOr(Schema.String),
});

const turnPlace = (sql: SqlClient.SqlClient) =>
  SqlSchema.findOneOption({
    Request: Schema.Struct({ sessionId: Schema.String, turnId: Schema.String }),
    Result: TurnPlace,
    execute: ({ sessionId, turnId }) => sql`
      SELECT s.purpose, t.audience, t.audience_room_id, t.finished_at
      FROM turns t JOIN sessions s ON s.id = t.session_id
      WHERE t.session_id = ${sessionId} AND t.engine_turn_id = ${turnId}
    `,
  });

/**
 * Where what a bot's call leaves in its reply goes: the conversation or room
 * its turn speaks to while the turn runs, and while that room is there with
 * the bot in it (`liveTarget`). Null for a routine's turn, which speaks to no
 * one, and for a turn that ended, as when the operator stopped it before its
 * call came back.
 */
export const callTarget = (sql: SqlClient.SqlClient) => {
  const turnOf = turnPlace(sql);
  const live = liveTarget(sql);
  return Effect.fn("callTarget")(function* (botId: BotId, place: CallPlace) {
    const turn = yield* turnOf({ sessionId: place.sessionId, turnId: place.turnId }).pipe(
      Effect.orDie,
    );
    if (Option.isNone(turn) || turn.value.purpose === "side" || turn.value.finished_at !== null) {
      return null;
    }
    return yield* live(botId, audienceOf(turn.value));
  }) satisfies (botId: BotId, place: CallPlace) => Effect.Effect<EntryTarget | null>;
};

/**
 * Where the line saying what a bot's call changed goes, so the operator sees
 * it whichever wake ran the turn: where the turn speaks, as `callTarget`, and
 * for a routine's turn the bot's own conversation, where its runs show. Null
 * only for a turn that ended, or whose room is gone.
 */
export const changeTarget = (sql: SqlClient.SqlClient) => {
  const turnOf = turnPlace(sql);
  const live = liveTarget(sql);
  return Effect.fn("changeTarget")(function* (botId: BotId, place: CallPlace) {
    const turn = yield* turnOf({ sessionId: place.sessionId, turnId: place.turnId }).pipe(
      Effect.orDie,
    );
    if (Option.isNone(turn) || turn.value.finished_at !== null) return null;
    if (turn.value.purpose === "side") return { _tag: "conversation", botId } satisfies EntryTarget;
    return yield* live(botId, audienceOf(turn.value));
  }) satisfies (botId: BotId, place: CallPlace) => Effect.Effect<EntryTarget | null>;
};
