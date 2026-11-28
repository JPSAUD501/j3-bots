// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  checkedAddresses,
  DEFAULT_GUARD,
  type GuardedFetch,
  type GuardOptions,
  makeGuardedFetch,
  type Resolver,
  type UrlPolicy,
} from "@j3-bots/connectors/guard";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { ICON_TIMEOUT_MS, type IconFile, IconUnreached, MAX_ICON_FILE_BYTES } from "./icons.ts";

// An icon file a page names, fetched by the host itself (docs/architecture/
// security.md, "Site icons"). The page chooses the address, and the request
// leaves from the host, outside the browser's rules for a page's requests, so
// it goes through the guard connectors' requests go through: HTTPS to an
// address of the public internet alone, checked as the connection opens and
// connected to as checked, never the host's own machine, its network or a
// cloud's metadata service, whatever a name, a second answer from its
// resolver or a redirect says. It carries no cookie or other credential.

/** How many redirects an icon's request follows, each one a new request the guard checks. */
const MAX_REDIRECTS = 3;
/** Says what asks for the file: the host, not the browser. */
const USER_AGENT = "J3 Bots (site icon)";

/** Where an icon may be fetched from: the public internet, or, for checks on the loopback, there too. */
export type IconNetwork = "public" | "loopback-too";

const POLICIES: Readonly<Record<IconNetwork, UrlPolicy>> = {
  public: { loopback: "refuse", privateNetwork: "refuse", redirects: "recheck" },
  "loopback-too": { loopback: "allow-http", privateNetwork: "refuse", redirects: "recheck" },
};

/** How a host fetches icons: its guarded fetch, under the policy of `network`. */
export interface IconFetch {
  readonly network: IconNetwork;
  readonly resolve: Resolver;
  readonly fetch: GuardedFetch;
}

/** A host's icon fetching, holding its connections until the scope closes. */
export const makeIconFetch = (
  network: IconNetwork,
  resolve: Resolver = DEFAULT_GUARD.resolve,
): Effect.Effect<IconFetch, never, Scope.Scope> => {
  const guard: GuardOptions = {
    maxResponseBytes: MAX_ICON_FILE_BYTES,
    connectTimeoutMs: ICON_TIMEOUT_MS,
    answerTimeoutMs: ICON_TIMEOUT_MS,
    resolve,
  };
  return Effect.map(makeGuardedFetch(POLICIES[network], guard), (fetch) => ({
    network,
    resolve,
    fetch,
  }));
};

/** A request the guard refused, or whose answer passed its cap: the icon is none, not missing. */
class IconRefused extends Schema.TaggedError<IconRefused>()("IconRefused", {}) {}

/** What the guard refuses, as opposed to what did not come. */
const isRefusal = Schema.is(
  Schema.Struct({ _tag: Schema.Literals(["UrlRefused", "ResponseTooLarge"]) }),
);

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * Whether a page at `page` may have its icons fetched: its host must be
 * one the guard would let a request reach, whatever the page's scheme. A
 * page on the host's own machine or its network has none fetched.
 */
const pageMayHaveIcons = (page: string, through: IconFetch) =>
  Effect.suspend(() => {
    const url = URL.parse(page);
    if (url === null || (url.protocol !== "http:" && url.protocol !== "https:"))
      return Effect.succeed(false);
    // Judged by its host alone: a page over plain HTTP may still name an icon over HTTPS.
    const host = new URL(`https://${url.host}/`);
    return checkedAddresses(host, POLICIES[through.network], through.resolve).pipe(
      Effect.as(true),
      Effect.catchTags({
        UrlRefused: () => Effect.succeed(false),
        Unreachable: () => Effect.fail(new IconUnreached()),
      }),
    );
  });

/** What one request for an icon gave: the file, or where it said to ask next. */
type Hop =
  | { readonly kind: "file"; readonly file: IconFile | null }
  | { readonly kind: "redirect"; readonly to: URL | null };

/** One request for `url` through the guard, its redirect not followed. */
const hopTo = (url: URL, through: IconFetch): Effect.Effect<Hop, IconUnreached> =>
  Effect.tryPromise({
    try: async (signal): Promise<Hop> => {
      const response = await through.fetch(url, {
        signal,
        headers: { accept: "image/*", "user-agent": USER_AGENT },
      });
      if (REDIRECTS.has(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get("location");
        return { kind: "redirect", to: location === null ? null : URL.parse(location, url.href) };
      }
      if (!response.ok) {
        await response.body?.cancel();
        return { kind: "file", file: null };
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
      return { kind: "file", file: { type, bytes } };
    },
    catch: (cause) => (isRefusal(cause) ? new IconRefused() : new IconUnreached()),
  }).pipe(Effect.catchTag("IconRefused", () => Effect.succeed<Hop>({ kind: "file", file: null })));

/**
 * The icon file at `url` that the page at `page` names, fetched `through`
 * the host's guard: null when it may not be fetched, as from a page that is
 * itself on the host's machine or network, or when it came and is no file
 * to draw; `IconUnreached` when it did not come. Read up to
 * `MAX_ICON_FILE_BYTES`, and cut off when the look is.
 */
export const fetchIconFile = (
  url: string,
  page: string,
  through: IconFetch,
): Effect.Effect<IconFile | null, IconUnreached> =>
  Effect.gen(function* () {
    if (!(yield* pageMayHaveIcons(page, through))) return null;
    let at = URL.parse(url);
    for (let hop = 0; at !== null && hop <= MAX_REDIRECTS; hop += 1) {
      const answer = yield* hopTo(at, through);
      if (answer.kind === "file") return answer.file;
      at = answer.to;
    }
    return null;
  });
