// SPDX-License-Identifier: AGPL-3.0-or-later
import { ServerOrigin, TAILSCALE_MINIMUM_VERSION, type TailscaleState } from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { TailscaleRun } from "./TailscaleCli.ts";

// What the server reads of Tailscale's command line, and what it makes of it.
// The shapes are Tailscale's own (**Read** in its source at 14779136,
// `ipn/ipnstate/ipnstate.go` and `ipn/serve.go`, 28 Nov 2026); only the fields
// read here are decoded, and any other is passed over.

/** `tailscale status --json`, as far as it is read. */
const StatusJson = Schema.Struct({
  BackendState: Schema.String,
  AuthURL: Schema.optional(Schema.String),
  Version: Schema.optional(Schema.String),
  Self: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        DNSName: Schema.optional(Schema.String),
        UserID: Schema.optional(Schema.Number),
      }),
    ),
  ),
  User: Schema.optional(
    Schema.NullOr(
      Schema.Record(Schema.String, Schema.Struct({ LoginName: Schema.optional(Schema.String) })),
    ),
  ),
  /** The names the tailnet gives this machine certificates for: none while HTTPS is off for it. */
  CertDomains: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
});
type StatusJson = typeof StatusJson.Type;

/**
 * `tailscale serve status --json`: Tailscale's serve configuration. `TCP` is
 * keyed by port, `Web` by `<name>:<port>`, and each web handler by its mount
 * point. `null` or `{}` when nothing is served.
 */
const ServeJson = Schema.NullOr(
  Schema.Struct({
    TCP: Schema.optional(
      Schema.NullOr(
        Schema.Record(
          Schema.String,
          Schema.Struct({
            HTTPS: Schema.optional(Schema.Boolean),
            HTTP: Schema.optional(Schema.Boolean),
            TCPForward: Schema.optional(Schema.String),
          }),
        ),
      ),
    ),
    Web: Schema.optional(
      Schema.NullOr(
        Schema.Record(
          Schema.String,
          Schema.Struct({
            Handlers: Schema.optional(
              Schema.NullOr(
                Schema.Record(
                  Schema.String,
                  Schema.Struct({ Proxy: Schema.optional(Schema.String) }),
                ),
              ),
            ),
          }),
        ),
      ),
    ),
    AllowFunnel: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.Boolean))),
  }),
);
type ServeJson = typeof ServeJson.Type;

const decodeStatus = Schema.decodeUnknownResult(Schema.fromJsonString(StatusJson));
const decodeServe = Schema.decodeUnknownResult(Schema.fromJsonString(ServeJson));
const decodeOrigin = Schema.decodeUnknownOption(ServerOrigin);

/** The ports the server adds its route at, the first one free: Tailscale's HTTPS port, then its other. */
const ROUTE_PORTS = [443, 8443] as const;

/** Where Tailscale serves the bots: the machine's tailnet name, and the origin and port of the route. */
export interface Reach {
  readonly name: string;
  readonly origin: ServerOrigin;
  readonly port: number;
}

/** Where Tailscale stands, and where it serves the bots, while it does. */
export interface Reading {
  readonly state: TailscaleState;
  readonly reach: Option.Option<Reach>;
}

const alone = (state: TailscaleState): Reading => ({ state, reach: Option.none() });

/**
 * The first line of what the command line printed, as the operator may be
 * shown it: an auth key in it left out, and at most 200 characters.
 */
export const scrubbed = (output: string): string => {
  const line =
    output
      .split(/\r?\n/)
      .map((each) => each.trim())
      .find((each) => each !== "") ?? "";
  const clean = line.replace(/tskey-[\w-]+/g, "tskey-…");
  return clean.length > 200 ? `${clean.slice(0, 199)}…` : clean;
};

