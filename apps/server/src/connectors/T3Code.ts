// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeOs from "node:os";
import {
  checkedAddresses,
  DEFAULT_GUARD,
  type GuardOptions,
  layerGuardedHttpClient,
  type UrlPolicy,
} from "@j3-bots/connectors";
import {
  type ConnectorCommandError,
  type ConnectorId,
  Label,
  MIN_T3_CODE_VERSION,
  type T3CodeAddress,
  type T3CodeConnected,
  type T3CodeHere,
  type T3CodeRoute,
  type T3CodeTarget,
  type T3CodeThere,
} from "@j3-bots/contracts";
import {
  DEFAULT_T3_CODE_PORT,
  describeT3Code,
  Engine,
  findLocalT3Code,
  isT3CodeVersionAtLeast,
  t3CodeHome,
  t3CodeMcpUrl,
  type T3CodeDescription,
} from "@j3-bots/engine-t3";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { ServerConfig } from "../config.ts";
import { Connectors } from "./Connectors.ts";

// Settings → T3 Code (decision 0116): the person's own T3 Code, found on this
// machine or checked at the address they paste, and connected as an ordinary
// remote connector. How a T3 Code is found and read is `engine-t3`'s; what
// may be reached, and with whose yes, is decided here.

/** Where the person's T3 Code is looked for, which a test replaces to keep off the machine's own. */
interface T3CodeReachSettings {
  /** Its home folder; none for `T3CODE_HOME`, else `~/.t3`, as T3 Code itself reads it. */
  readonly home: Option.Option<string>;
  /** The port tried when its runtime file names none. */
  readonly defaultPort: number;
  /** How addresses are resolved and connected to, as for every connector. */
  readonly guard: GuardOptions;
}

export class T3CodeReach extends Context.Reference<T3CodeReachSettings>(
  "@j3-bots/server/connectors/T3Code/T3CodeReach",
  {
    defaultValue: () => ({
      home: Option.none(),
      defaultPort: DEFAULT_T3_CODE_PORT,
      guard: DEFAULT_GUARD,
    }),
  },
) {}

/** Loopback only, plain HTTP there, no redirect: where a T3 Code on this machine is read. */
const LOOPBACK: UrlPolicy = {
  loopback: "allow-http",
  privateNetwork: "refuse",
  redirects: "refuse",
};
const INTERNET: UrlPolicy = { loopback: "refuse", privateNetwork: "refuse", redirects: "refuse" };
const OWN_NETWORK: UrlPolicy = { loopback: "refuse", privateNetwork: "allow", redirects: "refuse" };

type Label = typeof Label.Type;

const label = (text: string, fallback: string): Label =>
  Option.getOrElse(Schema.decodeOption(Label)(text), () => Label.make(fallback));

/** A T3 Code's description as a page shows it: found, or too old to connect. */
const shown = (
  description: T3CodeDescription,
):
  | { readonly _tag: "found"; readonly version: Label; readonly label: Label }
  | { readonly _tag: "too-old"; readonly version: Label } => {
  const version = label(description.version, "?");
  return isT3CodeVersionAtLeast(description.version, MIN_T3_CODE_VERSION)
    ? { _tag: "found", version, label: label(description.label, "T3 Code") }
    : { _tag: "too-old", version };
};

export class T3Code extends Context.Service<
  T3Code,
  {
    readonly find: Effect.Effect<T3CodeHere>;
    readonly check: (address: T3CodeAddress) => Effect.Effect<T3CodeThere>;
    readonly connect: (input: {
      readonly id: ConnectorId;
      readonly target: T3CodeTarget;
    }) => Effect.Effect<T3CodeConnected, ConnectorCommandError>;
  }
>()("@j3-bots/server/connectors/T3Code") {}

