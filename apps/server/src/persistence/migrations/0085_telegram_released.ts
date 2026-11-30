// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The Telegram bots J3 Bots let go of (`telegram_released`): one taken off
// Telegram, one whose bot was deleted, one another Telegram bot replaced, and
// every one when Telegram is turned off. Each stays here by its Telegram id.
//
// - A bot the hub made has its token revoked through the hub
//   (`replaceManagedBotToken`), so no token that works stays behind it:
//   `revoke_pending` until Telegram has revoked it, or has said there is
//   nothing to revoke. One whose token the person pasted can't be revoked by
//   J3 Bots, and is never pending.
// - The hub hears of a managed bot's new token as of a bot created: a bot
//   here is never taken for the one the person is creating.
//
// Triggers on `telegram_bots` keep it, so every way a row goes counts, the
// cascade from a deleted bot included (a bot given another Telegram bot has
// its row deleted and made again): a row deleted releases its Telegram bot,
// and a Telegram bot given to a bot again is no longer released.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE telegram_released (
      telegram_id INTEGER PRIMARY KEY,
      revoke_pending INTEGER NOT NULL CHECK (revoke_pending IN (0, 1))
    )
  `;
  yield* sql`
    CREATE TRIGGER telegram_bots_released AFTER DELETE ON telegram_bots BEGIN
      INSERT INTO telegram_released (telegram_id, revoke_pending)
      VALUES (OLD.telegram_id, OLD.managed)
      ON CONFLICT (telegram_id) DO UPDATE SET
        revoke_pending = MAX(revoke_pending, excluded.revoke_pending);
    END
  `;
  yield* sql`
    CREATE TRIGGER telegram_bots_taken AFTER INSERT ON telegram_bots BEGIN
      DELETE FROM telegram_released WHERE telegram_id = NEW.telegram_id;
    END
  `;
});
