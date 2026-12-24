// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { Durability } from "./persistence/Durability.ts";
import { pathOf } from "./system/Ports.ts";

const READING: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Holds every answer of the routes beside it until what the request wrote is
 * on the disk, except a `GET`'s and those of `reads`, the paths whose other
 * methods write nothing that must last. A disk that refuses is answered 503:
 * whoever asked, such as the sender of a webhook, tries again.
 */
export const durableAnswers = (reads: ReadonlyArray<string>) =>
  HttpRouter.middleware(
    Effect.gen(function* () {
      const durability = yield* Durability;
      return (httpApp) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const response = yield* httpApp;
          if (READING.has(request.method) || reads.includes(pathOf(request.url))) return response;
          return yield* durability.patiently.pipe(
            Effect.as(response),
            Effect.catchTag("NotOnDisk", () =>
              Effect.succeed(HttpServerResponse.empty({ status: 503 })),
            ),
          );
        });
    }),
    { global: true },
  );
