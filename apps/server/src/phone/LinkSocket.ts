// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  HTTP_PATHS,
  NotAuthenticated,
  PHONE_CLOSE_CODES,
  PhoneClientFrame,
  PhoneServerFrame,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Socket from "effect/socket/Socket";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { credentialOf } from "../RpcSocket.ts";
import { LinkClosed, type PhoneConnection, PhoneLinks } from "./PhoneLinks.ts";

const decodeClientFrame = Schema.decodeUnknownOption(Schema.fromJsonString(PhoneClientFrame));
const encodeServerFrame = Schema.encodeSync(Schema.fromJsonString(PhoneServerFrame));

const refuse = HttpServerResponse.jsonUnsafe(new NotAuthenticated(), { status: 401 });

/**
 * The longest frame a phone says: each is a few dozen characters. A longer
 * one ends the link, below the limit every socket has (`MAX_SOCKET_MESSAGE_BYTES`).
 */
const MAX_FRAME_LENGTH = 1_024;

/**
 * The phone's end of an upgraded socket. A frame that does not decode is
 * passed over; one longer than `MAX_FRAME_LENGTH` hangs up.
 */
const connectionOf = Effect.fnUntraced(function* (socket: Socket.Socket) {
  const writer = yield* socket.writer;
  const reader = yield* socket.reader;
  return {
    send: (frame) =>
      writer.write(encodeServerFrame(frame)).pipe(Effect.mapError(() => new LinkClosed())),
    close: (code) => writer.write(new Socket.CloseEvent(code)).pipe(Effect.ignore),
    incoming: Stream.fromEffectRepeat(reader.pull).pipe(
      Stream.flatMap((chunks) => Stream.fromIterable(chunks)),
      Stream.takeWhile((chunk) => chunk.length <= MAX_FRAME_LENGTH),
      Stream.filterMap((chunk) =>
        typeof chunk === "string"
          ? Result.fromOption(decodeClientFrame(chunk), () => undefined)
          : Result.failVoid,
      ),
      Stream.catchCause(() => Stream.empty),
    ),
  } satisfies PhoneConnection;
});

/**
 * A phone's link at `HTTP_PATHS.phoneLink` (decision 0128), authenticated as
 * the RPC socket is, before the upgrade: the phone's device token as a
 * bearer. It closes at once when the device is revoked. Nothing a
 * notification says is logged.
 */
export const route = HttpRouter.add(
  "GET",
  HTTP_PATHS.phoneLink,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const auth = yield* DeviceAuth;
    const links = yield* PhoneLinks;
    const credential = credentialOf(request);
    if (Option.isNone(credential)) return refuse;
    const device = yield* auth.authenticate(credential.value).pipe(Effect.option);
    if (Option.isNone(device)) return refuse;
    if (request.headers["upgrade"]?.toLowerCase() !== "websocket") {
      return HttpServerResponse.empty({ status: 426 });
    }
    yield* Effect.scoped(
      Effect.gen(function* () {
        const connection = yield* connectionOf(yield* request.upgrade);
        yield* Effect.raceFirst(
          links.serve(device.value, connection),
          auth
            .revoked(device.value)
            .pipe(Effect.andThen(connection.close(PHONE_CLOSE_CODES.revoked))),
        );
      }),
    ).pipe(Effect.ignore);
    return HttpServerResponse.empty();
  }),
);
