// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SentTelemetryEvent, TelemetryError, TelemetryFrame } from "@j3-bots/contracts";
import type { ErrorCaught } from "./errors.ts";

type Exception = Extract<SentTelemetryEvent, { readonly event: "$exception" }>["properties"];
type SentError = Exception["$exception_list"][number];

const sentFrame = ({ file, line, column }: TelemetryFrame) =>
  ({
    platform: "custom",
    lang: "javascript",
    function: `${file}:${line}:${column}`,
    filename: file,
    lineno: line,
    colno: column,
    resolved: false,
    in_app: true,
  }) as const;

/** An error report as PostHog's error tracking takes one: its `$exception` event. */
export const asException = ({ properties: { errors, ...report } }: ErrorCaught) => ({
  event: "$exception" as const,
  properties: {
    ...report,
    $exception_list: errors.map(({ type, frames }: TelemetryError): SentError => ({
      type,
      value: "",
      mechanism: { handled: report.severity !== "fatal", synthetic: false },
      // PostHog reads a stack from its outermost call to where the error was.
      ...(frames.length === 0
        ? {}
        : { stacktrace: { type: "raw", frames: frames.toReversed().map(sentFrame) } }),
    })),
  },
});
