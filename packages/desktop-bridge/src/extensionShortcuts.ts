// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BrowserShortcut,
  browserShortcutOf,
  type PressedKey,
  shortcutIsReserved,
} from "./shortcuts.ts";

// An extension's keyboard shortcuts (`commands` in its manifest), read as
// Chromium reads them: the keys a shortcut may have, how a manifest suggests
// one for each system, what makes a manifest's commands invalid, and the
// text a shortcut is kept and shown as (**Read** in Chromium d56fffe30446,
// `extensions/common/command.cc`, `ui/base/accelerators/command.cc` and
// `extensions/common/api/commands/commands_handler.cc`). Plain functions, for
// the desktop app's main process and the page that changes the shortcuts.

/** The system a shortcut is for: a Mac has ⌘, and its Ctrl is `MacCtrl` in a manifest. */
export type ShortcutPlatform = "mac" | "windows" | "linux";

/** The keys a shortcut may end in, besides A to Z and 0 to 9, by the names Chrome gives them. */
const NAMED_KEYS = new Set([
  "Comma",
  "Period",
  "Up",
  "Down",
  "Left",
  "Right",
  "Insert",
  "Delete",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Space",
  "Tab",
]);
/** The media keys, which take no modifier and which only a command of the extension's own may have. */
const MEDIA_KEYS = new Set(["MediaNextTrack", "MediaPlayPause", "MediaPrevTrack", "MediaStop"]);

/**
 * A shortcut: its modifiers and its key. `ctrl` is the Control key, also on
 * a Mac; `command` is a Mac's ⌘; `alt` is Alt, a Mac's Option.
 */
export interface ExtensionShortcut {
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly command: boolean;
  /** `A` to `Z`, `0` to `9`, one of `NAMED_KEYS` or of `MEDIA_KEYS`. */
  readonly key: string;
}

/** Whether `shortcut` ends in a media key. */
export const isMediaShortcut = (shortcut: ExtensionShortcut): boolean =>
  MEDIA_KEYS.has(shortcut.key);

/** Whether `key` is one a shortcut may end in, a media key only where `media` allows it. */
const isShortcutKey = (key: string, media: boolean) =>
  /^[A-Z0-9]$/.test(key) || NAMED_KEYS.has(key) || (media && MEDIA_KEYS.has(key));

/**
 * Whether `shortcut`'s modifiers make one: Ctrl, Alt or ⌘ (but a media key
 * needs none), Shift only with one of them, and Alt never with Ctrl or ⌘,
 * which is AltGr on many keyboards.
 */
const validModifiers = (shortcut: ExtensionShortcut) => {
  const { ctrl, alt, shift, command } = shortcut;
  if (!isMediaShortcut(shortcut) && !ctrl && !alt && !shift && !command) return false;
  if (alt && (ctrl || command)) return false;
  return !shift || ctrl || alt || command;
};

/** Why a shortcut's text is not one: not a shortcut at all, or a media key with a modifier. */
export type ShortcutFault = "malformed" | "mediaWithModifier";

/**
 * The shortcut `text` names, as Chromium's `Command::ParseImpl` reads it for
 * `platform`: modifiers and one key, joined by `+`, each by its name and its
 * case. `media`: whether it may be a media key, which a command that presses
 * the extension's button may not have.
 */
