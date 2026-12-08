// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  accessAllows,
  AddressFields,
  type AutofillEntry,
  BotId,
  CardFields,
  Conflict,
  DeviceId,
  type EntryId,
  type FillField,
  Invalid,
  type LoginAccount,
  type LoginCandidate,
  type LoginMatch,
  LoginOrigins,
  type LoginSaveOutcome,
  type FormKind,
  type FormOfferMatch,
  type FormSaveOutcome,
  type FormValues,
  NotFound,
  type Secret,
  type SecretAccess,
  type SecretChanges,
  type SecretDraft,
  SecretField,
  SecretId,
  SecretName,
  type SecretsState,
  type SecretsStatus,
  SecretUse,
  type SiteOrigin,
  type TotpPreview,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import type * as Scope from "effect/Scope";
import { BotStore } from "../bots/BotStore.ts";
import { removeLeftovers, replaceFileDurably } from "../files.ts";
import { ServerConfig } from "../config.ts";
import { HOME_ENTRIES } from "../home/entries.ts";
import { Layout } from "../Layout.ts";
import { json, Time, timeText } from "../persistence/columns.ts";
import { transactional } from "../persistence/transaction.ts";
import {
  deriveSubkey,
  KEY_BYTES,
  NONCE_BYTES,
  openField,
  type Sealed,
  sealField,
  type SubkeyPurpose,
} from "./crypto.ts";
import {
  type ConnectorId,
  ConnectorSecret,
  connectorRecordId,
  NamedSecret,
} from "./ConnectorSecret.ts";
import { accessCovers, referenceText, type SecretReference } from "./references.ts";
import {
  base64,
  bytesOf,
  holdsUnopenedOldVault,
  KEY_FILE,
  keyFileText,
  keyOfText,
  OldVaultUnopened,
  opensKeyCheck,
  openSecretsFile,
  SECRETS_FILE,
  type SecretsFile,
  sealKeyCheck,
} from "./store.ts";
import { formCovers, formLabel, formNameBase } from "./forms.ts";
import { parseTotpSetup, TotpConfig, totpAt } from "./totp.ts";

/**
 * How seldom a secret's last use is written again for the same bot and the
 * same place: a connector may send it with every request.
 */
const USE_WRITTEN_EVERY = Duration.minutes(1);

const SealedRow = Schema.Struct({ nonce: Schema.String, sealed: Schema.String });

const SecretRow = Schema.Struct({
  id: SecretId,
  kind: Schema.Literals(["login", "value", "address", "card"]),
  name: Schema.NullOr(Schema.String),
  every_bot: Schema.BooleanFromBit,
  for_you: Schema.BooleanFromBit,
  used_at: Schema.NullOr(Time),
  used_by: Schema.NullOr(BotId),
  used_for: Schema.NullOr(Schema.String),
  created_at: Time,
  updated_at: Time,
});
type SecretRow = typeof SecretRow.Type;

const FieldRow = Schema.Struct({
  record_id: Schema.String,
  field: Schema.String,
  nonce: Schema.String,
  sealed: Schema.String,
});
type FieldRow = typeof FieldRow.Type;

const BotRow = Schema.Struct({ record_id: Schema.String, bot_id: BotId });

/** A login's last leak check (decision 0176), for the password sealed under `password_nonce`. */
const CheckupRow = Schema.Struct({
  record_id: Schema.String,
  password_nonce: Schema.String,
  leaked: Schema.BooleanFromBit,
  checked_at: Time,
});

const RevealRow = Schema.Struct({
  record_id: Schema.String,
  field: SecretField,
  device_id: DeviceId,
  at: Time,
});

/**
 * The fields a secret seals: a login's four, a single value's one, an
 * address's one (`postalAddress`, apart from a connector's `address`, which
 * is its server's URL), or a card's one (`card`).
 */
type SealedField =
  | "origins"
  | "username"
  | "password"
  | "totp"
  | "value"
  | "postalAddress"
  | "card";

/** The field an address's or a card's values are sealed in, whole. */
const FORM_FIELD = { address: "postalAddress", card: "card" } as const satisfies Record<
  FormKind,
  SealedField
>;

const OriginsJson = json(LoginOrigins);
const TotpJson = json(TotpConfig);
const PostalJson = json(AddressFields);
const CardJson = json(CardFields);
const UseJson = json(SecretUse);
const ConnectorAddressJson = json(ConnectorSecret.fields.address);
const ConnectorOAuthJson = json(ConnectorSecret.fields.oauth);
const NamedSecretsJson = json(Schema.Array(NamedSecret));
const CommandJson = json(ConnectorSecret.fields.command);
const ServiceJson = json(ConnectorSecret.fields.service);

const decodeName = Schema.decodeUnknownOption(SecretName);

/** What `sealedValues` seals of a new secret: every value its kind has. */
const valuesOf = (draft: SecretDraft) => {
  switch (draft._tag) {
    case "login":
      return {
        origins: draft.origins,
        username: draft.username,
        password: draft.password,
        totp: draft.totp,
      };
    case "value":
      return { value: draft.value };
    case "address":
    case "card":
      return { form: draft };
  }
};

/**
 * The fields a connector's record seals, one value each. A record saved
 * before `formValues` or `service` was kept has none, which reads as no
 * value.
 */
const CONNECTOR_FIELDS = [
  "address",
  "oauth",
  "headers",
  "command",
  "env",
  "formSecrets",
  "formValues",
  "service",
] as const;

/** What a connector's field kept before it was sealed reads as. */
const UNSEALED: Partial<Record<(typeof CONNECTOR_FIELDS)[number], string>> = {
  formValues: "[]",
  service: "null",
};

const utf8 = (text: string) => Buffer.from(text, "utf8");

/**
 * A value the caller gave that does not encode for the file. Its types rule
 * that out; should it happen, the defect says so without the value, which the
 * encoder's own error could carry.
 */
const unencodable = (what: string) =>
  Effect.die(new Error(`The secrets could not encode ${what}.`));

/** What every request but the status answers in a state but `ready`. */
const notReady = () => new Conflict({ reason: "secrets-unavailable" });

/**
 * Why a reference could not be given its value. It names the secret, never a
 * value: a connector reports it as its call's failure.
 *
 * - `missing`: no secret has that name;
 * - `not-allowed`: a bot that would use it may not;
 * - `no-value`: the reference names a value it does not have, such as a
 *   single value's user name;
 * - `unavailable`: the secrets cannot be read now (`SecretsState`), or the
 *   value does not open.
 */
export class SecretUnavailable extends Schema.TaggedError<SecretUnavailable>()(
  "SecretUnavailable",
  {
    secret: SecretName,
    reason: Schema.Literals(["missing", "not-allowed", "no-value", "unavailable"]),
  },
) {
  override get message(): string {
    return `The secret "${this.secret}" cannot be used: ${this.reason}.`;
  }
}

/**
 * A login as Password Checkup reads it (decision 0176): its sites, its
 * password, opened, and whether that password was found in a data breach when
 * it was last checked, null when it never was or has changed since.
 */
export interface CheckupLogin {
  readonly id: SecretId;
  readonly origins: LoginOrigins;
  /** When the login last changed: a weak verdict for it holds until then. */
  readonly updatedAt: DateTime.Utc;
  readonly password: Redacted.Redacted<string>;
  readonly leak: { readonly leaked: boolean; readonly checkedAt: DateTime.Utc } | null;
}

/** Whether a login's password was found in a data breach, as checked at `at`. */
export interface LeakResult {
  readonly id: SecretId;
  /** The password checked: the result is kept only while it is still the login's. */
  readonly password: Redacted.Redacted<string>;
  readonly leaked: boolean;
  readonly at: DateTime.Utc;
}

/** The secrets' state, and how many times what a reference resolves to may have changed since the server started. */
export interface ReferenceStatus {
  readonly state: SecretsState;
  readonly revision: number;
}

/**
 * The operator's secrets (`docs/architecture/server.md`, "Secrets"): logins
 * and single values, sealed under a data key the server keeps in a key file
 * of its own, and a connector's secrets beside them. Nothing unlocks them:
 * they work from the server's start. Every value comes and goes as a
 * redacted type, and nothing here logs one or puts one in an error.
 */
