// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { BrowserExtensionId } from "@j3-bots/contracts";
import { type ManifestCommand, parseShortcut } from "@j3-bots/desktop-bridge/extensionShortcuts";
import {
  commandChosen,
  commandScoped,
  commandsForgotten,
  commandsLoaded,
  type KeptCommand,
} from "./extensionCommands.ts";

const first = BrowserExtensionId.make("a".repeat(32));
const second = BrowserExtensionId.make("b".repeat(32));

const command = (name: string, suggested: string | null, global = false): ManifestCommand => {
  const shortcut = suggested === null ? null : parseShortcut(suggested, "linux", true);
  if (typeof shortcut === "string") throw new Error(`${suggested} is no shortcut`);
  return { name, description: name, suggested: shortcut, global };
};

/** Each command's keys, as `extension's-first-letter command: keys`, with `(global)`. */
const keys = (kept: ReadonlyArray<KeptCommand> | string) =>
  typeof kept === "string"
    ? kept
    : kept.map(
        (each) =>
          `${each.extension[0]} ${each.command}: ${each.shortcut ?? ""}${each.global ? " (global)" : ""}`,
      );

describe("an extension's commands, as they load", () => {
  it("take the extension's suggestion, unless another command has those keys", () => {
    const one = commandsLoaded([], first, [command("open", "Alt+Shift+O")], "linux");
    const two = commandsLoaded(one, second, [command("other", "Alt+Shift+O")], "linux");
    assert.deepStrictEqual(keys(two), ["a open: Alt+Shift+O", "b other: "]);
  });

  it("take none of the browser's shortcuts, and a global one only as Ctrl+Shift and a digit", () => {
    const loaded = commandsLoaded(
      [],
      first,
      [
        command("find", "Ctrl+F"),
        command("anywhere", "Ctrl+Shift+5", true),
        command("elsewhere", "Alt+Shift+E", true),
        command("play", "MediaPlayPause"),
      ],
      "linux",
    );
    assert.deepStrictEqual(keys(loaded), [
      "a find: ",
      "a anywhere: Ctrl+Shift+5 (global)",
      "a elsewhere:  (global)",
      "a play: MediaPlayPause",
    ]);
    // A media key is shared.
    assert.deepStrictEqual(
      keys(commandsLoaded(loaded, second, [command("play", "MediaPlayPause")], "linux")).at(-1),
      "b play: MediaPlayPause",
    );
  });

  it("follow a new suggestion, but keep the person's choice and drop a command that went", () => {
    const loaded = commandsLoaded(
      [],
      first,
      [
        command("open", "Alt+Shift+O"),
        command("save", "Alt+Shift+S"),
        command("gone", "Alt+Shift+G"),
      ],
      "linux",
    );
    const chosen = commandChosen(loaded, first, "save", "Ctrl+Shift+Y", "linux");
    assert.notStrictEqual(typeof chosen, "string");
    if (typeof chosen === "string") return;
    const updated = commandsLoaded(
      chosen,
      first,
      [command("open", "Alt+Shift+P"), command("save", "Alt+Shift+Q")],
      "linux",
    );
    assert.deepStrictEqual(keys(updated), ["a open: Alt+Shift+P", "a save: Ctrl+Shift+Y"]);
  });
});

describe("the person's choice of keys", () => {
  const loaded = commandsLoaded(
    commandsLoaded([], first, [command("open", "Alt+Shift+O")], "linux"),
    second,
    [command("other", null), command("_execute_action", null)],
    "linux",
  );

  it("takes the keys from the command that had them", () => {
    assert.deepStrictEqual(keys(commandChosen(loaded, second, "other", "Alt+Shift+O", "linux")), [
      "a open: ",
      "b other: Alt+Shift+O",
      "b _execute_action: ",
    ]);
  });

  it("is refused for the browser's own tab and window keys, which come first", () => {
    assert.strictEqual(commandChosen(loaded, second, "other", "Ctrl+T", "linux"), "reserved");
    assert.strictEqual(commandChosen(loaded, second, "other", "Ctrl+Alt+T", "linux"), "invalid");
    assert.strictEqual(
      commandChosen(loaded, second, "_execute_action", "MediaPlayPause", "linux"),
      "invalid",
    );
    // One of the browser's that is not its tabs' or windows' is the extension's to take.
    assert.notStrictEqual(
      typeof commandChosen(loaded, second, "other", "Ctrl+D", "linux"),
      "string",
    );
  });

  it("is global only for a command of the extension's own, and forgotten with the extension", () => {
    const scoped = commandScoped(
      commandScoped(loaded, second, "other", true),
      second,
      "_execute_action",
      true,
    );
    assert.deepStrictEqual(keys(scoped), [
      "a open: Alt+Shift+O",
      "b other:  (global)",
      "b _execute_action: ",
    ]);
    assert.deepStrictEqual(keys(commandsForgotten(scoped, second)), ["a open: Alt+Shift+O"]);
  });
});
