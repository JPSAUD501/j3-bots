// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { DeviceId, PositiveInt } from "./base.ts";
import { BrowserSite } from "./browser.ts";
import { BrowserCookie, BrowserCookieChanges, BrowserHostError } from "./browserHost.ts";

// The sign-in link protocol (decision 0141): what the J3 Bots server asks of
// a browser the person linked, such as their own Chrome, Edge or Brave, to
// keep the sign-ins of the sites they chose in step with J3 Bots' own. It
// is a host of the shared sign-ins with no tabs: it reads and writes cookies
// and reports the cookies its sites change, of the sites it covers alone.
// The desktop app speaks it for the browser on its computer, over its own
// link to the server, and relays each call to the browser's extension. The
// server is the caller.

/** Bumped when a change would break a link and a server built a version apart. */
export const BROWSER_LINK_PROTOCOL_VERSION = 1;

/** The most sites one linked browser shares. */
export const MAX_LINKED_SITES = 500;

/**
 * The sites a linked browser covers, by registrable domain, as the sign-ins
 * name a site (`example.co.uk`). Only cookies whose own domain is of one of
 * them cross the link, either way: the server never reads a cookie missing
 * there as one removed, nor writes one there, of any other site.
 */
export const BrowserLinkScope = Schema.Array(BrowserSite).check(
  Schema.isMaxLength(MAX_LINKED_SITES),
);
export type BrowserLinkScope = typeof BrowserLinkScope.Type;

/** An id a linked browser mints: a store of its, or a run of it. */
const LinkId = Schema.String.check(Schema.isMinLength(16), Schema.isMaxLength(200));

/** What the server learns of a linked browser before it syncs anything. */
export const BrowserLinkHello = Schema.Struct({
  protocol: PositiveInt,
  /** The desktop that relays the link: the device whose token dialed it. */
  device: DeviceId,
  /**
   * Names the browser's cookie store as the link sees it, as a page host's
   * `cookieStore` does: the same for as long as the store keeps the shared
   * sites' cookies, another once the person cleared them in that browser.
   */
  cookieStore: LinkId,
  /** Names this run of the browser, as a page host's `browserRun` does. */
  browserRun: LinkId,
  scope: BrowserLinkScope,
});
export type BrowserLinkHello = typeof BrowserLinkHello.Type;

/**
 * What a linked browser tells the server, as it happens:
 *
 * - `cookies.changed`: cookies of its sites changed there, never the
 *   server's own writes (`cookies.write`) coming back.
 * - `scope.changed`: the person shared a site more, or one less.
 */
export const BrowserLinkEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("cookies.changed"), changes: BrowserCookieChanges }),
  Schema.Struct({ type: Schema.Literal("scope.changed"), scope: BrowserLinkScope }),
]);
export type BrowserLinkEvent = typeof BrowserLinkEvent.Type;

/** The calls the server makes on a linked browser. Each fails only with a `BrowserHostError`. */
export const BrowserLinkRpcs = RpcGroup.make(
  /** Who the link is. Asked first, once per connection. */
  Rpc.make("link.hello", { success: BrowserLinkHello, error: BrowserHostError }),
  /** The link's events, from the call on, until the connection ends. */
  Rpc.make("link.events", { success: BrowserLinkEvent, error: BrowserHostError, stream: true }),
  /** Every cookie of the sites it covers. */
  Rpc.make("cookies.read", {
    success: Schema.Struct({ cookies: Schema.Array(BrowserCookie) }),
    error: BrowserHostError,
  }),
  /** Sets and removes cookies of the sites it covers; it reports none of it back. */
  Rpc.make("cookies.write", {
    payload: { changes: BrowserCookieChanges },
    error: BrowserHostError,
  }),
);