export const parseShortcut = (
  text: string,
  platform: ShortcutPlatform | "chromeos",
  media: boolean,
): ExtensionShortcut | ShortcutFault => {
  const tokens = text.split("+").map((token) => token.trim());
  // Ctrl, Shift and a key, or ⌘ and one more on a Mac: Ctrl with Alt is never one.
  if (tokens.length === 0 || tokens.length > 3) return "malformed";
  let ctrl = false;
  let alt = false;
  let shift = false;
  let command = false;
  let key: string | null = null;
  for (const token of tokens) {
    if (token === "Ctrl") ctrl = true;
    else if (token === "Alt") alt = true;
    else if (token === "Shift") shift = true;
    else if (token === "Command") {
      if (platform !== "mac") return "malformed";
      command = true;
    } else if (token === "Search") {
      // A Chromebook's Search key is its ⌘.
      if (platform !== "chromeos") return "malformed";
      command = true;
    } else if (key === null && isShortcutKey(token, media)) key = token;
    else return "malformed";
  }
  if (key === null) return "malformed";
  const shortcut = { ctrl, alt, shift, command, key };
  if (!validModifiers(shortcut)) return "malformed";
  if (isMediaShortcut(shortcut) && (ctrl || alt || shift || command)) return "mediaWithModifier";
  return shortcut;
};

/** The text a shortcut is kept as, as Chromium's `Command::AcceleratorToString` writes it. */
export const shortcutText = (shortcut: ExtensionShortcut): string =>
  [
    ...(shortcut.ctrl ? ["Ctrl"] : []),
    ...(shortcut.alt ? ["Alt"] : []),
    ...(shortcut.command ? ["Command"] : []),
    ...(shortcut.shift ? ["Shift"] : []),
    shortcut.key,
  ].join("+");

/** A key's name as a person reads it: the arrows as arrows, the rest as Chrome names them. */
const KEY_SHOWN: Readonly<Record<string, string>> = {
  Comma: ",",
  Period: ".",
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
};

/**
 * `shortcut` as a person reads it: on a Mac with the system's signs, in its
 * order (⌃⌥⇧⌘); elsewhere as Chrome writes it, joined by `+`.
 */
export const shortcutShown = (shortcut: ExtensionShortcut, platform: ShortcutPlatform): string => {
  const key = KEY_SHOWN[shortcut.key] ?? shortcut.key;
  if (platform !== "mac")
    return [
      ...(shortcut.ctrl ? ["Ctrl"] : []),
      ...(shortcut.alt ? ["Alt"] : []),
      ...(shortcut.shift ? ["Shift"] : []),
      key,
    ].join("+");
  return `${shortcut.ctrl ? "⌃" : ""}${shortcut.alt ? "⌥" : ""}${shortcut.shift ? "⇧" : ""}${
    shortcut.command ? "⌘" : ""
  }${key}`;
};

/**
 * A manifest's suggestion as Chromium reads it on a Mac: its `Ctrl` is ⌘,
 * its `MacCtrl` the Control key and its `Option` Alt.
 */
const onMac = (text: string) =>
  text
    .split("+")
    .map((token) => {
      const trimmed = token.trim();
      if (trimmed === "Ctrl") return "Command";
      if (trimmed === "MacCtrl") return "Ctrl";
      if (trimmed === "Option") return "Alt";
      return trimmed;
    })
    .join("+");

/** The names a manifest's `suggested_key` may give a system's suggestion under. */
const MANIFEST_PLATFORMS = new Set(["default", "windows", "mac", "linux", "chromeos"]);

/** A command of an extension's manifest, read for one system. */
export interface ManifestCommand {
  readonly name: string;
  /** What it does, as the extension says; empty for one that presses its button. */
  readonly description: string;
  /** The shortcut it suggests on this system, or none. */
  readonly suggested: ExtensionShortcut | null;
  /** Whether it is to work while the browser is not in front. */
  readonly global: boolean;
}

/** A command that presses the extension's button, whatever it suggests: no event is told of it. */
export const isActionCommand = (name: string): boolean =>
  name === "_execute_action" ||
  name === "_execute_browser_action" ||
  name === "_execute_page_action";

/** At most four of an extension's commands suggest a shortcut, media keys apart. */
const MOST_SUGGESTED = 4;

/** What of an extension's manifest says what its commands are. */
export interface CommandsOfManifest {
  readonly commands?: Readonly<
    Record<
      string,
      {
        readonly description?: string;
        readonly suggested_key?: string | Readonly<Record<string, string>>;
        readonly global?: boolean;
      }
    >
  >;
  /** Its button, in MV3. */
  readonly action?: object;
  /** Its button, in MV2. */
  readonly browser_action?: object;
}

