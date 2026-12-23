// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { claudeModel, codexModels } from "./choice.ts";

describe("the models a bot on the screen runs on", () => {
  it.each([
    [["claude-opus-5-6", "claude-sonnet-5-5", "claude-sonnet-5-6"], "claude-sonnet-5-6"],
    [["claude-sonnet-5-10", "claude-sonnet-5-9"], "claude-sonnet-5-10"],
    [["claude-sonnet-5-5-20260901", "claude-sonnet-4-5"], "claude-sonnet-5-5-20260901"],
    [["claude-haiku-6", "claude-opus-5-5", "claude-opus-5-6"], "claude-opus-5-6"],
    [["claude-haiku-6", "my-sonnet"], null],
  ])("of Claude's %j, are %s", (offered, expected) => {
    assert.strictEqual(claudeModel(offered), expected);
  });

  it.each([
    [["gpt-6.1-terra", "gpt-6.3-astra"], { hearing: "gpt-6.3-astra", seeing: "gpt-6.1-terra" }],
    [["gpt-6.3-astra", "gpt-6-luna"], { hearing: "gpt-6.3-astra", seeing: "gpt-6.3-astra" }],
    [["gpt-6.1-terra"], { hearing: null, seeing: "gpt-6.1-terra" }],
    [["gpt-6-luna"], null],
  ])("of Codex's %j, are %j", (offered, expected) => {
    assert.deepStrictEqual(codexModels(offered), expected);
  });
});
