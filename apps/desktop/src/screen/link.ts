// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import {
  HTTP_PATHS,
  SCREEN_CLOSE_CODES,
  SCREEN_PING_SECONDS,
  SCREEN_SILENCE_SECONDS,
  ScreenClientFrame,
  ScreenServerFrame,
} from "@j3-bots/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";

// The link a bot on this screen runs over (decision 0192): the app dials the
// person's server with the device's token, says which bot, and then sends the
// screen and gets the bot's commands. One that drops is not dialed again by
// itself: whatever ran on it is over, and only the person starts something new.

const OPEN_TIMEOUT = Duration.seconds(10);

const encodeFrame = Schema.encodeSync(Schema.fromJsonString(ScreenClientFrame));
const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(ScreenServerFrame));

/**
 * How a link ended: the server no longer takes this device, speaks another
 * version, or gave the device's place to another link of it; or it dropped.
 */
export type LinkEnd = "revoked" | "version" | "replaced" | "dropped";

const endOf = ({ reason }: Socket.SocketError): LinkEnd => {
  if (reason._tag !== "SocketCloseError") return "dropped";
  switch (reason.code) {
    case SCREEN_CLOSE_CODES.revoked:
      return "revoked";
    // The server took this app's `hello` for none.
    case SCREEN_CLOSE_CODES.invalid:
    case SCREEN_CLOSE_CODES.version:
      return "version";
    case SCREEN_CLOSE_CODES.replaced:
      return "replaced";
    default:
      return "dropped";
  }
};

/** The server never took the link up. */
export class LinkNotOpened extends Schema.TaggedError<LinkNotOpened>()("LinkNotOpened", {}) {}

export interface ScreenLink {
  readonly say: (frame: ScreenClientFrame) => Effect.Effect<void>;
}

export interface LinkOptions {
  readonly origin: string;
  readonly token: Redacted.Redacted<string>;
  readonly hello: Extract<ScreenClientFrame, { readonly type: "hello" }>;
  /** Takes each of the server's frames, in order: the next waits for it. */
  readonly heard: (frame: ScreenServerFrame) => Effect.Effect<void>;
  /** The link ended by itself. */
  readonly ended: (end: LinkEnd) => Effect.Effect<void>;
}

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/;

/** Whether pictures of the screen may go to `origin`: encrypted, or never leaving this computer. */
export const carriesPictures = (origin: string): boolean => {
  const { protocol, hostname } = new URL(origin);
  return protocol === "https:" || LOOPBACK.test(hostname);
};

const linkUrl = (origin: string): string => {
  const url = new URL(HTTP_PATHS.screenLink, origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.href;
};

/** Opens the link, its `hello` said, until the scope closes, which says `bye`. */
export const openLink = Effect.fn("screen.openLink")(
  function* (
    options: LinkOptions,
  ): Effect.fn.Return<
    ScreenLink,
    LinkNotOpened | Socket.SocketError,
    Scope.Scope | Socket.WebSocketConstructor
  > {
    const socket = yield* Socket.makeWebSocket(linkUrl(options.origin), {
      headers: { authorization: `Bearer ${Redacted.value(options.token)}` },
      openTimeout: OPEN_TIMEOUT,
    });
    const writer = yield* socket.writer;
    const reader = yield* socket.reader;
    const say = (frame: ScreenClientFrame) => writer.write(encodeFrame(frame)).pipe(Effect.ignore);
    yield* writer.write(encodeFrame(options.hello));
    yield* Effect.addFinalizer(() => say({ type: "bye" }));
    yield* say({ type: "ping" }).pipe(
      Effect.delay(Duration.seconds(SCREEN_PING_SECONDS)),
      Effect.forever,
      Effect.forkScoped,
    );
    yield* Effect.gen(function* () {
      while (true) {
        // The server answers each `ping`: one that stays silent is out of reach.
        const chunks = yield* reader.pull.pipe(
          Effect.timeout(Duration.seconds(SCREEN_SILENCE_SECONDS)),
        );
        for (const chunk of chunks) {
          const frame = typeof chunk === "string" ? decodeFrame(chunk) : Option.none();
          if (Option.isSome(frame)) yield* options.heard(frame.value);
        }
      }
    }).pipe(
      Effect.catch((error) =>
        options.ended(error._tag === "SocketError" ? endOf(error) : "dropped"),
      ),
      Effect.forkScoped,
    );
    return { say };
  },
  Effect.mapError(() => new LinkNotOpened()),
  Effect.provide(NodeSocket.layerWebSocketConstructor),
);
