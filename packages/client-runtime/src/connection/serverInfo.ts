// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ServerInfo } from "@j3-bots/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as ServerHttp from "./http.ts";

/** As long as any other request to the server is waited for. */
const REQUEST_TIMEOUT = Duration.seconds(10);

/**
 * What the server at `origin` says it is (`/api/server`, which needs no
 * pairing), or null when it does not answer with that: for a page shown
 * before any pairing, such as the one that sets up the Android app. Through
 * `fetch`, with redirects refused as for every request of the runtime.
 */
export const readServerInfo = (origin: URL): Promise<ServerInfo | null> =>
  Effect.runPromise(
    ServerHttp.make(origin, REQUEST_TIMEOUT).pipe(
      Effect.flatMap((http) => http.serverInfo),
      Effect.orElseSucceed(() => null),
      Effect.provide(ServerHttp.refuseRedirects.pipe(Layer.provide(FetchHttpClient.layer))),
    ),
  );