/**
 * The commands of `manifest` on `platform`, as Chromium's `CommandsHandler`
 * reads them, or why the manifest's commands are not ones, in Chromium's
 * words. An extension with a button has the command that presses it
 * (`_execute_action`, `_execute_browser_action`) even when its manifest
 * names none; a command for a button it has not, and any other whose name
 * begins with `_`, is left out.
 */
export const manifestCommands = (
  manifest: CommandsOfManifest,
  platform: ShortcutPlatform,
):
  | { readonly _tag: "commands"; readonly commands: ReadonlyArray<ManifestCommand> }
  | { readonly _tag: "invalid"; readonly message: string } => {
  const invalid = (message: string) => ({ _tag: "invalid", message }) as const;
  const commands: Array<ManifestCommand> = [];
  let suggestedCount = 0;
  // Chromium reads them in its dictionary's order, by name.
  const entries = Object.entries(manifest.commands ?? {}).toSorted(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const [index, [name, command]] of entries.entries()) {
    const at = String(index + 1);
    const action = isActionCommand(name);
    const description = action ? "" : (command.description ?? "");
    if (!action && description === "")
      return invalid(`Invalid value for 'commands[${at}].description'.`);
    const given = command.suggested_key;
    const suggestions = new Map<string, string>();
    if (typeof given === "string" || given === undefined) suggestions.set("default", given ?? "");
    else
      for (const [system, text] of Object.entries(given).toSorted(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      )) {
        if (text === "")
          return invalid(`Invalid value for 'commands[${at}].suggested_key': Missing.`);
        suggestions.set(system, text);
      }
    for (const [system, text] of suggestions) {
      if (system === "mac") continue;
      const tokens = text.split("+").map((token) => token.trim());
      if (tokens.includes("Command"))
        return invalid(
          `Invalid value for 'commands[${at}].suggested_key': Command key is not supported. Note: Ctrl means Command on Mac.`,
        );
      if (tokens.includes("Option"))
        return invalid(
          `Invalid value for 'commands[${at}].suggested_key': Option key is not supported.`,
        );
    }
    const here = suggestions.has(platform) ? platform : "default";
    if (!suggestions.has(here))
      return invalid(
        `Could not find key specification for 'command[${at}].suggested_key': Either specify a key for '${platform}', or specify a default key.`,
      );
    let suggested: ExtensionShortcut | null = null;
    // Every system's suggestion is checked, as Chromium checks them, so a mistake shows anywhere.
    for (const [system, text] of suggestions) {
      if (!MANIFEST_PLATFORMS.has(system))
        return invalid(
          `Unknown platform for 'command[${at}]': ${system}. Valid values are: 'windows', 'mac' 'chromeos', 'linux' and 'default'.`,
        );
      if (text === "") continue;
      const readOn =
        system === "mac" || (system === "default" && platform === "mac")
          ? "mac"
          : system === "windows" || system === "chromeos"
            ? system
            : "linux";
      const parsed = parseShortcut(readOn === "mac" ? onMac(text) : text, readOn, !action);
      if (parsed === "mediaWithModifier")
        return invalid(
          `Media key cannot have any modifier for 'commands[${at}].${system}': ${text}.`,
        );
      if (parsed === "malformed")
        return invalid(`Invalid value for 'commands[${at}].${system}': ${text}.`);
      if (system === here) suggested = parsed;
    }
    if (suggested !== null && !isMediaShortcut(suggested)) suggestedCount += 1;
    if (suggestedCount > MOST_SUGGESTED)
      return invalid(
        `Too many shortcuts specified for 'commands': The maximum is ${MOST_SUGGESTED}.`,
      );
    const hasButton =
      name === "_execute_action"
        ? manifest.action !== undefined
        : name === "_execute_browser_action"
          ? manifest.browser_action !== undefined
          : name !== "_execute_page_action";
    // J3's toolbar shows no page action, MV2's button in the address bar: its command presses none.
    if (!hasButton || (!action && name.startsWith("_"))) continue;
    commands.push({ name, description, suggested, global: command.global === true });
  }
  const button =
    manifest.action !== undefined
      ? "_execute_action"
      : manifest.browser_action !== undefined
        ? "_execute_browser_action"
        : null;
  if (button !== null && !commands.some((command) => command.name === button))
    commands.push({ name: button, description: "", suggested: null, global: false });
  return { _tag: "commands", commands };
};

