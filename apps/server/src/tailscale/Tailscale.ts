// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  ServerOrigin,
  TailscaleState,
  TailscaleStatus,
  TailscaleTurned,
} from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import { Listener } from "../listener.ts";
import { EVERY_IPV4_INTERFACE, hostNameOf, isLoopbackAddress } from "../system/Network.ts";
import { type Reading, readServe, readStatus, scrubbed } from "./state.ts";
import { type TailscaleExecutable, type TailscaleRun, TailscaleCli } from "./TailscaleCli.ts";

// The bots, reached from anywhere through the operator's own Tailscale
// (decision 0117). `tailscale serve` terminates HTTPS for the machine's
// tailnet name and passes each request on to the client listener at
// 127.0.0.1. The server adds that one route, or shows the command that adds
// it where only an administrator may, and removes it; it never touches a
// route that is not its own, and never turns on Funnel.

/** How long a reading is trusted for the `Host` check and pairing, before Tailscale is asked again. */
const FRESH_MILLIS = 5_000;

/** Tailscale's own words when only an administrator may change what it serves. */
const NEEDS_ADMIN =
  /access denied|permission denied|serve config denied|requires root|with sudo|operator/i;

/** Only a tailnet's names: the `Host` a request Tailscale passes on carries. */
const TAILNET_NAME = /\.ts\.net$/;

/**
 * The origins a pairing code is offered at: the public origin, when one is
 * set and leads `origins`, then where Tailscale serves the bots, then the
 * rest. A webhook's address never takes the tailnet's, which only the tailnet
 * reaches.
 */
export const withTailnetOrigin = (
  origins: ReadonlyArray<ServerOrigin>,
  publicOrigin: Option.Option<ServerOrigin>,
  tailnet: Option.Option<ServerOrigin>,
): ReadonlyArray<ServerOrigin> => {
  if (Option.isNone(tailnet)) return origins;
  const rest = origins.filter((origin) => origin !== tailnet.value);
  const lead = Option.isSome(publicOrigin) && rest[0] === publicOrigin.value ? 1 : 0;
  return [...rest.slice(0, lead), tailnet.value, ...rest.slice(lead)];
};

export class Tailscale extends Context.Service<
  Tailscale,
  {
    /** Reads Tailscale's state now. */
    readonly status: Effect.Effect<TailscaleStatus>;
    /** Adds the route to the bots, or serves it privately again when Funnel made it public. */
    readonly turnOn: Effect.Effect<TailscaleTurned>;
    /** Removes the route to the bots, and only it. */
    readonly turnOff: Effect.Effect<TailscaleTurned>;
    /** Where Tailscale serves the bots while their state is `on`, as read within the last few seconds. */
    readonly servedOrigin: Effect.Effect<Option.Option<ServerOrigin>>;
    /**
     * Whether the client listener answers a plain-HTTP request for `host`
     * that came from `peer`: only when the peer is this machine's loopback,
     * which is where Tailscale passes requests on from, and `host` is the
     * machine's tailnet name while Tailscale serves the bots under it, as
     * read within the last few seconds.
     */
    readonly answers: (
      host: string | undefined,
      peer: Option.Option<string>,
    ) => Effect.Effect<boolean>;
  }
>()("@j3-bots/server/tailscale/Tailscale") {}

/** A reading, with what changing the route needs: the command line found, and the server's port. */
interface Read {
  readonly reading: Reading;
  readonly found: Option.Option<{
    readonly executable: TailscaleExecutable;
    readonly serverPort: number;
  }>;
}

/** Every interface, IPv4 too, as a listener on `::` takes it where the system allows. */
const EVERY_INTERFACE = "::";

/**
 * Whether `http://127.0.0.1:<port>`, where the route passes requests on to,
 * reaches a listener bound to `address`: one on every interface, or on
 * 127.0.0.1 itself. One on `::1` or another loopback address is not reached.
 */
const reachedAt127 = (address: string): boolean =>
  address === EVERY_IPV4_INTERFACE ||
  address === EVERY_INTERFACE ||
  address === "127.0.0.1" ||
  address === "::ffff:127.0.0.1";

const settled = (state: TailscaleState): Read => ({
  reading: { state, reach: Option.none() },
  found: Option.none(),
});

