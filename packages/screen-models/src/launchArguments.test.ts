// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { takenArguments } from "./launchArguments.ts";

describe("the operator's launch arguments", () => {
  it("lose a refused option with its values, however many and however written", () => {
    assert.deepStrictEqual(
      takenArguments(
        [
          "-c",
          "a=b",
          "--tools",
          "x",
          "y",
          "--log=/tmp/log",
          "--prompt=Be brief",
          "--go",
          "- Be kind",
          "--max",
          "5",
        ],
        new Set(["--tools", "--prompt", "--go"]),
      ),
      ["-c", "a=b", "--log=/tmp/log", "--max", "5"],
    );
  });
});