/**
 * Whether a global command may take `shortcut` by itself: Ctrl+Shift and a
 * digit, ⌘⇧ and a digit on a Mac, so that it takes no other app's shortcut.
 */
export const globalSuggestionAllowed = (
  shortcut: ExtensionShortcut,
  platform: ShortcutPlatform,
): boolean =>
  (platform === "mac" ? shortcut.command : shortcut.ctrl) &&
  shortcut.shift &&
  /^[0-9]$/.test(shortcut.key);

/** A key's name by where it is (`KeyboardEvent.code`), for one whose value says nothing. */
const CODE_KEYS: Readonly<Record<string, string>> = {
  Comma: "Comma",
  Period: "Period",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Insert: "Insert",
  Delete: "Delete",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Space: "Space",
  Tab: "Tab",
  MediaTrackNext: "MediaNextTrack",
  MediaPlayPause: "MediaPlayPause",
  MediaTrackPrevious: "MediaPrevTrack",
  MediaStop: "MediaStop",
};

/**
 * The key of a shortcut `pressed` ends in, or none: a letter or digit by its
 * value where it is one, else by where it is, as Option turns a Mac's letters
 * into others and Shift a digit into a sign on some keyboards.
 */
export const shortcutKeyOf = (pressed: PressedKey): string | null => {
  if (/^[a-zA-Z0-9]$/.test(pressed.key)) return pressed.key.toUpperCase();
  const letter = /^Key([A-Z])$/.exec(pressed.code) ?? /^Digit([0-9])$/.exec(pressed.code);
  if (letter !== null) return letter[1] ?? null;
  return CODE_KEYS[pressed.code] ?? null;
};

/** The shortcut `pressed` is on `platform`, valid or not, or none when its key ends none. */
export const shortcutOf = (
  pressed: PressedKey,
  platform: ShortcutPlatform,
): ExtensionShortcut | null => {
  // Windows' and Linux's own key, which no extension's shortcut has.
  if (platform !== "mac" && pressed.meta) return null;
  const key = shortcutKeyOf(pressed);
  if (key === null) return null;
  return {
    ctrl: pressed.ctrl,
    alt: pressed.alt,
    shift: pressed.shift,
    command: platform === "mac" && pressed.meta,
    key,
  };
};

/** Whether two shortcuts are the same keys. */
export const sameShortcut = (a: ExtensionShortcut, b: ExtensionShortcut): boolean =>
  a.ctrl === b.ctrl &&
  a.alt === b.alt &&
  a.shift === b.shift &&
  a.command === b.command &&
  a.key === b.key;

/**
 * Why a key pressed where the person types a shortcut is not one, as the
 * shortcuts page of Chrome's says (`cr_shortcut_input.ts`): Ctrl and Alt
 * together, no Ctrl, Alt or ⌘, or a modifier with no key that ends one.
 */
export type RecordFault = "ctrlAndAlt" | "needsModifier" | "needsKey";

