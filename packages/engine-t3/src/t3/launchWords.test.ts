// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { launchWords } from "./launchWords.ts";

describe("launchWords", () => {
  it.each([
    ["", []],
    ["  --a   b\t", ["--a", "b"]],
    [`-c 'model="x y"' --name="two words"`, ["-c", 'model="x y"', "--name=two words"]],
    [`--empty '' ""`, ["--empty", "", ""]],
    [String.raw`C:\tools\x a\ b "q\"\\" 'k\'`, [String.raw`C:\tools\x`, "a b", 'q"\\', "k\\"]],
  ])("splits %j as the engine does", (line, words) => {
    assert.deepStrictEqual(launchWords(line), words);
  });
});
