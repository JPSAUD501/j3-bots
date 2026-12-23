// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  HTTP_PATHS,
  NotAuthenticated,
  SCREEN_CLOSE_CODES,
  SCREEN_FRAME_LENGTH,
  ScreenServerFrame,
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
import { LinkClosed, type ScreenConnection, ScreenRuns } from "./ScreenRuns.ts";

const encodeServerFrame = Schema.encodeSync(Schema.fromJsonString(ScreenServerFrame));

const refuse = HttpServerResponse.jsonUnsafe(new NotAuthenticated(), { status: 401 });

/**
 * The app's end of an upgraded socket. A frame in binary, or longer than any
 * may be (`SCREEN_FRAME_LENGTH`), ends the link.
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
          typeof chunk === "string" && chunk.length <= SCREEN_FRAME_LENGTH,
      ),
      Stream.catchCause(() => Stream.empty),
    ),
  } satisfies ScreenConnection;
});

/**
 * A screen link at `HTTP_PATHS.screenLink` (decision 0192), authenticated as
 * the computer's is, before the upgrade: the desktop app's device token as a
 * bearer. It closes at once when the device is revoked. Nothing it carries is
 * logged, and no picture or sound is written anywhere.
 */
export const route = HttpRouter.add(
  "GET",
  HTTP_PATHS.screenLink,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const auth = yield* DeviceAuth;
    const runs = yield* ScreenRuns;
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
          runs.serve(device.value, connection),
          auth
            .revoked(device.value)
            .pipe(Effect.andThen(connection.close(SCREEN_CLOSE_CODES.revoked))),
        );
      }),
    ).pipe(Effect.ignore);
    return HttpServerResponse.empty();
  }),
);
