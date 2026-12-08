// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import {
  type CommandsOfManifest,
  manifestCommands,
  parseShortcut,
  recordedShortcut,
  shortcutOf,
  shortcutShown,
  shortcutText,
} from "./extensionShortcuts.ts";
import type { PressedKey } from "./shortcuts.ts";

const press = (key: string, code: string, held: Partial<PressedKey> = {}): PressedKey => ({
  key,
  code,
  ctrl: false,
  meta: false,
  shift: false,
  alt: false,
  ...held,
});

/** A shortcut's text, as kept, or why `text` is none. */
const parsed = (text: string, platform: "mac" | "linux" = "linux", media = true) => {
  const shortcut = parseShortcut(text, platform, media);
  return typeof shortcut === "string" ? shortcut : shortcutText(shortcut);
};

/** The commands of `manifest` on Linux, as `name: shortcut`, or the error Chrome gives. */
const commandsOf = (manifest: CommandsOfManifest, platform: "mac" | "linux" = "linux") => {
  const read = manifestCommands(manifest, platform);
  if (read._tag === "invalid") return read.message;
  return read.commands.map(
    (command) =>
      `${command.name}: ${command.suggested === null ? "" : shortcutText(command.suggested)}${command.global ? " (global)" : ""}`,
  );
};

describe("an extension's shortcut, as Chrome reads one", () => {
  it("takes Ctrl, Alt or ⌘ with one key, and Shift only with one of them", () => {
    assert.strictEqual(parsed("Ctrl+Shift+Y"), "Ctrl+Shift+Y");
    assert.strictEqual(parsed("Shift + Alt + Comma"), "Alt+Shift+Comma");
    assert.strictEqual(parsed("Alt+PageDown"), "Alt+PageDown");
    for (const text of [
      "Y",
      "Shift+Y",
      "Ctrl+Alt+Y",
      "Ctrl+y",
      "Ctrl+F1",
      "Ctrl+Y+Z",
      "Ctrl+Shift+Alt+Y",
    ])
      assert.strictEqual(parsed(text), "malformed", text);
  });

  it("takes ⌘ only on a Mac, and never with Alt", () => {
    assert.strictEqual(parsed("Command+Shift+Y", "mac"), "Command+Shift+Y");
    assert.strictEqual(parsed("Command+Y"), "malformed");
    assert.strictEqual(parsed("Command+Alt+Y", "mac"), "malformed");
  });

  it("takes a media key alone, and only for a command of the extension's own", () => {
    assert.strictEqual(parsed("MediaPlayPause"), "MediaPlayPause");
    assert.strictEqual(parsed("Ctrl+MediaPlayPause"), "mediaWithModifier");
    assert.strictEqual(parsed("Shift+MediaPlayPause"), "malformed");
    assert.strictEqual(parsed("MediaPlayPause", "linux", false), "malformed");
  });

  it("shows a shortcut with a Mac's signs there, and as Chrome writes it elsewhere", () => {
    const shortcut = { ctrl: true, alt: false, shift: true, command: true, key: "Up" };
    assert.strictEqual(shortcutShown(shortcut, "mac"), "⌃⇧⌘↑");
    assert.strictEqual(
      shortcutShown({ ...shortcut, command: false, key: "Comma" }, "windows"),
      "Ctrl+Shift+,",
    );
  });
});

