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

/** Takes what a cause holds: nothing outside a server that has `layer`. */
const Taker = Context.Reference<(cause: Cause.Cause<unknown>) => void>(
  "@j3-bots/server/telemetry/CaughtErrors/Taker",
  { defaultValue: () => () => undefined },
);

/**
 * Reports the defects of a cause its caller logs without, as it can quote
 * what a person wrote (`logs/failureTag.ts`): a report drops all of that.
 */
export const report = (cause: Cause.Cause<unknown>): Effect.Effect<void> =>
  Effect.map(Taker, (take) => take(cause));

/** Adds the reports to the loggers already in place, for everything built with this layer. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const own = yield* OwnCode;
    const waiting = yield* Queue.dropping<ErrorCaught>(MAX_WAITING);
    const take = (cause: Cause.Cause<unknown>) => {
      for (const reason of cause.reasons) {
        if (Cause.isDieReason(reason)) {
          Queue.offerUnsafe(waiting, errorCaughtOf(own, reason.defect, "defect"));
        }
      }
    };
    const logger = Logger.make<unknown, void>(({ logLevel, cause }) => {
      if (LogLevel.isGreaterThanOrEqualTo(logLevel, "Error")) take(cause);
    });
    return Layer.mergeAll(
      Logger.layer([logger], { mergeWithExisting: true }),
      Layer.succeed(Taker, take),
      Layer.succeed(CaughtErrors, CaughtErrors.of({ reports: Stream.fromQueue(waiting) })),
    );
  }),
);
