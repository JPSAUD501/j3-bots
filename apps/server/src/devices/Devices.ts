// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- pairing codes are compared with node:crypto's native constant-time comparison; Effect's is a JavaScript loop the runtime makes no timing promise for.
import * as NodeCrypto from "node:crypto";
import {
  Device,
  DeviceId,
  DeviceToken,
  Invalid,
  Label,
  PAIRING_CODE_LENGTH,
  PairingCode,
  type PairResult,
  RateLimited,
} from "@j3-bots/contracts";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { hashDeviceToken } from "../auth/DeviceAuth.ts";
import { Ids } from "../Ids.ts";
import { Flag, Time, timeText } from "../persistence/columns.ts";
import { PhoneLinks } from "../phone/PhoneLinks.ts";
import { ComputerLinks } from "../computer/ComputerLinks.ts";

/** Crockford base32 in upper case, as `PairingCode` takes it. */
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const CODE_LIFETIME_MILLIS = 5 * 60_000;
/** Failures within this window count towards a lockout (`docs/architecture/security.md`). */
const FAILURE_WINDOW_MILLIS = 15 * 60_000;
const FAILURES_BEFORE_LOCKOUT = 5;
const LOCKOUT_MILLIS = 15 * 60_000;

const encoder = new TextEncoder();

/**
 * Whether `presented` is `code`, in time that does not depend on where they
 * differ. Every code has one length, so the length gives nothing away.
 */
const sameCode = (code: string, presented: PairingCode) =>
  NodeCrypto.timingSafeEqual(encoder.encode(code), encoder.encode(presented));

const DeviceRow = Schema.Struct({
  id: DeviceId,
  name: Label,
  paired_at: Time,
  last_seen_at: Schema.NullOr(Time),
  /** When the phone's link was last heard from, for a phone whose link is on. */
  phone_heard_at: Schema.NullOr(Time),
  /** When the computer's link was last heard from, for a computer whose link is on. */
  computer_heard_at: Schema.NullOr(Time),
});

/** A device paired and not revoked, and whether it is a phone whose link is on. */
export interface PairedDevice {
  readonly id: DeviceId;
  readonly phoneLinked: boolean;
}

const PairedRow = Schema.Struct({ id: DeviceId, phone_linked: Flag });

/**
 * A device as a bot reads it beside a message sent from it (decision 0152):
 * its name, and whether its computer's link (`computer_*`) or its phone's
 * (`phone_*`) is open now, so those tools reach it.
 */
export interface DeviceReach {
  readonly id: DeviceId;
  readonly name: string;
  readonly computer: boolean;
  readonly phone: boolean;
}

/**
 * Paired clients and pairing a new one. A code is
 * shown on a paired client, works once within five minutes, and is exchanged
 * for a device token, of which only the hash is stored. A presented code is
 * compared with every live code, each in constant time. Failed attempts count
 * across every source: five within fifteen minutes lock pairing for fifteen
 * minutes, and only the operator on the host lifts the lock sooner (`unlock`,
 * through the admin socket). Codes, failures and the lock live in memory, so
 * a restart of the server forgets them. Whether a phone's link is on, and
 * whether it is open now, is `PhoneLinks`'; a computer's, `ComputerLinks`'.
 */
