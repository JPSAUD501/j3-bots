// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopExtension } from "@j3-bots/desktop-bridge/extensions";
import type { KeyWith } from "@j3-bots/i18n";
import { useI18n } from "../../../app/context";

// How the browser says what an extension can reach, in the person's words:
// the sites it can read and change, and the APIs it asks for, each the way
// it reaches the person, the strong ones plainly. An API with no words of
// its own is named as its manifest names it. One this browser lacks is said
// to be, and, for an extension that runs in the bots' browser on the server
// too, that it works there.

const PERMISSION_WORDS: Readonly<Record<string, KeyWith>> = {
  activeTab: "desktopBrowser.extensions.permission.activeTab",
  alarms: "desktopBrowser.extensions.permission.alarms",
  bookmarks: "desktopBrowser.extensions.permission.bookmarks",
  browsingData: "desktopBrowser.extensions.permission.browsingData",
  clipboardRead: "desktopBrowser.extensions.permission.clipboardRead",
  clipboardWrite: "desktopBrowser.extensions.permission.clipboardWrite",
  contextMenus: "desktopBrowser.extensions.permission.contextMenus",
  cookies: "desktopBrowser.extensions.permission.cookies",
  declarativeNetRequest: "desktopBrowser.extensions.permission.declarativeNetRequest",
  declarativeNetRequestWithHostAccess: "desktopBrowser.extensions.permission.declarativeNetRequest",
  debugger: "desktopBrowser.extensions.permission.debugger",
  downloads: "desktopBrowser.extensions.permission.downloads",
  geolocation: "desktopBrowser.extensions.permission.geolocation",
  history: "desktopBrowser.extensions.permission.history",
  identity: "desktopBrowser.extensions.permission.identity",
  idle: "desktopBrowser.extensions.permission.idle",
  management: "desktopBrowser.extensions.permission.management",
  nativeMessaging: "desktopBrowser.extensions.permission.nativeMessaging",
  notifications: "desktopBrowser.extensions.permission.notifications",
  offscreen: "desktopBrowser.extensions.permission.offscreen",
  privacy: "desktopBrowser.extensions.permission.privacy",
  proxy: "desktopBrowser.extensions.permission.proxy",
  scripting: "desktopBrowser.extensions.permission.scripting",
  sidePanel: "desktopBrowser.extensions.permission.sidePanel",
  storage: "desktopBrowser.extensions.permission.storage",
  tabGroups: "desktopBrowser.extensions.permission.tabGroups",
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
type Reach = Pick<DesktopExtension, "permissions" | "hosts" | "missing" | "onServer">;

export function useExtensionWords() {
  const { t, locale } = useI18n();
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  const either = new Intl.ListFormat(locale, { type: "disjunction" });
  const wordsOf = (permissions: ReadonlyArray<string>) => [
    ...new Set(
      permissions.map((permission) => {
        const key = PERMISSION_WORDS[permission];
        return key === undefined ? permission : t(key);
      }),
    ),
  ];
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
      const words = wordsOf(extension.permissions);
      return words.length === 0
        ? null
        : t("desktopBrowser.extensions.asks", { list: list.format(words) });
    },
    /**
     * What it cannot do here, for the APIs this browser does not have, and
     * where it can, in sentences; none for none.
     */
    missing: (extension: Reach): ReadonlyArray<string> => {
      const onServer = new Set(extension.onServer);
      const nowhere = extension.missing.filter((each) => !onServer.has(each));
      return [
        ...(onServer.size === 0
          ? []
          : [
              t("desktopBrowser.extensions.missingHere", {
                list: either.format(wordsOf(extension.onServer)),
              }),
            ]),
        ...(nowhere.length === 0
          ? []
          : [t("desktopBrowser.extensions.missing", { list: either.format(wordsOf(nowhere)) })]),
      ];
    },
  };
}
