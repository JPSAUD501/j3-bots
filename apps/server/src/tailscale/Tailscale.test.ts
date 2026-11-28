// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { ServerOrigin, type TailscaleSystem } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import type { ListenerStatus } from "../admin/protocol.ts";
import {
  boundListener,
  type FakeServeConfig,
  type FakeTailscaleMachine,
  layerOn,
  readyMachine,
} from "../testing/tailscale.ts";
import { scrubbed } from "./state.ts";
import { Tailscale, withTailnetOrigin } from "./Tailscale.ts";

const NAME = "pc.example-tailnet.ts.net";
const ORIGIN = ServerOrigin.make(`https://${NAME}`);

/** `Tailscale` on `machine`, its client listener bound as `listener` says. */
const on = (
  machine: FakeTailscaleMachine,
  options: { readonly system?: TailscaleSystem; readonly listener?: Partial<ListenerStatus> } = {},
) => layerOn(machine, options.system).pipe(Layer.provide(boundListener(options.listener)));

const withTailscale =
  (machine: FakeTailscaleMachine, options?: Parameters<typeof on>[1]) =>
  <A, E>(effect: Effect.Effect<A, E, Tailscale>) =>
    Effect.provide(effect, on(machine, options));

/** The route `tailscale serve --bg --https=<port> http://127.0.0.1:3737` leaves. */
const ourRoute = (port = 443, funnel = false): FakeServeConfig => ({
  TCP: { [String(port)]: { HTTPS: true } },
  Web: { [`${NAME}:${port}`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:3737" } } } },
  ...(funnel ? { AllowFunnel: { [`${NAME}:${port}`]: true } } : {}),
});

/** The service, once the reading it makes as it starts has run: a test counts the reads after it. */
const started = Effect.gen(function* () {
  const tailscale = yield* Tailscale;
  yield* Effect.yieldNow;
  return tailscale;
});

const stateOf = Effect.gen(function* () {
  return (yield* (yield* Tailscale).status).state;
});
const turnOn = Effect.gen(function* () {
  return yield* (yield* Tailscale).turnOn;
});
const turnOff = Effect.gen(function* () {
  return yield* (yield* Tailscale).turnOff;
});

describe("Tailscale's state", () => {
  it.effect("walks the operator through each step that is missing, in order", () =>
    Effect.gen(function* () {
      const cases: ReadonlyArray<readonly [Partial<FakeTailscaleMachine>, string]> = [
        [{ installed: false }, "not-installed"],
        [{ daemon: false }, "not-running"],
        [{ backendState: "Stopped" }, "not-running"],
        [{ backendState: "NeedsLogin" }, "signed-out"],
        [{ backendState: "NeedsMachineAuth" }, "needs-approval"],
        [{ version: "1.98.1-tabc" }, "outdated"],
        [{ https: false }, "https-off"],
        [{}, "off"],
      ];
      for (const [changes, expected] of cases) {
        const state = yield* stateOf.pipe(withTailscale(readyMachine(changes)));
        assert.strictEqual(state._tag, expected, JSON.stringify(changes));
      }
    }),
  );

  it.effect("tells a daemon that is not there from Tailscale turned off", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* stateOf.pipe(withTailscale(readyMachine({ daemon: false }))), {
        _tag: "not-running",
        daemon: false,
      });
      assert.deepStrictEqual(
        yield* stateOf.pipe(withTailscale(readyMachine({ backendState: "Stopped" }))),
        { _tag: "not-running", daemon: true },
      );
    }),
  );

  it.effect("passes on the sign-in page Tailscale gives, and only an https one", () =>
    Effect.gen(function* () {
      const url = "https://login.tailscale.com/a/0example0";
      assert.deepStrictEqual(
        yield* stateOf.pipe(
          withTailscale(readyMachine({ backendState: "NeedsLogin", authUrl: url })),
        ),
        { _tag: "signed-out", signInUrl: url },
      );
      assert.deepStrictEqual(
        yield* stateOf.pipe(
          withTailscale(
            readyMachine({ backendState: "NeedsLogin", authUrl: "http://plain.example" }),
          ),
        ),
        { _tag: "signed-out", signInUrl: null },
      );
    }),
  );

  it.effect("offers the bots at the machine's name, or at 8443 when something else holds 443", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* stateOf.pipe(withTailscale(readyMachine())), {
        _tag: "off",
        origin: ORIGIN,
        machine: "pc",
      });
      // Another app's route on 443, to its own port.
      const theirs: FakeServeConfig = {
        TCP: { "443": { HTTPS: true } },
        Web: { [`${NAME}:443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:8080" } } } },
      };
      assert.deepStrictEqual(yield* stateOf.pipe(withTailscale(readyMachine({ serve: theirs }))), {
        _tag: "off",
        origin: ServerOrigin.make(`https://${NAME}:8443`),
        machine: "pc",
      });
      const both: FakeServeConfig = {
        TCP: { "443": { HTTPS: true }, "8443": { TCPForward: "127.0.0.1:22" } },
        Web: theirs.Web ?? {},
      };
      assert.strictEqual(
        (yield* stateOf.pipe(withTailscale(readyMachine({ serve: both }))))._tag,
        "ports-taken",
      );
    }),
  );

  it.effect("counts a route as the server's only when all it serves there is the server", () =>
    Effect.gen(function* () {
      // Our proxy, beside another mount on the same port: someone else's configuration.
      const mixed: FakeServeConfig = {
        TCP: { "443": { HTTPS: true } },
        Web: {
          [`${NAME}:443`]: {
            Handlers: { "/": { Proxy: "http://127.0.0.1:3737" }, "/files": { Text: "hi" } },
          },
        },
      };
      const state = yield* stateOf.pipe(withTailscale(readyMachine({ serve: mixed })));
      assert.deepStrictEqual(state, {
        _tag: "off",
        origin: ServerOrigin.make(`https://${NAME}:8443`),
        machine: "pc",
      });
    }),
  );

  it.effect(
    "says a route is on, with the account a phone signs in with, and public under Funnel",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* stateOf.pipe(withTailscale(readyMachine({ serve: ourRoute() }))),
          { _tag: "on", origin: ORIGIN, account: "person@example.com", public: false },
        );
        assert.deepStrictEqual(
          yield* stateOf.pipe(withTailscale(readyMachine({ serve: ourRoute(443, true) }))),
          { _tag: "on", origin: ORIGIN, account: "person@example.com", public: true },
        );
      }),
  );

  it.effect("cannot stand in front of a server that serves HTTPS or listens off loopback", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* stateOf.pipe(withTailscale(readyMachine(), { listener: { scheme: "https" } })),
        { _tag: "unsupported", reason: "serves-https" },
      );
      assert.deepStrictEqual(
        yield* stateOf.pipe(
          withTailscale(readyMachine(), { listener: { address: "192.168.1.40" } }),
        ),
        { _tag: "unsupported", reason: "not-on-loopback" },
      );
      // The route passes requests on to 127.0.0.1, which does not reach a listener on ::1.
      assert.deepStrictEqual(
        yield* stateOf.pipe(withTailscale(readyMachine(), { listener: { address: "::1" } })),
        { _tag: "unsupported", reason: "not-on-loopback" },
      );
      const everywhere = yield* stateOf.pipe(
        withTailscale(readyMachine(), { listener: { address: "::" } }),
      );
      assert.strictEqual(everywhere._tag, "off");
      // The desktop's own server, on loopback only.
      const local = yield* stateOf.pipe(
        withTailscale(readyMachine(), { listener: { address: "127.0.0.1", port: 3747 } }),
      );
      assert.strictEqual(local._tag, "off");
    }),
  );

  it("keeps an auth key out of what it shows of the command line's output", () => {
    assert.strictEqual(
      scrubbed("\n  error: bad key tskey-auth-k0example-0example0example0\nmore"),
      "error: bad key tskey-…",
    );
    assert.strictEqual(scrubbed("x".repeat(300)).length, 200);
  });
});

