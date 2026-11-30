// SPDX-License-Identifier: AGPL-3.0-or-later
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as SqliteMigrator from "@effect/sql-sqlite-node/SqliteMigrator";
import { BotId, Conflict } from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Layout } from "../../Layout.ts";
import { emptyDatabase } from "../../persistence/emptyDatabase.ts";
import { migrate } from "../../persistence/Migrations.ts";
import { NONCE_BYTES, openField, sealField } from "../../secrets/crypto.ts";
import { Secrets } from "../../secrets/Secrets.ts";
import { sealedOfText, textOfSealed } from "../../secrets/store.ts";
import Migration0001 from "./migrations/0001_initial.ts";

// The channels' tokens (`docs/architecture/server.md`, "Channel tokens"), in
// `<home>/channels/tokens.sqlite`, sealed under the secrets' subkey for them:
// a file of their own, so the secrets' database stays as a release without
// channels reads it, made with the first token saved, so a home that never
// sets a channel up has none. Secrets that cannot be read leave the tokens
// locked and the file untouched. A file that does not open, does not open under the
// key, or that a newer release migrated, leaves them `unreadable` until the
// channel is turned off, which starts the file again, empty.

/** The tokens' file, in the home's `channels` folder. */
const TOKENS_FILE = "tokens.sqlite";

const migrations = SqliteMigrator.fromRecord({ "1_initial": Migration0001 });

const KEY_CHECK_ID = "key-check";
const KEY_CHECK_FIELD = "key";
const KEY_CHECK_TEXT = "j3-bots channel tokens";
const TOKEN_FIELD = "token";

/** A channel J3 Bots talks to its bots through. */
export type Channel = "telegram";

/** Whose token it is: the channel's own account (Telegram's hub), or a bot's on it. */
export type TokenHolder =
  | { readonly _tag: "channel" }
  | { readonly _tag: "bot"; readonly botId: BotId };

const idOf = (channel: Channel, holder: TokenHolder) =>
  holder._tag === "channel" ? `${channel}:channel` : `${channel}:bot:${holder.botId}`;

const MetaRow = Schema.Struct({ check_nonce: Schema.String, check_sealed: Schema.String });
const TokenRow = Schema.Struct({ id: Schema.String, nonce: Schema.String, sealed: Schema.String });
const HolderRow = Schema.Struct({ bot_id: Schema.NullOr(BotId) });

/** What the service answers while the secrets cannot be read. */
const locked = () => new Conflict({ reason: "secrets-unavailable" });
/** What it answers while the file cannot be read under the key. */
const unreadable = () => new Conflict({ reason: "secrets-damaged" });