export class Secrets extends Context.Service<
  Secrets,
  {
    /** The status now, then each change. */
    readonly status: Stream.Stream<SecretsStatus>;
    /**
     * The state now, then each change of it or of what a reference to a
     * secret can resolve to (`referenceValues`): a secret added, changed or
     * deleted, or given to other bots. A reveal, a fill or a use is none.
     */
    readonly referenceStatus: Stream.Stream<ReferenceStatus>;
    readonly list: Effect.Effect<ReadonlyArray<Secret>, Conflict>;
    /** The secrets `botId` may use. */
    readonly usableBy: (botId: BotId) => Effect.Effect<ReadonlyArray<Secret>, Conflict>;
    /** The secret named `name`, whichever bots may use it. */
    readonly named: (name: SecretName) => Effect.Effect<Option.Option<Secret>, Conflict>;
    /** One value, recording when it was shown and on which device. */
    readonly reveal: (input: {
      readonly id: SecretId;
      readonly field: SecretField;
      readonly deviceId: DeviceId;
    }) => Effect.Effect<Redacted.Redacted<string>, Conflict | NotFound>;
    /**
     * How each of `logins` stands against the saved logins, in their order,
     * compared here: no value leaves the server, and none counts as shown.
     */
    readonly matchLogins: (
      logins: ReadonlyArray<LoginCandidate>,
    ) => Effect.Effect<ReadonlyArray<LoginMatch>, Conflict>;
    /**
     * Adds a secret as `id`. When `id` is added already, nothing changes and
     * `created` is false; so too when a secret of that name was added from
     * the same ask (`askedIn`, the card's entry), under another id, as a
     * device that lost the first answer sends it again. With `askedIn`, an
     * `id` added already from elsewhere is `Invalid("answer")`.
     */
    readonly add: (input: {
      readonly id: SecretId;
      readonly name: SecretName;
      readonly draft: SecretDraft;
      readonly access: SecretAccess;
      /** A login, an address or a card for the person too (decisions 0114, 0144 and 0146); `Invalid("secret-kind")` on a single value. */
      readonly forYou?: boolean | undefined;
      readonly askedIn?: EntryId | undefined;
    }) => Effect.Effect<
      { readonly secret: Secret; readonly created: boolean },
      Conflict | Invalid | NotFound
    >;
    /** How many secrets were added from each of the asks of `entries` that any was. */
    readonly askedIn: (
      entries: ReadonlyArray<EntryId>,
    ) => Effect.Effect<ReadonlyMap<string, number>, Conflict>;
    readonly update: (input: {
      readonly id: SecretId;
      readonly changes: SecretChanges;
    }) => Effect.Effect<Secret, Conflict | Invalid | NotFound>;
    readonly remove: (id: SecretId) => Effect.Effect<void, Conflict>;
    readonly setAccess: (
      id: SecretId,
      access: SecretAccess,
    ) => Effect.Effect<Secret, Conflict | NotFound>;
    /**
     * Whether the person's own browser fills the login for them (decision
     * 0114). `Invalid("secret-kind")` for a single value.
     */
    readonly setForYou: (
      id: SecretId,
      forYou: boolean,
    ) => Effect.Effect<Secret, Conflict | Invalid | NotFound>;
    readonly totpPreview: (id: SecretId) => Effect.Effect<TotpPreview, Conflict | NotFound>;
    /**
     * Every login, its password opened, with its last leak check (decision
     * 0176). Records nothing.
     */
    readonly checkupLogins: Effect.Effect<ReadonlyArray<CheckupLogin>, Conflict>;
    /**
     * Keeps each result whose password is still its login's; one for a login
     * gone or changed since is passed over. Only the result is kept, never
     * the password or a hash of it.
     */
    readonly recordLeaks: (results: ReadonlyArray<LeakResult>) => Effect.Effect<void, Conflict>;
    /** Each login whose password is saved or changed from now on, once it is. */
    readonly passwordsSaved: Stream.Stream<SecretId>;
    /**
     * Keeps a login the person sent in their own browser, for them (decision
     * 0114): as `id`, under `origin` alone, usable by no bot, named after the
     * origin's host. A login for `origin` with the same user name gets
     * `password` instead (`updated`), or nothing when it has it already
     * (`unchanged`); either is for the person from then on. When `id` is
     * saved already, nothing changes.
     */
    readonly keepForPerson: (input: {
      readonly id: SecretId;
      readonly origin: SiteOrigin;
      readonly username: Redacted.Redacted<string>;
      readonly password: Redacted.Redacted<string>;
    }) => Effect.Effect<
      { readonly outcome: LoginSaveOutcome; readonly secret: Secret },
      Conflict | Invalid | NotFound
    >;
    /**
     * A login for the person (decision 0114), to fill into their own
     * browser: the login, its user name (null when it has none) and its
     * password, read together. Fails with `NotFound("secret")` for one that
     * is not for the person. Records nothing.
     */
    readonly forPerson: (id: SecretId) => Effect.Effect<
      {
        readonly secret: Secret;
        readonly username: Redacted.Redacted<string> | null;
        readonly password: Redacted.Redacted<string>;
      },
      Conflict | NotFound
    >;
    /**
     * The logins for the person (decision 0114) whose origins include
     * `origin`, in their names' order, each with its user name: empty for
     * one with none. Opens no password and records nothing.
     */
    readonly personAccounts: (
      origin: SiteOrigin,
    ) => Effect.Effect<ReadonlyArray<LoginAccount>, Conflict>;
    /**
     * An address's or a card's values, for the operator to see, recording
     * when they were shown and on which device, as `reveal` does (field
     * `address` or `card`). Fails with `NotFound("secret")` for a secret that
     * is not of `kind`.
     */
    readonly revealForm: (input: {
      readonly id: SecretId;
      readonly kind: FormKind;
      readonly deviceId: DeviceId;
    }) => Effect.Effect<FormValues, Conflict | NotFound>;
    /**
     * Whether a saved address or card holds everything `values` gives
     * (decisions 0144 and 0146), compared here: no value leaves the server.
     */
    readonly matchForm: (values: FormValues) => Effect.Effect<FormOfferMatch, Conflict>;
    /**
     * Keeps an address or a card the person sent in their own browser, for
     * them (decisions 0144 and 0146): as `id`, usable by no bot, named after
     * an address's street or a card's network. One saved already that holds
     * it is for the person from then on instead (`unchanged`). When `id` is
     * saved already, nothing changes.
     */
    readonly keepFormForPerson: (input: {
      readonly id: SecretId;
      readonly values: FormValues;
    }) => Effect.Effect<
      { readonly outcome: FormSaveOutcome; readonly secret: Secret },
      Conflict | NotFound
    >;
    /**
     * The addresses or cards for the person (decisions 0144 and 0146), in
     * their names' order, each with the line it is named by in their
     * browser. Opens nothing else and records nothing.
     */
    readonly personForms: (kind: FormKind) => Effect.Effect<ReadonlyArray<AutofillEntry>, Conflict>;
    /**
     * An address's or a card's values, to fill a form with, and the secret
     * as it was when they were opened, read together. Whoever may use it is
     * the caller's to check, from that secret. Fails with
     * `NotFound("secret")` for a secret that is neither. Records nothing.
     */
    readonly formValues: (
      id: SecretId,
    ) => Effect.Effect<
      { readonly secret: Secret; readonly values: FormValues },
      Conflict | NotFound
    >;
    /**
     * A login's value for the server to type into `botId`'s browser tab on
     * a page of `origin` (`Fill.ts`): its user name, its password, or its
     * one-time code now, with the login as it was when the value was opened,
     * read together so no change to the login falls between them. Fails
     * with `NotFound("secret")` for a login without that value, an empty
     * user name included. Records nothing: the fill may still type nothing.
     */
    readonly fillValue: (input: {
      readonly id: SecretId;
      readonly field: FillField;
    }) => Effect.Effect<
      { readonly value: Redacted.Redacted<string>; readonly secret: Secret },
      Conflict | NotFound
    >;
    /**
     * Records that `botId` used the login at `use`, once the browser took
     * what was typed: a use, not a reveal, since no device saw it.
     */
    readonly filled: (input: {
      readonly id: SecretId;
      readonly botId: BotId;
      readonly use: SecretUse;
    }) => Effect.Effect<void, Conflict>;
    /**
     * The value of each of `references`, keyed by its text (`referenceText`),
     * for a connector that `users` use: each must name a secret every one of
     * them may use, with the value it names. Records no use: the server
     * resolves a connector's settings once for all its bots, and records a
     * bot's use when its call goes out (`noteUse`). Never logs a value.
     */
    readonly referenceValues: (input: {
      readonly references: ReadonlyArray<SecretReference>;
      readonly users: SecretAccess;
    }) => Effect.Effect<ReadonlyMap<string, Redacted.Redacted<string>>, SecretUnavailable>;
    /**
     * Records that `botId` used the secrets named `names` at `use`. A name no
     * secret has is passed over.
     */
    readonly noteUse: (input: {
      readonly names: ReadonlyArray<SecretName>;
      readonly botId: BotId;
      readonly use: SecretUse;
    }) => Effect.Effect<void, Conflict>;
    /**
     * What connectors need to reach their servers: OAuth clients and tokens,
     * headers and environment values. Not a secret of the operator's list,
     * and none of these changes `revision`. Each fails with the state's
     * conflict while the secrets cannot be read, which a connector reports as
     * its own state.
     */
    readonly connectorSecrets: {
      /** The connector's secret; none when it has no secret saved. */
      readonly get: (id: ConnectorId) => Effect.Effect<Option.Option<ConnectorSecret>, Conflict>;
      /** Saves the connector's secret whole, replacing the one it had. */
      readonly put: (secret: ConnectorSecret) => Effect.Effect<void, Conflict>;
      /** Deletes it. Deleting one already gone succeeds. */
      readonly remove: (id: ConnectorId) => Effect.Effect<void, Conflict>;
    };
    /**
     * A key of `purpose`'s own, derived from the data key
     * (`crypto.ts`, `deriveSubkey`), for state the server seals outside the
     * secrets. It is zeroed when the scope closes. Fails with the state's
     * conflict while the secrets cannot be read.
     */
    readonly subkey: (purpose: SubkeyPurpose) => Effect.Effect<Buffer, Conflict, Scope.Scope>;
  }
>()("@j3-bots/server/secrets/Secrets") {}

