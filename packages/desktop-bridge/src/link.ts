// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  appPairingLinkParts,
  AppPairingLink,
  AppTarget,
  PairingCode,
  parseUrl,
  ServerOrigin,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaIssue from "effect/SchemaIssue";

/**
 * What a link to the desktop app asks for: a conversation or a room opened, as
 * a notification click opens it (`open`), or pairing with a server, which the
 * app asks the operator about first and never does by itself (`pair`). A link
 * in the app's scheme that is none of these (`unreadable`) is said to be one,
 * so the operator who followed it learns why nothing opened.
 */
const OpenLink = Schema.TaggedStruct("open", { target: AppTarget });
const PairLink = Schema.TaggedStruct("pair", { server: ServerOrigin, code: PairingCode });

export const AppLink = Schema.Union([OpenLink, PairLink, Schema.TaggedStruct("unreadable", {})]);
export type AppLink = typeof AppLink.Type;

/** A link to the desktop app that it can act on: what `AppLinkUrl` reads. */
export const ReadAppLink = Schema.Union([OpenLink, PairLink]);
export type ReadAppLink = typeof ReadAppLink.Type;

/** `/<one segment>`, with at most a final `/`, as some systems add one to a link they hand over. */
const ONE_SEGMENT = /^\/([^/]+)\/?$/;

/** The id a link's path carries, percent-decoded; none when it is not one segment or not decodable. */
const idIn = (url: URL): Option.Option<string> =>
  url.search === ""
    ? Option.flatMap(Option.fromNullishOr(ONE_SEGMENT.exec(url.pathname)?.[1]), (segment) =>
        Option.liftThrowable(decodeURIComponent)(segment),
      )
    : Option.none();

/**
 * What `text` asks for, in `AppLink`'s encoded form for its schema to check
 * (an id's length, a server's origin, a code's form),
 * or none when it is not a link of `scheme`'s shape: a host that names what it
 * opens, nothing else in its authority, and only what that host takes. A
 * pairing link is `AppPairingLink`'s; any other has no fragment.
 */
const read = (scheme: string, text: string): Option.Option<typeof ReadAppLink.Encoded> =>
  Option.flatMap(parseUrl(text), (url) => {
    if (url.protocol !== `${scheme}:`) return Option.none();
    if (url.host === "pair") {
      return Option.map(appPairingLinkParts(scheme, text), (parts) => ({
        _tag: "pair" as const,
        ...parts,
      }));
    }
    if (text.includes("#")) return Option.none();
    if (url.username !== "" || url.password !== "" || url.port !== "") return Option.none();
    switch (url.host) {
      case "bot":
        return Option.map(idIn(url), (botId) => ({
          _tag: "open" as const,
          target: { _tag: "conversation" as const, botId },
        }));
      case "room":
        return Option.map(idIn(url), (roomId) => ({
          _tag: "open" as const,
          target: { _tag: "room" as const, roomId },
        }));
      default:
        return Option.none();
    }
  });

/** `link` as a link of `scheme`. */
const write = (scheme: string, link: typeof ReadAppLink.Encoded): string => {
  if (link._tag === "pair") return Schema.encodeSync(AppPairingLink(scheme))(link);
  const { target } = link;
  return target._tag === "conversation"
    ? `${scheme}://bot/${encodeURIComponent(target.botId)}`
    : `${scheme}://room/${encodeURIComponent(target.roomId)}`;
};

/**
 * A link to the desktop app, in the scheme of the build it is for (`j3bots`,
 * or `j3bots-dev` for a development build, so the two never take each other's
 * links):
 *
 * - `<scheme>://bot/<id>` opens that bot's conversation;
 * - `<scheme>://room/<id>` opens that room;
 * - `<scheme>://pair?server=<origin>#<code>` asks to pair with that server
 *   (`AppPairingLink`).
 *
 * An id is percent-encoded, as in the web client's addresses. Anything else
 * (another scheme, another host, a path beyond the id, an unknown or repeated
 * parameter, a server that is not an `http:` or `https:` origin, a code that is
 * missing or not a code) is not a link to the app: `inAppScheme` tells
 * one in its scheme from text that is no link to it at all.
 */
export const AppLinkUrl = (scheme: string) =>
  Schema.String.pipe(
    Schema.decodeTo(ReadAppLink, {
      decode: SchemaGetter.transformEffect((text: string, options) =>
        Effect.fromOption(read(scheme, text)).pipe(
          Effect.mapError(
            () =>
              new SchemaIssue.InvalidValue(
                { message: `a ${scheme}: link to a bot, a room or pairing` },
                text,
                options,
              ),
          ),
        ),
      ),
      encode: SchemaGetter.transform((link: typeof ReadAppLink.Encoded) => write(scheme, link)),
    }),
  );

/**
 * Whether `text` is in `scheme`, so meant for this build of the app, whether
 * or not it is a link the app can open: a launch's other arguments are not.
 */
export const inAppScheme = (scheme: string, text: string): boolean =>
  text.toLowerCase().startsWith(`${scheme}:`);
