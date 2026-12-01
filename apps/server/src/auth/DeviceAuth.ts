// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotId,
  DeviceId,
  NotAuthenticated,
  NotFound,
  SocketTicket,
  type SocketTicketGrant,
} from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import { transactional } from "../persistence/transaction.ts";
import { PhoneAccess } from "../phone/PhoneAccess.ts";
import { ComputerAccess } from "../computer/ComputerAccess.ts";

/** How a socket upgrade proves which device it is. */
export type SocketCredential =
  | { readonly _tag: "bearer"; readonly token: string }
  | { readonly _tag: "ticket"; readonly ticket: string };

/** The paired device a socket belongs to, for every request on it. */
export class CurrentDevice extends Context.Service<CurrentDevice, { readonly id: DeviceId }>()(
  "@j3-bots/server/auth/DeviceAuth/CurrentDevice",
) {}

const TICKET_LIFETIME_MILLIS = 60_000;

const encoder = new TextEncoder();

/** What the `devices` table stores for a token: its SHA-256, in hex. */
export const hashDeviceToken = (token: string) =>
  Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, encoder.encode(token)));

/**
 * Who may open a socket, and when a socket must close. A socket is
 * authenticated once, at its upgrade, and closes as soon as its device is
 * revoked.
 */
export class DeviceAuth extends Context.Service<
  DeviceAuth,
  {
    /** The paired, unrevoked device the credential belongs to. A ticket works once. */
    readonly authenticate: (
      credential: SocketCredential,
    ) => Effect.Effect<DeviceId, NotAuthenticated>;
    /** A ticket for a client that cannot send an `Authorization` header on an upgrade. */
    readonly issueTicket: (deviceId: DeviceId) => Effect.Effect<SocketTicketGrant>;
    /**
     * Refuses the device's token from now on, turns its phone's or its
     * computer's link off in the same transaction, and closes its sockets,
     * that link's among them. Succeeds if already revoked.
     */
    readonly revoke: (deviceId: DeviceId) => Effect.Effect<void, NotFound>;
    /**
     * Runs `effect`, which signs this computer in again (`Devices.mint`), and
     * revokes, as `revoke` does, every device signed in on this computer
     * before it and `replaces`, the one the desktop app kept (signed in
     * before that was recorded), in one transaction: all happen or none
     * does. This computer is signed in as one device at a time, whether or
     * not the app kept its id. The revoked devices' tickets and sockets go
     * once it has committed. A device that is unknown or already revoked is
     * left as it is.
     */
    readonly replaceLocal: <A, E, R>(
      replaces: DeviceId | null,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    /** Completes once the device is revoked: at once if it already is. */
    readonly revoked: (deviceId: DeviceId) => Effect.Effect<void>;
  }
>()("@j3-bots/server/auth/DeviceAuth") {}

const DeviceRow = Schema.Struct({ id: DeviceId, revoked_at: Schema.NullOr(Schema.String) });

export const layer = Layer.effect(
  DeviceAuth,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const phones = yield* PhoneAccess;
    const computers = yield* ComputerAccess;
    const transaction = transactional(sql);
    const digest = yield* Digest.Digest;
    const random = yield* SecureRandom.SecureRandom;
    const tickets = new Map<string, { readonly deviceId: DeviceId; readonly expiresAt: number }>();
    // One signal per device that something waits on, dropped when it fires or
    // when its last waiter leaves.
    const revocations = new Map<
      DeviceId,
      { readonly signal: Deferred.Deferred<void>; waiters: number }
    >();

    const findByTokenHash = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: DeviceRow,
      execute: (hash) => sql`SELECT id, revoked_at FROM devices WHERE token_hash = ${hash}`,
    });
    const findById = SqlSchema.findOneOption({
      Request: DeviceId,
      Result: DeviceRow,
      execute: (id) => sql`SELECT id, revoked_at FROM devices WHERE id = ${id}`,
    });

    /** The device, if it is still paired, marked as seen now. */
    const activeDevice = Effect.fn("DeviceAuth.activeDevice")(function* (
      row: Option.Option<typeof DeviceRow.Type>,
    ) {
      if (Option.isNone(row) || row.value.revoked_at !== null) {
        return yield* new NotAuthenticated();
      }
      const at = DateTime.formatIso(yield* DateTime.now);
      yield* sql`UPDATE devices SET last_seen_at = ${at} WHERE id = ${row.value.id}`.pipe(
        Effect.orDie,
      );
      return row.value.id;
    });

    const authenticate = Effect.fn("DeviceAuth.authenticate")(function* (
      credential: SocketCredential,
    ) {
      if (credential._tag === "ticket") {
        const ticket = tickets.get(credential.ticket);
        tickets.delete(credential.ticket);
        if (ticket === undefined || ticket.expiresAt <= (yield* Clock.currentTimeMillis)) {
          return yield* new NotAuthenticated();
        }
        // A database that cannot be read, or holds a malformed row, is a defect
        // and never lets a socket in.
        return yield* activeDevice(yield* findById(ticket.deviceId).pipe(Effect.orDie));
      }
      const hash = yield* hashDeviceToken(credential.token).pipe(
        Effect.provideService(Digest.Digest, digest),
      );
      return yield* activeDevice(yield* findByTokenHash(hash).pipe(Effect.orDie));
    });

    const issueTicket = Effect.fn("DeviceAuth.issueTicket")(function* (deviceId: DeviceId) {
      const now = yield* Clock.currentTimeMillis;
      for (const [value, ticket] of tickets) if (ticket.expiresAt <= now) tickets.delete(value);
      const ticket = SocketTicket.make(Base64Url.encode(yield* random.randomBytes(32)));
      const expiresAt = now + TICKET_LIFETIME_MILLIS;
      tickets.set(ticket, { deviceId, expiresAt });
      return { ticket, expiresAt: DateTime.makeUnsafe(expiresAt) };
    });

    const Revoked = Schema.Struct({ id: DeviceId });
    /** Revokes one device at `at`: none if it is unknown or already revoked. */
    const revokeOne = SqlSchema.findAll({
      Request: Schema.Struct({ at: Schema.String, id: DeviceId }),
      Result: Revoked,
      execute: ({ at, id }) => sql`
        UPDATE devices SET revoked_at = ${at} WHERE id = ${id} AND revoked_at IS NULL
        RETURNING id
      `,
    });
    /** Revokes at `at` every device signed in on this computer, and `replaces`. */
    const revokeLocal = SqlSchema.findAll({
      Request: Schema.Struct({ at: Schema.String, replaces: Schema.NullOr(DeviceId) }),
      Result: Revoked,
      execute: ({ at, replaces }) => sql`
        UPDATE devices SET revoked_at = ${at}
        WHERE revoked_at IS NULL AND (signed_in_locally = 1 OR id = ${replaces})
        RETURNING id
      `,
    });

    /**
     * Runs `effect` and revokes the devices `mark` revokes at the time it is
     * given, in one transaction: both happen or neither does. Their tickets
     * and sockets go once it has committed.
     */
    const revokingWith = <A, E, R>(
      mark: (
        at: string,
      ) => Effect.Effect<
        ReadonlyArray<typeof Revoked.Type>,
        SqlError.SqlError | Schema.SchemaError
      >,
      effect: Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E, R> =>
      Effect.gen(function* () {
        const at = DateTime.formatIso(yield* DateTime.now);
        const [revoked, released, result] = yield* Effect.gen(function* () {
          const rows = yield* mark(at).pipe(Effect.orDie);
          // A revoked phone is never notified again, nor used by a bot: its
          // link's row goes, and the notifications kept for it with it. A
          // revoked computer is used by no bot either.
          let phoneGone = false;
          let computerGone = false;
          for (const { id } of rows) {
            const phone = yield* sql`
              DELETE FROM phone_links WHERE device_id = ${id} RETURNING device_id
            `.pipe(Effect.orDie);
            phoneGone ||= phone.length > 0;
            const computer = yield* sql`
              DELETE FROM computer_links WHERE device_id = ${id} RETURNING device_id
            `.pipe(Effect.orDie);
            computerGone ||= computer.length > 0;
          }
          return [rows, { phoneGone, computerGone }, yield* effect] as const;
        }).pipe(transaction);
        if (released.phoneGone) yield* phones.announce;
        if (released.computerGone) yield* computers.announce;
        for (const { id } of revoked) {
          for (const [value, ticket] of tickets) if (ticket.deviceId === id) tickets.delete(value);
          const revocation = revocations.get(id);
          revocations.delete(id);
          if (revocation !== undefined) yield* Deferred.succeed(revocation.signal, undefined);
        }
        return result;
      }).pipe(Effect.withSpan("DeviceAuth.revokingWith"));

    const replaceLocal = <A, E, R>(replaces: DeviceId | null, effect: Effect.Effect<A, E, R>) =>
      revokingWith((at) => revokeLocal({ at, replaces }), effect);

    const revoke = Effect.fn("DeviceAuth.revoke")(function* (deviceId: DeviceId) {
      const row = yield* revokingWith(
        (at) => revokeOne({ at, id: deviceId }),
        findById(deviceId).pipe(Effect.orDie),
      );
      if (Option.isNone(row)) return yield* new NotFound({ resource: "device" });
    });

    const revoked = Effect.fn("DeviceAuth.revoked")(function* (deviceId: DeviceId) {
      // Join the signal before reading the row, so a revocation in between is not missed.
      const revocation = revocations.get(deviceId) ?? {
        signal: Deferred.makeUnsafe<void>(),
        waiters: 0,
      };
      revocation.waiters += 1;
      revocations.set(deviceId, revocation);
      yield* Effect.gen(function* () {
        const row = yield* findById(deviceId).pipe(Effect.orDie);
        if (Option.isSome(row) && row.value.revoked_at === null) {
          yield* Deferred.await(revocation.signal);
        }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            revocation.waiters -= 1;
            if (revocation.waiters === 0 && revocations.get(deviceId) === revocation) {
              revocations.delete(deviceId);
            }
          }),
        ),
      );
    });

    return DeviceAuth.of({ authenticate, issueTicket, revoke, replaceLocal, revoked });
  }),
).pipe(Layer.provide([Digest.layerWebCrypto, SecureRandom.layerWebCrypto]));
