// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  COMPUTER_ANSWER_LENGTH,
  COMPUTER_CLOSE_CODES,
  ComputerServerFrame,
  HTTP_PATHS,
  NotAuthenticated,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Socket from "effect/socket/Socket";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { credentialOf } from "../RpcSocket.ts";
import { type ComputerConnection, ComputerLinks, LinkClosed } from "./ComputerLinks.ts";

const encodeServerFrame = Schema.encodeSync(Schema.fromJsonString(ComputerServerFrame));

const refuse = HttpServerResponse.jsonUnsafe(new NotAuthenticated(), { status: 401 });

/**
 * The computer's end of an upgraded socket. A frame in binary, or longer
 * than any answer may be (`COMPUTER_ANSWER_LENGTH`), ends the link;
 * `ComputerLinks` holds each frame to what its kind may be.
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
      Stream.takeWhile(
        (chunk): chunk is string =>
          typeof chunk === "string" && chunk.length <= COMPUTER_ANSWER_LENGTH,
      ),
      Stream.catchCause(() => Stream.empty),
    ),
  } satisfies ComputerConnection;
});

/**
 * A computer's link at `HTTP_PATHS.computerLink` (decision 0143),
 * authenticated as the phone's is, before the upgrade: the desktop app's
 * device token as a bearer. It closes at once when the device is revoked.
 * Nothing a command or a file says is logged.
 */
export const route = HttpRouter.add(
  "GET",
  HTTP_PATHS.computerLink,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const auth = yield* DeviceAuth;
    const links = yield* ComputerLinks;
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
            .pipe(Effect.andThen(connection.close(COMPUTER_CLOSE_CODES.revoked))),
        );
      }),
    ).pipe(Effect.ignore);
    return HttpServerResponse.empty();
  }),
);
