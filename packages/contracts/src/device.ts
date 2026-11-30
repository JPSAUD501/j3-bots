// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { DeviceId, Label } from "./base.ts";

/**
 * Where a phone's link stands (decision 0128): open now, or gone since the
 * server last heard from it. `since` is when it opened, or that last time.
 */
export const PhoneLinkState = Schema.Struct({
  connected: Schema.Boolean,
  since: Schema.DateTimeUtc,
});
export type PhoneLinkState = typeof PhoneLinkState.Type;

/**
 * Where a computer's link stands (decision 0143), as a phone's does: open
 * now, or gone since the server last heard from it.
 */
export const ComputerLinkState = Schema.Struct({
  connected: Schema.Boolean,
  since: Schema.DateTimeUtc,
});
export type ComputerLinkState = typeof ComputerLinkState.Type;

/** A paired client. */
export const Device = Schema.Struct({
  id: DeviceId,
  name: Label,
  pairedAt: Schema.DateTimeUtc,
  lastSeenAt: Schema.NullOr(Schema.DateTimeUtc),
  /** The device this connection belongs to. */
  current: Schema.Boolean,
  /**
   * Notifications reach the device while it has no socket open: it is a phone
   * whose link is on (decision 0128), which the server keeps them for.
   */
  pushRegistered: Schema.Boolean,
  /**
   * The phone's link, for a device whose link is on. Absent for any other
   * device, and from a server before 0.19.
   */
  phone: Schema.optionalKey(PhoneLinkState),
  /**
   * The computer's link, for a desktop app that lets bots use its computer.
   * Absent for any other device, and from a server before 0.21.
   */
  computer: Schema.optionalKey(ComputerLinkState),
});
export type Device = typeof Device.Type;

/**
 * Crockford base32 without the ambiguous letters, in upper case. Clients
 * upper-case what the operator types and drop spaces and dashes before sending
 * (`normalizePairingCode`).
 */
const PAIRING_ALPHABET = "0-9A-HJKMNP-TV-Z";
/** Ten characters: 50 bits, against an attacker who gets a handful of tries. */
export const PAIRING_CODE_LENGTH = 10;

/**
 * A one-time code a new client exchanges for a device token, valid for a few
 * minutes. Failed attempts are limited and then locked out (see
 * `docs/architecture/security.md`).
 */
export const PairingCode = Schema.String.check(
  Schema.isPattern(new RegExp(`^[${PAIRING_ALPHABET}]{${PAIRING_CODE_LENGTH}}$`)),
).pipe(Schema.brand("PairingCode"));
export type PairingCode = typeof PairingCode.Type;

/**
 * A code as typed or carried in a link, in `PairingCode`'s form if it is one:
 * upper case, without the spaces and dashes people put between groups.
 */
export const normalizePairingCode = (input: string) => input.replace(/[\s-]/g, "").toUpperCase();

/** Grants everything the operator can do. The server stores only its hash. */
export const DeviceToken = Schema.String.check(
  Schema.isMinLength(32),
  Schema.isMaxLength(256),
).pipe(Schema.brand("DeviceToken"));
export type DeviceToken = typeof DeviceToken.Type;

/**
 * A single-use credential for opening the RPC socket where the client cannot
 * send an `Authorization` header on a WebSocket upgrade, as in a browser.
 */
export const SocketTicket = Schema.String.check(
  Schema.isMinLength(32),
  Schema.isMaxLength(256),
).pipe(Schema.brand("SocketTicket"));
export type SocketTicket = typeof SocketTicket.Type;
