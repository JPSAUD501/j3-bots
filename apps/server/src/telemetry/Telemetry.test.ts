// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeUrl from "node:url";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, it } from "@effect/vitest";
import {
  ModelId,
  SentTelemetryEvent,
  type TelemetryClient,
  TelemetryErrorType,
  type TelemetryEvent,
  TelemetryModel,
  TelemetryRequest,
  telemetryIdHash,
  telemetryMillis,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as NetAddress from "effect/net/NetAddress";
import * as SqlClient from "effect/sql/SqlClient";
import * as Ports from "../system/Ports.ts";
import * as TestDatabase from "../testing/database.ts";
import { SERVER } from "../testing/telemetry.ts";
import { DEFAULT_TELEMETRY_KEY, type TelemetryHold } from "./environment.ts";
import { errorCaughtOf } from "./errors.ts";
import { OwnCode } from "./OwnCode.ts";
import {
  type DeliveryTiming,
  layer as telemetryLayer,
  MAX_BATCH_ATTEMPTS,
  type ServerDimensions,
  Telemetry,
  TelemetryConfig,
} from "./Telemetry.ts";
import * as TelemetryStore from "./TelemetryStore.ts";
import { TelemetrySwitch } from "./TelemetrySwitch.ts";

// Delivery against a fake PostHog capture endpoint on loopback: nothing in
// these tests reaches the network.

/** How the fake endpoint answers the next batch. */
type Answer = "accept" | "fail" | "refuse" | "hang";

/** A batch as PostHog's `/batch/` takes it, decoded strictly: a property the contract does not declare fails it. */
const Batch = Schema.Struct({
  api_key: Schema.String,
  batch: Schema.Array(Schema.toCodecJson(SentTelemetryEvent)),
});
type Batch = typeof Batch.Type;
const decodeBatch = Schema.decodeUnknownEffect(Batch, { onExcessProperty: "error" });
const asLeft = Schema.encodeSync(Schema.fromJsonString(Schema.toCodecJson(SentTelemetryEvent)));
const parsed = Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject));

/** A copy whose bundle is in a folder that every system reads as one of its own. */
const OWN = OwnCode.of({
  errorTypes: new Set(["TypeError", "SqlError"]),
  bundles: {
    folder: NodeUrl.fileURLToPath("file:///C:/srv/j3/server"),
    files: new Set(["bin.mjs", "server-Ab3dE.mjs"]),
  },
  webFiles: new Set(["index-B1x2C3d4.js"]),
  desktopBundles: new Set(["main"]),
  androidClasses: new Set(["PhoneLinkService"]),
});

class Capture extends Context.Service<
  Capture,
  {
    readonly origin: string;
    readonly batches: Queue.Queue<Batch>;
    readonly answer: Ref.Ref<Answer>;
  }
>()("@j3-bots/server/telemetry/Telemetry.test/Capture") {}

const captureLayer = Layer.unwrap(
  Effect.gen(function* () {
    const batches = yield* Queue.unbounded<Batch>();
    const answer = yield* Ref.make<Answer>("accept");
    const route = HttpRouter.add(
      "POST",
      "/batch/",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const batch = yield* request.json.pipe(Effect.flatMap(decodeBatch), Effect.orDie);
        yield* Queue.offer(batches, batch);
        switch (yield* Ref.get(answer)) {
          case "accept":
            return HttpServerResponse.jsonUnsafe({ status: "Ok" });
          case "fail":
            return HttpServerResponse.empty({ status: 503 });
          case "refuse":
            return HttpServerResponse.empty({ status: 400 });
          case "hang":
            return yield* Effect.sleep("2 seconds").pipe(Effect.as(HttpServerResponse.empty()));
        }
      }),
    );
    const served = Ports.serve(route, NodeHttpServer.layerTest, { logAddress: false });
    return Layer.effect(
      Capture,
      Effect.gen(function* () {
        const { address } = yield* HttpServer.HttpServer;
        if (!NetAddress.isInetAddress(address)) return yield* Effect.die("not an IP listener");
        return Capture.of({ origin: `http://127.0.0.1:${address.port}`, batches, answer });
      }),
    ).pipe(Layer.provide(served));
  }),
);