describe("a manifest's commands, as Chrome reads them", () => {
  it("suggests a system's own key, else the default, with a Mac's Ctrl as ⌘", () => {
    const manifest = {
      commands: {
        open: {
          description: "Open",
          suggested_key: { default: "Ctrl+Shift+Y", mac: "MacCtrl+Shift+Y", windows: "Alt+Y" },
        },
        save: { description: "Save", suggested_key: "Ctrl+Shift+S" },
      },
    };
    assert.deepStrictEqual(commandsOf(manifest), ["open: Ctrl+Shift+Y", "save: Ctrl+Shift+S"]);
    assert.deepStrictEqual(commandsOf(manifest, "mac"), [
      "open: Ctrl+Shift+Y",
      "save: Command+Shift+S",
    ]);
  });

  it("gives an extension with a button the command that presses it, with no shortcut", () => {
    assert.deepStrictEqual(commandsOf({ action: {} }), ["_execute_action: "]);
    assert.deepStrictEqual(
      commandsOf({ action: {}, commands: { _execute_action: { suggested_key: "Alt+Shift+P" } } }),
      ["_execute_action: Alt+Shift+P"],
    );
    // One for a button it has not, or a name of its own that begins with `_`, is left out.
    assert.deepStrictEqual(
      commandsOf({
        commands: {
          _execute_action: { suggested_key: "Alt+Shift+P" },
          _mine: { description: "Mine" },
          run: { description: "Run", global: true },
        },
      }),
      ["run:  (global)"],
    );
  });

  it("refuses a manifest whose commands are not ones, in Chrome's words", () => {
    assert.strictEqual(
      commandsOf({ commands: { b: { description: "B" }, a: {} } }),
      "Invalid value for 'commands[1].description'.",
    );
    assert.strictEqual(
      commandsOf({ commands: { run: { description: "Run", suggested_key: "Ctrl+Alt+R" } } }),
      "Invalid value for 'commands[1].default': Ctrl+Alt+R.",
    );
    assert.strictEqual(
      commandsOf({ commands: { run: { description: "Run", suggested_key: "Command+R" } } }),
      "Invalid value for 'commands[1].suggested_key': Command key is not supported. Note: Ctrl means Command on Mac.",
    );
    assert.strictEqual(
      commandsOf({
        commands: { run: { description: "Run", suggested_key: { windows: "Ctrl+Shift+R" } } },
      }),
      "Could not find key specification for 'command[1].suggested_key': Either specify a key for 'linux', or specify a default key.",
    );
    assert.strictEqual(
      commandsOf({
        commands: {
          run: { description: "Run", suggested_key: { default: "Ctrl+R", amiga: "Ctrl+R" } },
        },
      }),
      "Unknown platform for 'command[1]': amiga. Valid values are: 'windows', 'mac' 'chromeos', 'linux' and 'default'.",
    );
    // A mistake for another system is refused here too, so it shows on any.
    assert.strictEqual(
      commandsOf({
        commands: { run: { description: "Run", suggested_key: { default: "Ctrl+R", mac: "R" } } },
      }),
      "Invalid value for 'commands[1].mac': R.",
    );
  });

  it("refuses a fifth shortcut, media keys apart", () => {
    const five = Object.fromEntries(
      ["1", "2", "3", "4", "5"].map((digit) => [
        `c${digit}`,
        { description: digit, suggested_key: `Ctrl+Shift+${digit}` },
      ]),
    );
    assert.strictEqual(
      commandsOf({ commands: five }),
      "Too many shortcuts specified for 'commands': The maximum is 4.",
    );
    assert.strictEqual(
      commandsOf({
        commands: { ...five, c5: { description: "5", suggested_key: "MediaNextTrack" } },
      }).length,
      5,
    );
  });
});

describe("a shortcut pressed", () => {
  it("is its key by where it is when Option or Shift makes the key another character", () => {
    const optionY = shortcutOf(press("Á", "KeyY", { alt: true, shift: true }), "mac");
    assert.strictEqual(optionY && shortcutText(optionY), "Alt+Shift+Y");
    const shiftOne = shortcutOf(press("!", "Digit1", { ctrl: true, shift: true }), "linux");
    assert.strictEqual(shiftOne && shortcutText(shiftOne), "Ctrl+Shift+1");
    assert.isNull(shortcutOf(press("F1", "F1", { ctrl: true }), "linux"));
  });

  it("is refused where the person types one as Chrome's shortcuts page refuses it", () => {
    const typed = (pressed: PressedKey) => {
      const shortcut = recordedShortcut(pressed, "linux");
      return typeof shortcut === "string" ? shortcut : shortcutText(shortcut);
    };
    assert.strictEqual(typed(press("Y", "KeyY", { ctrl: true, shift: true })), "Ctrl+Shift+Y");
    assert.strictEqual(typed(press("y", "KeyY", { ctrl: true, alt: true })), "ctrlAndAlt");
    assert.strictEqual(typed(press("Y", "KeyY", { shift: true })), "needsModifier");
    assert.strictEqual(typed(press("Control", "ControlLeft", { ctrl: true })), "needsKey");
    assert.strictEqual(typed(press("MediaPlayPause", "MediaPlayPause")), "MediaPlayPause");
  });
});
