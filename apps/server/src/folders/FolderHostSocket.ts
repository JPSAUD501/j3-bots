// SPDX-License-Identifier: AGPL-3.0-or-later
import { FOLDER_HOST_PROTOCOL_VERSION, HTTP_PATHS, NotAuthenticated } from "@j3-bots/contracts";
import { folderHostOnSocket } from "@j3-bots/folders";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { credentialOf } from "../RpcSocket.ts";
import { FolderHosts } from "./FolderHosts.ts";

const refuse = HttpServerResponse.jsonUnsafe(new NotAuthenticated(), { status: 401 });

/**
 * The folder host socket at `HTTP_PATHS.folderHost` (decision 0130): a
 * desktop app dials it with its device token as a bearer, and the server
 * lists and reads the folders the person picked on that computer over it,
 * for as long as it stays open. A host that says it is another device's,
 * or that speaks another version of the protocol, is closed before it is
 * asked anything; so is one whose device is revoked. Nothing the socket
 * carries is logged, but the protocol version of a hello that speaks
 * another.
 */
export const route = HttpRouter.add(
  "GET",
  HTTP_PATHS.folderHost,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const auth = yield* DeviceAuth;
    const hosts = yield* FolderHosts;
    const credential = credentialOf(request).pipe(
      Option.filter((found) => found._tag === "bearer"),
    );
    if (Option.isNone(credential)) return refuse;
    const device = yield* auth.authenticate(credential.value).pipe(Effect.option);
    if (Option.isNone(device)) return refuse;
    if (request.headers["upgrade"]?.toLowerCase() !== "websocket") {
      return HttpServerResponse.empty({ status: 426 });
    }
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { host, hello } = yield* folderHostOnSocket(yield* request.upgrade);
        const said = yield* hello;
        if (said.device !== device.value) {
          return yield* Effect.logWarning("A folder host said it was another computer's");
        }
        if (said.protocol !== FOLDER_HOST_PROTOCOL_VERSION) {
          return yield* Effect.logWarning("A folder host speaks another version of the protocol", {
            protocol: said.protocol,
          });
        }
        const attached = yield* hosts.attach(device.value, host);
        // A call that never ends while the socket lives: it fails once the socket goes.
        const linked = Stream.runDrain(host.changes([])).pipe(Effect.ignore);
        yield* Effect.raceAll([attached.ended, auth.revoked(device.value), linked]);
      }),
    ).pipe(Effect.ignore);
    return HttpServerResponse.empty();
  }),
);
