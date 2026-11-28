// SPDX-License-Identifier: AGPL-3.0-or-later
import { BROWSER_ICON_SIZE, BrowserTabIcon } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// A site's icon, as both hosts report it (`icons`): the icon file the page
// names, fetched without any sign-in (`fetchIconFile`), then drawn at
// `BROWSER_ICON_SIZE` in the page's own renderer, which already runs the
// site, so no file a site serves is decoded in the app's or the server's
// process. Kept per origin, in a cache of bounded size.

/** The largest icon file a host fetches: past it, the site has no icon here. */
const MAX_ICON_FILE_BYTES = 256 * 1024;
/** How many origins' icons a host keeps. Each is a few kilobytes at most. */
const ICON_CACHE_ORIGINS = 256;
/** How long fetching and drawing one icon may take. */
export const ICON_TIMEOUT_MS = 5_000;
/** How many of a page's icons are tried, in its order, before it is taken as having none. */
const MAX_TRIED = 3;
/** How many icons a page's list keeps, and the longest address of one: a base64 file at the cap. */
const MAX_NAMED = 8;
const MAX_ICON_ADDRESS = Math.ceil((MAX_ICON_FILE_BYTES * 4) / 3) + 256;

/** An icon file as a host fetched it. */
export interface IconFile {
  readonly type: string;
  readonly bytes: Uint8Array;
}

/** An icon file that did not come at all, unlike one that came and is none: tried again later. */
export class IconUnreached extends Schema.TaggedError<IconUnreached>()("IconUnreached", {}) {}

/** Reads `response`'s body, or null once it passes `MAX_ICON_FILE_BYTES`. */
const cappedBody = async (response: Response): Promise<Uint8Array | null> => {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_ICON_FILE_BYTES) {
    await response.body?.cancel();
    return null;
  }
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

/**
 * The icon file at `url`, as `fetcher` (the host's own `fetch`) gets it with
 * no cookie and no other credential, so a page that names another site's
 * address as its icon gets no request of the person's signed-in session sent
 * there. Read up to `MAX_ICON_FILE_BYTES`, and cut off when the look is:
 * null when it came and is no file to draw, `IconUnreached` when it did not
 * come.
 */
export const fetchIconFile = (
  fetcher: (url: string, init: RequestInit) => Promise<Response>,
  url: string,
): Effect.Effect<IconFile | null, IconUnreached> =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetcher(url, { signal, credentials: "omit", redirect: "follow" });
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      const bytes = await cappedBody(response);
      const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
      return bytes === null ? null : { type, bytes };
    },
    catch: () => new IconUnreached(),
  });

/** A page's address's origin, for `http:` and `https:` alone. */
export const iconOrigin = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:")
    ? parsed.origin
    : null;
};

/** The file a `data:` address holds, or null for one that is not an image or will not read. */
export const dataIconFile = (url: string): IconFile | null => {
  const match = /^data:([^,]*),(.*)$/s.exec(url);
  if (match === null) return null;
  const [, head = "", body = ""] = match;
  const parts = head.split(";");
  const type = parts[0] ?? "";
  if (!type.startsWith("image/")) return null;
  try {
    const bytes = parts.includes("base64")
      ? Uint8Array.from(atob(body), (char) => char.charCodeAt(0))
      : new TextEncoder().encode(decodeURIComponent(body));
    return bytes.length <= MAX_ICON_FILE_BYTES ? { type, bytes } : null;
  } catch {
    return null;
  }
};

const base64Of = (bytes: Uint8Array) => {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
};

/**
 * A script that draws `file` at `BROWSER_ICON_SIZE` pixels a side, kept to
 * its proportions and centred, and resolves to it as a PNG `data:` address,
 * or to null when the browser cannot read it. Run where it touches nothing of
 * the page: an isolated world.
 */
const drawIconScript = (file: IconFile): string => `(async () => {
  const size = ${BROWSER_ICON_SIZE};
  const bytes = Uint8Array.from(atob(${JSON.stringify(base64Of(file.bytes))}), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: ${JSON.stringify(file.type)} });
  const decoded = async () => {
    try {
      return await createImageBitmap(blob);
    } catch {
      // A vector icon is no bitmap: it is read as an image instead.
      const image = new Image();
      image.src = "data:image/svg+xml;base64," + ${JSON.stringify(base64Of(file.bytes))};
      await image.decode();
      return image;
    }
  };
  try {
    const image = await decoded();
    const width = image.width || size;
    const height = image.height || size;
    const fit = Math.min(size / width, size / height);
    const canvas = new OffscreenCanvas(size, size);
    const context = canvas.getContext("2d");
    if (context === null) return null;
    context.imageSmoothingQuality = "high";
    const drawn = { width: width * fit, height: height * fit };
    context.drawImage(image, (size - drawn.width) / 2, (size - drawn.height) / 2, drawn.width, drawn.height);
    const png = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
    let text = "";
    for (let at = 0; at < png.length; at += 0x8000) text += String.fromCharCode(...png.subarray(at, at + 0x8000));
    return "data:image/png;base64," + btoa(text);
  } catch {
    return null;
  }
})()`;