/** Quick enough for a test, slow enough that a test sees each step. */
const TIMING: DeliveryTiming = {
  interval: 20,
  sendTimeout: 1_000,
  shutdownFlush: 300,
  retryBase: 10,
  retryMax: 40,
};

/** Waits for no automatic send: only the stop's flush sends. */
const AT_STOP: DeliveryTiming = { ...TIMING, interval: 3_600_000 };

/** The usage data of a server whose environment holds it as `hold`, behind a switch the test turns. */
const start = (options: {
  readonly timing: DeliveryTiming;
  readonly hold?: TelemetryHold;
  readonly key?: string;
  /** How the server reads what it says of itself; at once unless given. */
  readonly server?: Effect.Effect<ServerDimensions>;
}) =>
  Effect.gen(function* () {
    const capture = yield* Capture;
    const on = yield* SubscriptionRef.make(true);
    const config = Layer.succeed(
      TelemetryConfig,
      TelemetryConfig.of({
        environment: {
          hold: options.hold ?? null,
          host: capture.origin,
          key: options.key ?? DEFAULT_TELEMETRY_KEY,
        },
        version: SERVER.j3Version,
        server: options.server ?? Effect.succeed(SERVER),
        uptime: Effect.succeed(0),
      }),
    );
    const onOff = Layer.succeed(
      TelemetrySwitch,
      TelemetrySwitch.of({
        enabled: SubscriptionRef.get(on),
        changes: SubscriptionRef.changes(on).pipe(Stream.changes),
        refresh: Effect.void,
      }),
    );
    const scope = yield* Scope.make();
    const context = yield* Layer.buildWithScope(
      telemetryLayer(options.timing).pipe(
        Layer.provide([
          config,
          onOff,
          Layer.succeed(OwnCode, OWN),
          TelemetryStore.layer,
          FetchHttpClient.layer,
        ]),
      ),
      scope,
    );
    return {
      telemetry: Context.get(context, Telemetry),
      turn: (enabled: boolean) => SubscriptionRef.set(on, enabled),
      stop: Scope.close(scope, Exit.void),
    };
  });

const next = Effect.flatMap(Capture, (capture) => Queue.take(capture.batches));
const answer = (value: Answer) =>
  Effect.flatMap(Capture, (capture) => Ref.set(capture.answer, value));
const nothingSent = Effect.gen(function* () {
  assert.strictEqual(yield* Queue.size((yield* Capture).batches), 0);
});

const started: Extract<TelemetryEvent, { readonly event: "server.started" }> = {
  event: "server.started",
  properties: { readyMs: telemetryMillis(2_340) },
};
type FeatureUsed = Extract<TelemetryEvent, { readonly event: "feature.used" }>;
const used = (feature: FeatureUsed["properties"]["feature"]): FeatureUsed => ({
  event: "feature.used",
  properties: { feature },
});

type ErrorCaught = Extract<TelemetryEvent, { readonly event: "error.caught" }>;
/** An error in the server's own code, at `line` of its bundle. */
const errorAt = (line: number): ErrorCaught => ({
  event: "error.caught",
  properties: {
    process: "server",
    severity: "defect",
    code: null,
    foreignFrames: "0",
    repeats: "0",
    errors: [
      {
        type: TelemetryErrorType.make("TypeError"),
        frames: [{ file: "server/bin.mjs", line, column: 7 }],
      },
    ],
  },
});

const featureOf = (sent: SentTelemetryEvent) =>
  sent.event === "feature.used" ? sent.properties.feature : null;

const PHONE: TelemetryClient = {
  surface: "android",
  version: "0.14.0",
  os: "android",
  device: telemetryIdHash("a-phone-s-random-id"),
};

