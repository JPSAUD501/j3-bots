// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { type ErrorSource, errorReport, isOwn } from "./errorReport.ts";

const APP = "https://j3.home.example/assets/";
const source: ErrorSource = {
  process: "web",
  severity: "defect",
  ownFile: (location) =>
    location.startsWith(APP) ? `web/${location.slice(APP.length)}` : undefined,
};

const errorWith = (message: string, frames: ReadonlyArray<string>, options?: ErrorOptions) => {
  const error = new TypeError(message, options);
  error.stack = [`TypeError: ${message}`, ...frames].join("\n");
  return error;
};

const frame = { file: "web/Shell-abcd1234.js", line: 1, column: 20 };

describe("the report of an error", () => {
  it.each([
    ["Chromium", `    at draw (${APP}Shell-abcd1234.js:1:20)`],
    ["Chromium, unnamed", `    at ${APP}Shell-abcd1234.js:1:20`],
    ["Chromium, in an async function", `    at async draw (${APP}Shell-abcd1234.js:1:20)`],
    ["Hermes", `    at draw (address at ${APP}Shell-abcd1234.js:1:20)`],
  ])("reads a stack of %s", (_engine, line) => {
    expect(errorReport(errorWith("no", [line]), source).properties.errors).toEqual([
      { type: "TypeError", frames: [frame] },
    ]);
  });

  it("reads a stack of Firefox and Safari, which has no message in it", () => {
    const error = new TypeError("no");
    error.stack = `draw@${APP}Shell-abcd1234.js:1:20\n`;
    expect(errorReport(error, source).properties.errors[0]?.frames).toEqual([frame]);
  });

  it("says nothing of a message, even one that reads as a stack, nor of a file of another's", () => {
    const secret = "Ana's plan\n    at secret (/home/ana/plan.js:1:2)";
    const report = errorReport(
      errorWith(
        secret,
        [
          `    at draw (${APP}Shell-abcd1234.js:1:20)`,
          "    at x (chrome-extension://ana/x.js:1:2)",
        ],
        { cause: errorWith(secret, [], { cause: "ana@example.com" }) },
      ),
      source,
    );
    expect(JSON.stringify(report)).not.toMatch(/ana/i);
    expect(report.properties).toMatchObject({
      foreignFrames: "1",
      errors: [{ frames: [frame] }, { type: "TypeError", frames: [] }, { type: "other" }],
    });
  });

  it("is not J3 Bots' own when none of its files is in it", () => {
    const error = errorWith("no", ["    at x (chrome-extension://ana/x.js:1:2)"]);
    expect(isOwn(errorReport(error, source))).toBe(false);
  });
});
