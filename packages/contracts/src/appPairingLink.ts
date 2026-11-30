// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaIssue from "effect/SchemaIssue";
import { normalizePairingCode } from "./device.ts";
import { bareServerOrigin, PairingLinkTarget, parseUrl } from "./link.ts";

// Kept apart from the server's own pairing link (`link.ts`), which every
// client loads at once: only the pages that set an app up, and the apps,
// read or write this one.

/** The host of an app's pairing link: `<scheme>://pair?…`. */
const APP_PAIRING_HOST = "pair";

/** What an app's pairing link carries, as its text holds them. */
export interface AppPairingLinkParts {
  readonly server: string;
  readonly code: string;
}

/**
 * What an app's pairing link carries, as written, for its schema to check:
 * the server, taken as a typed address is when it is a bare origin, and the
 * code, read as a typed one is (`normalizePairingCode`). None when `text` is
 * not of the link's shape: `scheme`, the host `pair` and nothing else in the
 * authority, no path, one query parameter, `server`, given once, and a
 * fragment.
 */
export const appPairingLinkParts = (
  scheme: string,
  text: string,
): Option.Option<AppPairingLinkParts> =>
  Option.flatMap(parseUrl(text), (url) => {
    const params = url.searchParams;
    const shaped =
      url.protocol === `${scheme}:` &&
      url.host === APP_PAIRING_HOST &&
      url.username === "" &&
      url.password === "" &&
      (url.pathname === "" || url.pathname === "/") &&
      [...params.keys()].length === 1 &&
      params.getAll("server").length === 1 &&
      url.hash.length > 1;
    if (!shaped) return Option.none();
    const server = params.get("server") ?? "";
    return Option.some({
      // Anything that is not a bare origin is left as it is, for the schema to refuse.
      server: Option.getOrElse(bareServerOrigin(server), () => server),
      code: normalizePairingCode(url.hash.slice(1)),
    });
  });

/** An app's pairing link as text: the server in the query, the code as the fragment. */
export const appPairingLinkText = (scheme: string, { server, code }: AppPairingLinkParts) =>
  `${scheme}://${APP_PAIRING_HOST}?${new URLSearchParams({ server })}#${code}`;

/**
 * A link that opens an app of J3 Bots, the desktop app or the Android app, to
 * pair it with a server: `<scheme>://pair?server=<origin>#<code>`, in the
 * scheme of the app's build (`j3bots`, or a development or preview build's
 * own). A web page opens it when the operator asks to set the app up from
 * there. The code is the fragment, as in `PairingLink`: an app is handed the
 * link whole, but nothing that logs a URL's query, such as a proxy in front
 * of a fallback page, gets it. It never pairs by itself: the app shows the
 * server it names and asks before it connects. The code still works once and
 * expires as any code does.
 */
export const AppPairingLink = (scheme: string) =>
  Schema.String.pipe(
    Schema.decodeTo(PairingLinkTarget, {
      decode: SchemaGetter.transformEffect((text: string, options) =>
        Effect.fromOption(appPairingLinkParts(scheme, text)).pipe(
          Effect.mapError(
            () =>
              new SchemaIssue.InvalidValue(
                { message: `a ${scheme}://pair link with a server and a code` },
                text,
                options,
              ),
          ),
        ),
      ),
      encode: SchemaGetter.transform((parts: AppPairingLinkParts) =>
        appPairingLinkText(scheme, parts),
      ),
    }),
  );