/**
 * A script that lists the icons a page declares, the best first: one drawn
 * for any size, then the nearest at or above `BROWSER_ICON_SIZE`, then the
 * rest; the site's `/favicon.ico` last, as browsers look for it when a page
 * names none. Run in an isolated world.
 */
export const pageIconsScript = `(() => {
  const size = ${BROWSER_ICON_SIZE};
  const links = [...document.querySelectorAll("link[rel][href]")].filter((link) =>
    link.rel.toLowerCase().split(/\\s+/).includes("icon"),
  );
  const rank = (link) => {
    const sizes = (link.getAttribute("sizes") || "").toLowerCase();
    if (sizes === "any" || (link.type || "").includes("svg")) return 0;
    const side = Math.max(0, ...sizes.split(/\\s+/).map((each) => Number.parseInt(each, 10) || 0));
    return side === 0 ? 2 : side >= size ? 1 + (side - size) / 10_000 : 3 + (size - side) / 100;
  };
  const named = links
    .sort((a, b) => rank(a) - rank(b))
    .map((link) => link.href)
    .filter((href) => href.length <= ${MAX_ICON_ADDRESS})
    .slice(0, ${MAX_NAMED});
  return [...named, new URL("/favicon.ico", location.href).href];
})()`;

const isAddresses = Schema.is(Schema.Array(Schema.String));
const decodeIcon = Schema.decodeUnknownOption(BrowserTabIcon);

/** The addresses `pageIconsScript` gave, or none when it gave something else. */
export const pageIconsOf = (read: unknown): ReadonlyArray<string> =>
  isAddresses(read) ? read : [];

interface Kept {
  /** The address the icon came from: another for the same origin is fetched anew. */
  readonly from: string;
  readonly icon: BrowserTabIcon | null;
}

/** The icons of the sites a host's tabs show, per origin, for as long as the host runs. */
export interface SiteIcons {
  /** The icon kept for the page's origin, if any: what a tab shows as it arrives there. */
  readonly known: (pageUrl: string) => BrowserTabIcon | null;
  /**
   * The icon of a page at `pageUrl` that names `candidates`, in its order:
   * the kept one when it came from the first of them, else the first that
   * `fetch` gets and `draw` draws. Null when none does, which is kept too,
   * unless one of them did not come: then it is tried again on the next look.
   */
  readonly resolve: (input: {
    readonly pageUrl: string;
    readonly candidates: ReadonlyArray<string>;
    readonly fetch: (url: string) => Effect.Effect<IconFile | null, IconUnreached>;
    /** Runs `drawIconScript`'s script where it can, and gives what it resolved to. */
    readonly draw: (script: string) => Effect.Effect<unknown>;
  }) => Effect.Effect<BrowserTabIcon | null>;
}

export const makeSiteIcons = (capacity = ICON_CACHE_ORIGINS): SiteIcons => {
  const kept = new Map<string, Kept>();
  const keep = (origin: string, entry: Kept) => {
    kept.delete(origin);
    kept.set(origin, entry);
    for (const oldest of kept.keys()) {
      if (kept.size <= capacity) break;
      kept.delete(oldest);
    }
  };
  return {
    known: (pageUrl) => {
      const origin = iconOrigin(pageUrl);
      return origin === null ? null : (kept.get(origin)?.icon ?? null);
    },
    resolve: Effect.fn("SiteIcons.resolve")(
      function* ({ pageUrl, candidates, fetch, draw }) {
        const origin = iconOrigin(pageUrl);
        const tried = candidates.filter(
          (url) => url.startsWith("data:") || iconOrigin(url) !== null,
        );
        const first = tried[0];
        if (origin === null || first === undefined) return null;
        const found = kept.get(origin);
        if (found?.from === first) {
          keep(origin, found);
          return found.icon;
        }
        let unreached = false;
        for (const url of tried.slice(0, MAX_TRIED)) {
          const file = url.startsWith("data:")
            ? dataIconFile(url)
            : yield* fetch(url).pipe(
                Effect.catchTag("IconUnreached", () =>
                  Effect.sync(() => {
                    unreached = true;
                    return null;
                  }),
                ),
              );
          if (file === null || file.bytes.length === 0 || file.bytes.length > MAX_ICON_FILE_BYTES)
            continue;
          const icon = decodeIcon(yield* draw(drawIconScript(file)));
          if (Option.isNone(icon)) continue;
          keep(origin, { from: first, icon: icon.value });
          return icon.value;
        }
        if (!unreached) keep(origin, { from: first, icon: null });
        return null;
      },
      Effect.timeoutOption(ICON_TIMEOUT_MS),
      Effect.map(Option.getOrNull),
    ),
  };
};
