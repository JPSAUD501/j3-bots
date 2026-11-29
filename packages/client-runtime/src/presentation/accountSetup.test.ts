// SPDX-License-Identifier: AGPL-3.0-or-later
import { ModelId } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  accountPatch,
  addedVariable,
  keptVariables,
  noAccountEdits,
  typedVariableValue,
} from "./accountSetup.ts";

const setup = {
  enabled: true,
  added: true,
  binaryPath: null,
  launchArguments: "",
  home: "/srv/j3/providers/claude-code_work",
};

describe("accountPatch", () => {
  it("sends only what changed, and says when the change ends what the account runs", () => {
    expect(accountPatch("Work", setup, { ...noAccountEdits, name: " Work " })).toEqual({
      _tag: "unchanged",
    });
    expect(accountPatch("Work", setup, { ...noAccountEdits, name: "Personal" })).toEqual({
      _tag: "changes",
      changes: { name: "Personal" },
      rebuild: false,
    });
    expect(
      accountPatch("Work", setup, {
        ...noAccountEdits,
        binaryPath: " /opt/claude/bin/claude ",
        launchArguments: "--chrome",
      }),
    ).toEqual({
      _tag: "changes",
      changes: { binaryPath: "/opt/claude/bin/claude", launchArguments: "--chrome" },
      rebuild: true,
    });
  });

  it("clears a chosen executable when its field is emptied", () => {
    const chosen = { ...setup, binaryPath: "/opt/claude/bin/claude" };
    expect(accountPatch("Work", chosen, { ...noAccountEdits, binaryPath: "  " })).toEqual({
      _tag: "changes",
      changes: { binaryPath: null },
      rebuild: true,
    });
  });

  it("refuses an empty name, a path that is not absolute, and arguments on two lines", () => {
    expect(
      accountPatch("Work", setup, {
        ...noAccountEdits,
        name: " ",
        binaryPath: "bin/claude",
        launchArguments: "--a\n--b",
      }),
    ).toEqual({
      _tag: "invalid",
      fields: new Set(["name", "binaryPath", "launchArguments"]),
    });
    expect(
      accountPatch("Work", setup, { ...noAccountEdits, binaryPath: "C:\\Tools\\claude.exe" }),
    ).toMatchObject({ _tag: "changes" });
  });

  it("keeps a variable's value the form never saw, and sends a list only once it changed", () => {
    const withVariables = {
      ...setup,
      variables: ["TOKEN"],
      customModels: [ModelId.make("local-model")],
    };
    expect(
      accountPatch("Work", withVariables, {
        ...noAccountEdits,
        variables: [{ row: 0, saved: true, name: "TOKEN", value: null }],
        customModels: [" local-model ", ""],
      }),
    ).toEqual({ _tag: "unchanged" });
    const patch = accountPatch("Work", withVariables, {
      ...noAccountEdits,
      variables: [
        { row: 0, saved: true, name: "TOKEN", value: null },
        { row: 1, saved: false, name: "PROXY", value: "http://127.0.0.1:8080" },
      ],
    });
    expect(patch).toMatchObject({ _tag: "changes", rebuild: true });
    if (patch._tag !== "changes") return;
    expect(patch.changes.variables?.map(({ name, value }) => [name, value === null])).toEqual([
      ["TOKEN", true],
      ["PROXY", false],
    ]);
  });

  it("keeps a saved value when its field is emptied again, and a new row empty", () => {
    const [saved] = keptVariables({ ...setup, variables: ["TOKEN"] });
    if (saved === undefined) return expect.unreachable();
    expect(typedVariableValue(typedVariableValue(saved, "x"), "").value).toBeNull();
    const added = addedVariable([saved]);
    expect(added.row).toBe(1);
    expect(typedVariableValue(typedVariableValue(added, "x"), "").value).toBe("");
  });

  it("refuses a variable named twice, a name no shell takes, and a value kept for a new name", () => {
    const row = (name: string, value: string | null) => ({ row: 0, saved: false, name, value });
    for (const variables of [
      [row("A", "1"), { ...row("A", "2"), row: 1 }],
      [row("1A", "1")],
      [row("NEW", null)],
      [row("EMPTY", "")],
    ]) {
      expect(accountPatch("Work", setup, { ...noAccountEdits, variables })).toEqual({
        _tag: "invalid",
        fields: new Set(["variables"]),
      });
    }
  });
});
