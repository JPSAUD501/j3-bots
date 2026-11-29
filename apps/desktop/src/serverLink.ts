// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the store of certificates Node's sockets trust is Node's own setting.
import * as NodeTls from "node:tls";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Socket from "effect/socket/Socket";
import { HTTP_PATHS } from "@j3-bots/contracts";
import { electronFetch } from "./electronFetch.ts";

// What the desktop app serves a server elsewhere over a socket it dials:
// its browser, on the page host socket (decision 0110), and the folders the
// person picked in it, on the folder host socket (decision 0130). The app
// dials with its device token and answers the server's calls on it, for as
// long as the app is signed in there. A link that drops is dialed again,
// waiting longer each time it fails at once.

/** The first wait after a link that failed at once, doubled up to the longest. */
const FIRST_WAIT = Duration.seconds(1);
const LONGEST_WAIT = Duration.seconds(30);
/** A link that lasted this long was a good one: the next failure waits the first wait again. */
const GOOD_LINK = Duration.seconds(30);
const OPEN_TIMEOUT = Duration.seconds(10);

/** The socket at `path` of the server at `origin` (`http(s)://host[:port]`). */
const socketUrl = (origin: string, path: string): string => {
  const url = new URL(path, origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.href;
};

/** The wait before dialing again, after a link that lasted `lasted` and the wait before it. */
const nextWait = (lasted: Duration.Duration, previous: Duration.Duration | null) =>
  previous === null || Duration.isGreaterThanOrEqualTo(lasted, GOOD_LINK)
    ? FIRST_WAIT
    : Duration.min(Duration.times(previous, 2), LONGEST_WAIT);

/** Whether the server at `origin` no longer takes `token`: its socket ticket says so. */
export const refusesToken = (origin: string, token: Redacted.Redacted<string>) =>
  Effect.promise(() =>
    electronFetch(new URL(HTTP_PATHS.socketTicket, origin).href, {
      method: "POST",
      headers: { authorization: `Bearer ${Redacted.value(token)}` },
    }).then(
      (response) => response.status === 401,
      () => false,
    ),
  );

/**
 * Makes Node's sockets, the link among them, trust what the system trusts
 * besides Node's own authorities, as the page and Electron's `net` do: a
 * server whose certificate an organisation's own authority signed is
 * reached too. The link is Node's WebSocket, since Electron's network stack
 * has none that sends a header; it goes straight to the server, never
 * through the system's proxy. For the whole main process, once, at start.
 */
export const trustSystemCertificates = Effect.sync(() =>
  NodeTls.setDefaultCACertificates([
    ...NodeTls.getCACertificates("default"),
    ...NodeTls.getCACertificates("system"),
  ]),
);

/**
 * Dials the socket at `path` of the server at `origin`, signed in with
 * `token`, and `serve`s it until it ends, then again, until interrupted.
 * When a link ends, `refused` says whether the server no longer takes the
 * token; if so, `onRefused` runs and the link stops, since dialing again
 * would be refused too.
 */
export const linkToServer = <End>(options: {
  readonly origin: string;
  readonly path: string;
  readonly token: Redacted.Redacted<string>;
  /** Answers the server's calls on one socket, until it ends, with why. */
  readonly serve: (socket: Socket.Socket) => Effect.Effect<End>;
  readonly refused: Effect.Effect<boolean>;
  readonly onRefused: Effect.Effect<void>;
  /** Told how each link ended, for the app's log. */
  readonly ended?: ((end: End) => Effect.Effect<void>) | undefined;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    const url = socketUrl(options.origin, options.path);
    let wait: Duration.Duration | null = null;
    while (true) {
      const began = yield* Clock.currentTimeMillis;
      const socket = yield* Socket.makeWebSocket(url, {
        headers: { authorization: `Bearer ${Redacted.value(options.token)}` },
        openTimeout: OPEN_TIMEOUT,
      });
      const end = yield* options.serve(socket);
      if (options.ended !== undefined) yield* options.ended(end);
      if (yield* options.refused) return yield* options.onRefused;
      const lasted = Duration.millis((yield* Clock.currentTimeMillis) - began);
      wait = nextWait(lasted, wait);
      yield* Effect.sleep(wait);
    }
  }).pipe(Effect.provide(NodeSocket.layerWebSocketConstructor));
