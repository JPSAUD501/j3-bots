// SPDX-License-Identifier: AGPL-3.0-or-later
// What Settings holds, on every client. Reached by its own path, never through
// a barrel a small window opens: a window's sentences are those the modules it
// reaches name (apps/web/i18n/plugin.ts), and these name all of Settings'.
export {
  offeredPages,
  type OfferedSettings,
  offeredSettings,
  type SettingDefinition,
  type SettingsContext,
} from "./define.ts";
export {
  isNamedSubPage,
  type NamedSubPage,
  type SettingsPage,
  type SettingsPlace,
  settingsPageWords,
  type SettingsSubPage,
  settingsSubPageWords,
} from "./places.ts";