export const layer = Layer.effect(
  T3Code,
  Effect.gen(function* () {
    const reach = yield* T3CodeReach;
    const config = yield* ServerConfig;
    const engine = yield* Engine;
    const connectors = yield* Connectors;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const variable = yield* Config.option(Config.String("T3CODE_HOME"));
    const home = Option.getOrElse(reach.home, () =>
      t3CodeHome(path, { variable, userHome: NodeOs.homedir() }),
    );

    /** The environment of J3 Bots' own engine, while it runs: never offered as the person's. */
    const engineEnvironment = engine.instance.pipe(
      Effect.map((id): string => id),
      Effect.option,
    );

    /** The T3 Code on this machine, never J3 Bots' own engine. */
    const local = Effect.gen(function* () {
      return yield* findLocalT3Code({
        home,
        defaultPort: reach.defaultPort,
        enginePort: config.enginePort,
        engineEnvironment: yield* engineEnvironment,
      }).pipe(
        Effect.provide(layerGuardedHttpClient(LOOPBACK, reach.guard)),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      );
    }).pipe(Effect.withSpan("T3Code.local"));

    const find: Effect.Effect<T3CodeHere> = Effect.map(local, (found) =>
      Option.match(found, {
        onNone: (): T3CodeHere => ({ _tag: "not-found" }),
        onSome: ({ description }) => shown(description),
      }),
    );

    /**
     * How the address is reached, judged as every connector's is: the
     * internet, the person's own network (a Tailscale name, say), or neither,
     * as an address on this machine or one that does not resolve.
     */
    const routeOf = (url: URL) =>
      checkedAddresses(url, INTERNET, reach.guard.resolve).pipe(
        Effect.as(Option.some<T3CodeRoute>("internet")),
        Effect.catchTag("UrlRefused", (refused) =>
          refused.reason === "private-network"
            ? checkedAddresses(url, OWN_NETWORK, reach.guard.resolve).pipe(
                Effect.as(Option.some<T3CodeRoute>("own-network")),
              )
            : Effect.fail(refused),
        ),
        Effect.orElseSucceed(() => Option.none<T3CodeRoute>()),
      );

    /** What answers at a pasted address, and how it is reached. */
    const there = Effect.fn("T3Code.there")(function* (address: T3CodeAddress) {
      const url = new URL(address);
      const route = yield* routeOf(url);
      if (Option.isNone(route)) return { answer: { _tag: "unreachable" } as const, route };
      const answer = yield* describeT3Code(new URL(url.origin)).pipe(
        Effect.provide(
          layerGuardedHttpClient(route.value === "internet" ? INTERNET : OWN_NETWORK, reach.guard),
        ),
      );
      // J3 Bots' own engine, however it is reached, is never the person's T3 Code.
      const ownEngine = yield* engineEnvironment;
      if (
        answer._tag === "t3-code" &&
        Option.contains(ownEngine, answer.description.environmentId)
      ) {
        return { answer: { _tag: "not-t3-code" } as const, route };
      }
      return { answer, route };
    });

    const check = Effect.fn("T3Code.check")(function* (address: T3CodeAddress) {
      const { answer, route } = yield* there(address);
      if (answer._tag !== "t3-code" || Option.isNone(route)) {
        return answer._tag === "not-t3-code"
          ? ({ _tag: "not-t3-code" } satisfies T3CodeThere)
          : ({ _tag: "unreachable" } satisfies T3CodeThere);
      }
      const seen = shown(answer.description);
      return seen._tag === "found" ? { ...seen, route: route.value } : seen;
    });

    const connect = Effect.fn("T3Code.connect")(function* (input: {
      readonly id: ConnectorId;
      readonly target: T3CodeTarget;
    }) {
      if (input.target._tag === "here") {
        const found = yield* local;
        if (Option.isNone(found)) {
          return { _tag: "not-connected", found: { _tag: "not-found" } } satisfies T3CodeConnected;
        }
        const seen = shown(found.value.description);
        if (seen._tag === "too-old") {
          return { _tag: "not-connected", found: seen } satisfies T3CodeConnected;
        }
        const connector = yield* connectors.addT3Code({
          id: input.id,
          url: t3CodeMcpUrl(found.value.origin),
          environmentId: found.value.description.environmentId,
          loopback: true,
          privateNetwork: false,
        });
        return { _tag: "connected", connector } satisfies T3CodeConnected;
      }
      const { answer, route } = yield* there(input.target.address);
      if (answer._tag !== "t3-code" || Option.isNone(route)) {
        return { _tag: "not-connected", found: { _tag: "not-found" } } satisfies T3CodeConnected;
      }
      const seen = shown(answer.description);
      if (seen._tag === "too-old") {
        return { _tag: "not-connected", found: seen } satisfies T3CodeConnected;
      }
      const connector = yield* connectors.addT3Code({
        id: input.id,
        // T3 Code serves MCP at `/mcp` of the origin its descriptor answered at,
        // whatever path the person pasted.
        url: t3CodeMcpUrl(new URL(new URL(input.target.address).origin)),
        environmentId: answer.description.environmentId,
        loopback: false,
        privateNetwork: route.value === "own-network",
      });
      return { _tag: "connected", connector } satisfies T3CodeConnected;
    });

    return T3Code.of({ find, check, connect });
  }),
);