const failed = (run: TailscaleRun): Reading =>
  alone({
    _tag: "failed",
    detail:
      run._tag === "did-not-run"
        ? "Tailscale's command line did not answer."
        : scrubbed(run.stderr) || scrubbed(run.stdout) || `It ended with code ${run.exitCode}.`,
  });

/** What the command line says when it finds no daemon to talk to. */
const NO_DAEMON =
  /failed to connect|doesn't appear to be running|not running|connection refused|tailscaled/i;

/** `1.106.0-t1a2b3c…` as `[1, 106, 0]`, or none. */
const versionParts = (version: string): Option.Option<readonly [number, number, number]> => {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  return match === null
    ? Option.none()
    : Option.some([Number(match[1]), Number(match[2]), Number(match[3])]);
};

/** Whether `version` is older than `TAILSCALE_MINIMUM_VERSION`. A version it cannot read is not held against it. */
const isOutdated = (version: string): boolean => {
  const [given, minimum] = [versionParts(version), versionParts(TAILSCALE_MINIMUM_VERSION)];
  if (Option.isNone(given) || Option.isNone(minimum)) return false;
  for (const index of [0, 1, 2] as const) {
    if (given.value[index] !== minimum.value[index]) {
      return given.value[index] < minimum.value[index];
    }
  }
  return false;
};

/** Tailscale's state that needs no look at its routes, or the running machine's details to look further. */
export type StatusReading =
  | { readonly _tag: "settled"; readonly reading: Reading }
  | {
      readonly _tag: "running";
      /** The machine's tailnet name, without its final dot. */
      readonly name: string;
      readonly account: string | null;
      readonly version: string;
      readonly https: boolean;
    };

/** What `tailscale status --json` says, run as it was. */
export const readStatus = (run: TailscaleRun): StatusReading => {
  if (run._tag === "did-not-run") return { _tag: "settled", reading: failed(run) };
  const decoded = decodeStatus(run.stdout);
  if (Result.isFailure(decoded)) {
    return {
      _tag: "settled",
      reading:
        run.exitCode !== 0 && NO_DAEMON.test(run.stderr)
          ? alone({ _tag: "not-running", daemon: false })
          : failed(run),
    };
  }
  return fromStatus(decoded.success);
};

const fromStatus = (status: StatusJson): StatusReading => {
  const settled = (state: TailscaleState): StatusReading => ({
    _tag: "settled",
    reading: alone(state),
  });
  switch (status.BackendState) {
    case "Running":
      break;
    case "NeedsLogin": {
      const url = status.AuthURL ?? "";
      return settled({
        _tag: "signed-out",
        signInUrl: URL.parse(url)?.protocol === "https:" ? url : null,
      });
    }
    case "NeedsMachineAuth":
      return settled({ _tag: "needs-approval" });
    // Stopped (turned off), Starting, NoState: the daemon answers, Tailscale does not run.
    default:
      return settled({ _tag: "not-running", daemon: true });
  }
  const name = (status.Self?.DNSName ?? "").replace(/\.$/, "").toLowerCase();
  const userId = status.Self?.UserID;
  const account =
    userId === undefined ? null : (status.User?.[String(userId)]?.LoginName ?? null) || null;
  return {
    _tag: "running",
    name,
    account,
    version: status.Version ?? "",
    https:
      name !== "" &&
      (status.CertDomains ?? []).some((domain) => domain.replace(/\.$/, "").toLowerCase() === name),
  };
};

/** Whether a web handler's `Proxy` passes requests to the server's own port on loopback. */
const proxiesTo = (proxy: string, serverPort: number) => {
  const url = URL.parse(proxy.includes("://") ? proxy : `http://${proxy}`);
  return (
    url !== null &&
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
    url.port === String(serverPort) &&
    url.pathname === "/" &&
    url.search === ""
  );
};

/** `<name>:<port>` as its name and port. */
const hostPort = (key: string) => {
  const at = key.lastIndexOf(":");
  return at === -1
    ? null
    : { name: key.slice(0, at).toLowerCase(), port: Number(key.slice(at + 1)) };
};