/** The shortcut the person typed with `pressed`, or why it is not one yet. */
export const recordedShortcut = (
  pressed: PressedKey,
  platform: ShortcutPlatform,
): ExtensionShortcut | RecordFault => {
  const command = platform === "mac" && pressed.meta;
  if (pressed.alt && (pressed.ctrl || command)) return "ctrlAndAlt";
  const key = shortcutKeyOf(pressed);
  const media = key !== null && MEDIA_KEYS.has(key);
  const modified = pressed.ctrl || pressed.alt || command;
  if (media ? modified || pressed.shift : !modified) return "needsModifier";
  if (key === null) return "needsKey";
  return { ctrl: pressed.ctrl, alt: pressed.alt, shift: pressed.shift, command, key };
};

/** A key's value and place, as a keyboard gives them, for a shortcut's key that is not a letter or digit. */
const PRESSED_KEYS: Readonly<Record<string, readonly [key: string, code: string]>> = {
  Comma: [",", "Comma"],
  Period: [".", "Period"],
  Up: ["ArrowUp", "ArrowUp"],
  Down: ["ArrowDown", "ArrowDown"],
  Left: ["ArrowLeft", "ArrowLeft"],
  Right: ["ArrowRight", "ArrowRight"],
  Insert: ["Insert", "Insert"],
  Delete: ["Delete", "Delete"],
  Home: ["Home", "Home"],
  End: ["End", "End"],
  PageUp: ["PageUp", "PageUp"],
  PageDown: ["PageDown", "PageDown"],
  Space: [" ", "Space"],
  Tab: ["Tab", "Tab"],
  MediaNextTrack: ["MediaTrackNext", "MediaTrackNext"],
  MediaPlayPause: ["MediaPlayPause", "MediaPlayPause"],
  MediaPrevTrack: ["MediaTrackPrevious", "MediaTrackPrevious"],
  MediaStop: ["MediaStop", "MediaStop"],
};

/** The keys `shortcut` is pressed with on `platform`. */
const pressOf = (shortcut: ExtensionShortcut, platform: ShortcutPlatform): PressedKey => {
  const [key, code] = /^[A-Z]$/.test(shortcut.key)
    ? [shortcut.key.toLowerCase(), `Key${shortcut.key}`]
    : /^[0-9]$/.test(shortcut.key)
      ? [shortcut.key, `Digit${shortcut.key}`]
      : (PRESSED_KEYS[shortcut.key] ?? [shortcut.key, shortcut.key]);
  return {
    key,
    code,
    ctrl: shortcut.ctrl,
    meta: platform === "mac" && shortcut.command,
    shift: shortcut.shift,
    alt: shortcut.alt,
  };
};

/** The browser's own shortcut `shortcut` is on `platform`, if any (`browserShortcutOf`). */
export const browserShortcutAt = (
  shortcut: ExtensionShortcut,
  platform: ShortcutPlatform,
): BrowserShortcut | null =>
  browserShortcutOf(pressOf(shortcut, platform), { mac: platform === "mac", loading: false });

/**
 * Whether `shortcut` is one of the browser's that no extension may take:
 * those for its tabs and windows, which always come first in Chrome too
 * (`shortcutIsReserved`). An extension's shortcut comes before the others,
 * and before the page's, as Chrome gives it.
 */
export const reservedByBrowser = (
  shortcut: ExtensionShortcut,
  platform: ShortcutPlatform,
): boolean => {
  const browser = browserShortcutAt(shortcut, platform);
  return (
    browser !== null &&
    shortcutIsReserved(browser, {
      mac: platform === "mac",
      fullscreen: false,
      toolbarShowing: true,
    })
  );
};

/** The names Electron's accelerators give the keys that Chrome names otherwise. */
const ACCELERATOR_KEYS: Readonly<Record<string, string>> = {
  Comma: ",",
  Period: ".",
  MediaPrevTrack: "MediaPreviousTrack",
};

/** `shortcut` as an Electron accelerator, for a global one (`globalShortcut`). */
export const acceleratorOf = (shortcut: ExtensionShortcut): string =>
  shortcutText({ ...shortcut, key: ACCELERATOR_KEYS[shortcut.key] ?? shortcut.key });
