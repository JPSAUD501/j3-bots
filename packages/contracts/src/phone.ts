// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { DeviceId, EntryId, Language, PositiveInt } from "./base.ts";
import { EntryTarget } from "./entry.ts";
import { NotificationKind } from "./rpc.ts";

/**
 * The phone link's own version (decision 0128), apart from `PROTOCOL_VERSION`:
 * a phone and a server that speak different ones close the link, and the
 * server's notifications wait for an app that speaks its version.
 */
export const PHONE_LINK_PROTOCOL_VERSION = 1;

/**
 * How often a phone's link says it is there while the phone is awake. Mobile
 * networks drop a connection left silent for a few minutes; Android may wake
 * the phone less often while it dozes, at most every nine minutes.
 */
export const PHONE_PING_SECONDS = 180;

/**
 * How long the server waits without a frame from a phone's link before it
 * takes the link for gone and closes it: past the longest a dozing phone may
 * go between pings.
 */
export const PHONE_SILENCE_SECONDS = 20 * 60;

/** One notification sent over a phone's link: its delivery's id, which the phone's `received` names. */
export const PhoneNotificationId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
).pipe(Schema.brand("PhoneNotificationId"));
export type PhoneNotificationId = typeof PhoneNotificationId.Type;

/**
 * What a phone's link says, as JSON text (`HTTP_PATHS.phoneLink`). `hello`
 * comes first, once: the link's version and the language the app shows, which
 * the server words notifications in. `ping` every `PHONE_PING_SECONDS` while
 * the phone is awake. `received` once the phone has taken a notification,
 * shown or, with notifications blocked on the phone, passed over: its
 * delivery ends. `bye` when the person turns the link off: the server stops
 * keeping notifications for the phone.
 *
 * The server passes over a frame it does not know.
 */
export const PhoneClientFrame = Schema.Union([
  Schema.Struct({ type: Schema.Literal("hello"), protocol: PositiveInt, language: Language }),
  Schema.Struct({ type: Schema.Literal("ping") }),
  Schema.Struct({ type: Schema.Literal("received"), id: PhoneNotificationId }),
  Schema.Struct({ type: Schema.Literal("bye") }),
]);
export type PhoneClientFrame = typeof PhoneClientFrame.Type;

/**
 * What a notification carries for the app beside its title and body: the
 * device it was sent to, which a device that paired again since no longer is,
 * and the entry it is about, in its conversation or room. A tap on it opens
 * that, in a pairing that is still the device's.
 */
export const PhoneNotificationData = Schema.Struct({
  deviceId: DeviceId,
  target: EntryTarget,
  entryId: EntryId,
});
export type PhoneNotificationData = typeof PhoneNotificationData.Type;

/**
 * What the server says on a phone's link, as JSON text. `pong` answers each
 * `ping`. `notify` is one notification to show, worded in the language the
 * phone said: its title and body, the kind that names its Android channel,
 * and what a tap opens. The phone shows it under its entry, so a later one
 * about the same entry, or the same one sent again on a new link, takes the
 * place of the one still shown.
 *
 * A phone passes over a frame it does not know.
 */
export const PhoneServerFrame = Schema.Union([
  Schema.Struct({ type: Schema.Literal("pong") }),
  Schema.Struct({
    type: Schema.Literal("notify"),
    id: PhoneNotificationId,
    kind: NotificationKind,
    title: Schema.String,
    body: Schema.String,
    data: PhoneNotificationData,
  }),
]);
export type PhoneServerFrame = typeof PhoneServerFrame.Type;

/**
 * Why the server closes a phone's link. `revoked`: the device was revoked,
 * so the phone stops dialing. `version`: the link speaks another
 * `PHONE_LINK_PROTOCOL_VERSION`; the phone dials again only once the app
 * changes. `replaced`: the same phone dialed again, and the newer link holds.
 * `silent`: nothing came for `PHONE_SILENCE_SECONDS`. `invalid`: the first
 * frame was not a `hello`.
 */
export const PHONE_CLOSE_CODES = {
  revoked: 4401,
  version: 4426,
  replaced: 4409,
  silent: 4408,
  invalid: 1008,
} as const;
