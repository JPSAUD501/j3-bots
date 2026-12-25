// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AskedPermission, BrowserCapture, SitePermission } from "@j3-bots/desktop-bridge";
import { listFormat } from "@j3-bots/client-runtime/presentation";
import type { KeyWith } from "@j3-bots/i18n";
import { useI18n } from "../../../app/context";

// How the browser names what a site may use: a permission's own name, as a
// setting shows it, and the words for it in a sentence.

/** Every permission a site may be decided for, in the order the settings list them. */
export const PERMISSIONS: ReadonlyArray<SitePermission> = [
  "camera",
  "microphone",
  "location",
  "notifications",
  "clipboard",
  "midi",
  "windows",
  "idle",
  "popups",
  "unsecured",
];

const NAMES: Readonly<Record<SitePermission, KeyWith>> = {
  camera: "desktopBrowser.permissions.camera",
  microphone: "desktopBrowser.permissions.microphone",
  location: "desktopBrowser.permissions.location",
  notifications: "desktopBrowser.permissions.notifications",
  clipboard: "desktopBrowser.permissions.clipboard",
  midi: "desktopBrowser.permissions.midi",
  windows: "desktopBrowser.permissions.windows",
  idle: "desktopBrowser.permissions.idle",
  popups: "desktopBrowser.permissions.popups",
  unsecured: "desktopBrowser.permissions.unsecured",
};

const IN_A_SENTENCE: Readonly<Record<AskedPermission | BrowserCapture, KeyWith>> = {
  camera: "desktopBrowser.permissions.use.camera",
  microphone: "desktopBrowser.permissions.use.microphone",
  location: "desktopBrowser.permissions.use.location",
  notifications: "desktopBrowser.permissions.use.notifications",
  clipboard: "desktopBrowser.permissions.use.clipboard",
  midi: "desktopBrowser.permissions.use.midi",
  windows: "desktopBrowser.permissions.use.windows",
  idle: "desktopBrowser.permissions.use.idle",
  screen: "desktopBrowser.permissions.use.screen",
};

/** The site an origin is, as the browser names it to the person: its host, with a port if it has one. */
export const hostOf = (origin: string) => URL.parse(origin)?.host ?? origin;

export function usePermissionWords() {
  const { t, locale } = useI18n();
  const list = listFormat(locale, { type: "conjunction" });
  return {
    /** A permission's name, as a setting shows it. */
    name: (permission: SitePermission) => t(NAMES[permission]),
    /** What a site uses, in a sentence: "your camera and your microphone". */
    words: (uses: ReadonlyArray<AskedPermission | BrowserCapture>) =>
      list.format(uses.map((use) => t(IN_A_SENTENCE[use]))),
  };
}