/** What Tailscale's routes are, for the server on `serverPort`. */
type Route =
  /** The server's own route: HTTPS on `port` for the machine's name, `/` to the server and nothing else. */
  | { readonly _tag: "ours"; readonly port: number; readonly public: boolean }
  /** No route of ours; `port` is the first of `ROUTE_PORTS` nothing holds. */
  | { readonly _tag: "free"; readonly port: number }
  /** No route of ours, and something else holds every one of `ROUTE_PORTS`. */
  | { readonly _tag: "taken" };

/**
 * The server's route among Tailscale's, or the port to add it at. A route is
 * the server's only when all it serves on that port is `/` to the server: one
 * that serves anything else there belongs to someone else, and the server
 * never changes or removes it.
 */
const routeOf = (serve: ServeJson, name: string, serverPort: number): Route => {
  const tcp = serve?.TCP ?? {};
  const web = serve?.Web ?? {};
  const ours = Object.entries(web).flatMap(([key, config]) => {
    const at = hostPort(key);
    const handlers = Object.entries(config.Handlers ?? {});
    if (at === null || at.name !== name || tcp[String(at.port)]?.HTTPS !== true) return [];
    const [only, ...others] = handlers;
    return only !== undefined &&
      others.length === 0 &&
      only[0] === "/" &&
      proxiesTo(only[1].Proxy ?? "", serverPort)
      ? [{ port: at.port, public: serve?.AllowFunnel?.[key] === true }]
      : [];
  });
  const first = ours.toSorted((a, b) => a.port - b.port)[0];
  if (first !== undefined) return { _tag: "ours", ...first };
  const held = (port: number) =>
    tcp[String(port)] !== undefined || Object.keys(web).some((key) => hostPort(key)?.port === port);
  const free = ROUTE_PORTS.find((port) => !held(port));
  return free === undefined ? { _tag: "taken" } : { _tag: "free", port: free };
};

/** The origin a browser writes for HTTPS on `name` at `port`. */
const tailnetOrigin = (name: string, port: number): Option.Option<ServerOrigin> =>
  decodeOrigin(port === 443 ? `https://${name}` : `https://${name}:${port}`);

/**
 * Where Tailscale stands once its routes are read, for a running machine:
 * an old Tailscale first, then HTTPS for the tailnet, then the route. A route
 * of the server's stays served while Tailscale asks for an update.
 */
export const readServe = (
  running: Extract<StatusReading, { readonly _tag: "running" }>,
  run: TailscaleRun,
  serverPort: number,
): Reading => {
  if (run._tag === "did-not-run" || run.exitCode !== 0) return failed(run);
  const decoded = decodeServe(run.stdout.trim() === "" ? "null" : run.stdout);
  if (Result.isFailure(decoded)) return failed(run);
  const route = routeOf(decoded.success, running.name, serverPort);
  const reach: Option.Option<Reach> =
    route._tag === "ours"
      ? Option.map(tailnetOrigin(running.name, route.port), (origin) => ({
          name: running.name,
          origin,
          port: route.port,
        }))
      : Option.none();
  if (isOutdated(running.version)) {
    return { state: { _tag: "outdated", version: running.version }, reach };
  }
  if (!running.https) return { state: { _tag: "https-off" }, reach };
  switch (route._tag) {
    case "ours":
      return Option.match(reach, {
        onNone: () => failed(run),
        onSome: ({ origin }) => ({
          state: { _tag: "on", origin, account: running.account, public: route.public },
          reach,
        }),
      });
    case "taken":
      return alone({ _tag: "ports-taken" });
    case "free":
      return Option.match(tailnetOrigin(running.name, route.port), {
        onNone: () => failed(run),
        onSome: (origin) =>
          alone({ _tag: "off", origin, machine: running.name.split(".")[0] ?? running.name }),
      });
  }
};
