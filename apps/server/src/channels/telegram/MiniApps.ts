// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotId,
  type BrowserTabRef,
  type DeviceId,
  type EntryId,
  type MiniAppOpen,
  NotAuthenticated,
  SocketTicket,
  type SocketTicketGrant,
} from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import { DeviceAuth } from "../../auth/DeviceAuth.ts";
import { Telegram } from "./Telegram.ts";

// A Mini App's session (decision 0136): a page of J3 Bots that Telegram
// opened in a bot's Telegram conversation, acting for that bot alone. It is
// held in memory only, as its socket: a page that proves itself gets a
// ticket for the Mini App socket, which opens no other, and the socket closes
// when the session ends.

/**
 * A Mini App's session: the bot it acts for, the linked account's device
 * that opened it, and when what Telegram opened it with stops proving it.
 */
export interface MiniAppSession {
  readonly botId: BotId;
  readonly deviceId: DeviceId;
  readonly provenUntil: DateTime.Utc;
}

/**
 * The tab of a step a session's bot waits on in its browser, which a ticket
 * of `MiniApps.viewTicket` opens to the session alone.
 */
export interface MiniAppTab {
  readonly session: MiniAppSession;
  readonly entryId: EntryId;
  readonly ref: BrowserTabRef;
}

/** The session the Mini App socket's requests act for. */
export class CurrentMiniApp extends Context.Service<CurrentMiniApp, MiniAppSession>()(
  "@j3-bots/server/channels/telegram/MiniApps/CurrentMiniApp",
) {}

/** What a ticket opens: the Mini App socket, or the view of one tab. */
type Opens =
  | { readonly _tag: "socket"; readonly session: MiniAppSession }
  | { readonly _tag: "view"; readonly tab: MiniAppTab };

/** How long a ticket opens the socket, as a paired device's does. */
const TICKET_LIFETIME_MILLIS = 60_000;

/**
 * The most tickets of one bot's Mini Apps not yet spent: a page asks for one
 * as it opens a socket, so a few cover a page and its reconnects. Another
 * drops that bot's oldest.
 */
const MAX_UNSPENT_TICKETS = 8;

const botOf = (opens: Opens): BotId =>
  opens._tag === "socket" ? opens.session.botId : opens.tab.session.botId;

export class MiniApps extends Context.Service<
  MiniApps,
  {
    /**
     * A ticket for the Mini App socket, when what the page gave is
     * Telegram's for the bot (`Telegram.openMiniApp`). It works once, within
     * a minute.
     */
    readonly open: (request: MiniAppOpen) => Effect.Effect<SocketTicketGrant, NotAuthenticated>;
    /** The session a ticket was given for. A ticket works once, and on no other socket. */
    readonly authenticate: (ticket: string) => Effect.Effect<MiniAppSession, NotAuthenticated>;
    /**
     * A ticket for the Mini App's view of a tab (`HTTP_PATHS.telegramMiniAppBrowser`),
     * for the session alone. It works once, within a minute, and on no other socket.
     */
    readonly viewTicket: (tab: MiniAppTab) => Effect.Effect<SocketTicketGrant>;
    /** The tab a view's ticket was given for. */
    readonly authenticateView: (ticket: string) => Effect.Effect<MiniAppTab, NotAuthenticated>;
    /**
     * Completes once the session ends: its device is revoked, the account is
     * unlinked, its bot is taken off Telegram, or the hour of what Telegram
     * opened it with is over, after which the page proves itself anew or
     * Telegram opens it again. At once if it already has.
     */
    readonly ended: (session: MiniAppSession) => Effect.Effect<void>;
  }
>()("@j3-bots/server/channels/telegram/MiniApps") {}

export const layer = Layer.effect(
  MiniApps,
  Effect.gen(function* () {
    const telegram = yield* Telegram;
    const auth = yield* DeviceAuth;
    const random = yield* SecureRandom.SecureRandom;
    const tickets = new Map<string, { readonly opens: Opens; readonly expiresAt: number }>();

    const grant = Effect.fn("MiniApps.grant")(function* (opens: Opens) {
      const now = yield* Clock.currentTimeMillis;
      const botId = botOf(opens);
      const unspent: Array<string> = [];
      for (const [value, ticket] of tickets) {
        if (ticket.expiresAt <= now) tickets.delete(value);
        else if (botOf(ticket.opens) === botId) unspent.push(value);
      }
      // Oldest first, as the map keeps them in the order they were given.
      for (const value of unspent.slice(0, Math.max(0, unspent.length - MAX_UNSPENT_TICKETS + 1))) {
        tickets.delete(value);
      }
      const ticket = SocketTicket.make(Base64Url.encode(yield* random.randomBytes(32)));
      const expiresAt = now + TICKET_LIFETIME_MILLIS;
      tickets.set(ticket, { opens, expiresAt });
      return { ticket, expiresAt: DateTime.makeUnsafe(expiresAt) } satisfies SocketTicketGrant;
    });

    /** What a ticket opens, once: it is spent whatever it opens. */
    const redeem = Effect.fn("MiniApps.redeem")(function* (value: string) {
      const ticket = tickets.get(value);
      tickets.delete(value);
      if (ticket === undefined || ticket.expiresAt <= (yield* Clock.currentTimeMillis)) {
        return yield* new NotAuthenticated();
      }
      return ticket.opens;
    });

    const open = Effect.fn("MiniApps.open")(function* (request: MiniAppOpen) {
      const { deviceId, provenUntil } = yield* telegram.openMiniApp(
        request.botId,
        request.initData,
      );
      return yield* grant({
        _tag: "socket",
        session: { botId: request.botId, deviceId, provenUntil },
      });
    });

    const authenticate = Effect.fn("MiniApps.authenticate")(function* (value: string) {
      const opens = yield* redeem(value);
      if (opens._tag !== "socket") return yield* new NotAuthenticated();
      return opens.session;
    });

    const viewTicket = (tab: MiniAppTab) => grant({ _tag: "view", tab });

    const authenticateView = Effect.fn("MiniApps.authenticateView")(function* (value: string) {
      const opens = yield* redeem(value);
      if (opens._tag !== "view") return yield* new NotAuthenticated();
      return opens.tab;
    });

    const ended = (session: MiniAppSession) =>
      Effect.raceAllFirst([
        auth.revoked(session.deviceId),
        telegram.miniAppEnded(session.botId, session.deviceId),
        Effect.flatMap(DateTime.now, (now) =>
          Effect.sleep(Duration.max(DateTime.distance(now, session.provenUntil), Duration.zero)),
        ),
      ]);

    return MiniApps.of({ open, authenticate, viewTicket, authenticateView, ended });
  }),
).pipe(Layer.provide(SecureRandom.layerWebCrypto));
