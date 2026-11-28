// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { ServerOrigin } from "./link.ts";

// Reaching the bots from anywhere through the operator's own Tailscale
// (decision 0117): `tailscale serve` on the server's computer terminates
// HTTPS for its tailnet name and passes each request to the server's port on
// 127.0.0.1. The server reads Tailscale's state with its command line, and
// changes it only to add or remove that one route.

/** The oldest Tailscale the server works with: 1.104.4 fixes TS-2026-014 to 017. */
export const TAILSCALE_MINIMUM_VERSION = "1.104.4";

/** The system of the computer the server runs on, which says how Tailscale is installed and run. */
export const TailscaleSystem = Schema.Literals(["linux", "macos", "windows", "other"]);
export type TailscaleSystem = typeof TailscaleSystem.Type;

/** Tailscale's own pages the operator is sent to. J3 Bots links to them and ships none of Tailscale. */
export const TAILSCALE_PAGES = {
  download: {
    linux: "https://tailscale.com/download/linux",
    macos: "https://tailscale.com/download/mac",
    windows: "https://tailscale.com/download/windows",
    other: "https://tailscale.com/download",
  },
  /** Where MagicDNS and HTTPS certificates are turned on for a tailnet. */
  dns: "https://login.tailscale.com/admin/dns",
  /** Where a machine is renamed, or approved. */
  machines: "https://login.tailscale.com/admin/machines",
} as const satisfies {
  readonly download: Record<TailscaleSystem, string>;
  readonly dns: string;
  readonly machines: string;
};

/** An `https:` address, such as the sign-in page Tailscale gives a signed-out machine. */
const HttpsUrl = Schema.String.check(
  Schema.makeFilter(
    (text: string) => URL.parse(text)?.protocol === "https:" || "an https: address",
  ),
);

/**
 * Where the server's Tailscale stands, in the order the operator gets it
 * ready: installed, running, signed in, current, with HTTPS for its tailnet,
 * then serving the bots or not.
 */
export const TailscaleState = Schema.Union([
  /**
   * Tailscale cannot stand in front of this server: it serves HTTPS itself
   * (`serves-https`), or listens on an address other than every interface or
   * loopback, so `127.0.0.1` does not reach it (`not-on-loopback`).
   */
  Schema.TaggedStruct("unsupported", {
    reason: Schema.Literals(["serves-https", "not-on-loopback"]),
  }),
  Schema.TaggedStruct("not-installed", {}),
  /**
   * Installed, but not running: `daemon` is false when its service does not
   * answer at all, true when it answers and Tailscale is turned off.
   */
  Schema.TaggedStruct("not-running", { daemon: Schema.Boolean }),
  /** Signed out. `signInUrl` is the page Tailscale gave to sign in at, when it gave one. */
  Schema.TaggedStruct("signed-out", { signInUrl: Schema.NullOr(HttpsUrl) }),
  /** Signed in, waiting for an admin of the tailnet to approve this machine. */
  Schema.TaggedStruct("needs-approval", {}),
  /** Older than `TAILSCALE_MINIMUM_VERSION`. */
  Schema.TaggedStruct("outdated", { version: Schema.String }),
  /** The tailnet gives this machine no HTTPS certificate: MagicDNS or HTTPS is off for it. */
  Schema.TaggedStruct("https-off", {}),
  /**
   * Ready, not serving the bots. `origin` is where they would be, and
   * `machine` the machine's name in it, which a certificate makes public.
   */
  Schema.TaggedStruct("off", { origin: ServerOrigin, machine: Schema.String }),
  /** Something else this machine serves through Tailscale holds both ports the server would use. */
  Schema.TaggedStruct("ports-taken", {}),
  /**
   * Serving the bots at `origin`. `account` is the Tailscale account the
   * machine is signed in with, which a phone signs in with too. `public` is
   * Funnel turned on for the route, which puts it on the internet.
   */
  Schema.TaggedStruct("on", {
    origin: ServerOrigin,
    account: Schema.NullOr(Schema.String),
    public: Schema.Boolean,
  }),
  /** Tailscale's command line answered what the server could not read, in its words. */
  Schema.TaggedStruct("failed", { detail: Schema.String }),
]);
export type TailscaleState = typeof TailscaleState.Type;

export const TailscaleStatus = Schema.Struct({
  system: TailscaleSystem,
  state: TailscaleState,
});
export type TailscaleStatus = typeof TailscaleStatus.Type;

/** What turning the route on or off did, and where Tailscale stands after. */
export const TailscaleTurned = Schema.Union([
  Schema.TaggedStruct("done", { status: TailscaleStatus }),
  /**
   * Changing Tailscale's routes needs an administrator on this machine: the
   * operator runs `command` themselves, and the server only reads the state
   * after.
   */
  Schema.TaggedStruct("run-yourself", { command: Schema.String, status: TailscaleStatus }),
  /** Tailscale refused, with its reason. */
  Schema.TaggedStruct("failed", { detail: Schema.String, status: TailscaleStatus }),
]);
export type TailscaleTurned = typeof TailscaleTurned.Type;

/**
 * A client calls these without relying on them: one that fails, as on a
 * server from before them, leaves the feature out
 * (`docs/architecture/clients.md`, Protocol).
 */
export const TailscaleRpcs = RpcGroup.make(
  /** Reads Tailscale's state now. */
  Rpc.make("tailscale.status", { success: TailscaleStatus }),
  /**
   * Has Tailscale serve the bots, or keeps serving them privately when Funnel
   * made them public. Idempotent: a route already on is left as it is.
   */
  Rpc.make("tailscale.turnOn", { success: TailscaleTurned }),
  /** Removes the route to the bots, and only that route. */
  Rpc.make("tailscale.turnOff", { success: TailscaleTurned }),
);
