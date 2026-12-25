// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeUrl from "node:url";
import { assert, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { startFailure } from "../startFailure.ts";
import * as TestDatabase from "../testing/database.ts";
import * as CrashNotes from "./CrashNotes.ts";
import { OwnCode } from "./OwnCode.ts";

const DAY = 86_400_000;

/** A copy whose bundle is in a folder that every system reads as one of its own. */
const own = Layer.succeed(
  OwnCode,
  OwnCode.of({
    errorTypes: new Set(["TypeError"]),
    bundles: {
      folder: NodeUrl.fileURLToPath("file:///C:/srv/j3/server"),
      files: new Set(["bin.mjs"]),
    },
    webFiles: new Set(),
    desktopBundles: new Set(),
    androidClasses: new Set(),
  }),
);

/** The server starts over the test's home, on a machine that has been on for `uptime`. */
const start = (uptime: number | null = DAY) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const built = yield* Layer.buildWithScope(
      CrashNotes.layer(Effect.succeed(uptime)).pipe(Layer.provide(own)),
      scope,
    );
    const { previous, clear } = Context.get(built, CrashNotes.CrashNotes);
    return {
      told: previous.map((event) =>
        event.event === "process.ended"
          ? event.properties.reason
          : event.event === "error.caught"
            ? event.properties
            : event.event,
      ),
      clear,
      ends: (exit: Exit.Exit<unknown, unknown>) => Scope.close(scope, exit),
    };
  });

/** An uncaught error, as Node tells it before it ends the process. */
const crash = Effect.sync(() => {
  const error = new TypeError("Marina's diary");
  error.stack = `TypeError: ${error.message}\n    at read (file:///C:/srv/j3/server/bin.mjs:812:14)`;
  const node: NodeJS.EventEmitter = process;
  node.emit("uncaughtExceptionMonitor", error, "uncaughtException");
});

const CRASHED = [
  {
    process: "server",
    severity: "fatal",
    code: null,
    foreignFrames: "0",
    repeats: "0",
    errors: [{ type: "TypeError", frames: [{ file: "server/bin.mjs", line: 812, column: 14 }] }],
  },
  "crashed",
];

it.layer(TestDatabase.layer)("how the server's last run ended", (it) => {
  it.effect("is told by the next start, until it is cleared", () =>
    Effect.gen(function* () {
      const first = yield* start();
      assert.deepStrictEqual(first.told, []);
      yield* crash;
      // The process is gone: nothing of it runs its end.
      const second = yield* start();
      assert.deepStrictEqual<unknown>(second.told, CRASHED);
      yield* second.clear;
      yield* second.ends(Exit.void);
      yield* first.ends(Exit.void);
      const third = yield* start();
      assert.deepStrictEqual(third.told, []);
      yield* third.ends(Exit.void);
    }),
  );

  it.effect("is a crash for a start that dies or fails, not for one that is refused", () =>
    Effect.gen(function* () {
      const failed = (_tag: string) => Exit.fail(startFailure({ _tag, message: "no" }));
      yield* (yield* start()).ends(failed("HomeNotWritable"));
      const afterRefusal = yield* start();
      assert.deepStrictEqual(afterRefusal.told, []);
      yield* afterRefusal.ends(Exit.die(new TypeError("no such thing")));
      const afterDefect = yield* start();
      assert.strictEqual(afterDefect.told.at(-1), "crashed");
      yield* afterDefect.clear;
      yield* afterDefect.ends(failed("MigrationError"));
      const afterFailure = yield* start();
      assert.strictEqual(afterFailure.told.at(-1), "crashed");
      yield* afterFailure.clear;
      yield* afterFailure.ends(Exit.void);
    }),
  );

  it.effect("is unclean when it left no word, unless the machine may have started since", () =>
    Effect.gen(function* () {
      const killed = yield* start();
      const next = yield* start();
      assert.deepStrictEqual(next.told, ["unclean"]);
      const afterPowerCut = yield* start(-1);
      assert.deepStrictEqual(afterPowerCut.told, []);
      const onWindows = yield* start(null);
      assert.deepStrictEqual(onWindows.told, []);
      for (const each of [killed, next, afterPowerCut, onWindows]) yield* each.ends(Exit.void);
    }),
  );
});