export const layer = Layer.effect(
  Secrets,
  Effect.gen(function* () {
    const { home } = yield* ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const layout = yield* Layout;
    const bots = yield* BotStore;
    const random = yield* SecureRandom.SecureRandom;

    const folder = yield* layout.writable(path.join(home, HOME_ENTRIES.secrets)).pipe(Effect.orDie);
    yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 }).pipe(Effect.orDie);
    yield* fs.chmod(folder, 0o700).pipe(Effect.orDie);
    // A key file's write the server was stopped in can leave the key in a
    // temporary file beside it.
    yield* removeLeftovers(folder).pipe(Effect.orDie);
    const keyFile = path.join(folder, KEY_FILE);
    const file: SecretsFile = yield* openSecretsFile(path.join(folder, SECRETS_FILE)).pipe(
      Effect.provide(Reactivity.layer),
      Effect.orDie,
    );

    const randomBuffer = (size: number) =>
      Effect.map(random.randomBytes(size), (bytes) => {
        const copy = Buffer.alloc(size);
        copy.set(bytes);
        bytes.fill(0);
        return copy;
      });

    /** The key file's key, or none when there is no key file or it holds none. */
    const readKeyFile = Effect.gen(function* () {
      if (!(yield* fs.exists(keyFile))) return Option.none<Buffer>();
      return keyOfText(yield* fs.readFileString(keyFile));
    }).pipe(Effect.orDie);

    /**
     * Writes `key` to the key file, private to the server's user, replacing
     * any, and flushes it to the disk: what is written after it (the key
     * check) never outlives it in a power cut.
     */
    const writeKeyFile = (key: Uint8Array) =>
      replaceFileDurably(keyFile, keyFileText(key), 0o600).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.orDie,
      );

    const keyCheckOf = (sql: SqlClient.SqlClient) =>
      SqlSchema.findOneOption({
        Request: Schema.Void,
        Result: SealedRow,
        execute: () => sql`SELECT nonce, sealed FROM key_check WHERE id = 1`,
      })(undefined).pipe(Effect.orDie);

    const hasRecords = (sql: SqlClient.SqlClient) =>
      Effect.map(sql`SELECT 1 FROM records LIMIT 1`.pipe(Effect.orDie), (rows) => rows.length > 0);

    /** The key check for `key`, sealed. */
    const keyCheckRow = (key: Uint8Array) =>
      Effect.map(randomBuffer(NONCE_BYTES), (nonce) => sealKeyCheck(key, nonce));

    const writeKeyCheck = Effect.fn("Secrets.writeKeyCheck")(function* (
      sql: SqlClient.SqlClient,
      key: Uint8Array,
    ) {
      const row = yield* keyCheckRow(key);
      yield* sql`
        INSERT INTO key_check (id, nonce, sealed, created_at)
        VALUES (1, ${row.nonce}, ${row.sealed}, ${timeText(yield* DateTime.now)})
        ON CONFLICT (id) DO UPDATE SET nonce = excluded.nonce, sealed = excluded.sealed
      `.pipe(Effect.orDie);
    });

    /**
     * The state at start, and the data key in `ready`:
     *
     * - a vault from before secrets that holds something stops the start
     *   (`OldVaultUnopened`); one that holds nothing goes, and a key file is
     *   made;
     * - with a key check, the key file must hold the key it was sealed under,
     *   or the secrets are `unreadable`;
     * - with neither, nothing was ever sealed: the key file's key is used, or
     *   one is made, and the check is written.
     */
    const start = Effect.fn("Secrets.start")(function* (sql: SqlClient.SqlClient) {
      if (yield* holdsUnopenedOldVault(sql).pipe(Effect.orDie)) {
        return yield* new OldVaultUnopened();
      }
      const keyring = yield* sql`SELECT 1 FROM keyring LIMIT 1`.pipe(Effect.orDie);
      if (keyring.length > 0) {
        yield* sql`DELETE FROM keyring`.pipe(Effect.orDie);
        yield* Effect.logInfo("An empty vault from before secrets was replaced by a key file");
      }
      const anything = yield* hasRecords(sql);
      const check = yield* keyCheckOf(sql);
      const stored = yield* readKeyFile;
      if (Option.isSome(check)) {
        if (Option.isSome(stored) && opensKeyCheck(stored.value, check.value)) {
          return { state: "ready", key: stored.value } as const;
        }
        if (Option.isSome(stored)) stored.value.fill(0);
        yield* Effect.logError(
          "The secrets' key file is missing or holds another key: the secrets cannot be read",
        );
        return { state: "unreadable", key: null } as const;
      }
      if (anything) {
        if (Option.isSome(stored)) stored.value.fill(0);
        yield* Effect.logError(
          "The secrets hold values but no key check: the secrets cannot be read",
        );
        return { state: "unreadable", key: null } as const;
      }
      const key = Option.isSome(stored) ? stored.value : yield* randomBuffer(KEY_BYTES);
      if (Option.isNone(stored)) yield* writeKeyFile(key);
      yield* writeKeyCheck(sql, key);
      return { state: "ready", key } as const;
    });

    const started =
      file._tag === "newer" ? ({ state: "newer", key: null } as const) : yield* start(file.sql);

    /** The data key in `ready`; zeroed when the server stops. */
    let dataKey: Buffer | null = started.key;
    let revision = 0;
    /** Moves with `revision` on each change that can change what a reference resolves to. */
    let referenceRevision = 0;
    const state = yield* SubscriptionRef.make<SecretsStatus & { readonly references: number }>({
      state: started.state,
      revision,
      references: referenceRevision,
    });

    /** Logins whose password was just written, for Password Checkup to check. */
    const savedPasswords = yield* PubSub.unbounded<SecretId>();

    const publish = (next: SecretsState) =>
      SubscriptionRef.set(state, { state: next, revision, references: referenceRevision });

    /** One request at a time: none reads the key while another replaces it. */
    const exclusive = Semaphore.makeUnsafe(1);
    const serial = <A, E, R>(effect: Effect.Effect<A, E, R>) => exclusive.withPermit(effect);

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (dataKey !== null) dataKey.fill(0);
        dataKey = null;
      }),
    );

    /** The open database and the data key, or the conflict the state is. */
    const ready = Effect.gen(function* () {
      if (file._tag === "open" && dataKey !== null) return { sql: file.sql, key: dataKey };
      return yield* notReady();
    });

    /**
     * A value that does not open under the key or read back as what it
     * should be. The log names the record and field, never the value, and
     * the caller gets a refusal it can show.
     */
    const damaged = (recordId: string, field: string) =>
      Effect.logError("A secret's value does not open or read back: its file was changed").pipe(
        Effect.annotateLogs({ recordId, field }),
        Effect.andThen(Effect.fail(new Conflict({ reason: "secrets-damaged" }))),
      );

    /** `decoded`, a value read back from the file, or `damaged` without the decoder's error. */
    const readBack = <A, R>(
      recordId: string,
      field: string,
      decoded: Effect.Effect<A, Schema.SchemaError, R>,
    ) => decoded.pipe(Effect.catchTag("SchemaError", () => damaged(recordId, field)));

    const sealedRow = <Field extends string>(
      key: Uint8Array,
      id: string,
      field: Field,
      plain: Uint8Array,
    ) =>
      Effect.map(randomBuffer(NONCE_BYTES), (nonce) => {
        const value = sealField(key, id, field, plain, nonce);
        plain.fill(0);
        return { field, nonce: base64(value.nonce), sealed: base64(value.sealed) };
      });

    const openRow = (key: Uint8Array, row: FieldRow): Effect.Effect<Buffer, Conflict> => {
      const value: Sealed = { nonce: bytesOf(row.nonce), sealed: bytesOf(row.sealed) };
      return Option.match(openField(key, row.record_id, row.field, value), {
        onNone: () => damaged(row.record_id, row.field),
        onSome: Effect.succeed,
      });
    };

    const fieldsOf = (
      sql: SqlClient.SqlClient,
      ids: ReadonlyArray<string>,
      fields: ReadonlyArray<string>,
    ) =>
      ids.length === 0
        ? Effect.succeed<ReadonlyArray<FieldRow>>([])
        : SqlSchema.findAll({
            Request: Schema.Void,
            Result: FieldRow,
            execute: () => sql`
              SELECT record_id, field, nonce, sealed FROM record_fields
              WHERE ${sql.in("record_id", ids)} AND ${sql.in("field", fields)}
            `,
          })(undefined).pipe(Effect.orDie);

    const text = (bytes: Buffer) => {
      const value = bytes.toString("utf8");
      bytes.fill(0);
      return value;
    };

    const writeRows = (
      sql: SqlClient.SqlClient,
      id: string,
      rows: ReadonlyArray<{ field: string; nonce: string; sealed: string }>,
    ) =>
      Effect.forEach(
        rows,
        (row) => sql`
          INSERT INTO record_fields (record_id, field, nonce, sealed)
          VALUES (${id}, ${row.field}, ${row.nonce}, ${row.sealed})
          ON CONFLICT (record_id, field) DO UPDATE SET nonce = excluded.nonce, sealed = excluded.sealed
        `,
        { discard: true },
      ).pipe(Effect.orDie);

    // ---- Secrets ------------------------------------------------------------------

    /** The ids of the bots that exist now. */
    const knownBots = Effect.map(
      bots.list,
      (rows): ReadonlySet<string> => new Set(rows.map(({ bot }) => bot.id)),
    );

    /**
     * `serial`, for a request that reads which bots may use a secret: the
     * bots are read before its turn, from the main database, so no request
     * waits on that database while it holds the secrets, and none that holds
     * the main database's transaction (a bot's tool) waits on one that does.
     */
    const serialKnowing = <A, E, R>(
      effect: (known: ReadonlySet<string>) => Effect.Effect<A, E, R>,
    ) => Effect.flatMap(knownBots, (known) => serial(effect(known)));

    const secretRows = (sql: SqlClient.SqlClient, only: Option.Option<string>) =>
      SqlSchema.findAll({
        Request: Schema.Void,
        Result: SecretRow,
        execute: () =>
          Option.match(only, {
            onNone: () => sql`
              SELECT id, kind, name, every_bot, for_you, used_at, used_by, used_for, created_at, updated_at
              FROM records WHERE kind IN ('login', 'value', 'address', 'card') ORDER BY name
            `,
            onSome: (id) => sql`
              SELECT id, kind, name, every_bot, for_you, used_at, used_by, used_for, created_at, updated_at
              FROM records WHERE kind IN ('login', 'value', 'address', 'card') AND id = ${id}
            `,
          }),
      })(undefined).pipe(Effect.orDie);

    /** Every secret, or the one of `only`, without its values. */
    const readSecrets = Effect.fn("Secrets.readSecrets")(function* (
      sql: SqlClient.SqlClient,
      key: Uint8Array,
      only: Option.Option<string>,
      known: ReadonlySet<string>,
    ) {
      const records = yield* secretRows(sql, only);
      const ids = records.map(({ id }) => id);
      const fields = yield* fieldsOf(sql, ids, ["origins", "totp"]);
      const allowed =
        ids.length === 0
          ? []
          : yield* SqlSchema.findAll({
              Request: Schema.Void,
              Result: BotRow,
              execute: () => sql`
                SELECT record_id, bot_id FROM record_bots WHERE ${sql.in("record_id", ids)}
                ORDER BY bot_id
              `,
            })(undefined).pipe(Effect.orDie);
      const reveals =
        ids.length === 0
          ? []
          : yield* SqlSchema.findAll({
              Request: Schema.Void,
              Result: RevealRow,
              execute: () => sql`
                SELECT r.record_id, r.field, r.device_id, r.at FROM reveals r
                WHERE ${sql.in("r.record_id", ids)}
                  AND r.seq = (SELECT MAX(seq) FROM reveals l WHERE l.record_id = r.record_id)
              `,
            })(undefined).pipe(Effect.orDie);
      const secrets: Array<Secret> = [];
      for (const record of records) {
        secrets.push(
          yield* secretOf(key, record, {
            fields: fields.filter((row) => row.record_id === record.id),
            botIds: allowed.flatMap((row) =>
              row.record_id === record.id && known.has(row.bot_id) ? [row.bot_id] : [],
            ),
            reveal: reveals.find((row) => row.record_id === record.id),
          }),
        );
      }
      return secrets;
    });

    const secretOf = Effect.fn("Secrets.secretOf")(function* (
      key: Uint8Array,
      record: SecretRow,
      parts: {
        readonly fields: ReadonlyArray<FieldRow>;
        readonly botIds: ReadonlyArray<BotId>;
        readonly reveal: typeof RevealRow.Type | undefined;
      },
    ) {
      const name = decodeName(record.name);
      if (Option.isNone(name)) return yield* damaged(record.id, "name");
      let kind: Secret["kind"];
      if (record.kind === "login") {
        const originsRow = parts.fields.find((row) => row.field === "origins");
        if (originsRow === undefined) return yield* damaged(record.id, "origins");
        const origins = yield* readBack(
          record.id,
          "origins",
          Schema.decodeEffect(OriginsJson)(text(yield* openRow(key, originsRow))),
        );
        kind = {
          _tag: "login",
          origins,
          hasTotp: parts.fields.some((row) => row.field === "totp"),
        };
      } else {
        kind = { _tag: record.kind };
      }
      const use =
        record.used_at === null || record.used_by === null || record.used_for === null
          ? Option.none()
          : Schema.decodeOption(UseJson)(record.used_for);
      const { reveal } = parts;
      return {
        id: record.id,
        name: name.value,
        kind,
        access: record.every_bot ? { _tag: "every-bot" } : { _tag: "bots", botIds: parts.botIds },
        forYou: record.kind !== "value" && record.for_you,
        createdAt: record.created_at,
        updatedAt: record.updated_at,
        lastUse:
          Option.isSome(use) && record.used_at !== null && record.used_by !== null
            ? { at: record.used_at, botId: record.used_by, use: use.value }
            : null,
        lastReveal:
          reveal === undefined
            ? null
            : { at: reveal.at, deviceId: reveal.device_id, field: reveal.field },
      } satisfies Secret;
    });

    const secretById = (
      sql: SqlClient.SqlClient,
      key: Uint8Array,
      id: SecretId,
      known: ReadonlySet<string>,
    ) =>
      Effect.flatMap(readSecrets(sql, key, Option.some(id), known), ([secret]) =>
        secret === undefined
          ? Effect.fail(new NotFound({ resource: "secret" }))
          : Effect.succeed(secret),
      );

    const list = serialKnowing((known) =>
      Effect.gen(function* () {
        const { sql, key } = yield* ready;
        return yield* readSecrets(sql, key, Option.none(), known);
      }),
    );

    const usableBy = (botId: BotId) =>
      Effect.map(list, (secrets) => secrets.filter((secret) => accessAllows(secret.access, botId)));

    const idNamed = (sql: SqlClient.SqlClient, name: string) =>
      SqlSchema.findOneOption({
        Request: Schema.Void,
        Result: Schema.Struct({ id: SecretId }),
        execute: () => sql`
          SELECT id FROM records WHERE kind IN ('login', 'value', 'address', 'card') AND name = ${name}
        `,
      })(undefined).pipe(Effect.orDie, Effect.map(Option.map(({ id }) => id)));

    const named = (name: SecretName) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const id = yield* idNamed(sql, name);
          if (Option.isNone(id)) return Option.none<Secret>();
          const [secret] = yield* readSecrets(sql, key, id, known);
          return Option.fromNullishOr(secret);
        }),
      );

    /** The bots of `access`, each once, refusing one that does not exist. */
    const checkedAccess = Effect.fn("Secrets.checkedAccess")(function* (
      access: SecretAccess,
      known: ReadonlySet<string>,
    ) {
      if (access._tag === "every-bot") return access;
      const unique = [...new Set(access.botIds)];
      if (!unique.every((id) => known.has(id))) {
        return yield* new NotFound({ resource: "bot" });
      }
      return { _tag: "bots", botIds: unique } satisfies SecretAccess;
    });

    const writeAccess = Effect.fn("Secrets.writeAccess")(function* (
      sql: SqlClient.SqlClient,
      id: string,
      access: SecretAccess,
    ) {
      yield* sql`DELETE FROM record_bots WHERE record_id = ${id}`;
      yield* sql`
          UPDATE records SET every_bot = ${access._tag === "every-bot" ? 1 : 0} WHERE id = ${id}
        `;
      if (access._tag === "every-bot") return;
      yield* Effect.forEach(
        access.botIds,
        (botId) => sql`INSERT INTO record_bots (record_id, bot_id) VALUES (${id}, ${botId})`,
        { discard: true },
      );
    }, Effect.orDie);

    /** An address's or a card's fields, sealed as the one field that holds them. */
    const sealedForm = Effect.fn("Secrets.sealedForm")(function* (
      key: Uint8Array,
      id: string,
      values: FormValues,
    ) {
      const encoded =
        values._tag === "address"
          ? Schema.encodeEffect(PostalJson)(Redacted.value(values.address))
          : Schema.encodeEffect(CardJson)(Redacted.value(values.card));
      const fields = yield* encoded.pipe(
        Effect.catchTag("SchemaError", () =>
          unencodable(values._tag === "address" ? "an address" : "a card"),
        ),
      );
      return yield* sealedRow(key, id, FORM_FIELD[values._tag], utf8(fields));
    });

    /** The sealed rows for the values given; `totp: null` gives none. */

    const sealedValues = Effect.fn("Secrets.sealedValues")(function* (
      key: Uint8Array,
      id: string,
      values: {
        readonly origins?: LoginOrigins | undefined;
        readonly username?: Redacted.Redacted<string> | undefined;
        readonly password?: Redacted.Redacted<string> | undefined;
        readonly totp?: Redacted.Redacted<string> | null | undefined;
        readonly value?: Redacted.Redacted<string> | undefined;
        readonly form?: FormValues | undefined;
      },
    ) {
      const rows: Array<{ field: SealedField; nonce: string; sealed: string }> = [];
      if (values.form !== undefined) rows.push(yield* sealedForm(key, id, values.form));
      if (values.origins !== undefined) {
        const origins = yield* Schema.encodeEffect(OriginsJson)(values.origins).pipe(
          Effect.catchTag("SchemaError", () => unencodable("a login's sites")),
        );
        rows.push(yield* sealedRow(key, id, "origins", utf8(origins)));
      }
      for (const field of ["username", "password", "value"] as const) {
        const given = values[field];
        if (given !== undefined) {
          rows.push(yield* sealedRow(key, id, field, utf8(Redacted.value(given))));
        }
      }
      if (values.totp !== undefined && values.totp !== null) {
        const config = parseTotpSetup(Redacted.value(values.totp));
        if (Option.isNone(config)) return yield* new Invalid({ reason: "totp" });
        const sealed = yield* Schema.encodeEffect(TotpJson)(config.value).pipe(
          Effect.catchTag("SchemaError", () => unencodable("a login's code generator")),
        );
        rows.push(yield* sealedRow(key, id, "totp", utf8(sealed)));
      }
      return rows;
    });

    /** Tells subscribers the secrets changed; `resolves` when what a reference resolves to may have. */
    const changedSo = Effect.fn("Secrets.changed")(function* (resolves: boolean) {
      revision += 1;
      if (resolves) referenceRevision += 1;
      yield* publish((yield* SubscriptionRef.get(state)).state);
    });
    /** A secret added, changed, deleted or given to other bots. */
    const changed = changedSo(true);
    /** A reveal or a use: what a reference resolves to is as it was. */
    const noted = changedSo(false);

    const add = (input: {
      readonly id: SecretId;
      readonly name: SecretName;
      readonly draft: SecretDraft;
      readonly access: SecretAccess;
      readonly forYou?: boolean | undefined;
      readonly askedIn?: EntryId | undefined;
    }) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const askedIn = input.askedIn ?? null;
          const forYou = input.forYou === true;
          if (forYou && input.draft._tag === "value") {
            return yield* new Invalid({ reason: "secret-kind" });
          }
          const [saved] = yield* readSecrets(sql, key, Option.some(input.id), known);
          if (saved !== undefined) {
            if (askedIn !== null) {
              const [same] = yield* sql`
                SELECT 1 FROM records WHERE id = ${input.id} AND asked_in = ${askedIn}
              `.pipe(Effect.orDie);
              // The id is another secret's, which this ask's answer can't be.
              if (same === undefined) return yield* new Invalid({ reason: "answer" });
            }
            return { secret: saved, created: false };
          }
          const taken = yield* idNamed(sql, input.name);
          if (Option.isSome(taken)) {
            const [same] =
              askedIn === null
                ? []
                : yield* sql`
                    SELECT 1 FROM records WHERE id = ${taken.value} AND asked_in = ${askedIn}
                  `.pipe(Effect.orDie);
            if (same === undefined) return yield* new Conflict({ reason: "secret-name-taken" });
            return { secret: yield* secretById(sql, key, taken.value, known), created: false };
          }
          const access = yield* checkedAccess(input.access, known);
          const { draft } = input;
          const rows = yield* sealedValues(key, input.id, valuesOf(draft));
          const now = timeText(yield* DateTime.now);
          yield* transactional(sql)(
            Effect.gen(function* () {
              yield* sql`
                INSERT INTO records (id, kind, name, for_you, asked_in, created_at, updated_at)
                VALUES (
                  ${input.id}, ${draft._tag}, ${input.name}, ${forYou ? 1 : 0}, ${askedIn}, ${now}, ${now}
                )
              `.pipe(Effect.orDie);
              yield* writeRows(sql, input.id, rows);
              yield* writeAccess(sql, input.id, access);
            }),
          );
          yield* Effect.logInfo("A secret was added").pipe(
            Effect.annotateLogs({ secretId: input.id, kind: draft._tag }),
          );
          yield* changed;
          if (draft._tag === "login") yield* PubSub.publish(savedPasswords, input.id);
          return { secret: yield* secretById(sql, key, input.id, known), created: true };
        }),
      );

    const askedIn = (ids: ReadonlyArray<EntryId>) =>
      serial(
        Effect.gen(function* () {
          const { sql } = yield* ready;
          if (ids.length === 0) return new Map<string, number>();
          const rows = yield* SqlSchema.findAll({
            Request: Schema.Void,
            Result: Schema.Struct({ asked_in: Schema.String, added: Schema.Number }),
            execute: () => sql`
              SELECT asked_in, COUNT(*) AS added FROM records
              WHERE ${sql.in("asked_in", ids)} GROUP BY asked_in
            `,
          })(undefined).pipe(Effect.orDie);
          return new Map<string, number>(rows.map((row) => [row.asked_in, row.added]));
        }),
      );

    const update = (input: { readonly id: SecretId; readonly changes: SecretChanges }) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const current = yield* secretById(sql, key, input.id, known);
          const { changes } = input;
          const login =
            changes.origins !== undefined ||
            changes.username !== undefined ||
            changes.password !== undefined ||
            changes.totp !== undefined;
          // The kinds whose fields the changes touch: each must be the secret's own.
          const touched: ReadonlyArray<Secret["kind"]["_tag"]> = [
            ...(login ? (["login"] as const) : []),
            ...(changes.value !== undefined ? (["value"] as const) : []),
            ...(changes.address !== undefined ? (["address"] as const) : []),
            ...(changes.card !== undefined ? (["card"] as const) : []),
          ];
          if (touched.some((kind) => kind !== current.kind._tag)) {
            return yield* new Invalid({ reason: "secret-kind" });
          }
          if (changes.name !== undefined && changes.name !== current.name) {
            if (Option.isSome(yield* idNamed(sql, changes.name))) {
              return yield* new Conflict({ reason: "secret-name-taken" });
            }
          }
          const form: FormValues | undefined =
            changes.address !== undefined
              ? { _tag: "address", address: changes.address }
              : changes.card !== undefined
                ? { _tag: "card", card: changes.card }
                : undefined;
          const rows = yield* sealedValues(key, input.id, { ...changes, form });
          yield* transactional(sql)(
            Effect.gen(function* () {
              yield* writeRows(sql, input.id, rows);
              if (changes.totp === null) {
                yield* sql`
                  DELETE FROM record_fields WHERE record_id = ${input.id} AND field = 'totp'
                `.pipe(Effect.orDie);
              }
              if (changes.name !== undefined) {
                yield* sql`UPDATE records SET name = ${changes.name} WHERE id = ${input.id}`.pipe(
                  Effect.orDie,
                );
              }
              yield* sql`
                UPDATE records SET updated_at = ${timeText(yield* DateTime.now)}
                WHERE id = ${input.id}
              `.pipe(Effect.orDie);
            }),
          );
          yield* Effect.logInfo("A secret was changed").pipe(
            Effect.annotateLogs({ secretId: input.id }),
          );
          yield* changed;
          if (changes.password !== undefined) yield* PubSub.publish(savedPasswords, input.id);
          return yield* secretById(sql, key, input.id, known);
        }),
      );

    const remove = (id: SecretId) =>
      serial(
        Effect.gen(function* () {
          const { sql } = yield* ready;
          const deleted = yield* sql`
            DELETE FROM records WHERE id = ${id} AND kind IN ('login', 'value', 'address', 'card') RETURNING id
          `.pipe(Effect.orDie);
          if (deleted.length === 0) return;
          yield* Effect.logInfo("A secret was deleted").pipe(Effect.annotateLogs({ secretId: id }));
          yield* changed;
        }),
      );

    const setAccess = (id: SecretId, access: SecretAccess) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          yield* secretById(sql, key, id, known);
          const checked = yield* checkedAccess(access, known);
          yield* transactional(sql)(
            Effect.gen(function* () {
              yield* writeAccess(sql, id, checked);
              yield* sql`
                UPDATE records SET updated_at = ${timeText(yield* DateTime.now)} WHERE id = ${id}
              `.pipe(Effect.orDie);
            }),
          );
          yield* Effect.logInfo("Which bots may use a secret changed").pipe(
            Effect.annotateLogs({ secretId: id, access: checked._tag }),
          );
          yield* changed;
          return yield* secretById(sql, key, id, known);
        }),
      );

    const setForYou = (id: SecretId, forYou: boolean) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const current = yield* secretById(sql, key, id, known);
          if (current.kind._tag === "value") return yield* new Invalid({ reason: "secret-kind" });
          if (current.forYou === forYou) return current;
          yield* sql`
            UPDATE records SET for_you = ${forYou ? 1 : 0}, updated_at = ${timeText(yield* DateTime.now)}
            WHERE id = ${id}
          `.pipe(Effect.orDie);
          yield* Effect.logInfo("Whether a secret is for the person changed").pipe(
            Effect.annotateLogs({ secretId: id, forYou }),
          );
          yield* changed;
          return yield* secretById(sql, key, id, known);
        }),
      );

    /** A login's user name or password, as text: empty for one it does not have. */
    const loginText = (
      sql: SqlClient.SqlClient,
      key: Uint8Array,
      id: SecretId,
      field: "username" | "password",
    ) =>
      openedField(sql, key, id, field).pipe(
        Effect.map(text),
        Effect.catchTag("NotFound", () => Effect.succeed("")),
      );

    /** A name that no secret has: `base`, then numbered. */
    const freeName = Effect.fn("Secrets.freeName")(function* (
      sql: SqlClient.SqlClient,
      base: string,
    ) {
      for (let n = 1; ; n += 1) {
        const name = decodeName(n === 1 ? base : `${base}-${n}`);
        if (Option.isNone(name)) return yield* unencodable("a secret's name");
        if (Option.isNone(yield* idNamed(sql, name.value))) return name.value;
      }
    });

    /** A name for a login of `origin` that no secret has: its host's, then numbered. */
    const freeLoginName = (sql: SqlClient.SqlClient, origin: SiteOrigin) => {
      const url = new URL(origin);
      const host = url.hostname.replace(/^www\./, "");
      const base =
        `${host}${url.port === "" ? "" : `-${url.port}`}`
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 56)
          .replace(/-+$/, "") || "login";
      return freeName(sql, base);
    };

    const keepForPerson = (input: {
      readonly id: SecretId;
      readonly origin: SiteOrigin;
      readonly username: Redacted.Redacted<string>;
      readonly password: Redacted.Redacted<string>;
    }) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const [saved] = yield* readSecrets(sql, key, Option.some(input.id), known);
          if (saved !== undefined) return { outcome: "unchanged" as const, secret: saved };
          const now = timeText(yield* DateTime.now);
          // As a browser's file is compared: a login with this user name is this one.
          const [match] = yield* compareLogins(sql, key, known, [
            { origin: input.origin, username: input.username, password: input.password },
          ]);
          if (match !== undefined && match._tag !== "new") {
            const secret = yield* secretById(sql, key, match.id, known);
            const same = match._tag === "same";
            if (same && secret.forYou) return { outcome: "unchanged" as const, secret };
            const rows = same
              ? []
              : yield* sealedValues(key, secret.id, { password: input.password });
            yield* transactional(sql)(
              Effect.gen(function* () {
                yield* writeRows(sql, secret.id, rows);
                yield* sql`
                  UPDATE records SET for_you = 1, updated_at = ${now} WHERE id = ${secret.id}
                `.pipe(Effect.orDie);
              }),
            );
            yield* Effect.logInfo("A login the person sent was kept for them").pipe(
              Effect.annotateLogs({ secretId: secret.id, password: same ? "same" : "changed" }),
            );
            yield* changed;
            if (!same) yield* PubSub.publish(savedPasswords, secret.id);
            return {
              outcome: same ? ("unchanged" as const) : ("updated" as const),
              secret: yield* secretById(sql, key, secret.id, known),
            };
          }
          const name = yield* freeLoginName(sql, input.origin);
          const rows = yield* sealedValues(key, input.id, {
            origins: [input.origin],
            username: input.username,
            password: input.password,
          });
          yield* transactional(sql)(
            Effect.gen(function* () {
              yield* sql`
                INSERT INTO records (id, kind, name, for_you, asked_in, created_at, updated_at)
                VALUES (${input.id}, 'login', ${name}, 1, NULL, ${now}, ${now})
              `.pipe(Effect.orDie);
              yield* writeRows(sql, input.id, rows);
            }),
          );
          yield* Effect.logInfo("A login the person sent was saved for them").pipe(
            Effect.annotateLogs({ secretId: input.id }),
          );
          yield* changed;
          yield* PubSub.publish(savedPasswords, input.id);
          return {
            outcome: "added" as const,
            secret: yield* secretById(sql, key, input.id, known),
          };
        }),
      );

    const forPerson = (id: SecretId) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const secret = yield* secretById(sql, key, id, known);
          if (!secret.forYou) return yield* new NotFound({ resource: "secret" });
          const username = yield* loginText(sql, key, id, "username");
          const password = yield* loginText(sql, key, id, "password");
          if (password === "") return yield* new NotFound({ resource: "secret" });
          return {
            secret,
            username: username === "" ? null : Redacted.make(username),
            password: Redacted.make(password),
          };
        }),
      );

    const personAccounts = (origin: SiteOrigin) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const logins = (yield* readSecrets(sql, key, Option.none(), known)).filter(
            (secret) =>
              secret.forYou && secret.kind._tag === "login" && secret.kind.origins.includes(origin),
          );
          const rows = yield* fieldsOf(
            sql,
            logins.map(({ id }) => id),
            ["username"],
          );
          const accounts: Array<LoginAccount> = [];
          for (const login of logins) {
            // A login with no user name keeps no row for it.
            const row = rows.find((each) => each.record_id === login.id);
            const username = row === undefined ? "" : text(yield* openRow(key, row));
            accounts.push({ id: login.id, username });
          }
          return accounts;
        }),
      );

    /** An address's or a card's values, from the field that seals them whole. */
    const formFrom = (id: string, kind: FormKind, bytes: Buffer) =>
      kind === "address"
        ? Effect.map(
            readBack(id, FORM_FIELD.address, Schema.decodeEffect(PostalJson)(text(bytes))),
            (address): FormValues => ({ _tag: "address", address: Redacted.make(address) }),
          )
        : Effect.map(
            readBack(id, FORM_FIELD.card, Schema.decodeEffect(CardJson)(text(bytes))),
            (card): FormValues => ({ _tag: "card", card: Redacted.make(card) }),
          );

    /** Every address or card saved, with its values opened, kept nowhere. */
    const savedForms = Effect.fn("Secrets.savedForms")(function* (
      sql: SqlClient.SqlClient,
      key: Uint8Array,
      known: ReadonlySet<string>,
      kind: FormKind,
    ) {
      const forms = (yield* readSecrets(sql, key, Option.none(), known)).filter(
        (secret) => secret.kind._tag === kind,
      );
      const rows = yield* fieldsOf(
        sql,
        forms.map(({ id }) => id),
        [FORM_FIELD[kind]],
      );
      const opened: Array<{ readonly secret: Secret; readonly values: FormValues }> = [];
      for (const secret of forms) {
        const row = rows.find((each) => each.record_id === secret.id);
        if (row === undefined) return yield* damaged(secret.id, FORM_FIELD[kind]);
        opened.push({ secret, values: yield* formFrom(secret.id, kind, yield* openRow(key, row)) });
      }
      return opened;
    });

    const revealForm = (input: {
      readonly id: SecretId;
      readonly kind: FormKind;
      readonly deviceId: DeviceId;
    }) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const secret = yield* secretById(sql, key, input.id, known);
          if (secret.kind._tag !== input.kind) return yield* new NotFound({ resource: "secret" });
          const values = yield* formFrom(
            input.id,
            input.kind,
            yield* openedField(sql, key, input.id, FORM_FIELD[input.kind]),
          );
          yield* sql`
            INSERT INTO reveals (record_id, field, device_id, at)
            VALUES (${input.id}, ${input.kind}, ${input.deviceId}, ${timeText(yield* DateTime.now)})
          `.pipe(Effect.orDie);
          yield* Effect.logInfo("A secret's value was shown").pipe(
            Effect.annotateLogs({
              secretId: input.id,
              field: input.kind,
              deviceId: input.deviceId,
            }),
          );
          yield* noted;
          return values;
        }),
      );

    /** The saved address or card that holds everything `sent` gives, if one does. */
    const formHolding = (
      sql: SqlClient.SqlClient,
      key: Uint8Array,
      known: ReadonlySet<string>,
      sent: FormValues,
    ) =>
      Effect.map(savedForms(sql, key, known, sent._tag), (saved) =>
        Option.fromUndefinedOr(saved.find(({ values }) => formCovers(values, sent))),
      );

    const matchForm = (values: FormValues) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const held = yield* formHolding(sql, key, known, values);
          return Option.isSome(held) ? ("same" as const) : ("new" as const);
        }),
      );

    const keepFormForPerson = (input: { readonly id: SecretId; readonly values: FormValues }) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const [saved] = yield* readSecrets(sql, key, Option.some(input.id), known);
          if (saved !== undefined) return { outcome: "unchanged" as const, secret: saved };
          const now = timeText(yield* DateTime.now);
          const kind = input.values._tag;
          const held = yield* formHolding(sql, key, known, input.values);
          if (Option.isSome(held)) {
            const { secret } = held.value;
            if (!secret.forYou) {
              yield* sql`
                UPDATE records SET for_you = 1, updated_at = ${now} WHERE id = ${secret.id}
              `.pipe(Effect.orDie);
              yield* Effect.logInfo("A form's values the person sent were kept for them").pipe(
                Effect.annotateLogs({ secretId: secret.id, kind }),
              );
              yield* changed;
            }
            return {
              outcome: "unchanged" as const,
              secret: yield* secretById(sql, key, secret.id, known),
            };
          }
          const name = yield* freeName(sql, formNameBase(input.values));
          const rows = [yield* sealedForm(key, input.id, input.values)];
          yield* transactional(sql)(
            Effect.gen(function* () {
              yield* sql`
                INSERT INTO records (id, kind, name, for_you, asked_in, created_at, updated_at)
                VALUES (${input.id}, ${kind}, ${name}, 1, NULL, ${now}, ${now})
              `.pipe(Effect.orDie);
              yield* writeRows(sql, input.id, rows);
            }),
          );
          yield* Effect.logInfo("A form's values the person sent were saved for them").pipe(
            Effect.annotateLogs({ secretId: input.id, kind }),
          );
          yield* changed;
          return {
            outcome: "added" as const,
            secret: yield* secretById(sql, key, input.id, known),
          };
        }),
      );

    const personForms = (kind: FormKind) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          return (yield* savedForms(sql, key, known, kind)).flatMap(({ secret, values }) =>
            secret.forYou ? [{ id: secret.id, label: formLabel(values) || secret.name }] : [],
          );
        }),
      );

    const formValues = (id: SecretId) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const secret = yield* secretById(sql, key, id, known);
          const kind = secret.kind._tag;
          if (kind !== "address" && kind !== "card")
            return yield* new NotFound({ resource: "secret" });
          const values = yield* formFrom(
            id,
            kind,
            yield* openedField(sql, key, id, FORM_FIELD[kind]),
          );
          return { secret, values };
        }),
      );

    /** One sealed field of a secret, opened; `NotFound` for a secret without it. */
    const openedField = Effect.fn("Secrets.openedField")(function* (
      sql: SqlClient.SqlClient,
      key: Uint8Array,
      id: SecretId,
      field: SealedField,
    ) {
      const [row] = yield* fieldsOf(sql, [id], [field]);
      if (row === undefined) return yield* new NotFound({ resource: "secret" });
      return yield* openRow(key, row);
    });

    const totpOf = (id: SecretId, bytes: Buffer) =>
      readBack(id, "totp", Schema.decodeEffect(TotpJson)(text(bytes)));

    /**
     * The field of a secret of `kind` that holds `field`; none for one it
     * does not have, and for an address or a card, which is shown whole
     * (`revealForm`).
     */
    const fieldOf = (kind: Secret["kind"]["_tag"], field: SecretField): SealedField | null => {
      switch (kind) {
        case "value":
          return field === "value" ? "value" : null;
        case "login":
          return field === "username" || field === "password" || field === "totp" ? field : null;
        case "address":
        case "card":
          return null;
      }
    };

    const reveal = (input: {
      readonly id: SecretId;
      readonly field: SecretField;
      readonly deviceId: DeviceId;
    }) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const secret = yield* secretById(sql, key, input.id, known);
          const sealed = fieldOf(secret.kind._tag, input.field);
          if (sealed === null) return yield* new NotFound({ resource: "secret" });
          const opened = yield* openedField(sql, key, input.id, sealed);
          const value = sealed === "totp" ? (yield* totpOf(input.id, opened)).secret : text(opened);
          yield* sql`
            INSERT INTO reveals (record_id, field, device_id, at)
            VALUES (${input.id}, ${input.field}, ${input.deviceId}, ${timeText(yield* DateTime.now)})
          `.pipe(Effect.orDie);
          yield* Effect.logInfo("A secret's value was shown").pipe(
            Effect.annotateLogs({
              secretId: input.id,
              field: input.field,
              deviceId: input.deviceId,
            }),
          );
          yield* noted;
          return Redacted.make(value);
        }),
      );

    /** How each of `logins` stands against the saved logins, opened here and kept nowhere. */
    const compareLogins = Effect.fn("Secrets.compareLogins")(function* (
      sql: SqlClient.SqlClient,
      key: Uint8Array,
      known: ReadonlySet<string>,
      logins: ReadonlyArray<LoginCandidate>,
    ) {
      const sites = new Set(logins.map((login) => login.origin));
      const saved = (yield* readSecrets(sql, key, Option.none(), known)).flatMap((secret) =>
        secret.kind._tag === "login" && secret.kind.origins.some((origin) => sites.has(origin))
          ? [{ id: secret.id, origins: secret.kind.origins }]
          : [],
      );
      const rows = yield* fieldsOf(
        sql,
        saved.map(({ id }) => id),
        ["username", "password"],
      );
      const opened = (id: SecretId, field: "username" | "password") => {
        const row = rows.find((each) => each.record_id === id && each.field === field);
        return row === undefined ? damaged(id, field) : Effect.map(openRow(key, row), text);
      };
      const values: Array<{
        readonly id: SecretId;
        readonly origins: ReadonlyArray<SiteOrigin>;
        readonly username: string;
        readonly password: string;
      }> = [];
      for (const login of saved) {
        values.push({
          ...login,
          username: yield* opened(login.id, "username"),
          password: yield* opened(login.id, "password"),
        });
      }
      return logins.map((login): LoginMatch => {
        const username = Redacted.value(login.username);
        const ofUser = values.filter(
          (each) => each.origins.includes(login.origin) && each.username === username,
        );
        const password = Redacted.value(login.password);
        const same = ofUser.find((each) => each.password === password);
        if (same !== undefined) return { _tag: "same", id: same.id };
        const [other] = ofUser;
        return other === undefined ? { _tag: "new" } : { _tag: "changed", id: other.id };
      });
    });

    /** Every login with its sealed password row, and the leak check kept for each. */
    const loginPasswords = Effect.fn("Secrets.loginPasswords")(function* (
      sql: SqlClient.SqlClient,
      key: Uint8Array,
      known: ReadonlySet<string>,
    ) {
      const logins = (yield* readSecrets(sql, key, Option.none(), known)).flatMap((secret) =>
        secret.kind._tag === "login" ? [{ secret, origins: secret.kind.origins }] : [],
      );
      const ids = logins.map(({ secret }) => secret.id);
      const rows = yield* fieldsOf(sql, ids, ["password"]);
      const checks =
        ids.length === 0
          ? []
          : yield* SqlSchema.findAll({
              Request: Schema.Void,
              Result: CheckupRow,
              execute: () => sql`
                SELECT record_id, password_nonce, leaked, checked_at FROM checkups
                WHERE ${sql.in("record_id", ids)}
              `,
            })(undefined).pipe(Effect.orDie);
      const found: Array<{
        readonly login: CheckupLogin;
        readonly nonce: string;
      }> = [];
      for (const { secret, origins } of logins) {
        const row = rows.find((each) => each.record_id === secret.id);
        if (row === undefined) return yield* damaged(secret.id, "password");
        const password = text(yield* openRow(key, row));
        // A result for another password, since changed, is none.
        const check = checks.find(
          (each) => each.record_id === secret.id && each.password_nonce === row.nonce,
        );
        found.push({
          nonce: row.nonce,
          login: {
            id: secret.id,
            origins,
            updatedAt: secret.updatedAt,
            password: Redacted.make(password),
            leak:
              check === undefined ? null : { leaked: check.leaked, checkedAt: check.checked_at },
          },
        });
      }
      return found;
    });

    const checkupLogins = serialKnowing((known) =>
      Effect.gen(function* () {
        const { sql, key } = yield* ready;
        return (yield* loginPasswords(sql, key, known)).map(({ login }) => login);
      }),
    );

    const recordLeaks = (results: ReadonlyArray<LeakResult>) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          if (results.length === 0) return;
          const { sql, key } = yield* ready;
          const current = yield* loginPasswords(sql, key, known);
          const kept = results.flatMap((result) => {
            const now = current.find(({ login }) => login.id === result.id);
            return now !== undefined &&
              Redacted.value(now.login.password) === Redacted.value(result.password)
              ? [{ ...result, nonce: now.nonce }]
              : [];
          });
          if (kept.length === 0) return;
          yield* transactional(sql)(
            Effect.forEach(
              kept,
              (result) => sql`
                INSERT INTO checkups (record_id, password_nonce, leaked, checked_at)
                VALUES (${result.id}, ${result.nonce}, ${result.leaked ? 1 : 0}, ${timeText(result.at)})
                ON CONFLICT (record_id) DO UPDATE SET
                  password_nonce = excluded.password_nonce,
                  leaked = excluded.leaked,
                  checked_at = excluded.checked_at
              `,
              { discard: true },
            ).pipe(Effect.orDie),
          );
          // What a reference resolves to is as it was; a client reads the checkup again.
          yield* noted;
        }),
      );

    const matchLogins = (logins: ReadonlyArray<LoginCandidate>) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          return yield* compareLogins(sql, key, known, logins);
        }),
      );

    /** The current code of a login's generator. */
    const codeNow = Effect.fn("Secrets.codeNow")(function* (id: SecretId, bytes: Buffer) {
      const config = yield* totpOf(id, bytes);
      const now = yield* DateTime.now;
      const code = totpAt(config, Math.floor(DateTime.toEpochMillis(now) / 1000));
      if (Option.isNone(code)) return yield* damaged(id, "totp");
      return code.value;
    });

    const totpPreview = (id: SecretId) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          yield* secretById(sql, key, id, known);
          const code = yield* codeNow(id, yield* openedField(sql, key, id, "totp"));
          return {
            code: Redacted.make(code.code),
            validUntil: DateTime.makeUnsafe(code.nextAt * 1000),
          };
        }),
      );

    // ---- Uses ---------------------------------------------------------------------

    /** When each secret's use was last written, for which bot and where. */
    const lastWritten = new Map<
      string,
      { readonly at: DateTime.Utc; readonly botId: BotId; readonly use: string }
    >();

    /**
     * Records that `botId` used the secret at `use`: once a minute at most for
     * the same bot and place, since a connector may send it with every call.
     */
    const noteUse = Effect.fn("Secrets.noteUse")(function* (
      sql: SqlClient.SqlClient,
      id: SecretId,
      botId: BotId,
      use: SecretUse,
    ) {
      const now = yield* DateTime.now;
      const where = yield* Schema.encodeEffect(UseJson)(use).pipe(
        Effect.catchTag("SchemaError", () => unencodable("where a secret was used")),
      );
      const last = lastWritten.get(id);
      if (
        last !== undefined &&
        last.botId === botId &&
        last.use === where &&
        Duration.isLessThan(DateTime.distance(last.at, now), USE_WRITTEN_EVERY)
      ) {
        return;
      }
      lastWritten.set(id, { at: now, botId, use: where });
      yield* sql`
        UPDATE records SET used_at = ${timeText(now)}, used_by = ${botId}, used_for = ${where}
        WHERE id = ${id}
      `.pipe(Effect.orDie);
      yield* noted;
    });

    const fillValue = (input: { readonly id: SecretId; readonly field: FillField }) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const secret = yield* secretById(sql, key, input.id, known);
          if (secret.kind._tag !== "login") return yield* new NotFound({ resource: "secret" });
          const opened = yield* openedField(sql, key, input.id, input.field);
          let value: string;
          if (input.field === "totp") {
            value = (yield* codeNow(input.id, opened)).code;
          } else {
            value = text(opened);
            if (value === "") return yield* new NotFound({ resource: "secret" });
          }
          return { value: Redacted.make(value), secret };
        }),
      );

    const filled = (input: {
      readonly id: SecretId;
      readonly botId: BotId;
      readonly use: SecretUse;
    }) =>
      serial(
        Effect.gen(function* () {
          const { sql } = yield* ready;
          yield* noteUse(sql, input.id, input.botId, input.use);
        }),
      );

    /** One reference's value, for a connector `users` use. */
    const referenceValue = Effect.fn("Secrets.referenceValue")(function* (
      sql: SqlClient.SqlClient,
      key: Uint8Array,
      users: SecretAccess,
      reference: SecretReference,
      known: ReadonlySet<string>,
    ) {
      const unavailable = (reason: SecretUnavailable["reason"]) =>
        new SecretUnavailable({ secret: reference.name, reason });
      const id = yield* idNamed(sql, reference.name);
      if (Option.isNone(id)) return yield* unavailable("missing");
      const secret = yield* secretById(sql, key, id.value, known).pipe(
        Effect.mapError(() => unavailable("unavailable")),
      );
      if (!accessCovers(secret.access, users)) return yield* unavailable("not-allowed");
      // An address goes into no connector's setting: it is filled into forms.
      const field: SealedField | null =
        secret.kind._tag === "value"
          ? reference.field === null
            ? "value"
            : null
          : secret.kind._tag === "login"
            ? (reference.field ?? "password")
            : null;
      if (field === null) return yield* unavailable("no-value");
      const opened = yield* openedField(sql, key, secret.id, field).pipe(
        Effect.mapError((error) =>
          unavailable(error._tag === "NotFound" ? "no-value" : "unavailable"),
        ),
      );
      return Redacted.make(text(opened));
    });

    const referenceValues = (input: {
      readonly references: ReadonlyArray<SecretReference>;
      readonly users: SecretAccess;
    }) =>
      serialKnowing((known) =>
        Effect.gen(function* () {
          const values = new Map<string, Redacted.Redacted<string>>();
          const [first] = input.references;
          if (first === undefined) return values;
          const { sql, key } = yield* ready.pipe(
            Effect.mapError(
              () => new SecretUnavailable({ secret: first.name, reason: "unavailable" }),
            ),
          );
          for (const reference of input.references) {
            const found = referenceText(reference);
            if (values.has(found)) continue;
            values.set(found, yield* referenceValue(sql, key, input.users, reference, known));
          }
          return values;
        }),
      );

    const noteUses = (input: {
      readonly names: ReadonlyArray<SecretName>;
      readonly botId: BotId;
      readonly use: SecretUse;
    }) =>
      serial(
        Effect.gen(function* () {
          const { sql } = yield* ready;
          for (const name of new Set(input.names)) {
            const id = yield* idNamed(sql, name);
            if (Option.isSome(id)) yield* noteUse(sql, id.value, input.botId, input.use);
          }
        }),
      );

    // ---- Connectors' secrets ------------------------------------------------------

    const connectorSecret = (id: ConnectorId) =>
      serial(
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const recordId = connectorRecordId(id);
          const rows = yield* fieldsOf(sql, [recordId], CONNECTOR_FIELDS);
          if (rows.length === 0) return Option.none<ConnectorSecret>();
          const opened = (field: (typeof CONNECTOR_FIELDS)[number]) => {
            const row = rows.find((candidate) => candidate.field === field);
            if (row !== undefined) return Effect.map(openRow(key, row), text);
            const unsealed = UNSEALED[field];
            return unsealed === undefined ? damaged(recordId, field) : Effect.succeed(unsealed);
          };
          const address = yield* readBack(
            recordId,
            "address",
            Schema.decodeEffect(ConnectorAddressJson)(yield* opened("address")),
          );
          const oauth = yield* readBack(
            recordId,
            "oauth",
            Schema.decodeEffect(ConnectorOAuthJson)(yield* opened("oauth")),
          );
          const headers = yield* readBack(
            recordId,
            "headers",
            Schema.decodeEffect(NamedSecretsJson)(yield* opened("headers")),
          );
          const command = yield* readBack(
            recordId,
            "command",
            Schema.decodeEffect(CommandJson)(yield* opened("command")),
          );
          const env = yield* readBack(
            recordId,
            "env",
            Schema.decodeEffect(NamedSecretsJson)(yield* opened("env")),
          );
          const formSecrets = yield* readBack(
            recordId,
            "formSecrets",
            Schema.decodeEffect(NamedSecretsJson)(yield* opened("formSecrets")),
          );
          const formValues = yield* readBack(
            recordId,
            "formValues",
            Schema.decodeEffect(NamedSecretsJson)(yield* opened("formValues")),
          );
          const service = yield* readBack(
            recordId,
            "service",
            Schema.decodeEffect(ServiceJson)(yield* opened("service")),
          );
          return Option.some<ConnectorSecret>({
            connectorId: id,
            address,
            oauth,
            headers,
            command,
            env,
            formSecrets,
            formValues,
            service,
          });
        }),
      );

    const putConnectorSecret = (secret: ConnectorSecret) =>
      serial(
        Effect.gen(function* () {
          const { sql, key } = yield* ready;
          const recordId = connectorRecordId(secret.connectorId);
          const address = yield* Schema.encodeEffect(ConnectorAddressJson)(secret.address);
          const oauth = yield* Schema.encodeEffect(ConnectorOAuthJson)(secret.oauth);
          const headers = yield* Schema.encodeEffect(NamedSecretsJson)(secret.headers);
          const command = yield* Schema.encodeEffect(CommandJson)(secret.command);
          const env = yield* Schema.encodeEffect(NamedSecretsJson)(secret.env);
          const formSecrets = yield* Schema.encodeEffect(NamedSecretsJson)(secret.formSecrets);
          const formValues = yield* Schema.encodeEffect(NamedSecretsJson)(secret.formValues);
          const service = yield* Schema.encodeEffect(ServiceJson)(secret.service);
          const rows = [
            yield* sealedRow(key, recordId, "address", utf8(address)),
            yield* sealedRow(key, recordId, "oauth", utf8(oauth)),
            yield* sealedRow(key, recordId, "headers", utf8(headers)),
            yield* sealedRow(key, recordId, "command", utf8(command)),
            yield* sealedRow(key, recordId, "env", utf8(env)),
            yield* sealedRow(key, recordId, "formSecrets", utf8(formSecrets)),
            yield* sealedRow(key, recordId, "formValues", utf8(formValues)),
            yield* sealedRow(key, recordId, "service", utf8(service)),
          ];
          const now = timeText(yield* DateTime.now);
          yield* transactional(sql)(
            Effect.gen(function* () {
              yield* sql`
                INSERT INTO records (id, kind, created_at, updated_at)
                VALUES (${recordId}, 'connector', ${now}, ${now})
                ON CONFLICT (id) DO UPDATE SET updated_at = excluded.updated_at
              `.pipe(Effect.orDie);
              yield* writeRows(sql, recordId, rows);
            }),
          );
        }).pipe(Effect.catchTag("SchemaError", () => unencodable("a connector's secret"))),
      );

    const removeConnectorSecret = (id: ConnectorId) =>
      serial(
        Effect.gen(function* () {
          const { sql } = yield* ready;
          yield* sql`DELETE FROM records WHERE id = ${connectorRecordId(id)}`.pipe(Effect.orDie);
        }),
      );

    const subkey = (purpose: SubkeyPurpose) =>
      Effect.acquireRelease(
        serial(Effect.map(ready, ({ key }) => deriveSubkey(key, purpose))),
        (derived) => Effect.sync(() => derived.fill(0)),
      );

    return Secrets.of({
      status: SubscriptionRef.changes(state).pipe(
        Stream.map(({ state, revision }): SecretsStatus => ({ state, revision })),
      ),
      referenceStatus: SubscriptionRef.changes(state).pipe(
        Stream.map(({ state, references }): ReferenceStatus => ({ state, revision: references })),
        Stream.changesWith((a, b) => a.state === b.state && a.revision === b.revision),
      ),
      list,
      usableBy,
      named,
      reveal,
      matchLogins,
      add,
      askedIn,
      update,
      remove,
      setAccess,
      setForYou,
      totpPreview,
      checkupLogins,
      recordLeaks,
      passwordsSaved: Stream.fromPubSub(savedPasswords),
      keepForPerson,
      forPerson,
      personAccounts,
      revealForm,
      matchForm,
      keepFormForPerson,
      personForms,
      formValues,
      fillValue,
      filled,
      referenceValues,
      noteUse: noteUses,
      subkey,
      connectorSecrets: {
        get: connectorSecret,
        put: putConnectorSecret,
        remove: removeConnectorSecret,
      },
    });
  }),
).pipe(Layer.provide(SecureRandom.layerWebCrypto));
