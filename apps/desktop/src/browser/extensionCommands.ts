// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserExtensionId } from "@j3-bots/contracts";
import {
  browserShortcutAt,
  globalSuggestionAllowed,
  isActionCommand,
  isMediaShortcut,
  type ManifestCommand,
  parseShortcut,
  reservedByBrowser,
  type ShortcutPlatform,
  shortcutText,
} from "@j3-bots/desktop-bridge/extensionShortcuts";
import * as Schema from "effect/Schema";

// Which keys each extension's commands have (decision 0179), kept as
// Chromium's `CommandService` keeps them (**Read** in Chromium d56fffe30446,
// `chrome/browser/extensions/commands/command_service.cc`): an extension's
// suggestion is given where it takes no other's keys and, for a command of
// the browser's, none of the browser's own; the person's choice outlasts the
// extension's updates and takes its keys from any other command. Plain
// functions of what is kept, for the main process to keep.

/**
 * One command's keys, as kept. `shortcut`: as Chrome writes them
 * (`shortcutText`), or none. `suggested`: what the extension suggested when
 * it last loaded; `suggestionTaken`: whether a suggestion or the person's
 * choice was ever given it, which tells the person's choice from the
 * extension's (Chromium's `suggested_key_was_assigned`).
 */
export const KeptCommand = Schema.Struct({
  extension: BrowserExtensionId,
  command: Schema.String.check(Schema.isMaxLength(256)),
  shortcut: Schema.NullOr(Schema.String.check(Schema.isMaxLength(64))),
  global: Schema.Boolean,
  suggested: Schema.NullOr(Schema.String.check(Schema.isMaxLength(64))),
  suggestionTaken: Schema.Boolean,
});
export type KeptCommand = typeof KeptCommand.Type;

/** The most commands kept, for every extension together. */
export const MAX_KEPT_COMMANDS = 5_000;

const same = (a: KeptCommand, extension: BrowserExtensionId, command: string) =>
  a.extension === extension && a.command === command;

/** Whether the person chose `kept`'s keys: ones other than the extension's suggestion. */
const choseByPerson = (kept: KeptCommand): boolean =>
  kept.suggestionTaken ? kept.shortcut !== kept.suggested : kept.shortcut !== null;

/**
 * Whether the extension's suggestion may be given `command` by itself
 * (Chromium's `CanAutoAssign`): a media key always, as several commands may
 * share one; a global one only as Ctrl+Shift and a digit, and never one that
 * presses a button; any other never as one of the browser's own shortcuts.
 */
const mayTakeSuggestion = (command: ManifestCommand, platform: ShortcutPlatform) => {
  const { suggested } = command;
  if (suggested !== null && isMediaShortcut(suggested)) return true;
  if (command.global)
    return (
      !isActionCommand(command.name) &&
      suggested !== null &&
      globalSuggestionAllowed(suggested, platform)
    );
  return suggested === null || browserShortcutAt(suggested, platform) === null;
};

/** Whether another command than `extension`'s `command` has `shortcut`, which only a media key may share. */
const takenElsewhere = (
  kept: ReadonlyArray<KeptCommand>,
  extension: BrowserExtensionId,
  command: string,
  shortcut: string,
) => kept.some((each) => each.shortcut === shortcut && !same(each, extension, command));

/**
 * The keys after `extension` loads with `commands`, as Chromium's
 * `UpdateKeybindings` gives them as an extension installs or updates: the
 * extension's own keys follow its suggestion as long as the person chose
 * none, and those of a command it no longer has go, unless the person chose
 * them.
 */
export const commandsLoaded = (
  kept: ReadonlyArray<KeptCommand>,
  extension: BrowserExtensionId,
  commands: ReadonlyArray<ManifestCommand>,
  platform: ShortcutPlatform,
): ReadonlyArray<KeptCommand> => {
  const names = new Set(commands.map((command) => command.name));
  let next = kept.filter(
    (each) => each.extension !== extension || names.has(each.command) || choseByPerson(each),
  );
  for (const command of commands) {
    const before = next.find((each) => same(each, extension, command.name));
    const suggested = command.suggested === null ? null : shortcutText(command.suggested);
    const media = command.suggested !== null && isMediaShortcut(command.suggested);
    const takes =
      (before === undefined || !choseByPerson(before)) &&
      mayTakeSuggestion(command, platform) &&
      (suggested === null || media || !takenElsewhere(next, extension, command.name, suggested));
    const entry: KeptCommand = takes
      ? {
          extension,
          command: command.name,
          shortcut: suggested,
          global: command.global,
          suggested,
          suggestionTaken: true,
        }
      : {
          extension,
          command: command.name,
          shortcut: before?.shortcut ?? null,
          global: before?.global ?? command.global,
          suggested,
          suggestionTaken: before?.suggestionTaken ?? false,
        };
    next = [...next.filter((each) => !same(each, extension, command.name)), entry];
  }
  return next;
};

/** Why the person's keys for a command were refused: not a shortcut, or one of the browser's that comes first. */
export type ShortcutRefusal = "invalid" | "reserved";

/**
 * The keys after the person gives `extension`'s `command` the shortcut
 * `text` (Chrome's text), or takes its keys away (`null`). Any other command
 * that had them loses them, unless they are a media key.
 */
export const commandChosen = (
  kept: ReadonlyArray<KeptCommand>,
  extension: BrowserExtensionId,
  command: string,
  text: string | null,
  platform: ShortcutPlatform,
): ReadonlyArray<KeptCommand> | ShortcutRefusal => {
  const before = kept.find((each) => same(each, extension, command));
  if (before === undefined) return "invalid";
  if (text === null)
    return kept.map((each) =>
      same(each, extension, command) ? { ...each, shortcut: null, suggestionTaken: true } : each,
    );
  const shortcut = parseShortcut(text, platform, !isActionCommand(command));
  if (typeof shortcut === "string") return "invalid";
  if (reservedByBrowser(shortcut, platform)) return "reserved";
  const canonical = shortcutText(shortcut);
  const media = isMediaShortcut(shortcut);
  return kept.map((each) => {
    if (same(each, extension, command))
      return { ...each, shortcut: canonical, suggestionTaken: true };
    if (!media && each.shortcut === canonical) return { ...each, shortcut: null };
    return each;
  });
};

/**
 * The keys after the person has `extension`'s `command` work while the
 * browser is not in front too, or only in it. A command that presses the
 * extension's button works only in the browser.
 */
export const commandScoped = (
  kept: ReadonlyArray<KeptCommand>,
  extension: BrowserExtensionId,
  command: string,
  global: boolean,
): ReadonlyArray<KeptCommand> =>
  global && isActionCommand(command)
    ? kept
    : kept.map((each) => (same(each, extension, command) ? { ...each, global } : each));

/** The keys without `extension`'s, which was removed. */
export const commandsForgotten = (
  kept: ReadonlyArray<KeptCommand>,
  extension: BrowserExtensionId,
): ReadonlyArray<KeptCommand> => kept.filter((each) => each.extension !== extension);