export class Devices extends Context.Service<
  Devices,
  {
    readonly startPairing: Effect.Effect<{
      readonly code: PairingCode;
      readonly expiresAt: DateTime.Utc;
    }>;
    readonly pair: (input: {
      readonly code: PairingCode;
      readonly name: string;
    }) => Effect.Effect<PairResult, Invalid | RateLimited>;
    /**
     * Pairs a device with no code, as `pair` does once a code matched: a new
     * row and token, of which only the hash is stored, marked as signed in
     * on this computer (`signed_in_locally`). Only the admin channel calls
     * it, which only the server's own user can reach, inside
     * `DeviceAuth.replaceLocal`.
     */
    readonly mint: (name: string) => Effect.Effect<PairResult>;
    /**
     * A device that stands for an account of the operator's outside J3 Bots
     * that speaks with their authority, as their linked Telegram account
     * (decision 0134): listed and revoked like any other, but no client signs
     * in as it. Its token is made and dropped at once, so only a hash nobody
     * holds the token of is stored.
     */
    readonly mintChannel: (name: string) => Effect.Effect<DeviceId>;
    /** Until when pairing is locked after failed attempts, or none while it is open. */
    readonly lockedUntil: Effect.Effect<Option.Option<DateTime.Utc>>;
    /** Lifts a lock and forgets the failed attempts counted towards one. */
    readonly unlock: Effect.Effect<void>;
    /** Devices not revoked, oldest first, marking the one `current` names. */
    readonly list: (current: DeviceId) => Effect.Effect<ReadonlyArray<Device>>;
    /** The devices whose phone's link is on, oldest first, none marked as current. */
    readonly phones: Effect.Effect<ReadonlyArray<Device>>;
    /** How many devices are paired and not revoked. */
    readonly pairedCount: Effect.Effect<number>;
    /**
     * The devices paired and not revoked, oldest first. One read, through the
     * current transaction.
     */
    readonly paired: Effect.Effect<ReadonlyArray<PairedDevice>>;
    /**
     * A device by its id, revoked or not, and which of its links reach it
     * now; none for an id no device has.
     */
    readonly reach: (id: DeviceId) => Effect.Effect<Option.Option<DeviceReach>>;
  }
>()("@j3-bots/server/devices/Devices") {}

