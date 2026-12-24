// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as LogLevel from "effect/LogLevel";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { type ErrorCaught, errorCaughtOf } from "./errors.ts";
import { OwnCode } from "./OwnCode.ts";

/** The most reports that wait for usage data to be up and take them; past it, new ones are dropped. */
const MAX_WAITING = 100;

/**
 * The defects the server survived, each as what usage data tells of it. The
 * code that catches one logs it as an error with its cause, so the log is
 * where they are all found: what is logged is a report, and no caller makes
 * one. An expected failure, which has no defect in its cause, is not one.
 */
export class CaughtErrors extends Context.Service<
  CaughtErrors,
  { readonly reports: Stream.Stream<ErrorCaught> }
>()("@j3-bots/server/telemetry/CaughtErrors") {}

/** Adds the reports to the loggers already in place, for everything built with this layer. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const own = yield* OwnCode;
    const waiting = yield* Queue.dropping<ErrorCaught>(MAX_WAITING);
    const logger = Logger.make<unknown, void>(({ logLevel, cause }) => {
      if (!LogLevel.isGreaterThanOrEqualTo(logLevel, "Error")) return;
      for (const reason of cause.reasons) {
        if (Cause.isDieReason(reason)) {
          Queue.offerUnsafe(waiting, errorCaughtOf(own, reason.defect, "defect"));
        }
      }
    });
    return Layer.merge(
      Logger.layer([logger], { mergeWithExisting: true }),
      Layer.succeed(CaughtErrors, CaughtErrors.of({ reports: Stream.fromQueue(waiting) })),
    );
  }),
);
