// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TailscaleSystem } from "@j3-bots/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type { ListenerStatus } from "../admin/protocol.ts";
import { Listener } from "../listener.ts";
import * as Tailscale from "../tailscale/Tailscale.ts";
import { TailscaleCli, type TailscaleRun } from "../tailscale/TailscaleCli.ts";

// Tailscale's command line, faked: no test runs Tailscale. The fake keeps a
// serve configuration of the shape the real one prints, and changes it as
// `tailscale serve` would, so the server is tested against what it reads
// back rather than against what it asked for.

/** A fake web handler, keyed by mount point. */
interface FakeHandler {
  readonly Proxy?: string;
  readonly Text?: string;
}

/** The fake's serve configuration, as `tailscale serve status --json` prints it. */
export interface FakeServeConfig {
  TCP?: Record<string, { HTTPS?: boolean; TCPForward?: string }>;
  Web?: Record<string, { Handlers: Record<string, FakeHandler> }>;
  AllowFunnel?: Record<string, boolean>;
}

/** The machine the fake runs on. Tests change it as a person would. */
export interface FakeTailscaleMachine {
  installed: boolean;
  /** Its daemon answers. */
  daemon: boolean;
  /** `Running`, `NeedsLogin`, `NeedsMachineAuth`, `Stopped`. */
  backendState: string;
  authUrl: string;
  version: string;
  /** The machine's tailnet name, as `Self.DNSName` has it: with its final dot. */
  dnsName: string;
  /** The tailnet gives this machine certificates. */
  https: boolean;
  account: string;
  /** Changing what it serves needs root, as on Linux with no operator. */
  needsRoot: boolean;
  serve: FakeServeConfig;
  /** Every command the server ran, as its arguments. */
  readonly ran: Array<ReadonlyArray<string>>;
}

/** A Linux machine signed in to a tailnet with HTTPS on, serving nothing, as `serve` lets any user change it. */
export const readyMachine = (
  changes: Partial<FakeTailscaleMachine> = {},
): FakeTailscaleMachine => ({
  installed: true,
  daemon: true,
  backendState: "Running",
  authUrl: "",
  version: "1.106.0-tfake",
  dnsName: "pc.example-tailnet.ts.net.",
  https: true,
  account: "person@example.com",
  needsRoot: false,
  serve: {},
  ran: [],
  ...changes,
});

const exited = (stdout: string, stderr = "", exitCode = 0): TailscaleRun => ({
  _tag: "exited",
  exitCode,
  stdout,
  stderr,
});

const DENIED = exited("", "Access denied: serve config denied", 1);

/** `tailscale serve …` on the fake: adds or removes a route as the real one does. */
const serve = (machine: FakeTailscaleMachine, args: ReadonlyArray<string>): TailscaleRun => {
  const name = machine.dnsName.replace(/\.$/, "");
  const port = args.find((arg) => arg.startsWith("--https="))?.slice("--https=".length);
  if (port === undefined) return exited("", "error: unknown serve command", 1);
  if (machine.needsRoot) return DENIED;
  const key = `${name}:${port}`;
  const config = machine.serve;
  if (args.at(-1) === "off") {
    if (config.Web?.[key] === undefined) {
      return exited("", "error: failed to remove web serve: handler does not exist", 1);
    }
    delete config.Web[key];
    delete config.TCP?.[port];
    delete config.AllowFunnel?.[key];
    return exited("");
  }
  const target = args.at(-1) ?? "";
  config.TCP = { ...config.TCP, [port]: { HTTPS: true } };
  config.Web = { ...config.Web, [key]: { Handlers: { "/": { Proxy: target } } } };
  // Serving a port removes Funnel from it, as `tailscale serve` does.
  if (config.AllowFunnel !== undefined) delete config.AllowFunnel[key];
  return exited(`Available within your tailnet:\n\nhttps://${name}/\n|-- proxy ${target}\n`);
};

const run = (machine: FakeTailscaleMachine, args: ReadonlyArray<string>): TailscaleRun => {
  machine.ran.push(args);
  if (!machine.daemon) {
    return exited("", "failed to connect to local tailscaled; it doesn't appear to be running", 1);
  }
  const joined = args.join(" ");
  if (joined === "status --json") {
    return exited(
      JSON.stringify({
        Version: machine.version,
        BackendState: machine.backendState,
        AuthURL: machine.authUrl,
        TailscaleIPs: ["100.64.0.10"],
        Self: { DNSName: machine.dnsName, HostName: "pc", UserID: 1234, Online: true },
        User: { "1234": { ID: 1234, LoginName: machine.account, DisplayName: "Person" } },
        CertDomains: machine.https ? [machine.dnsName.replace(/\.$/, "")] : null,
      }),
    );
  }
  if (joined === "serve status --json") return exited(JSON.stringify(machine.serve));
  if (args[0] === "serve") return serve(machine, args);
  return exited("", `unknown command: ${joined}`, 1);
};

/** The fake command line, on `machine`, as found on a system of `system`. */
const cliLayer = (machine: FakeTailscaleMachine, system: TailscaleSystem = "linux") =>
  Layer.succeed(
    TailscaleCli,
    TailscaleCli.of({
      system,
      find: Effect.sync(() =>
        machine.installed
          ? Option.some({ path: "/usr/bin/tailscale", typed: "tailscale" })
          : Option.none(),
      ),
      run: (_executable, args) => Effect.sync(() => run(machine, args)),
    }),
  );

/** `Tailscale` over the fake, on `machine`. It needs where the client listener bound. */
export const layerOn = (machine: FakeTailscaleMachine, system: TailscaleSystem = "linux") =>
  Tailscale.layer.pipe(Layer.provide(cliLayer(machine, system)));

/** `Tailscale` on a machine without it, for the tests that do not look at it. */
export const absent = layerOn(readyMachine({ installed: false }));

/** Where the client listener bound, as `Listener` reports it: every IPv4 interface at 3737 unless `status` says otherwise. */
export const boundListener = (status: Partial<ListenerStatus> = {}) => {
  const bound: ListenerStatus = {
    scheme: status.scheme ?? "http",
    address: status.address ?? "0.0.0.0",
    port: status.port ?? 3737,
    names: status.names ?? [],
  };
  return Layer.effect(
    Listener,
    Effect.tap(Deferred.make<ListenerStatus>(), (deferred) => Deferred.succeed(deferred, bound)),
  );
};
