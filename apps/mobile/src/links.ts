// SPDX-License-Identifier: AGPL-3.0-or-later
import type { OpenedNotification } from "@j3-bots/client-runtime/presentation";
import {
  AppPairingLink,
  BotId,
  DeviceId,
  type PairingLinkTarget,
  parseUrl,
  RoomId,
  RoutineId,
} from "@j3-bots/contracts";
import Constants from "expo-constants";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * What a link the app makes opens: a bot's conversation, or a routine's
 * runs. A Direct Share shortcut and a widget open the app through one.
 */
export type BotLink =
  | { readonly _tag: "bot"; readonly botId: BotId }
  | { readonly _tag: "routine"; readonly botId: BotId; readonly routineId: RoutineId };

/**
 * What a link into the app opens: one the app made, or what a notification
 * the phone's link showed is about, for the pairing it was sent to. The
 * phone's link writes that one itself (`modules/phone-link`, Notices.kt), as
 * `open/notification/<device>/conversation/<bot>` or
 * `open/notification/<device>/room/<room>`. Android hands the app the link it
 * was opened with.
 */
export type AppLink =
  | BotLink
  | { readonly _tag: "notification"; readonly opened: OpenedNotification };

const PATH = "open";

/** The link that opens `target`, under the app's link scheme. */
export const appLink = (scheme: string, target: BotLink): string => {
  const parts =
    target._tag === "bot" ? ["bot", target.botId] : ["routine", target.botId, target.routineId];
  return `${scheme}://${PATH}/${parts.map(encodeURIComponent).join("/")}`;
};

const decodeBotId = Schema.decodeUnknownOption(BotId);
const decodeRoutineId = Schema.decodeUnknownOption(RoutineId);
const decodeDeviceId = Schema.decodeUnknownOption(DeviceId);
const decodeRoomId = Schema.decodeUnknownOption(RoomId);

/** A notification's link: the pairing it was sent to, then its conversation or room. */
const notificationOf = (parts: ReadonlyArray<string | null>): AppLink | null => {
  const [device, kind, id, ...more] = parts;
  const pairing = Option.getOrNull(decodeDeviceId(device));
  if (pairing === null || more.length > 0) return null;
  const botId = kind === "conversation" ? Option.getOrNull(decodeBotId(id)) : null;
  if (botId !== null) {
    return { _tag: "notification", opened: { pairing, target: { _tag: "conversation", botId } } };
  }
  const roomId = kind === "room" ? Option.getOrNull(decodeRoomId(id)) : null;
  if (roomId !== null) {
    return { _tag: "notification", opened: { pairing, target: { _tag: "room", roomId } } };
  }
  return null;
};

const segment = (part: string): string | null => {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
};

/** What `url` opens, when it is one of the app's own links under `scheme`; null for any other. */
export const appLinkOf = (scheme: string, url: string): AppLink | null => {
  const prefix = `${scheme}://${PATH}/`;
  if (!url.startsWith(prefix)) return null;
  const parts = url.slice(prefix.length).split("/").map(segment);
  if (parts[0] === "notification") return notificationOf(parts.slice(1));
  const [kind, bot, routine, ...more] = parts;
  if (more.length > 0) return null;
  const botId = Option.getOrNull(decodeBotId(bot));
  if (botId === null) return null;
  if (kind === "bot" && routine === undefined) return { _tag: "bot", botId };
  const routineId = Option.getOrNull(decodeRoutineId(routine));
  if (kind === "routine" && routineId !== null) return { _tag: "routine", botId, routineId };
  return null;
};

const Scheme = Schema.String.check(Schema.isMinLength(1));

/** The app's link scheme, which each variant has its own of (app.config.ts). */
export const appScheme = (): string | null =>
  Option.getOrNull(Schema.decodeUnknownOption(Scheme)(Constants.expoConfig?.scheme));

/**
 * A link that asks the app to pair with a server (`<scheme>://pair?server=…#<code>`,
 * as a web page opens it to set the app up), or one in that shape the app
 * cannot read, as a link cut short or a wrong code: the app says so rather
 * than open nothing.
 */
export type PairLink =
  | { readonly _tag: "pair"; readonly target: PairingLinkTarget }
  | { readonly _tag: "unreadable" };

/** `url` as a pairing link under `scheme`; null when it is another link, or none of the app's. */
export const pairLinkOf = (scheme: string, url: string): PairLink | null => {
  const isPairing = Option.exists(
    parseUrl(url),
    (parsed) => parsed.protocol === `${scheme}:` && parsed.host === "pair",
  );
  if (!isPairing) return null;
  return Option.match(Schema.decodeUnknownOption(AppPairingLink(scheme))(url), {
    onNone: (): PairLink => ({ _tag: "unreadable" }),
    onSome: (target): PairLink => ({ _tag: "pair", target }),
  });
};
