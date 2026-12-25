// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type ClientTelemetryEvent,
  countBucket,
  MAX_ERROR_CHAIN,
  MAX_ERROR_FRAMES,
  type TelemetryErrorCode,
} from "@j3-bots/contracts";

// What an error a client met becomes before anything keeps it: its type, and
// where in J3 Bots' own files it was. Its message is never read into it. The
// server checks each again (its telemetry/errors.ts, which this mirrors).
// Runs on V8, SpiderMonkey, JavaScriptCore and Hermes, and in a process that
// is dying, so it needs nothing of Effect.

/** An event a client tells, as JSON. */
export type ClientReport = (typeof ClientTelemetryEvent)["Encoded"];
export type ErrorReport = Extract<ClientReport, { readonly event: "error.caught" }>;

export interface ErrorSource {
  readonly process: ErrorReport["properties"]["process"];
  /** `fatal` when it ends the process. */
  readonly severity: ErrorReport["properties"]["severity"];
  /** J3 Bots' name for the file a stack calls `location`, or undefined for any other's file. */
  readonly ownFile: (location: string) => string | undefined;
  /** Whether a code an error carries is one of the closed list; left out where no error has them. */
  readonly isCode?: (code: unknown) => code is TelemetryErrorCode;
}

const TYPE = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
/** V8's and Hermes': `at name (file:line:column)`, or `at file:line:column`. */
const AT_FRAME = /^\s+at (?:.*? \((?:address at )?(.+)|(?:async )?(.+)):(\d+):(\d+)\)?$/;
const AT = /^\s+at /m;
/** Firefox's and Safari's: `name@file:line:column`. */
const NAMED_FRAME = /^[^@]*@(.+)():(\d+):(\d+)$/;
/** How deep a chain of causes is read for a code: the system's error is often its last. */
const MAX_DEPTH = 8;

const property = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null && name in value
    ? Reflect.get(value, name)
    : undefined;

const isType = (name: unknown): name is string => typeof name === "string" && TYPE.test(name);

const typeOf = (error: unknown): string =>
  [property(error, "_tag"), property(error, "name")].find(isType) ?? "other";

/** The lines of `error`'s stack that are frames: a message can hold lines that look like them. */
const stackLines = (error: unknown): { lines: ReadonlyArray<string>; frame: RegExp } => {
  const stack = property(error, "stack");
  if (typeof stack !== "string") return { lines: [], frame: AT_FRAME };
  if (!AT.test(stack)) {
    return { lines: stack.split("\n").filter((line) => line.includes("@")), frame: NAMED_FRAME };
  }
  const message = property(error, "message");
  const at = typeof message === "string" ? stack.indexOf(message) : -1;
  const after = typeof message === "string" && at !== -1 ? stack.slice(at + message.length) : stack;
  return { lines: after.split("\n").filter((line) => AT.test(line)), frame: AT_FRAME };
};

const chainOf = (error: unknown): ReadonlyArray<unknown> => {
  const chain: Array<unknown> = [error];
  let next = property(error, "cause");
  while (next !== undefined && next !== null && chain.length < MAX_DEPTH && !chain.includes(next)) {
    chain.push(next);
    next = property(next, "cause");
  }
  return chain;
};

const reduced = (error: unknown, { ownFile, isCode }: ErrorSource) => {
  const chain = chainOf(error);
  let foreign = 0;
  const errors = chain.slice(0, MAX_ERROR_CHAIN).map((each) => {
    const { lines, frame } = stackLines(each);
    const frames = lines.flatMap((line) => {
      const [, called, bare, lineNumber, column] = frame.exec(line) ?? [];
      const file = ownFile(called ?? bare ?? "");
      return file === undefined ? [] : [{ file, line: Number(lineNumber), column: Number(column) }];
    });
    foreign += lines.length - frames.length;
    return { type: typeOf(each), frames: frames.slice(0, MAX_ERROR_FRAMES) };
  });
  const code =
    isCode === undefined ? undefined : chain.map((each) => property(each, "code")).find(isCode);
  return { errors, code: code ?? null, foreign };
};

/**
 * The report of `error`. Never throws: one that cannot be read, as a getter
 * of its own that fails, is told as one of no known type.
 */
export const errorReport = (error: unknown, source: ErrorSource): ErrorReport => {
  const read = (() => {
    try {
      return reduced(error, source);
    } catch {
      return { errors: [{ type: "other", frames: [] }], code: null, foreign: 0 };
    }
  })();
  return {
    event: "error.caught",
    properties: {
      process: source.process,
      severity: source.severity,
      code: read.code,
      foreignFrames: countBucket(read.foreign),
      repeats: "0",
      errors: read.errors,
    },
  };
};

/** Whether any of J3 Bots' own code is in the stack of what `report` tells. */
export const isOwn = (report: ErrorReport): boolean =>
  report.properties.errors.some(({ frames }) => frames.length > 0);
