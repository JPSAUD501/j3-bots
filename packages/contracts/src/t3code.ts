// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { ConnectorId, Label } from "./base.ts";
import { Connector, MAX_CONNECTOR_URL_LENGTH } from "./connector.ts";
import { ConnectorCommandError } from "./errors.ts";

// ---------------------------------------------------------------------------
// The person's own T3 Code, as a connector (decision 0116). Settings → T3 Code
// finds one on the server's machine, or checks the address the person pastes
// for one on another machine, and connects it: an ordinary remote connector,
// which then signs in with T3 Code's own approval page. Only the server knows
// how a T3 Code is found and read (`packages/engine-t3`); these are its
// answers, in J3 Bots' words.
// ---------------------------------------------------------------------------

/** The oldest T3 Code that can be connected: the first to serve MCP Events to outside clients. */
export const MIN_T3_CODE_VERSION = "0.1.12";

/** A T3 Code's version and its name, as it reports them about itself: cleaned and capped. */
const About = { version: Label, label: Label };

/**
 * A T3 Code on the server's own machine, as `t3code.find` sees it:
 * - `found`: one that answers, recent enough to connect;
 * - `too-old`: one that answers, older than `MIN_T3_CODE_VERSION`;
 * - `not-found`: none answers there (or only J3 Bots' own engine, which is
 *   never offered).
 */
export const T3CodeHere = Schema.Union([
  Schema.TaggedStruct("found", About),
  Schema.TaggedStruct("too-old", { version: Label }),
  Schema.TaggedStruct("not-found", {}),
]);
export type T3CodeHere = typeof T3CodeHere.Type;

/**
 * How J3 Bots reaches a T3 Code at an address the person pasted:
 * `internet`, a public address such as T3 Connect's; `own-network`, one in
 * the person's own network, such as a Tailscale name, which their Connect
 * also confirms.
 */
export const T3CodeRoute = Schema.Literals(["internet", "own-network"]);
export type T3CodeRoute = typeof T3CodeRoute.Type;

/**
 * What answers at an address the person pasted, as `t3code.check` reads it:
 * a T3 Code to connect, one too old, something that is no T3 Code, or
 * nothing at all.
 */
export const T3CodeThere = Schema.Union([
  Schema.TaggedStruct("found", { ...About, route: T3CodeRoute }),
  Schema.TaggedStruct("too-old", { version: Label }),
  Schema.TaggedStruct("not-t3-code", {}),
  Schema.TaggedStruct("unreachable", {}),
]);
export type T3CodeThere = typeof T3CodeThere.Type;

const parseUrl: (text: string) => Option.Option<URL> = Option.liftThrowable(
  (text: string) => new URL(text),
);

/**
 * The address of a T3 Code on another machine, as T3 Code shows it ("MCP
 * URL"): `https:`, with no user name, password, query or fragment, since
 * T3 Code signs in outside clients only over `https:` away from its own
 * machine. It names a host the person chose, and carries no key.
 */
export const T3CodeAddress = Schema.String.check(
  Schema.makeFilter(
    (text: string) =>
      (text.length <= MAX_CONNECTOR_URL_LENGTH &&
        !/[\x00-\x20\x7f]/.test(text) &&
        Option.exists(
          parseUrl(text),
          (url) =>
            url.protocol === "https:" &&
            url.username === "" &&
            url.password === "" &&
            url.search === "" &&
            url.hash === "",
        )) ||
      "an https: address with no user name, query, fragment, space or control character",
  ),
).pipe(Schema.brand("T3CodeAddress"));
export type T3CodeAddress = typeof T3CodeAddress.Type;

/** Which T3 Code `t3code.connect` connects: the one found on the server's machine, or the one at an address. */
export const T3CodeTarget = Schema.Union([
  Schema.TaggedStruct("here", {}),
  Schema.TaggedStruct("there", { address: T3CodeAddress }),
]);
export type T3CodeTarget = typeof T3CodeTarget.Type;

/**
 * How `t3code.connect` ended: the connector, added (or the one already
 * there), which `connector.beginSignIn` signs in next; or no T3 Code to
 * connect any more, as `t3code.find` or `t3code.check` would now say it.
 */
export const T3CodeConnected = Schema.Union([
  Schema.TaggedStruct("connected", { connector: Connector }),
  Schema.TaggedStruct("not-connected", {
    found: Schema.Union([
      Schema.TaggedStruct("too-old", { version: Label }),
      Schema.TaggedStruct("not-found", {}),
    ]),
  }),
]);
export type T3CodeConnected = typeof T3CodeConnected.Type;

/**
 * Settings → T3 Code. Each request is the person's own, from a paired client:
 * no bot reaches these. They are new in 0.17.0, and a client calls them only
 * from that page; against an older server, which has none of them, a call
 * fails, and the page says it couldn't look for T3 Code, with Try again.
 */
export const T3CodeRpcs = RpcGroup.make(
  /**
   * Looks for a T3 Code on the server's own machine, now: where its runtime
   * file says it listens, else its default port, on loopback only, read
   * without credentials. J3 Bots' own engine is never one.
   */
  Rpc.make("t3code.find", { success: T3CodeHere }),
  /** Reads what answers at the address the person pasted, without credentials. */
  Rpc.make("t3code.check", { payload: { address: T3CodeAddress }, success: T3CodeThere }),
  /**
   * Connects the T3 Code, read again first, as the connector `id`, for every
   * bot: the person's press is their yes to an address on the server's
   * machine or in their own network. A T3 Code already connected (by its
   * environment) is answered as it is. Fails with the secrets' conflict while
   * they cannot be written.
   */
  Rpc.make("t3code.connect", {
    payload: { id: ConnectorId, target: T3CodeTarget },
    success: T3CodeConnected,
    error: ConnectorCommandError,
  }),
);