export class ChannelTokens extends Context.Service<
  ChannelTokens,
  {
    /** The token; none when none is saved. */
    readonly get: (
      channel: Channel,
      holder: TokenHolder,
    ) => Effect.Effect<Option.Option<Redacted.Redacted<string>>, Conflict>;
    /** Saves the token, replacing the one it had. */
    readonly put: (
      channel: Channel,
      holder: TokenHolder,
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<void, Conflict>;
    /** Forgets it. Forgetting one already gone succeeds. */
    readonly remove: (channel: Channel, holder: TokenHolder) => Effect.Effect<void, Conflict>;
    /**
     * Forgets every token of `channel`, as it is turned off. A file that
     * cannot be read starts again, empty: none of what it held could be read.
     */
    readonly removeChannel: (channel: Channel) => Effect.Effect<void, Conflict>;
    /** Forgets the bot's tokens on every channel, as the bot is deleted. */
    readonly forgetBot: (botId: BotId) => Effect.Effect<void, Conflict>;
    /** Whose tokens of `channel` are saved. */
    readonly holders: (channel: Channel) => Effect.Effect<ReadonlyArray<TokenHolder>, Conflict>;
  }
>()("@j3-bots/server/channels/tokens/ChannelTokens") {}

/** The file open under the key. */
interface TokenFile {
  readonly get: (id: string) => Effect.Effect<Option.Option<Redacted.Redacted<string>>, Conflict>;
  readonly put: (
    id: string,
    channel: Channel,
    botId: BotId | null,
    token: Redacted.Redacted<string>,
  ) => Effect.Effect<void>;
  readonly remove: (id: string) => Effect.Effect<void>;
  readonly removeChannel: (channel: Channel) => Effect.Effect<void>;
  readonly forgetBot: (botId: BotId) => Effect.Effect<void>;
  readonly holders: (channel: Channel) => Effect.Effect<ReadonlyArray<TokenHolder>>;
}

/**
 * Opens the database at `location` sealed under `key`: none when its key
 * check does not open under the key. A file without a key check is new, and
 * gets one.
 */
const connect = Effect.fn("ChannelTokens.connect")(function* (location: string, key: Uint8Array) {
  const sql = yield* SqliteClient.make({ filename: location }).pipe(
    Effect.provide(Reactivity.layer),
  );
  yield* sql`PRAGMA secure_delete = ON`;
  yield* sql`PRAGMA journal_mode = WAL`;
  yield* migrate(migrations).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const random = yield* SecureRandom.SecureRandom;

  const seal = (id: string, field: string, text: string) =>
    Effect.map(random.randomBytes(NONCE_BYTES), (nonce) =>
      textOfSealed(sealField(key, id, field, Buffer.from(text, "utf8"), Buffer.from(nonce))),
    );
  const open = (
    id: string,
    field: string,
    row: { readonly nonce: string; readonly sealed: string },
  ) =>
    Option.map(openField(key, id, field, sealedOfText(row)), (plain) => {
      const text = plain.toString("utf8");
      plain.fill(0);
      return text;
    });

  const meta = yield* SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: MetaRow,
    execute: () => sql`SELECT check_nonce, check_sealed FROM meta WHERE id = 1`,
  })(undefined);
  if (Option.isNone(meta)) {
    const check = yield* seal(KEY_CHECK_ID, KEY_CHECK_FIELD, KEY_CHECK_TEXT);
    yield* sql`
      INSERT INTO meta (id, check_nonce, check_sealed) VALUES (1, ${check.nonce}, ${check.sealed})
    `;
  } else {
    const check = open(KEY_CHECK_ID, KEY_CHECK_FIELD, {
      nonce: meta.value.check_nonce,
      sealed: meta.value.check_sealed,
    });
    if (Option.getOrNull(check) !== KEY_CHECK_TEXT) return Option.none<TokenFile>();
  }

  const get = Effect.fn("ChannelTokens.get")(
    function* (id: string) {
      const row = yield* SqlSchema.findOneOption({
        Request: Schema.Void,
        Result: TokenRow,
        execute: () => sql`SELECT id, nonce, sealed FROM tokens WHERE id = ${id}`,
      })(undefined);
      if (Option.isNone(row)) return Option.none<Redacted.Redacted<string>>();
      const token = open(id, TOKEN_FIELD, row.value);
      if (Option.isNone(token)) {
        yield* Effect.logError(
          "A channel's token does not open under its key: its file was changed",
        );
        return yield* unreadable();
      }
      return Option.some(Redacted.make(token.value));
    },
    Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
  );

  const put = Effect.fn("ChannelTokens.put")(function* (
    id: string,
    channel: Channel,
    botId: BotId | null,
    token: Redacted.Redacted<string>,
  ) {
    const sealed = yield* seal(id, TOKEN_FIELD, Redacted.value(token));
    const now = yield* Clock.currentTimeMillis;
    yield* sql`
      INSERT INTO tokens (id, channel, bot_id, nonce, sealed, updated_at)
      VALUES (${id}, ${channel}, ${botId}, ${sealed.nonce}, ${sealed.sealed}, ${now})
      ON CONFLICT (id) DO UPDATE SET
        nonce = excluded.nonce, sealed = excluded.sealed, updated_at = excluded.updated_at
    `;
  }, Effect.orDie);

  const holders = Effect.fn("ChannelTokens.holders")(function* (channel: Channel) {
    const rows = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: HolderRow,
      execute: () => sql`SELECT bot_id FROM tokens WHERE channel = ${channel}`,
    })(undefined);
    return rows.map(({ bot_id }): TokenHolder =>
      bot_id === null ? { _tag: "channel" } : { _tag: "bot", botId: bot_id },
    );
  }, Effect.orDie);

  return Option.some<TokenFile>({
    get,
    put,
    remove: (id) => sql`DELETE FROM tokens WHERE id = ${id}`.pipe(Effect.asVoid, Effect.orDie),
    removeChannel: (channel) =>
      sql`DELETE FROM tokens WHERE channel = ${channel}`.pipe(Effect.asVoid, Effect.orDie),
    forgetBot: (botId) =>
      sql`DELETE FROM tokens WHERE bot_id = ${botId}`.pipe(Effect.asVoid, Effect.orDie),
    holders,
  });
});

/** Where the tokens are and the key they are sealed under: none while the secrets cannot be read. */
interface Opening {
  readonly location: string;
  readonly key: Uint8Array;
}

/** Where the tokens stand: their file open, no file yet, or neither readable. */
type State =
  | { readonly _tag: "open"; readonly file: TokenFile }
  | { readonly _tag: "none-saved"; readonly at: Opening }
  | { readonly _tag: "locked" }
  | { readonly _tag: "unreadable" };

/**
 * The tokens `opening` names, for as long as the scope lives: locked
 * without one.
 */
