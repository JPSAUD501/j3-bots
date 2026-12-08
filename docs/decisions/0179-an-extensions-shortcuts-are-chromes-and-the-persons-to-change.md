# 0179: An extension's shortcuts are Chrome's, and the person's to change

**Status:** Accepted for 0.26. Builds on [0178](0178-j3-runs-its-own-extensions-runtime.md).

## Context

An extension names commands in its manifest's `commands`, each with a key it suggests, and hears one run in `commands.onCommand`. Two names are Chrome's own: `_execute_action` (`_execute_browser_action` in Manifest V2) presses the extension's button. Chrome has no `_execute_side_panel`: an extension that wants a shortcut for its panel names a command of its own and opens the panel from `onCommand`, which carries the person's gesture. Until now J3 listed the commands in `commands.getAll` and ran none: an extension built around its shortcut, as many note-takers and password managers are, did nothing when the person pressed it.

Chrome's rules for these keys are not obvious, and an extension's manifest is written against them (**Read** in Chromium `d56fffe30446`: `ui/base/accelerators/command.cc`, `chrome/common/extensions/api/commands/commands_handler.cc`, `chrome/browser/extensions/api/commands/command_service.cc`, and `cr_shortcut_input.ts` of the shortcuts page):

- A shortcut is Ctrl, Alt or ⌘ (on a Mac, `MacCtrl` is Ctrl), with Shift if it likes, and one key: a letter, a digit, `Comma`, `Period`, an arrow, `Insert`, `Delete`, `Home`, `End`, `PageUp`, `PageDown`, `Space` or `Tab`. Never Ctrl or ⌘ with Alt. A media key stands alone, for an extension's own command only.
- A manifest suggests at most four keys, media keys aside, and a command of the extension's own needs a description; otherwise it fails to load, with Chrome's message.
- A suggestion is given only when nothing takes it: never over a key the person chose, never as one of the browser's own shortcuts, and as a global one only for Ctrl+Shift and a digit (⌘+Shift on a Mac). A media key is always given, since several commands may share one.
- What the person chose stays theirs when the extension updates. A suggestion the person never changed goes when the extension stops suggesting it.

## Decision

**An extension's commands run on the keys Chrome would give them, and the person changes them, or makes one global, on a shortcuts view of the extensions page, as on `chrome://extensions/shortcuts`.**

- **Chrome's rules, as written.** `@j3-bots/desktop-bridge/extensionShortcuts` reads a manifest's commands and a shortcut as Chromium does, with its messages, and `apps/desktop/src/browser/extensionCommands.ts` gives and takes the keys as `CommandService` does. The keys are kept in `browser-extensions.json`, with whether each is the extension's suggestion, so an update tells a key the person chose from one they never changed.
- **The extension hears its keys first.** A key pressed with a tab's page or the window's own page in front is matched against the extensions' commands before the page or the browser hears it, as in Chrome. `_execute_action` presses the extension's button, opening its popup, or the puzzle piece's list anchored where its button would be. A command of the extension's own runs only when the extension listens for `commands.onCommand`; otherwise the key stays the page's. Pressing one gives the extension `activeTab` on the tab in front, as a press of its button does, except by a media key.
- **The browser's own keys stay the browser's.** A key Chrome keeps for itself (a new tab or window, closing one, reopening a closed tab, moving between tabs) is never given to an extension and cannot be chosen.
- **Global, through the system.** A command of the extension's own may be global: the app asks the system for its keys (Electron's `globalShortcut`), and it runs with no tab even while another app is in front. Keys the system or another app holds are not taken from them: the command then works while the browser is in front. On a Wayland session the system may refuse them all (**Assumed**). `_execute_action` is never global, as in Chrome.
- **The person's to change.** The extensions page has **Keyboard shortcuts**, which lists each running extension's commands, its button's as "Activate the extension". A command's keys show as the person's system writes them, with a pencil to type new ones and × to take them away. While the field waits for keys, no extension's shortcut runs, global ones included, so the person can type one another command has. It says why keys are not a shortcut, as Chrome's field does, and refuses the browser's own. Keys the person gives one command are taken from any other, as in Chrome. A command of the extension's own has **In the browser** or **Global**.

## Costs

- **A global shortcut reaches past the browser.** The extension hears that its keys were pressed anywhere on the computer, never what else was typed. The person chooses it, except for Ctrl+Shift and a digit an extension suggests as global, which Chrome gives too.
- **Platforms differ.** Whether the system gives a global shortcut is its own: one refused is not told to the person, as Chrome does not tell them either.

## Rejected

- **Running every command, listened for or not.** Chrome leaves a key to the page when the extension does not listen for it; taking it would break the page for nothing.
- **A `_execute_side_panel` of J3's own.** Chrome has none; an extension written for Chrome opens its panel from its own command.
