// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopExtension } from "@j3-bots/desktop-bridge/extensions";
import type { KeyWith } from "@j3-bots/i18n";
import { useI18n } from "../../../app/context";

// How the browser says what an extension can reach, in the person's words:
// the sites it can read and change, and the APIs it asks for. An API with no
// words of its own is named as its manifest names it.

const PERMISSION_WORDS: Readonly<Record<string, KeyWith>> = {
  activeTab: "desktopBrowser.extensions.permission.activeTab",
  alarms: "desktopBrowser.extensions.permission.alarms",
  bookmarks: "desktopBrowser.extensions.permission.bookmarks",
  clipboardRead: "desktopBrowser.extensions.permission.clipboardRead",
  clipboardWrite: "desktopBrowser.extensions.permission.clipboardWrite",
  contextMenus: "desktopBrowser.extensions.permission.contextMenus",
  cookies: "desktopBrowser.extensions.permission.cookies",
  declarativeNetRequest: "desktopBrowser.extensions.permission.declarativeNetRequest",
  declarativeNetRequestWithHostAccess: "desktopBrowser.extensions.permission.declarativeNetRequest",
  downloads: "desktopBrowser.extensions.permission.downloads",
  geolocation: "desktopBrowser.extensions.permission.geolocation",
  history: "desktopBrowser.extensions.permission.history",
  management: "desktopBrowser.extensions.permission.management",
  nativeMessaging: "desktopBrowser.extensions.permission.nativeMessaging",
  notifications: "desktopBrowser.extensions.permission.notifications",
  offscreen: "desktopBrowser.extensions.permission.offscreen",
  scripting: "desktopBrowser.extensions.permission.scripting",
  storage: "desktopBrowser.extensions.permission.storage",
  tabs: "desktopBrowser.extensions.permission.tabs",
  unlimitedStorage: "desktopBrowser.extensions.permission.unlimitedStorage",
  userScripts: "desktopBrowser.extensions.permission.userScripts",
  webNavigation: "desktopBrowser.extensions.permission.webNavigation",
  webRequest: "desktopBrowser.extensions.permission.webRequest",
};

/** Patterns that reach every site: Chromium's `<all_urls>`, and any scheme on any host. */
const EVERY_SITE = /^(<all_urls>|\*:\/\/\*\/\*|https?:\/\/\*\/\*)$/;

/** The host a match pattern names, as the person reads it: `*.example.com`, `example.com`. */
const hostOfPattern = (pattern: string) => {
  const match = /^[^:]+:\/\/([^/]*)/.exec(pattern);
  return match?.[1] ?? pattern;
};

/** What an extension can reach: one added, one under review, or a newer version of one. */
type Reach = Pick<DesktopExtension, "permissions" | "hosts" | "missing">;

export function useExtensionWords() {
  const { t, locale } = useI18n();
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  return {
    /** What sites the extension can read and change, in a sentence. */
    sites: (extension: Reach) => {
      if (extension.hosts.length === 0) return t("desktopBrowser.extensions.sites.none");
      if (extension.hosts.some((host) => EVERY_SITE.test(host)))
        return t("desktopBrowser.extensions.sites.all");
      const hosts = [...new Set(extension.hosts.map(hostOfPattern))];
      return t("desktopBrowser.extensions.sites.some", { sites: list.format(hosts) });
    },
    /** What else it can do, from the APIs it asks for, in a sentence; `null` for none. */
    asks: (extension: Reach) => {
      const words = [
        ...new Set(
          extension.permissions.map((permission) => {
            const key = PERMISSION_WORDS[permission];
            return key === undefined ? permission : t(key);
          }),
        ),
      ];
      return words.length === 0
        ? null
        : t("desktopBrowser.extensions.asks", { list: list.format(words) });
    },
    /** The APIs it asks for that this browser does not have, in a sentence; `null` for none. */
    missing: (extension: Reach) =>
      extension.missing.length === 0
        ? null
        : t("desktopBrowser.extensions.missing", { list: list.format(extension.missing) }),
  };
}
