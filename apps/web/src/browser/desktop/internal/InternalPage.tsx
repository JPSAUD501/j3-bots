// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BrowserInternalPage,
  DesktopBrowserCommand,
  DesktopBrowserTab,
} from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import { useI18n } from "../../../app/context";
import type { DesktopBrowserBridge } from "../../../live/desktop";
import type { DesktopExtensionsBridge } from "../../../live/desktopExtensions";
import type { DesktopBookmarks } from "../bookmarks/library";
import { BookmarksPage } from "./BookmarksPage";
import { DownloadsPage } from "./DownloadsPage";
import { HistoryPage } from "./HistoryPage";
import { SitesPage } from "../permissions/SitesPage";
import { ExtensionsPage } from "../extensions/ExtensionsPage";
import { SearchEnginesPage } from "../search/SearchEnginesPage";
import { deferred } from "../../../lib/deferred";

// The app's own pages, drawn in a tab in place of a site's: each part of the
// browser that has one adds it here, with the name its tab and its bar show.

/** The installed apps' page, fetched the first time it opens: few people install sites as apps. */
const AppsPage = deferred(() =>
  import("../apps/AppsPage").then((module) => module.AppsPage),
).Component;

/** What each of the app's pages is called, on its tab and in the window's title. */
const PAGE_NAMES: Readonly<Record<BrowserInternalPage, KeyWith>> = {
  bookmarks: "desktopBrowser.library.bookmarks",
  history: "desktopBrowser.library.history",
  downloads: "desktopBrowser.downloads",
  sites: "desktopBrowser.permissions.settings",
  extensions: "desktopBrowser.extensions",
  search: "desktopBrowser.search.title",
  apps: "desktopBrowser.apps",
};

/** What an app's page is given: the tab it is drawn in, and the browser's commands. */
export interface InternalPageProps {
  readonly bridge: DesktopBrowserBridge;
  /** The browser's extensions, which the extensions page shows. */
  readonly extensions: DesktopExtensionsBridge;
  readonly tab: DesktopBrowserTab;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** The person's bookmarks; `null` while they load, and from a server that keeps none. */
  readonly bookmarks: DesktopBookmarks | null;
  /** Opens where the sites the person signed in to are listed. */
  readonly onSignIns?: (() => void) | undefined;
}

/** The app's page `page`, in the tab in front. */
export function InternalPage({
  page,
  ...props
}: InternalPageProps & { readonly page: BrowserInternalPage }) {
  const { tab, command } = props;
  // A page's links open here, as a site's would, or in a new tab beside it.
  const open = (url: string, newTab: boolean) =>
    command(newTab ? { _tag: "open", input: url } : { _tag: "go", tab: tab.ref, input: url });
  switch (page) {
    case "sites":
      return <SitesPage {...props} />;
    case "extensions":
      return <ExtensionsPage {...props} />;
    case "search":
      return <SearchEnginesPage {...props} />;
    case "apps":
      return <AppsPage {...props} />;
    case "bookmarks":
      return <BookmarksPage bookmarks={props.bookmarks} onOpen={open} />;
    case "downloads":
      return <DownloadsPage bridge={props.bridge} command={command} onOpen={open} />;
    case "history":
      return (
        <HistoryPage
          bridge={props.bridge}
          command={command}
          onOpen={open}
          onSignIns={props.onSignIns}
        />
      );
  }
}

/** Names tabs as `tabName` asks: the app's pages by their names, and a new tab. */
export function usePageNamer() {
  const { t } = useI18n();
  return (page: BrowserInternalPage | null) =>
    page === null ? t("desktopBrowser.newTab") : t(PAGE_NAMES[page]);
}