/** One of every event, with the properties a server would give it. */
const EVERY_EVENT: {
  readonly [Name in TelemetryEvent["event"]]: Extract<TelemetryEvent, { event: Name }>;
} = {
  "server.started": started,
  "client.connected": { event: "client.connected", properties: {} },
  "install.active": {
    event: "install.active",
    properties: { bots: "2-3", rooms: "1", routines: "0", connectors: "11+" },
  },
  "turn.finished": {
    event: "turn.finished",
    properties: {
      harness: "claude-code",
      model: TelemetryModel.make(ModelId.make("claude-opus-5-5")),
      effort: "high",
      origin: "conversation",
      outcome: "failed",
      failure: "usage-limit",
      durationSeconds: 42,
      queueMs: telemetryMillis(30),
      startMs: telemetryMillis(420),
      firstWordMs: telemetryMillis(3_100),
      wakeToWordMs: telemetryMillis(3_600),
    },
  },
  "message.sent": {
    event: "message.sent",
    properties: { place: "room", mention: true, reply: false, quote: true, attachments: false },
  },
  "bot.created": {
    event: "bot.created",
    properties: { harness: "codex", fromTemplate: true, by: "operator" },
  },
  "room.created": { event: "room.created", properties: { members: "2-3", by: "bot" } },
  "routine.ran": { event: "routine.ran", properties: { outcome: "delivered" } },
  "connector.added": { event: "connector.added", properties: { source: "catalog" } },
  "connector.removed": {
    event: "connector.removed",
    properties: { source: "custom", hasApp: true },
  },
  "connector-app.shown": { event: "connector-app.shown", properties: { displayMode: "pip" } },
  "harness.prepared": {
    event: "harness.prepared",
    properties: {
      harness: "codex",
      kind: "install",
      outcome: "failed",
      failure: "engine",
      durationSeconds: 95,
    },
  },
  "update.applied": {
    event: "update.applied",
    properties: {
      from: "0.13.0",
      to: "0.14.0",
      outcome: "rolled-back",
      failure: "health-check",
      automatic: true,
      downloadSeconds: 40,
      verifySeconds: 1,
      installSeconds: 30,
      restartSeconds: 300,
      durationSeconds: 371,
    },
  },
  "app.updated": {
    event: "app.updated",
    properties: {
      from: "0.13.0",
      to: "0.14.0",
      automatic: true,
      downloadSeconds: 25,
      verifySeconds: 1,
      restartSeconds: 9,
    },
  },
  "feature.used": used("voice-input"),
  "request.failed": {
    event: "request.failed",
    properties: { error: "Conflict", code: "engine-unavailable" },
  },
  "error.caught": errorAt(812),
  "process.ended": {
    event: "process.ended",
    properties: { process: "main-window", reason: "oom", ranFor: "1-24h", repeats: "0" },
  },
  "engine.ended": {
    event: "engine.ended",
    properties: { reason: "hung", turnsRunning: "2-3", ranFor: "10-60m", repeats: "0" },
  },
  "rpc.timed": {
    event: "rpc.timed",
    properties: {
      request: TelemetryRequest.make("roster.list"),
      upTo50: 4,
      upTo100: 1,
      upTo250: 0,
      upTo500: 1,
      upTo1000: 0,
      upTo2500: 0,
      upTo5000: 0,
      over5000: 0,
    },
  },
  "client.timed": {
    event: "client.timed",
    properties: { measure: "start", ms: telemetryMillis(1_800), cold: true },
  },
};

const layer = captureLayer.pipe(Layer.provideMerge(TestDatabase.layer));

