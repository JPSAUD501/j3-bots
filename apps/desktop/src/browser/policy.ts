// SPDX-License-Identifier: AGPL-3.0-or-later

// Where a page of the app's browser may go on the person's machine. A link
// for another app starts no page: the tab hands it to the system only once
// the person said so (`pagePermissions.ts`), never for a bot (decision
// 0166). The pages of the extensions the shared tabs run (decision 0129) are
// let in while each is loaded; which of its files a website may show is
// Chromium's to decide, by the extension's own `web_accessible_resources`.

/** The partition every shared tab of the desktop's browser lives in: the shared sign-ins. */
export const BROWSER_PARTITION = "persist:j3-browser";

/** The prefix of the private windows' partition: kept in memory only, gone with their last tab. */
export const PRIVATE_PARTITION_PREFIX = "j3-private-";

/** The schemes a tab's page may show. Everything else, the app's own included, stays out. */
const PAGE_SCHEMES = new Set(["http:", "https:", "about:", "data:", "blob:"]);

/** The ids of the extensions loaded in the shared tabs now. */
const loadedExtensions = new Set<string>();

/** The extension `id` is loaded in the shared tabs, or no longer is. */
export const extensionLoaded = (id: string, loaded: boolean) => {
  if (loaded) loadedExtensions.add(id);
  else loadedExtensions.delete(id);
};

/** The prefix of an address that shows another page's source. */
const VIEW_SOURCE = "view-source:";

/**
 * Whether a tab's frame may go to `url`. A page cannot take a tab to the
 * app's own pages, to a file on the machine, to the browser's internal
 * pages, or to an extension's but a loaded one's; `about:` is only
 * `about:blank` and `about:srcdoc`. A page's source (`view-source:`) is
 * shown only of a website's page.
 */
export const pageMayGo = (url: string): boolean => {
  if (url.toLowerCase().startsWith(VIEW_SOURCE)) {
    const shown = URL.parse(url.slice(VIEW_SOURCE.length))?.protocol;
    return shown === "http:" || shown === "https:";
  }
  const parsed = URL.parse(url);
  if (parsed === null) return false;
  if (parsed.protocol === "chrome-extension:") return loadedExtensions.has(parsed.host);
  if (!PAGE_SCHEMES.has(parsed.protocol)) return false;
  return (
    parsed.protocol !== "about:" || parsed.pathname === "blank" || parsed.pathname === "srcdoc"
  );
};

/**
 * The schemes no page hands to another app: those Chrome never does
 * (`kDeniedSchemes` in `chrome/browser/external_protocol/
 * external_protocol_handler.cc`, read at Chromium b39e1e15), the machine's
 * files among them, and the browser's own.
 */
const NEVER_TO_APPS = new Set([
  "afp",
  "applescript",
  "data",
  "disk",
  "disks",
  "file",
  "hcp",
  "ie.http",
  "javascript",
  "mk",
  "ms-help",
  "nntp",
  "res",
  "shell",
  "vbscript",
  "view-source",
  "vnd.ms.radio",
  "about",
  "blob",
  "chrome",
  "chrome-extension",
  "chrome-untrusted",
  "devtools",
  "filesystem",
  "http",
  "https",
  "ws",
  "wss",
]);

/**
 * The scheme of `url`, without its colon, when it is a link a page may ask
 * to open in another app, as `mailto:` or `zoommtg:`; `null` for what a tab
 * shows itself or never hands over. A scheme of one letter is a drive on
 * Windows (`C:/Windows/…`), as Chrome takes it.
 */
export const appScheme = (url: string): string | null => {
  const scheme = URL.parse(url)?.protocol.slice(0, -1);
  return scheme === undefined || scheme.length <= 1 || NEVER_TO_APPS.has(scheme) ? null : scheme;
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
export const frameMayGo = (url: string, isMainFrame: boolean): boolean =>
  pageMayGo(url) || (!isMainFrame && isPdfViewer(url));

/** Whether a frame at `url` is the built-in PDF viewer's: a tab with one shows a PDF. */
export const isPdfViewer = (url: string): boolean => {
  const parsed = URL.parse(url);
  return parsed?.protocol === "chrome-extension:" && parsed.host === PDF_VIEWER;
};

/**
 * Whether a tab's frame may start for `url`: to a page it may show, or for
 * a link of another app, which starts no page and opens only as the person
 * says (the `openExternal` a page asks for, `pagePermissions.ts`).
 */
export const frameMayStart = (url: string, isMainFrame: boolean): boolean =>
  frameMayGo(url, isMainFrame) || appScheme(url) !== null;