export const layer = Layer.effect(
  Devices,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const random = yield* SecureRandom.SecureRandom;
    const digest = yield* Digest.Digest;
    const ids = yield* Ids;
    const links = yield* PhoneLinks;
    const computerLinks = yield* ComputerLinks;
    const codes = new Map<string, number>();
    let failures: ReadonlyArray<number> = [];
    let lockedUntil = 0;

    const deviceRows = SqlSchema.findAll({
      Request: Schema.Void,
      Result: DeviceRow,
      execute: () => sql`
        SELECT d.id, d.name, d.paired_at, d.last_seen_at, p.heard_at AS phone_heard_at,
          c.heard_at AS computer_heard_at
        FROM devices d
        LEFT JOIN phone_links p ON p.device_id = d.id
        LEFT JOIN computer_links c ON c.device_id = d.id
        WHERE d.revoked_at IS NULL ORDER BY d.paired_at, d.id
      `,
    });

    const startPairing = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      for (const [code, expiresAt] of codes) if (expiresAt <= now) codes.delete(code);
      let code = "";
      for (const byte of yield* random.randomBytes(PAIRING_CODE_LENGTH)) {
        code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      }
      const expiresAt = now + CODE_LIFETIME_MILLIS;
      codes.set(code, expiresAt);
      return { code: PairingCode.make(code), expiresAt: DateTime.makeUnsafe(expiresAt) };
    });

    /** A new device and its token, of which only the hash is stored. */
    const insert = Effect.fn("Devices.insert")(function* (name: string, locally: boolean) {
      const token = DeviceToken.make(Base64Url.encode(yield* random.randomBytes(32)));
      const tokenHash = yield* hashDeviceToken(token).pipe(
        Effect.provideService(Digest.Digest, digest),
      );
      const deviceId = DeviceId.make(yield* ids.make("device"));
      const at = timeText(yield* DateTime.now);
      yield* sql`
        INSERT INTO devices (id, name, token_hash, paired_at, signed_in_locally)
        VALUES (${deviceId}, ${name}, ${tokenHash}, ${at}, ${locally ? 1 : 0})
      `.pipe(Effect.orDie);
      return { deviceId, token } satisfies PairResult;
    });
    const mint = (name: string) => insert(name, true);
    const mintChannel = (name: string) =>
      insert(name, false).pipe(Effect.map(({ deviceId }) => deviceId));

    const pair = Effect.fn("Devices.pair")(function* (input: {
      readonly code: PairingCode;
      readonly name: string;
    }) {
      const now = yield* Clock.currentTimeMillis;
      if (lockedUntil > now) {
        return yield* new RateLimited({ retryAt: DateTime.makeUnsafe(lockedUntil) });
      }
      // Every live code is compared, so how long a guess takes says nothing of
      // how near it came to one. A code tried after it expired goes too.
      let matched: string | undefined;
      for (const [code, expiresAt] of codes) {
        if (expiresAt <= now) codes.delete(code);
        else if (sameCode(code, input.code)) matched = code;
      }
      if (matched === undefined) {
        failures = [...failures.filter((at) => at > now - FAILURE_WINDOW_MILLIS), now];
        if (failures.length >= FAILURES_BEFORE_LOCKOUT) {
          failures = [];
          lockedUntil = now + LOCKOUT_MILLIS;
        }
        return yield* new Invalid({ reason: "pairing-code" });
      }
      codes.delete(matched);
      return yield* insert(input.name, false);
    });

    const lockedUntilNow = Clock.currentTimeMillis.pipe(
      Effect.map((now) =>
        lockedUntil > now ? Option.some(DateTime.makeUnsafe(lockedUntil)) : Option.none(),
      ),
    );

    const unlock = Effect.sync(() => {
      failures = [];
      lockedUntil = 0;
    });

    const described = Effect.fn("Devices.described")(function* (current: DeviceId | null) {
      const rows = yield* deviceRows(undefined).pipe(Effect.orDie);
      const devices: Array<Device> = [];
      for (const row of rows) {
        const open = row.phone_heard_at === null ? null : yield* links.openSince(row.id);
        const computerOpen =
          row.computer_heard_at === null ? null : yield* computerLinks.openSince(row.id);
        devices.push({
          id: row.id,
          name: row.name,
          pairedAt: row.paired_at,
          lastSeenAt: row.last_seen_at,
          current: row.id === current,
          pushRegistered: row.phone_heard_at !== null,
          ...(row.phone_heard_at === null
            ? {}
            : {
                phone:
                  open === null
                    ? { connected: false, since: row.phone_heard_at }
                    : { connected: true, since: open },
              }),
          ...(row.computer_heard_at === null
            ? {}
            : {
                computer:
                  computerOpen === null
                    ? { connected: false, since: row.computer_heard_at }
                    : { connected: true, since: computerOpen },
              }),
        });
      }
      return devices;
    });
    const list = (current: DeviceId) => described(current);
    const phones = described(null).pipe(
      Effect.map((devices) => devices.filter(({ phone }) => phone !== undefined)),
    );

    const pairedCount = SqlSchema.findOne({
      Request: Schema.Void,
      Result: Schema.Struct({ count: Schema.Int }),
      execute: () => sql`SELECT COUNT(*) AS count FROM devices WHERE revoked_at IS NULL`,
    })(undefined).pipe(
      Effect.map(({ count }) => count),
      Effect.orDie,
    );

    const paired = SqlSchema.findAll({
      Request: Schema.Void,
      Result: PairedRow,
      execute: () => sql`
        SELECT d.id, p.device_id IS NOT NULL AS phone_linked
        FROM devices d LEFT JOIN phone_links p ON p.device_id = d.id
        WHERE d.revoked_at IS NULL ORDER BY d.paired_at, d.id
      `,
    })(undefined).pipe(
      Effect.map((rows) =>
        rows.map((row): PairedDevice => ({ id: row.id, phoneLinked: row.phone_linked })),
      ),
      Effect.orDie,
    );

    const nameOf = SqlSchema.findOneOption({
      Request: DeviceId,
      Result: Schema.Struct({ name: Schema.String }),
      execute: (id) => sql`SELECT name FROM devices WHERE id = ${id}`,
    });
    const reach = Effect.fn("Devices.reach")(function* (id: DeviceId) {
      const named = yield* nameOf(id).pipe(Effect.orDie);
      if (Option.isNone(named)) return Option.none();
      // A revoked device's links are off, and closed with it.
      const phone = (yield* links.openSince(id)) !== null;
      const computer = (yield* computerLinks.openSince(id)) !== null;
      return Option.some<DeviceReach>({ id, name: named.value.name, computer, phone });
    });

    return Devices.of({
      reach,
      startPairing,
      pair,
      mint,
      mintChannel,
      lockedUntil: lockedUntilNow,
      unlock,
      list,
      phones,
      pairedCount,
      paired,
    });
  }),
).pipe(Layer.provide([Digest.layerWebCrypto, SecureRandom.layerWebCrypto]));