describe("turning the route on and off", () => {
  it.effect("adds the one route to the server's port, and never Funnel", () =>
    Effect.gen(function* () {
      const machine = readyMachine();
      const turned = yield* turnOn.pipe(withTailscale(machine));
      assert.strictEqual(turned._tag, "done");
      assert.deepStrictEqual(turned.status.state, {
        _tag: "on",
        origin: ORIGIN,
        account: "person@example.com",
        public: false,
      });
      assert.deepInclude(machine.ran, ["serve", "--bg", "--https=443", "http://127.0.0.1:3737"]);
      assert.isFalse(machine.ran.some((args) => args.includes("funnel")));
    }),
  );

  it.effect("gives the command to run where only an administrator may change Tailscale", () =>
    Effect.gen(function* () {
      const machine = readyMachine({ needsRoot: true });
      const turned = yield* turnOn.pipe(withTailscale(machine));
      assert.deepStrictEqual(turned, {
        _tag: "run-yourself",
        command: "sudo tailscale serve --bg --https=443 http://127.0.0.1:3737",
        status: { system: "linux", state: { _tag: "off", origin: ORIGIN, machine: "pc" } },
      });
      // On Windows, an administrator's terminal runs it as it is.
      const windows = yield* turnOff.pipe(
        withTailscale(readyMachine({ needsRoot: true, serve: ourRoute() }), { system: "windows" }),
      );
      assert.strictEqual(windows._tag, "run-yourself");
      assert.strictEqual(
        windows._tag === "run-yourself" ? windows.command : "",
        "tailscale serve --https=443 off",
      );
    }),
  );

  it.effect("makes a route Funnel made public private again", () =>
    Effect.gen(function* () {
      const machine = readyMachine({ serve: ourRoute(443, true) });
      const turned = yield* turnOn.pipe(withTailscale(machine));
      assert.strictEqual(turned.status.state._tag, "on");
      assert.isFalse(turned.status.state._tag === "on" && turned.status.state.public);
    }),
  );

  it.effect("removes its own route and leaves another app's", () =>
    Effect.gen(function* () {
      const theirs = { Handlers: { "/": { Proxy: "http://127.0.0.1:8080" } } };
      const machine = readyMachine({
        serve: {
          TCP: { "443": { HTTPS: true }, "8443": { HTTPS: true } },
          Web: {
            [`${NAME}:443`]: theirs,
            [`${NAME}:8443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:3737" } } },
          },
        },
      });
      const turned = yield* turnOff.pipe(withTailscale(machine));
      assert.strictEqual(turned._tag, "done");
      assert.deepStrictEqual(machine.serve.Web, { [`${NAME}:443`]: theirs });
      assert.deepInclude(machine.ran, ["serve", "--https=8443", "off"]);
    }),
  );

  it.effect("changes nothing when Tailscale is not ready for it", () =>
    Effect.gen(function* () {
      const machine = readyMachine({ https: false });
      const turned = yield* turnOn.pipe(withTailscale(machine));
      assert.deepStrictEqual(turned, {
        _tag: "done",
        status: { system: "linux", state: { _tag: "https-off" } },
      });
      assert.isFalse(machine.ran.some((args) => args[0] === "serve" && args[1] !== "status"));
    }),
  );
});

describe("the tailnet name on the client listener", () => {
  const loopback = Option.some("127.0.0.1");

  it.effect("answers the machine's name only from loopback, while Tailscale serves the bots", () =>
    Effect.gen(function* () {
      const tailscale = yield* Tailscale;
      yield* tailscale.status;
      assert.isTrue(yield* tailscale.answers(NAME, loopback));
      assert.isTrue(yield* tailscale.answers(`${NAME}:443`, Option.some("::ffff:127.0.0.1")));
      assert.isTrue(yield* tailscale.answers(NAME.toUpperCase(), Option.some("::1")));
      // From anywhere else, even another device of the tailnet, the name is not answered.
      for (const peer of ["100.64.0.20", "192.168.1.20", "::ffff:100.64.0.20"]) {
        assert.isFalse(yield* tailscale.answers(NAME, Option.some(peer)), peer);
      }
      assert.isFalse(yield* tailscale.answers(NAME, Option.none()));
      // Another name, even under ts.net.
      assert.isFalse(yield* tailscale.answers("other.example-tailnet.ts.net", loopback));
      assert.isFalse(yield* tailscale.answers("pc.example-tailnet.ts.net.evil.example", loopback));
      assert.isFalse(yield* tailscale.answers(undefined, loopback));
    }).pipe(withTailscale(readyMachine({ serve: ourRoute() }))),
  );

  it.effect("stops answering it once Tailscale no longer serves the bots", () =>
    Effect.gen(function* () {
      const machine = readyMachine({ serve: ourRoute() });
      yield* Effect.gen(function* () {
        const tailscale = yield* Tailscale;
        yield* tailscale.status;
        assert.isTrue(yield* tailscale.answers(NAME, loopback));
        yield* tailscale.turnOff;
        assert.isFalse(yield* tailscale.answers(NAME, loopback));
      }).pipe(withTailscale(machine));
    }),
  );

  it.effect("stops answering it once the operator removed the route in Tailscale", () =>
    Effect.gen(function* () {
      const machine = readyMachine({ serve: ourRoute() });
      yield* Effect.gen(function* () {
        const tailscale = yield* started;
        assert.isTrue(yield* tailscale.answers(NAME, loopback));
        machine.serve = {};
        yield* TestClock.adjust("6 seconds");
        assert.isFalse(yield* tailscale.answers(NAME, loopback));
      }).pipe(withTailscale(machine));
    }),
  );

  it.effect(
    "learns a route the operator added by hand, reading Tailscale at most every few seconds",
    () =>
      Effect.gen(function* () {
        const machine = readyMachine();
        yield* Effect.gen(function* () {
          const tailscale = yield* started;
          machine.serve = ourRoute();
          const reads = () =>
            machine.ran.filter((args) => args.join(" ") === "status --json").length;
          const before = reads();
          assert.isFalse(yield* tailscale.answers(NAME, loopback));
          assert.isFalse(yield* tailscale.answers(NAME, loopback));
          assert.strictEqual(reads(), before);
          yield* TestClock.adjust("6 seconds");
          assert.isTrue(yield* tailscale.answers(NAME, loopback));
          assert.strictEqual(reads(), before + 1);
        }).pipe(withTailscale(machine));
      }),
  );

  it.effect("never reads Tailscale for a request from elsewhere or for a name outside ts.net", () =>
    Effect.gen(function* () {
      const machine = readyMachine();
      yield* Effect.gen(function* () {
        const tailscale = yield* started;
        const before = machine.ran.length;
        yield* TestClock.adjust("6 seconds");
        assert.isFalse(yield* tailscale.answers(NAME, Option.some("100.64.0.20")));
        assert.isFalse(yield* tailscale.answers("bots.example.com", loopback));
        assert.strictEqual(machine.ran.length, before);
      }).pipe(withTailscale(machine));
    }),
  );
});

describe("withTailnetOrigin", () => {
  const lan = ServerOrigin.make("http://192.168.1.40:3737");
  const pub = ServerOrigin.make("https://bots.example.com");

  it("puts the tailnet's first, or right after the public origin", () => {
    assert.deepStrictEqual(withTailnetOrigin([lan], Option.none(), Option.some(ORIGIN)), [
      ORIGIN,
      lan,
    ]);
    assert.deepStrictEqual(withTailnetOrigin([pub, lan], Option.some(pub), Option.some(ORIGIN)), [
      pub,
      ORIGIN,
      lan,
    ]);
    assert.deepStrictEqual(withTailnetOrigin([lan], Option.none(), Option.none()), [lan]);
  });
});
