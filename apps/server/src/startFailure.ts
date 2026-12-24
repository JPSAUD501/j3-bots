// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Predicate from "effect/Predicate";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import { CliError } from "effect/cli";
import { portStateOf } from "./system/Ports.ts";

/**
 * The exit status of a start the server refused (sysexits' `EX_CONFIG`): its
 * configuration, its home or its database is not one this release may run
 * on, and a start with nothing changed is refused again. Whatever runs the
 * server (the desktop app) shows the message and does not start it again;
 * after any other failure it may.
 */
const START_REFUSED = 78;

/**
 * The failures of a start that only the operator can clear. A home another
 * server holds (`ServerAlreadyRunning`) is not one: that server may be one
 * still stopping, or an update copying the databases, and a later start
 * passes once it lets go.
 */
const REFUSALS: ReadonlySet<string> = new Set([
  "ConfigRefused",
  "ConfigFileInvalid",
  "ConfigFileUnreadable",
  "HomeNotPrivate",
  "HomeNotWritable",
  "HomeBlocked",
  "RollbackUnfinished",
  "EngineDataNewer",
  "OldVaultUnopened",
]);

/**
 * Whether `error` refuses the start: one of `REFUSALS`; a database a newer
 * release migrated (the migrator's `BadState`); or a port the configuration
 * names that another program holds, that is not this machine's, or that this
 * user may not listen on (`Ports.ListenFailed`), none of which a start with
 * nothing changed would clear. A listen that failed otherwise may pass.
 */
const isRefusal = (error: { readonly _tag: string }) =>
  REFUSALS.has(error._tag) ||
  (error._tag === "MigrationError" &&
    Predicate.hasProperty(error, "kind") &&
    error.kind === "BadState") ||
  (error._tag === "ListenFailed" &&
    Predicate.hasProperty(error, "code") &&
    typeof error.code === "string" &&
    portStateOf(error.code)._tag !== "failed");

/** A start the server refused, shown as its own message and ended with `START_REFUSED`. */
class StartRefused extends Schema.TaggedError<StartRefused>()("StartRefused", {
  refusal: Schema.String,
}) {
  override readonly [Runtime.errorExitCode] = START_REFUSED;

  override get message(): string {
    return this.refusal;
  }

  override get [CliError.userMessage](): string {
    return this.refusal;
  }
}

/** How a start that failed with `error` ends: refused, or as any other failure. */
export const startFailure = (error: { readonly _tag: string; readonly message: string }) =>
  isRefusal(error)
    ? new StartRefused({ refusal: error.message })
    : new CliError.UserError({ cause: error, userMessage: error.message });

/**
 * What a start that failed with `failure`, as `startFailure` gives it, died
 * of; undefined for one the server refused, which ended as it should.
 */
export const diedOf = (failure: unknown): unknown => {
  if (Schema.is(StartRefused)(failure)) return undefined;
  return Schema.is(CliError.UserError)(failure) ? failure.cause : failure;
};
