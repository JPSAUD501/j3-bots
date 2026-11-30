// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BrowserCookie,
  type BrowserCookieChanges,
  BrowserHostError,
  type BrowserLinkEvent,
  type BrowserLinkHello,
  type BrowserLinkScope,
  BrowserLinkRpcs,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import type * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcClientError from "effect/rpc/RpcClientError";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

/**
 * A browser the person linked (decision 0141): a host of the shared sign-ins
 * with no tabs, which reads and writes the cookies of the sites it covers.
 * One method per call of `BrowserLinkRpcs`, so the server holds one across a
 * connection as the desktop that relays it does.
 */
export interface LinkHost {
  readonly hello: Effect.Effect<BrowserLinkHello, BrowserHostError>;
  readonly events: Stream.Stream<BrowserLinkEvent, BrowserHostError>;
  readonly readCookies: Effect.Effect<
    { readonly cookies: ReadonlyArray<BrowserCookie>; readonly scope: BrowserLinkScope },
    BrowserHostError
  >;
  readonly writeCookies: (changes: BrowserCookieChanges) => Effect.Effect<void, BrowserHostError>;
}

/** The handlers that answer `BrowserLinkRpcs` with `host`, for the side that relays the browser. */
export const linkHostHandlers = (host: LinkHost) =>
  BrowserLinkRpcs.toLayer({
    "link.hello": () => host.hello,
    "link.events": () => host.events,
    "cookies.read": () => host.readCookies,
    "cookies.write": ({ changes }) => host.writeCookies(changes),
  });

/** A link's client, as the server holds one: a call the connection loses fails as `closed`. */
export type LinkHostClient = RpcClient.RpcClient<
  RpcGroup.Rpcs<typeof BrowserLinkRpcs>,
  RpcClientError.RpcClientError
>;

const lost = (cause: RpcClientError.RpcClientError) =>
  Effect.fail(new BrowserHostError({ reason: "closed", detail: cause.message.slice(0, 500) }));

/** The linked browser at the other end of `client`, for the server. */
export const remoteLinkHost = (client: LinkHostClient): LinkHost => ({
  hello: client["link.hello"]().pipe(Effect.catchTag("RpcClientError", lost)),
  events: client["link.events"]().pipe(
    Stream.catchTag("RpcClientError", (cause) => Stream.fromEffect(lost(cause))),
  ),
  readCookies: client["cookies.read"]().pipe(Effect.catchTag("RpcClientError", lost)),
  writeCookies: (changes) =>
    client["cookies.write"]({ changes }).pipe(Effect.catchTag("RpcClientError", lost)),
});