export const makeChannelTokens = Effect.fn("ChannelTokens.make")(function* (
  opening: Opening | null,
) {
  const fs = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const outer = yield* Effect.scope;
  /** The scope the database is open in: closed, and made again, when it starts again. */
  let connection = yield* Scope.fork(outer, "sequential");
  const connectIn = ({ location, key }: Opening) =>
    connect(location, key).pipe(
      Scope.provide(connection),
      Effect.provideService(SecureRandom.SecureRandom, random),
    );

  const unreadableState: State = { _tag: "unreadable" };
  const firstOpen = (at: Opening): Effect.Effect<State> =>
    connectIn(at).pipe(
      Effect.flatMap(
        Option.match({
          onSome: (file): Effect.Effect<State> => Effect.succeed({ _tag: "open", file }),
          onNone: () =>
            Effect.logError(
              "The channels' tokens do not open under the secrets' key: Telegram waits until it is turned off",
            ).pipe(Effect.as(unreadableState)),
        }),
      ),
      Effect.catch((error) =>
        Effect.logError(
          "The channels' tokens' file does not open: Telegram waits until it is turned off",
        ).pipe(Effect.annotateLogs({ detail: error.message }), Effect.as(unreadableState)),
      ),
    );

  let state: State =
    opening === null
      ? { _tag: "locked" }
      : (yield* fs.exists(opening.location).pipe(Effect.orDie))
        ? yield* firstOpen(opening)
        : { _tag: "none-saved", at: opening };

  /** The file, or null while no token was ever saved. */
  const reading = Effect.suspend((): Effect.Effect<TokenFile | null, Conflict> => {
    switch (state._tag) {
      case "open":
        return Effect.succeed(state.file);
      case "none-saved":
        return Effect.succeed(null);
      case "locked":
        return Effect.fail(locked());
      case "unreadable":
        return Effect.fail(unreadable());
    }
  });

  /** The file, made with the first token saved: one at a time, so two saves make one. */
  const making = yield* Semaphore.make(1);
  const writing = making.withPermits(1)(
    Effect.gen(function* () {
      if (state._tag === "none-saved") state = yield* firstOpen(state.at);
      if (state._tag === "open") return state.file;
      return yield* state._tag === "locked" ? locked() : unreadable();
    }),
  );

  /** Makes the file again, empty, under the key. */
  const startAgain = Effect.fn("ChannelTokens.startAgain")(function* (at: Opening) {
    yield* Scope.close(connection, Exit.void);
    yield* emptyDatabase(at.location).pipe(Effect.provideService(FileSystem.FileSystem, fs));
    connection = yield* Scope.fork(outer, "sequential");
    const fresh = yield* connectIn(at);
    if (Option.isNone(fresh))
      return yield* Effect.die(new Error("A new tokens' file did not open under its own key."));
    state = { _tag: "open", file: fresh.value };
    yield* Effect.logInfo("The channels' tokens' file started again, empty");
  }, Effect.orDie);

  const get = Effect.fn("ChannelTokens.get")(function* (channel: Channel, holder: TokenHolder) {
    const file = yield* reading;
    return file === null ? Option.none() : yield* file.get(idOf(channel, holder));
  });

  const put = Effect.fn("ChannelTokens.put")(function* (
    channel: Channel,
    holder: TokenHolder,
    token: Redacted.Redacted<string>,
  ) {
    const botId = holder._tag === "bot" ? holder.botId : null;
    yield* (yield* writing).put(idOf(channel, holder), channel, botId, token);
  });

  const remove = Effect.fn("ChannelTokens.remove")(function* (
    channel: Channel,
    holder: TokenHolder,
  ) {
    const file = yield* reading;
    if (file !== null) yield* file.remove(idOf(channel, holder));
  });

  const removeChannel = Effect.fn("ChannelTokens.removeChannel")(function* (channel: Channel) {
    if (state._tag === "unreadable" && opening !== null) return yield* startAgain(opening);
    const file = yield* reading;
    if (file !== null) yield* file.removeChannel(channel);
  });

  const forgetBot = Effect.fn("ChannelTokens.forgetBot")(function* (botId: BotId) {
    const file = yield* reading;
    if (file !== null) yield* file.forgetBot(botId);
  });

  const holders = Effect.fn("ChannelTokens.holders")(function* (channel: Channel) {
    const file = yield* reading;
    return file === null ? [] : yield* file.holders(channel);
  });

  return ChannelTokens.of({ get, put, remove, removeChannel, forgetBot, holders });
});

/**
 * The tokens of the home: `channels/tokens.sqlite`, sealed under the
 * secrets' subkey for them. Secrets that cannot be read leave them locked,
 * and the file untouched.
 */
export const layer = Layer.effect(
  ChannelTokens,
  Effect.gen(function* () {
    const layout = yield* Layout;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const secrets = yield* Secrets;
    const key = yield* Effect.option(secrets.subkey("channel-tokens"));
    if (Option.isNone(key)) {
      yield* Effect.logWarning(
        "The secrets cannot be read, so neither can the channels' tokens: Telegram waits",
      );
      return yield* makeChannelTokens(null);
    }
    const folder = yield* layout.writable(layout.channels).pipe(Effect.orDie);
    yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 }).pipe(Effect.orDie);
    yield* fs.chmod(folder, 0o700).pipe(Effect.orDie);
    return yield* makeChannelTokens({ location: path.join(folder, TOKENS_FILE), key: key.value });
  }),
).pipe(Layer.provide(SecureRandom.layerWebCrypto));