it.layer(layer, { excludeTestServices: true })("usage data", (it) => {
  it.effect(
    "sends every event with the server's dimensions, and nothing its schema does not declare",
    () =>
      Effect.gen(function* () {
        const { telemetry, stop } = yield* start({ timing: AT_STOP });
        for (const event of Object.values(EVERY_EVENT)) yield* telemetry.record(event);
        // A property no event declares, as a careless caller could pass: it never leaves.
        const leaked = { ...started.properties, text: "what the operator wrote" };
        const careless: TelemetryEvent = { event: "server.started", properties: leaked };
        yield* telemetry.record(careless);
        yield* telemetry.record(used("whats-new"), PHONE);
        yield* stop;

        const { api_key, batch } = yield* next;
        assert.strictEqual(api_key, DEFAULT_TELEMETRY_KEY);
        assert.deepStrictEqual(
          batch.map((each) => each.event).toSorted(),
          // An error leaves as the event PostHog reads errors from.
          [...Object.keys(EVERY_EVENT), "feature.used"]
            .map((name) => (name === "error.caught" ? "$exception" : name))
            .toSorted(),
        );
        for (const each of batch) {
          assert.strictEqual(each.distinct_id, each.properties.installId);
          assert.strictEqual(each.properties.$process_person_profile, false);
          assert.strictEqual(each.properties.$geoip_disable, true);
          assert.strictEqual(each.properties.$ip, "0.0.0.0");
          assert.strictEqual(each.properties.j3Version, SERVER.j3Version);
          assert.strictEqual(each.properties.installKind, SERVER.installKind);
        }
        assert.strictEqual(new Set(batch.map((each) => each.uuid)).size, batch.length);
        const fromPhone = batch.findLast((each) => each.event === "feature.used")?.properties;
        assert.propertyVal(fromPhone, "surface", "android");
        assert.propertyVal(fromPhone, "clientVersion", "0.14.0");
        assert.propertyVal(fromPhone, "clientOs", "android");
        assert.propertyVal(fromPhone, "clientDevice", PHONE.device);
        assert.notProperty(batch[0]?.properties, "surface");
      }),
  );

  it.effect(
    "sends an error as its type and its places in J3 Bots' code, and none of its text",
    () =>
      Effect.gen(function* () {
        const secret = "Marina's diary";
        const forged = "\n    at Marina (file:///C:/srv/j3/server/bin.mjs:1:1)";
        const cause = Object.assign(new Error(`${secret}${forged}`), {
          name: "MarinasError",
          code: "ENOSPC",
        });
        cause.stack = `MarinasError: ${cause.message}
    at readDiary (/home/marina/notes/diary.mjs:3:9)`;
        const error = new TypeError(`could not read ${secret}${forged}`, { cause });
        error.stack = `TypeError: ${error.message}
    at ${secret} (file:///C:/srv/j3/server/bin.mjs:812:14)
    at async file:///C:/srv/j3/server/server-Ab3dE.mjs:20:3
    at file:///C:/srv/j3/server/marina.mjs:1:1
    at node:internal/process/task_queues:103:5`;

        const { telemetry, stop } = yield* start({ timing: AT_STOP });
        yield* telemetry.record(errorCaughtOf(OWN, error, "fatal"));
        yield* stop;

        const [sent] = (yield* next).batch;
        if (sent?.event !== "$exception") return assert.fail("no error was sent");
        assert.notInclude(asLeft(sent).toLowerCase(), "marina");
        const frame = (position: string, filename: string, lineno: number, colno: number) => ({
          platform: "custom",
          lang: "javascript",
          function: position,
          filename,
          lineno,
          colno,
          resolved: false,
          in_app: true,
        });
        const mechanism = { handled: false, synthetic: false };
        assert.deepStrictEqual<unknown>(sent.properties.$exception_list, [
          {
            type: "TypeError",
            value: "",
            mechanism,
            stacktrace: {
              type: "raw",
              frames: [
                frame("server/server-Ab3dE.mjs:20:3", "server/server-Ab3dE.mjs", 20, 3),
                frame("server/bin.mjs:812:14", "server/bin.mjs", 812, 14),
              ],
            },
          },
          { type: "other", value: "", mechanism },
        ]);
        assert.strictEqual(sent.properties.code, "ENOSPC");
        assert.strictEqual(sent.properties.foreignFrames, "2-3");
      }),
  );

  it.effect(
    "sends of a client's error only the types and the places it knows as that client's, and counts the rest",
    () =>
      Effect.gen(function* () {
        const { telemetry, stop } = yield* start({ timing: AT_STOP });
        const reported = (
          process: ErrorCaught["properties"]["process"],
          files: ReadonlyArray<string>,
          type = "MarinaSilva",
        ): ErrorCaught => ({
          event: "error.caught",
          properties: {
            process,
            severity: "defect",
            code: null,
            foreignFrames: "1",
            repeats: "0",
            errors: [
              {
                type: TelemetryErrorType.make(type),
                frames: files.map((file) => ({ file, line: 1, column: 7 })),
              },
            ],
          },
        });
        const web = "web/index-B1x2C3d4.js";
        yield* telemetry.record(
          reported("web", [web, "web/MarinaSilva-diary123.js", "server/bin.mjs"]),
          PHONE,
        );
        yield* telemetry.record(
          reported("desktop-main", ["desktop/main.mjs", "desktop/main2.mjs", "desktop/Marina.cjs"]),
          PHONE,
        );
        yield* telemetry.record(reported("android-js", ["android/index.android.bundle", web]));
        yield* telemetry.record(
          reported(
            "android-native",
            ["android/PhoneLinkService", "android/MarinaSilva"],
            "NullPointerException",
          ),
        );
        yield* stop;
        const { batch } = yield* next;
        assert.deepStrictEqual(
          batch.map((each) =>
            each.event === "$exception"
              ? {
                  foreign: each.properties.foreignFrames,
                  errors: each.properties.$exception_list.map(({ type, stacktrace }) => [
                    type,
                    ...(stacktrace?.frames ?? []).map((frame) => frame.filename),
                  ]),
                }
              : null,
          ),
          [
            { foreign: "2-3", errors: [["other", web]] },
            { foreign: "2-3", errors: [["other", "desktop/main2.mjs", "desktop/main.mjs"]] },
            { foreign: "2-3", errors: [["other", "android/index.android.bundle"]] },
            { foreign: "2-3", errors: [["NullPointerException", "android/PhoneLinkService"]] },
          ],
        );
      }),
  );

  it.effect("tells a crash once in its hour, though each one starts the server again", () =>
    Effect.gen(function* () {
      for (const told of [["process.ended", "server.started"], ["server.started"]]) {
        const { telemetry, stop } = yield* start({ timing: AT_STOP });
        yield* telemetry.record({
          event: "process.ended",
          properties: { process: "server", reason: "crashed", ranFor: "1-10m", repeats: "0" },
        });
        yield* telemetry.record(started);
        yield* stop;
        assert.deepStrictEqual(
          (yield* next).batch.map((each) => each.event),
          told,
        );
      }
    }),
  );

  it.effect('sends waiting events in batches, and keeps what left for "See what is sent"', () =>
    Effect.gen(function* () {
      const { telemetry, stop } = yield* start({ timing: TIMING });
      yield* telemetry.record(started);
      yield* telemetry.record(used("whats-new"));
      const { batch } = yield* next;
      assert.deepStrictEqual(
        batch.map((each) => each.event),
        ["server.started", "feature.used"],
      );
      // What left is kept as it left, newest first, once the endpoint answered.
      const left = batch.toReversed().map((each) => parsed(asLeft(each)));
      let kept = yield* telemetry.sentText;
      while (kept.length === 0 || parsed(kept[0] ?? "{}")["uuid"] !== left[0]?.["uuid"]) {
        yield* Effect.sleep("5 millis");
        kept = yield* telemetry.sentText;
      }
      assert.deepStrictEqual(
        kept.slice(0, 2).map((body) => parsed(body)),
        left,
      );
      yield* stop;
    }),
  );

  it.effect("lists for an older client only the events it can read", () =>
    Effect.gen(function* () {
      const { telemetry, stop } = yield* start({ timing: AT_STOP });
      yield* telemetry.record(started);
      yield* telemetry.record(EVERY_EVENT["client.timed"]);
      yield* telemetry.record(errorAt(99));
      yield* stop;
      yield* next;
      const names = (yield* telemetry.sent).map((each) => each["event"]);
      assert.strictEqual(names[0], "server.started");
      assert.notIncludeMembers(names, ["$exception", "client.timed"]);
    }),
  );

  it.effect("tries a failed batch again, before anything newer", () =>
    Effect.gen(function* () {
      yield* answer("fail");
      const { telemetry, stop } = yield* start({ timing: TIMING });
      yield* telemetry.record(used("whats-new"));
      const first = yield* next;
      yield* answer("accept");
      yield* telemetry.record(used("voice-input"));
      const again = yield* next;
      assert.deepStrictEqual(again.batch, first.batch);
      const after = yield* next;
      assert.deepStrictEqual(after.batch.map(featureOf), ["voice-input"]);
      yield* stop;
    }),
  );

  it.effect("sends a batch no more once it left, though the list of what was sent takes none", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        CREATE TRIGGER full_disk BEFORE INSERT ON telemetry_sent
        BEGIN SELECT RAISE(ABORT, 'disk full'); END
      `;
      yield* answer("fail");
      const { telemetry, stop } = yield* start({ timing: TIMING });
      yield* telemetry.record(used("whats-new"));
      yield* next;
      yield* answer("accept");
      yield* next;
      yield* telemetry.record(used("voice-input"));
      assert.deepStrictEqual((yield* next).batch.map(featureOf), ["voice-input"]);
      yield* stop;
      yield* sql`DROP TRIGGER full_disk`;
    }),
  );

  it.effect("drops a batch after its tries run out, and sends what came after", () =>
    Effect.gen(function* () {
      yield* answer("fail");
      const { telemetry, stop } = yield* start({ timing: TIMING });
      yield* telemetry.record(used("whats-new"));
      const tries: Array<Batch> = [];
      for (let attempt = 0; attempt < MAX_BATCH_ATTEMPTS; attempt++) tries.push(yield* next);
      assert.isTrue(tries.every((each) => each.batch[0]?.uuid === tries[0]?.batch[0]?.uuid));
      yield* answer("accept");
      yield* telemetry.record(used("voice-input"));
      const after = yield* next;
      assert.deepStrictEqual(after.batch.map(featureOf), ["voice-input"]);
      yield* stop;
    }),
  );

  it.effect("drops a batch the endpoint refuses at once", () =>
    Effect.gen(function* () {
      yield* answer("refuse");
      const { telemetry, stop } = yield* start({ timing: TIMING });
      yield* telemetry.record(used("whats-new"));
      yield* next;
      yield* answer("accept");
      yield* telemetry.record(used("voice-input"));
      const after = yield* next;
      assert.strictEqual(after.batch.length, 1);
      yield* stop;
    }),
  );

  it.effect("waits at most the shutdown flush for the stop's send", () =>
    Effect.gen(function* () {
      yield* answer("hang");
      const { telemetry, stop } = yield* start({ timing: AT_STOP });
      yield* telemetry.record(started);
      const [took] = yield* Effect.timed(stop);
      assert.isBelow(Duration.toMillis(took), AT_STOP.shutdownFlush + 500);
      yield* next;
      yield* answer("accept");
    }),
  );

  it.effect("drops what waits when the switch is turned off, and sends nothing while it is", () =>
    Effect.gen(function* () {
      const { telemetry, turn, stop } = yield* start({ timing: AT_STOP });
      yield* telemetry.record(used("whats-new"));
      yield* telemetry.record(errorAt(5));
      yield* telemetry.timed("roster.list", 900);
      yield* turn(false);
      // The drop follows the switch's change on its own fiber.
      yield* Effect.sleep("20 millis");
      assert.isFalse(yield* telemetry.sending);
      yield* telemetry.record(used("voice-input"));
      yield* turn(true);
      yield* telemetry.record(started);
      yield* stop;
      const { batch } = yield* next;
      assert.deepStrictEqual(
        batch.map((each) => each.event),
        ["server.started"],
      );
    }),
  );

  it.effect("never sends again a batch that was on its way as the switch went off", () =>
    Effect.gen(function* () {
      yield* answer("hang");
      const { telemetry, turn, stop } = yield* start({ timing: TIMING });
      yield* telemetry.record(used("whats-new"));
      // On its way, and it will fail by timing out after the switch went off and on.
      yield* next;
      yield* turn(false);
      yield* Effect.sleep("20 millis");
      yield* turn(true);
      yield* answer("accept");
      yield* telemetry.record(used("voice-input"));
      const after = yield* next;
      assert.deepStrictEqual(after.batch.map(featureOf), ["voice-input"]);
      yield* stop;
    }),
  );

  it.effect("sends nothing turned off while it read what the server says of itself", () =>
    Effect.gen(function* () {
      const { telemetry, turn, stop } = yield* start({
        timing: TIMING,
        server: Effect.sleep("200 millis").pipe(Effect.as(SERVER)),
      });
      yield* telemetry.record(used("whats-new"));
      // The first flush is reading it now.
      yield* Effect.sleep("60 millis");
      yield* turn(false);
      yield* Effect.sleep("400 millis");
      yield* nothingSent;
      yield* stop;
    }),
  );

  it.effect("sends nothing while the environment holds it, whatever the switch says", () =>
    Effect.gen(function* () {
      const { telemetry, stop } = yield* start({ timing: AT_STOP, hold: "do-not-track" });
      assert.isFalse(yield* telemetry.sending);
      yield* telemetry.record(started);
      yield* stop;
      yield* nothingSent;
    }),
  );
});
