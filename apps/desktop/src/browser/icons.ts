// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  fetchIconFile,
  ICON_TIMEOUT_MS,
  iconOrigin,
  pageIconsOf,
  pageIconsScript,
  type SiteIcons,
} from "@j3-bots/browser";
import type { BrowserTabIcon } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import type { Session, WebContents } from "electron";

// A tab's site icon (docs/architecture/browser.md, "Site icons"): the icon its
// page names, fetched through the tab's own session with no sign-in, and
// drawn in the page's own renderer, in a world apart from the page's, so no
// file a site serves is decoded in the app's process.

/** How long a page's icons stay the same before they are looked up: a site may change them often. */
const ICON_SETTLE_MS = 1_000;

/** The page's world is 0, Electron's own 999 and the bots' pointers' 1710: the icons' is apart from all. */
const ICON_WORLD = 1_711;

/** The icon file at `url`, as the tab's own session fetches it with no sign-in. */
const fetchIcon = (session: Session, url: string) =>
  fetchIconFile(
    (address, init) => session.fetch(address, { ...init, bypassCustomProtocolHandlers: true }),
    url,
  );

/** Runs `script` in the icons' world of `contents`' page: what it resolved to, or null. */
const inIconWorld = (contents: WebContents, script: string): Effect.Effect<unknown> =>
  Effect.promise(() =>
    contents.isDestroyed()
      ? Promise.resolve(null)
      : contents.executeJavaScriptInIsolatedWorld(ICON_WORLD, [{ code: script }]).catch(() => null),
  );

/**
 * Follows the icon of `contents`' page: as it goes to another site, the
 * icon kept for that site, or none; once the page's icons have stayed the
 * same for `ICON_SETTLE_MS`, the one `icons` resolves for them. `changed`
 * hears each icon the tab now shows, and a look that a newer one passed is
 * never told. It looks once as it starts too, since a tab it follows may
 * have loaded its page already, as a pop-up the app adopts has.
 */
export const followIcon = (options: {
  readonly contents: WebContents;
  readonly icons: SiteIcons;
  readonly changed: (icon: BrowserTabIcon | null) => void;
  /** Runs a look for as long as the tab lives. */
  readonly run: (look: Effect.Effect<void>) => void;
}): void => {
  const { contents, icons, changed, run } = options;
  let shown: BrowserTabIcon | null = null;
  let origin: string | null = null;
  let looks = 0;
  const show = (icon: BrowserTabIcon | null) => {
    if (icon === shown) return;
    shown = icon;
    changed(icon);
  };
  const arrived = (url: string) => {
    const now = iconOrigin(url);
    if (now === origin) return;
    origin = now;
    looks += 1;
    show(icons.known(url));
  };
  /** Looks the page's icons up once they settle, falling back to the ones Electron heard of. */
  const lookUp = (favicons: ReadonlyArray<string>) => {
    const pageUrl = contents.getURL();
    const look = ++looks;
    const current = () =>
      look === looks && !contents.isDestroyed() && contents.getURL() === pageUrl;
    run(
      Effect.gen(function* () {
        yield* Effect.sleep(ICON_SETTLE_MS);
        if (!current()) return;
        const named = pageIconsOf(yield* inIconWorld(contents, pageIconsScript));
        const icon = yield* icons.resolve({
          pageUrl,
          candidates: named.length > 0 ? named : favicons,
          fetch: (url) => fetchIcon(contents.session, url),
          draw: (script) => inIconWorld(contents, script),
        });
        if (current()) show(icon);
      }).pipe(Effect.timeout(ICON_SETTLE_MS + ICON_TIMEOUT_MS * 2), Effect.ignore),
    );
  };
  contents.on("did-navigate", (_event, url) => arrived(url));
  contents.on("page-favicon-updated", (_event, favicons) => lookUp(favicons));
  if (!contents.isDestroyed() && !contents.isLoading()) {
    arrived(contents.getURL());
    lookUp([]);
  }
};
