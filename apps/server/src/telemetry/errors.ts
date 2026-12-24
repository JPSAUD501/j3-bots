// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- a stack is reduced where Effect cannot run, in a process that is dying.
import * as NodePath from "node:path";
import * as NodeUrl from "node:url";
import {
  countBucket,
  MAX_ERROR_CHAIN,
  MAX_ERROR_FRAMES,
  type TelemetryError,
  TelemetryErrorCode,
  TelemetryErrorType,
  type TelemetryEvent,
  type TelemetryFrame,
} from "@j3-bots/contracts";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { OwnCode } from "./OwnCode.ts";

// What an error becomes before anything keeps or sends it: its type, a code
// from a closed list, and the positions of its stack in this copy's own
// bundles. Its message is dropped here, first of all.

type Own = OwnCode["Service"];
export type ErrorCaught = Extract<TelemetryEvent, { readonly event: "error.caught" }>;

const OTHER = TelemetryErrorType.make("other");
const isErrorType = Schema.is(TelemetryErrorType);
const isErrorCode = Schema.is(TelemetryErrorCode);

/** `name` as an error's type, when J3 Bots' own code or its platform gives errors it. */
const knownErrorType = (own: Own, name: unknown): TelemetryErrorType | undefined =>
  isErrorType(name) && own.errorTypes.has(name) ? name : undefined;

const property = (value: unknown, name: string): unknown =>
  Predicate.hasProperty(value, name) ? value[name] : undefined;

const typeOf = (own: Own, error: unknown): TelemetryErrorType =>
  knownErrorType(own, property(error, "_tag")) ??
  knownErrorType(own, property(error, "name")) ??
  OTHER;

/** SQLite's primary result codes that have a name in `TelemetryErrorCode`. */
const SQLITE_CODES: Readonly<Record<number, TelemetryErrorCode>> = {
  1: "SQLITE_ERROR",
  3: "SQLITE_PERM",
  5: "SQLITE_BUSY",
  6: "SQLITE_LOCKED",
  7: "SQLITE_NOMEM",
  8: "SQLITE_READONLY",
  10: "SQLITE_IOERR",
  11: "SQLITE_CORRUPT",
  13: "SQLITE_FULL",
  14: "SQLITE_CANTOPEN",
  17: "SQLITE_SCHEMA",
  19: "SQLITE_CONSTRAINT",
  26: "SQLITE_NOTADB",
};

const codeOf = (error: unknown): TelemetryErrorCode | null => {
  const code = property(error, "code");
  if (isErrorCode(code)) return code;
  // Node's own SQLite gives the result code apart, extended: its low byte is the primary one.
  const sqlite = property(error, "errcode");
  if (typeof sqlite !== "number") return null;
  return SQLITE_CODES[sqlite & 0xff] ?? null;
};

/** A frame of a stack as V8 prints it: `at name (file:line:column)`, or `at file:line:column`. */
const FRAME = /^\s+at (?:.*? \((.+)|(?:async )?(.+)):(\d+):(\d+)\)?$/;
const ANY_FRAME = /^\s+at /;

const ownFrame = (own: Own, line: string): TelemetryFrame | undefined => {
  const [, called, bare, lineNumber, column] = FRAME.exec(line) ?? [];
  const location = called ?? bare;
  if (own.bundles === null || location === undefined) return undefined;
  let file = location;
  if (location.startsWith("file:")) {
    try {
      file = NodeUrl.fileURLToPath(location);
    } catch {
      return undefined;
    }
  }
  const name = NodePath.basename(file);
  if (NodePath.dirname(file) !== own.bundles.folder || !own.bundles.files.has(name)) {
    return undefined;
  }
  return { file: `server/${name}`, line: Number(lineNumber), column: Number(column) };
};

/** The lines of `error`'s stack after its message, which could hold lines that look like frames. */
const stackLines = (error: unknown): ReadonlyArray<string> => {
  const stack = property(error, "stack");
  if (typeof stack !== "string") return [];
  const message = property(error, "message");
  const at = typeof message === "string" ? stack.indexOf(message) : -1;
  const after = at === -1 || typeof message !== "string" ? stack : stack.slice(at + message.length);
  return after.split("\n").filter((line) => ANY_FRAME.test(line));
};

/** How deep a chain of causes is read for a code: the system's error is often its last. */
const MAX_DEPTH = 8;

const chainOf = (error: unknown): ReadonlyArray<unknown> => {
  const chain: Array<unknown> = [];
  let next = error;
  while (next !== undefined && next !== null && chain.length < MAX_DEPTH && !chain.includes(next)) {
    chain.push(next);
    next = property(next, "cause");
  }
  return chain.length === 0 ? [error] : chain;
};

/**
 * The report of `error`, which the server's own code threw. Never throws: an
 * error that cannot be read (a getter of its own that fails) is told as one
 * of no known type.
 */
export const errorCaughtOf = (
  own: Own,
  error: unknown,
  severity: ErrorCaught["properties"]["severity"],
): ErrorCaught => {
  const caught = (
    errors: ReadonlyArray<TelemetryError>,
    code: TelemetryErrorCode | null,
    foreign: number,
  ): ErrorCaught => ({
    event: "error.caught",
    properties: {
      process: "server",
      severity,
      code,
      foreignFrames: countBucket(foreign),
      repeats: "0",
      errors,
    },
  });
  try {
    const chain = chainOf(error);
    let foreign = 0;
    const errors = chain.slice(0, MAX_ERROR_CHAIN).map((each): TelemetryError => {
      const lines = stackLines(each);
      const frames = lines.flatMap((line) => ownFrame(own, line) ?? []);
      foreign += lines.length - frames.length;
      return { type: typeOf(own, each), frames: frames.slice(0, MAX_ERROR_FRAMES) };
    });
    const code = chain.map(codeOf).find((each) => each !== null) ?? null;
    return caught(errors, code, foreign);
  } catch {
    return caught([{ type: OTHER, frames: [] }], null, 0);
  }
};

/**
 * What a client reported, with each type this copy does not know as `other`:
 * a client's word is checked again before it is kept or sent.
 */
export const checkedErrors = (
  own: Own,
  errors: ReadonlyArray<TelemetryError>,
): ReadonlyArray<TelemetryError> =>
  errors.map((each) => ({ ...each, type: knownErrorType(own, each.type) ?? OTHER }));
