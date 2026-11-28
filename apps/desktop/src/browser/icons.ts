// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type IconFile,
  ICON_TIMEOUT_MS,
  iconOrigin,
  MAX_ICON_FILE_BYTES,
  pageIconsOf,
  pageIconsScript,
  type SiteIcons,
} from "@j3-bots/browser";
import type { BrowserTabIcon } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import type { Session, WebContents } from "electron";

// A tab's site icon (docs/architecture/browser.md, "Site icons"): the icon its
// page names, fetched by the tab's own session as the browser fetches any of
// the page's files, and drawn in the page's own renderer, in a world apart
// from the page's, so no file a site serves is decoded in the app's process.

/** The page's world is 0, Electron's own 999 and the bots' pointers' 1710: the icons' is apart from all. */
const ICON_WORLD = 1_711;

/** Reads `response`'s body, or null once it passes `MAX_ICON_FILE_BYTES`. */
const cappedBody = async (response: Response): Promise<Uint8Array | null> => {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_ICON_FILE_BYTES) return null;
  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array();
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_ICON_FILE_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
};

/** The icon file at `url`, as `session` fetches it: null when it does not come. */
const fetchIconFile = (session: Session, url: string): Effect.Effect<IconFile | null> =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await session.fetch(url, { signal, redirect: "follow" });
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      const bytes = await cappedBody(response);
      const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
      return bytes === null ? null : { type, bytes };
    },
    catch: () => null,
  }).pipe(Effect.catch(Effect.succeed));

/** Runs `script` in the icons' world of `contents`' page: what it resolved to, or null. */
const inIconWorld = (contents: WebContents, script: string): Effect.Effect<unknown> =>
  Effect.promise(() =>
    contents.isDestroyed()
      ? Promise.resolve(null)
      : contents.executeJavaScriptInIsolatedWorld(ICON_WORLD, [{ code: script }]).catch(() => null),
  );

/**
 * Follows the icon of `contents`' page: as it goes to another site, the
 * icon kept for that site, or none; once the page names its icons, the one
 * `icons` resolves for it. `changed` hears each icon the tab now shows, and
 * a look that a newer one passed is never told.
 */
export const followIcon = (options: {
  readonly contents: WebContents;
  readonly icons: SiteIcons;
  readonly changed: (icon: BrowserTabIcon | null) => void;
  /** Runs a look for as long as the tab lives. */
  readonly run: (look: Effect.Effect<void>) => void;
}) => {
  const { contents, icons, changed, run } = options;
  let shown: BrowserTabIcon | null = null;
  let origin: string | null = null;
  let looks = 0;
  const show = (icon: BrowserTabIcon | null) => {
    if (icon === shown) return;
    shown = icon;
    changed(icon);
  };
  contents.on("did-navigate", (_event, url) => {
    const now = iconOrigin(url);
    if (now === origin) return;
    origin = now;
    looks += 1;
    show(icons.known(url));
  });
  contents.on("page-favicon-updated", (_event, favicons) => {
    const pageUrl = contents.getURL();
    const look = ++looks;
    run(
      Effect.gen(function* () {
        const named = pageIconsOf(yield* inIconWorld(contents, pageIconsScript));
        const icon = yield* icons.resolve({
          pageUrl,
          candidates: named.length > 0 ? named : favicons,
          fetch: (url) => fetchIconFile(contents.session, url),
          draw: (script) => inIconWorld(contents, script),
        });
        if (look === looks && !contents.isDestroyed() && contents.getURL() === pageUrl) show(icon);
      }).pipe(Effect.timeout(ICON_TIMEOUT_MS * 2), Effect.ignore),
    );
  });
  return { icon: () => shown };
};
