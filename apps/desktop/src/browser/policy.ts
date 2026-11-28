// SPDX-License-Identifier: AGPL-3.0-or-later

// Where a page of the app's browser may go on the person's machine. Every
// external protocol is refused: a bot's page cannot ask to open another app,
// and the person's has no one to ask.

/** The partition every shared tab of the desktop's browser lives in: the shared sign-ins. */
export const BROWSER_PARTITION = "persist:j3-browser";

/** The prefix of a private tab's partition: kept in memory only, gone with the tab. */
export const PRIVATE_PARTITION_PREFIX = "j3-private-";

/** The schemes a tab's page may show. Everything else, the app's own included, stays out. */
const PAGE_SCHEMES = new Set(["http:", "https:", "about:", "data:", "blob:"]);

/**
 * Whether a tab's frame may go to `url`. A page cannot take a tab to the
 * app's own pages, to a file on the machine, or to the browser's internal
 * pages; `about:` is only `about:blank` and `about:srcdoc`.
 */
export const pageMayGo = (url: string): boolean => {
  const parsed = URL.parse(url);
  if (parsed === null || !PAGE_SCHEMES.has(parsed.protocol)) return false;
  return (
    parsed.protocol !== "about:" || parsed.pathname === "blank" || parsed.pathname === "srcdoc"
  );
};

/**
 * The built-in PDF viewer: an extension of Chromium's, whose page shows a
 * PDF inside a frame of the tab's own (verified on Electron 44).
 */
const PDF_VIEWER = "mhjfbmdgcfjbbpaeojofohoefgiehjai";

/**
 * Whether a frame of a tab may go to `url`: where the tab's page may go,
 * and, for a frame inside it, the PDF viewer. A page cannot frame the viewer
 * itself: Chromium gives such a frame its error page, whether the page names
 * the viewer as the frame's address or the frame goes there on its own
 * (verified on Electron 44).
 */
export const frameMayGo = (url: string, isMainFrame: boolean): boolean => {
  if (pageMayGo(url)) return true;
  const parsed = URL.parse(url);
  return !isMainFrame && parsed?.protocol === "chrome-extension:" && parsed.host === PDF_VIEWER;
};