export const layer = Layer.effect(
  Tailscale,
  Effect.gen(function* () {
    const cli = yield* TailscaleCli;
    const bound = yield* Listener;
    const known = yield* Ref.make<{
      readonly at: number;
      readonly reading: Option.Option<Reading>;
    }>({ at: Number.NEGATIVE_INFINITY, reading: Option.none() });
    const reads = yield* Semaphore.make(1);
    const changing = yield* Semaphore.make(1);
    const statusOf = (read: Read): TailscaleStatus => ({
      system: cli.system,
      state: read.reading.state,
    });

    const read: Effect.Effect<Read> = Effect.gen(function* () {
      const listener = yield* Deferred.await(bound);
      // Tailscale passes requests on over plain HTTP, to 127.0.0.1.
      if (listener.scheme === "https")
        return settled({ _tag: "unsupported", reason: "serves-https" });
      if (!reachedAt127(listener.address)) {
        return settled({ _tag: "unsupported", reason: "not-on-loopback" });
      }
      const executable = yield* cli.find;
      if (Option.isNone(executable)) return settled({ _tag: "not-installed" });
      const status = readStatus(yield* cli.run(executable.value, ["status", "--json"]));
      const found = Option.some({ executable: executable.value, serverPort: listener.port });
      if (status._tag === "settled") return { reading: status.reading, found };
      const serve = yield* cli.run(executable.value, ["serve", "status", "--json"]);
      return { reading: readServe(status, serve, listener.port), found };
    }).pipe(
      Effect.tap(({ reading }) =>
        Effect.flatMap(Clock.currentTimeMillis, (at) =>
          Ref.set(known, { at, reading: Option.some(reading) }),
        ),
      ),
    );

    /** The last reading, read again first when it is older than `FRESH_MILLIS`. */
    const fresh: Effect.Effect<Reading> = reads.withPermit(
      Effect.gen(function* () {
        const last = yield* Ref.get(known);
        if (
          Option.isSome(last.reading) &&
          (yield* Clock.currentTimeMillis) - last.at < FRESH_MILLIS
        ) {
          return last.reading.value;
        }
        return (yield* read).reading;
      }),
    );

    /**
     * Runs `args` to change the route, then reads the state again: done when
     * Tailscale took it, the command for the operator when only an
     * administrator may change it, and Tailscale's reason otherwise.
     */
    const change = Effect.fn("Tailscale.change")(function* (
      executable: TailscaleExecutable,
      args: ReadonlyArray<string>,
    ) {
      const run: TailscaleRun = yield* cli.run(executable, args);
      const after = statusOf(yield* read);
      if (run._tag === "exited" && run.exitCode === 0) {
        return { _tag: "done", status: after } satisfies TailscaleTurned;
      }
      if (run._tag === "exited" && NEEDS_ADMIN.test(`${run.stderr}\n${run.stdout}`)) {
        // On Windows an administrator's terminal runs it as it is; elsewhere sudo does.
        const sudo = cli.system === "windows" ? "" : "sudo ";
        return {
          _tag: "run-yourself",
          command: `${sudo}${executable.typed} ${args.join(" ")}`,
          status: after,
        } satisfies TailscaleTurned;
      }
      return {
        _tag: "failed",
        detail:
          run._tag === "did-not-run"
            ? "Tailscale did not answer in time."
            : scrubbed(run.stderr) || scrubbed(run.stdout) || `It ended with code ${run.exitCode}.`,
        status: after,
      } satisfies TailscaleTurned;
    });

    const turnOn = changing.withPermit(
      Effect.gen(function* () {
        const now = yield* read;
        const { state } = now.reading;
        const port =
          state._tag === "off"
            ? Option.some(Number(new URL(state.origin).port || "443"))
            : state._tag === "on" && state.public
              ? Option.map(now.reading.reach, ({ port }) => port)
              : Option.none();
        if (Option.isNone(port) || Option.isNone(now.found)) {
          return { _tag: "done", status: statusOf(now) } satisfies TailscaleTurned;
        }
        const { executable, serverPort } = now.found.value;
        // Serving a port again removes Funnel from it: the route is private.
        return yield* change(executable, [
          "serve",
          "--bg",
          `--https=${port.value}`,
          `http://127.0.0.1:${serverPort}`,
        ]);
      }),
    );

    const turnOff = changing.withPermit(
      Effect.gen(function* () {
        const now = yield* read;
        if (Option.isNone(now.reading.reach) || Option.isNone(now.found)) {
          return { _tag: "done", status: statusOf(now) } satisfies TailscaleTurned;
        }
        return yield* change(now.found.value.executable, [
          "serve",
          `--https=${now.reading.reach.value.port}`,
          "off",
        ]);
      }),
    );

    const answers = Effect.fn("Tailscale.answers")(function* (
      host: string | undefined,
      peer: Option.Option<string>,
    ) {
      if (!Option.exists(peer, isLoopbackAddress)) return false;
      const name = hostNameOf(host);
      if (Option.isNone(name) || !TAILNET_NAME.test(name.value)) return false;
      // Tailscale's routes change without the server: one the operator added or removed
      // there counts once read again, at most every few seconds.
      return Option.exists((yield* fresh).reach, (each) => each.name === name.value);
    });

    // Learns the route kept from before, so the tailnet name is answered from the start.
    yield* read.pipe(
      Effect.flatMap(({ reading: { reach } }) =>
        Option.match(reach, {
          onNone: () => Effect.void,
          onSome: ({ origin }) =>
            Effect.logInfo("Tailscale serves the bots on the tailnet").pipe(
              Effect.annotateLogs({ tailnetOrigin: origin }),
            ),
        }),
      ),
      Effect.forkScoped,
    );

    return Tailscale.of({
      status: Effect.map(read, statusOf),
      turnOn,
      turnOff,
      servedOrigin: Effect.map(fresh, ({ state }) =>
        state._tag === "on" ? Option.some(state.origin) : Option.none(),
      ),
      answers,
    });
  }),
);
