// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, BrowserTabOpener, BrowserTabRef, DeviceId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { SessionRowId } from "../turns/model.ts";

// The stored half of the tab registry (`browser_tabs`, migration 0072): what
// a tab keeps across a restart, and the turns its bots were promised
// (`browser_turned_away`, migration 0121). Where it runs, what its page shows
// now and who acts on it live only in memory, with the hosts; of who holds it,
// a "Wait for me" is kept, as only the person ends it.

/** A tab as stored. */
export interface StoredTab {
  readonly ref: BrowserTabRef;
  readonly url: string;
  readonly title: string;
  readonly openedBy: BrowserTabOpener;
  /** The bots that used it, the most recent first. */
  readonly onIt: ReadonlyArray<BotId>;
  readonly createdAt: number;
  readonly usedAt: number;
  /** The device the person asked the bots to wait for them from; null when they did not. */
  readonly waitsFor: DeviceId | null;
}

/** A session a person's hold on `tab` turned away at `at`, which was promised a turn for it. */
export interface OwedTurn {
  readonly sessionId: SessionRowId;
  readonly botId: BotId;
  readonly tab: BrowserTabRef;
  readonly at: number;
}

const Row = Schema.Struct({
  ref: BrowserTabRef,
  url: Schema.String,
  title: Schema.String,
  opened_by_json: Schema.fromJsonString(BrowserTabOpener),
  on_it_json: Schema.fromJsonString(Schema.Array(BotId)),
  created_at: Schema.Finite,
  used_at: Schema.Finite,
  waits_for: Schema.NullOr(DeviceId),
});

const OwedRow = Schema.Struct({
  session_id: SessionRowId,
  bot_id: BotId,
  tab_ref: BrowserTabRef,
  at: Schema.Finite,
});

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const decodeOwed = Schema.decodeUnknownEffect(Schema.Array(OwedRow));
const encodeOpener = Schema.encodeSync(Schema.fromJsonString(BrowserTabOpener));
const encodeOnIt = Schema.encodeSync(Schema.fromJsonString(Schema.Array(BotId)));

export const makeRegistryStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const load = sql`SELECT * FROM browser_tabs ORDER BY created_at`.pipe(
    Effect.flatMap(decodeRows),
    Effect.map((rows) =>
      rows.map((row): StoredTab => ({
        ref: row.ref,
        url: row.url,
        title: row.title,
        openedBy: row.opened_by_json,
        onIt: row.on_it_json,
        createdAt: row.created_at,
        usedAt: row.used_at,
        waitsFor: row.waits_for,
      })),
    ),
    Effect.orDie,
  );

  const save = (tab: StoredTab) =>
    sql`
      INSERT INTO browser_tabs
        (ref, url, title, opened_by_json, on_it_json, created_at, used_at, waits_for)
      VALUES (${tab.ref}, ${tab.url}, ${tab.title}, ${encodeOpener(tab.openedBy)},
        ${encodeOnIt(tab.onIt)}, ${tab.createdAt}, ${tab.usedAt}, ${tab.waitsFor})
      ON CONFLICT (ref) DO UPDATE SET
        url = excluded.url, title = excluded.title, on_it_json = excluded.on_it_json,
        used_at = excluded.used_at, waits_for = excluded.waits_for
    `.pipe(Effect.asVoid, Effect.orDie);

  const remove = (ref: BrowserTabRef) =>
    sql`DELETE FROM browser_tabs WHERE ref = ${ref}`.pipe(Effect.asVoid, Effect.orDie);

  const owed = sql`
    SELECT o.session_id, s.bot_id, o.tab_ref, o.at
    FROM browser_turned_away o JOIN sessions s ON s.id = o.session_id
  `.pipe(
    Effect.flatMap(decodeOwed),
    Effect.map((rows) =>
      rows.map((row): OwedTurn => ({
        sessionId: row.session_id,
        botId: row.bot_id,
        tab: row.tab_ref,
        at: row.at,
      })),
    ),
    Effect.orDie,
  );

  /**
   * Owes a session a turn for a tab, and says whether it does: only a bot's main session
   * is given one. Any other, as a routine's run, ends with its own work.
   */
  const owe = ({ sessionId, tab, at }: Omit<OwedTurn, "botId">) =>
    sql`
      INSERT INTO browser_turned_away (session_id, tab_ref, at)
      SELECT id, ${tab}, ${at} FROM sessions WHERE id = ${sessionId} AND purpose = 'main'
      ON CONFLICT (session_id, tab_ref) DO UPDATE SET at = excluded.at
      RETURNING session_id
    `.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.orDie,
    );

  const repay = (sessionId: SessionRowId, tab: BrowserTabRef) =>
    sql`DELETE FROM browser_turned_away WHERE session_id = ${sessionId} AND tab_ref = ${tab}`.pipe(
      Effect.asVoid,
      Effect.orDie,
    );

  return { load, save, remove, owed, owe, repay } as const;
});
