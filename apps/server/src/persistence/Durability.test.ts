// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- What the disk holds is read in one step, which no commit comes between.
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { assert, it } from "@effect/vitest";
import { BotId, HTTP_PATHS, J3Rpcs } from "@j3-bots/contracts";
import { Engine } from "@j3-bots/engine-t3";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as HttpServer from "effect/http/HttpServer";
import * as NetAddress from "effect/net/NetAddress";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { hashDeviceToken } from "../auth/DeviceAuth.ts";
import { Devices } from "../devices/Devices.ts";
import * as Domain from "../domain.ts";
import { Entries } from "../entries/Entries.ts";
import * as Http from "../http.ts";
import { Routines } from "../routines/Routines.ts";
import * as Handlers from "../rpc/handlers.ts";
import * as RpcSocket from "../RpcSocket.ts";
import * as Ports from "../system/Ports.ts";
import * as TestDatabase from "../testing/database.ts";
import * as TestDomain from "../testing/domain.ts";
import { linkPhone } from "../testing/phone.ts";
import * as TestTelegram from "../testing/telegram.ts";
import { onTelegram, person } from "../testing/telegramAccount.ts";
import {
  awaitEntry,
  command,
  createBot,
  engineSession,
  history,
  nextTurn,
  sendToBot,
  until,
} from "../testing/turns.ts";
import * as TestUpdates from "../testing/update.ts";
import { Cards } from "../turns/Cards.ts";
import * as RefusedNames from "../web/RefusedNames.ts";
import * as ChangeLog from "./ChangeLog.ts";
import { logState, MOVE_AT, PAGE_BYTES } from "./checkpoints/log.ts";
import { Durability, NotOnDisk } from "./Durability.ts";

const DATABASE = "j3.sqlite";
const FILES = [DATABASE, `${DATABASE}-wal`];

/**
 * A disk whose power can go: it keeps the database as it was when the last
 * finished write to it began, and nothing written since.
 */
const makeDisk = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const scope = yield* Effect.scope;
  const home = yield* fs.makeTempDirectoryScoped();
  const read = () =>
    FILES.map((name) => [name, NodeFs.readFileSync(NodePath.join(home, name))] as const);
  let kept: ReturnType<typeof read> = [];
  let held: {
    readonly asked: Deferred.Deferred<void>;
    readonly go: Deferred.Deferred<void>;
  } | null = null;
  return {
    home,
    sync: () =>
      Effect.gen(function* () {
        const written = read();
        const waits = held;
        if (waits !== null) {
          yield* Deferred.succeed(waits.asked, undefined);
          yield* Deferred.await(waits.go);
        }
        kept = written;
      }),
    /** Every write waits from now on: `asked` ends once one does, `release` lets them all go. */
    hold: Effect.gen(function* () {
      const asked = yield* Deferred.make<void>();
      const go = yield* Deferred.make<void>();
      const waits = { asked, go };
      held = waits;
      return {
        asked: Deferred.await(asked),
        release: Effect.suspend(() => {
          if (held === waits) held = null;
          return Deferred.succeed(go, undefined);
        }),
      };
    }),
    /** The home as a power cut leaves it now, in a folder of its own. */
    cut: Effect.gen(function* () {
      const after = yield* fs.makeTempDirectoryScoped().pipe(Scope.provide(scope));
      NodeFs.cpSync(home, after, {
        recursive: true,
        filter: (from) => !NodePath.basename(from).startsWith(DATABASE),
      });
      for (const [name, bytes] of kept) {
        NodeFs.writeFileSync(NodePath.join(after, name), bytes);
      }
      return after;
    }),
  };
}).pipe(Effect.provide(NodeServices.layer));

const TOKEN = "a-device-token-that-is-long-enough-for-the-schema";

/** The person's app, connected to a server over the domain. */
const connected = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const hash = yield* hashDeviceToken(TOKEN).pipe(Effect.provide(Digest.layerWebCrypto));
  yield* sql`
    INSERT INTO devices (id, name, token_hash, paired_at)
    VALUES ('device-1', 'Laptop', ${hash}, '2026-11-20T09:00:00.000Z')
  `;
  const server = yield* Layer.build(
    Ports.serve(
      Layer.mergeAll(Http.routes, RpcSocket.layer(J3Rpcs, Handlers.handlers)),
      NodeHttpServer.layerTest,
      { logAddress: false },
    ).pipe(Layer.provide([TestUpdates.layer, RefusedNames.layer])),
  );
  const { address } = Context.get(server, HttpServer.HttpServer);
  if (!NetAddress.isInetAddress(address)) return yield* Effect.die("It listens on a TCP port");
  const protocol = yield* Layer.build(
    RpcClient.layerProtocolSocket().pipe(
      Layer.provide(
        NodeSocket.layerWebSocket(`ws://127.0.0.1:${address.port}${HTTP_PATHS.rpc}`, {
          headers: { authorization: `Bearer ${TOKEN}` },
        }),
      ),
      Layer.provide(RpcSerialization.layerJson),
    ),
  );
  return yield* RpcClient.make(J3Rpcs).pipe(Effect.provide(protocol));
});

const textsIn = (botId: BotId, tag: "conversation" | "telegram") =>
  history({ _tag: tag, botId }).pipe(
    Effect.map((entries) =>
      entries.flatMap((each) => (each._tag === "message" ? [each.text] : [])),
    ),
  );

it.effect("a message told as sent survives a power cut, and is shown before it is safe", () =>
  Effect.gen(function* () {
    const disk = yield* makeDisk;
    const { botId, after } = yield* Effect.gen(function* () {
      const bot = yield* createBot("Ana");
      const client = yield* connected;
      const target = { _tag: "conversation", botId: bot.id } as const;
      // Nothing but the answer waits for the disk then.
      yield* (yield* TestEngineControl).setReachable(false);
      yield* (yield* Durability).settled;
      const { asked, release } = yield* disk.hold;
      const answer = yield* client["message.send"]({
        commandId: command(),
        target,
        text: "Book the table",
        attachments: [],
      }).pipe(Effect.forkScoped);
      yield* asked;
      const [shown] = yield* client["entries.subscribe"]({ target, after: null }).pipe(
        Stream.take(1),
        Stream.runCollect,
      );
      assert.include(JSON.stringify(shown), "Book the table");
      assert.isUndefined(answer.pollUnsafe());
      yield* release;
      yield* Fiber.join(answer);

      // One written in a phone's notification: the phone forgets its copy as it hears.
      const { code } = yield* (yield* Devices).startPairing;
      const { deviceId } = yield* (yield* Devices).pair({ code, name: "Phone" });
      const phone = yield* linkPhone(deviceId, "en", ["messaging"]);
      yield* (yield* Durability).settled;
      const reply = yield* disk.hold;
      yield* phone.say({ type: "reply", id: command(), target, text: "For two" });
      yield* reply.asked;
      const heard = yield* phone.pending;
      assert.notInclude(
        heard.map((frame) => frame.type),
        "replied",
      );
      yield* reply.release;
      yield* phone.nextOf("replied");
      return { botId: bot.id, after: yield* disk.cut };
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Domain.layer.pipe(
          Layer.provideMerge(TestDomain.machineOver(TestDatabase.layerAt(disk.home, disk.sync))),
        ),
      ),
    );
    const texts = yield* textsIn(botId, "conversation").pipe(
      Effect.provide(
        Domain.layer.pipe(Layer.provideMerge(TestDomain.machineOver(TestDatabase.layerAt(after)))),
      ),
    );
    assert.deepStrictEqual(texts, ["Book the table", "For two"]);
  }).pipe(Effect.scoped),
);

it.effect("a Telegram message a power cut took back is read again, once", () =>
  Effect.gen(function* () {
    const disk = yield* makeDisk;
    // One Telegram, across the cut.
    const telegram = yield* Layer.build(TestTelegram.fake);
    const machine = (database: typeof TestDatabase.layer) =>
      TestDomain.machineOver(database, Layer.succeedContext(telegram)).pipe(
        Layer.merge(Layer.succeedContext(telegram)),
      );
    const { botId, after } = yield* Effect.gen(function* () {
      const { fake, bot, token, telegramId } = yield* onTelegram;
      yield* (yield* TestEngineControl).setReachable(false);
      yield* until(
        Effect.sync(() =>
          fake.calls().some((call) => call.botId === telegramId && call.method === "getUpdates"),
        ),
      );
      const { asked, release } = yield* disk.hold;
      fake.sendText(token, person, "Book the table");
      yield* until(textsIn(bot.id, "telegram").pipe(Effect.map((texts) => texts.length > 0)));
      yield* asked;
      const after = yield* disk.cut;
      yield* release;
      return { botId: bot.id, after };
    }).pipe(
      Effect.provide(
        Domain.layer.pipe(Layer.provideMerge(machine(TestDatabase.layerAt(disk.home, disk.sync)))),
      ),
    );
    yield* Effect.gen(function* () {
      yield* until(textsIn(botId, "telegram").pipe(Effect.map((texts) => texts.length > 0)));
      assert.deepStrictEqual(yield* textsIn(botId, "telegram"), ["Book the table"]);
    }).pipe(
      Effect.provide(Domain.layer.pipe(Layer.provideMerge(machine(TestDatabase.layerAt(after))))),
    );
  }).pipe(Effect.scoped),
);

/** Everything the engine was sent, in whichever session. */
const allSent = Effect.gen(function* () {
  const control = yield* TestEngineControl;
  return (yield* Effect.forEach(yield* control.openedSessions, control.dispatches)).flat();
});

it.effect("a routine whose turn the engine has is not run again after a power cut", () =>
  Effect.gen(function* () {
    const disk = yield* makeDisk;
    const before = yield* Layer.build(
      TestDomain.machineOver(TestDatabase.layerAt(disk.home, disk.sync)),
    );
    const { routine, after } = yield* Effect.gen(function* () {
      const bot = yield* createBot("Ana");
      const routine = yield* (yield* Routines).create({
        commandId: command(),
        botId: bot.id,
        draft: {
          name: "Morning check",
          instruction: "Tell me what changed.",
          trigger: { _tag: "schedule", cron: "10 * * * *", timeZone: "UTC" },
        },
        author: { _tag: "operator" },
      });
      const { asked, release } = yield* disk.hold;
      yield* TestClock.adjust("11 minutes");
      yield* asked;
      const waiting = yield* allSent;
      yield* release;
      assert.strictEqual(waiting.length, 1);
      yield* until(allSent.pipe(Effect.map((sent) => sent.length === 2)));
      return { routine, after: yield* disk.cut };
    }).pipe(Effect.provide(Domain.layer), Effect.provide(before));

    // The engine kept its power.
    const again = Context.merge(
      yield* Layer.build(TestDomain.machineOver(TestDatabase.layerAt(after))),
      Context.pick(Engine, TestEngineControl)(before),
    );
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const running = Effect.gen(function* () {
        const undecided = yield* sql`SELECT 1 FROM dispatches WHERE status = 'intended'`;
        const { runs } = yield* (yield* Routines).runs({
          routineId: routine.id,
          before: null,
          limit: 10,
        });
        return undecided.length === 0 && runs.length > 0;
      });
      yield* until(running);
      assert.strictEqual((yield* allSent).length, 2);
    }).pipe(Effect.provide(Domain.layer), Effect.provide(again));
  }).pipe(Effect.scoped),
);

it.effect("a client that saw what a power cut took back starts over, and any other goes on", () =>
  Effect.gen(function* () {
    const disk = yield* makeDisk;
    const { botId, kept, lost, after } = yield* Effect.gen(function* () {
      const changes = yield* ChangeLog.ChangeLog;
      const bot = yield* createBot("Ana");
      yield* (yield* TestEngineControl).setReachable(false);
      yield* sendToBot(bot.id, "Kept");
      yield* (yield* Durability).settled;
      const kept = yield* changes.watermark;
      yield* sendToBot(bot.id, "Lost");
      return { botId: bot.id, kept, lost: yield* changes.watermark, after: yield* disk.cut };
    }).pipe(
      Effect.provide(
        Domain.layer.pipe(
          Layer.provideMerge(TestDomain.machineOver(TestDatabase.layerAt(disk.home, disk.sync))),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const entries = yield* Entries;
      yield* (yield* TestEngineControl).setReachable(false);
      yield* sendToBot(botId, "New");
      yield* sendToBot(botId, "Newer");
      const target = { _tag: "conversation", botId } as const;
      const [fromKept] = yield* entries
        .subscribe(target, kept)
        .pipe(Stream.take(1), Stream.runCollect);
      const [fromLost] = yield* entries
        .subscribe(target, lost)
        .pipe(Stream.take(1), Stream.runCollect);
      assert.strictEqual(fromKept?._tag, "changed");
      assert.strictEqual(fromLost?._tag, "snapshot");
      assert.deepStrictEqual(yield* textsIn(botId, "conversation"), ["Kept", "New", "Newer"]);
    }).pipe(
      Effect.provide(
        Domain.layer.pipe(Layer.provideMerge(TestDomain.machineOver(TestDatabase.layerAt(after)))),
      ),
    );
  }).pipe(Effect.scoped),
);

it.effect("the engine has the answer to a card only once a power cut cannot take it back", () =>
  Effect.gen(function* () {
    const disk = yield* makeDisk;
    yield* Effect.gen(function* () {
      const control = yield* TestEngineControl;
      const bot = yield* createBot("Ana");
      const sessionId = yield* engineSession(bot.id);
      yield* sendToBot(bot.id, "Clean up");
      yield* control.openRequest({
        sessionId,
        turnId: yield* nextTurn(bot.id),
        request: {
          _tag: "approval",
          kind: "command",
          action: "rm -rf build",
          detail: null,
          reason: null,
          exact: true,
          sessionGrant: null,
        },
      });
      const card = yield* awaitEntry(bot.id, "approval");
      yield* (yield* Durability).settled;
      const { asked, release } = yield* disk.hold;
      const answer = yield* (yield* Cards)
        .answer({
          commandId: command(),
          entryId: card.id,
          answer: { _tag: "approval", decision: "allow-once" },
        })
        .pipe(Effect.forkScoped);
      yield* asked;
      assert.deepStrictEqual(yield* control.responses(sessionId), []);
      yield* release;
      yield* Fiber.join(answer);
      yield* until(control.responses(sessionId).pipe(Effect.map((sent) => sent.length === 1)));
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Domain.layer.pipe(
          Layer.provideMerge(TestDomain.machineOver(TestDatabase.layerAt(disk.home, disk.sync))),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);

it.effect("a number given out after the same past, before a rollback, is not known again", () =>
  Effect.gen(function* () {
    const disk = yield* makeDisk;
    const botId = BotId.make("bot_ana");
    const scope = { _tag: "conversation", botId } as const;
    /** `use` in a server started on the home `at`, once it recorded a few changes. */
    const started = <A>(
      at: string,
      use: (changes: typeof ChangeLog.ChangeLog.Service) => Effect.Effect<A>,
    ) =>
      Effect.gen(function* () {
        const changes = yield* ChangeLog.ChangeLog;
        yield* Effect.forEach(["one", "two", "three"], (entry) => changes.record(scope, entry));
        return yield* use(changes);
      }).pipe(Effect.provide(ChangeLog.layer.pipe(Layer.provideMerge(TestDatabase.layerAt(at)))));
    yield* Effect.provide(note("before the update"), TestDatabase.layerAt(disk.home, disk.sync));
    const held = yield* started(yield* disk.cut, (changes) => changes.watermark);
    const resumed = yield* started(yield* disk.cut, (changes) => changes.since(scope, held));
    assert.deepStrictEqual(resumed, { _tag: "gap" });
  }).pipe(Effect.scoped),
);

const note = (text: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO changes (scope, entity_id, removed, created_at) VALUES ('test', ${text}, 0, '')`;
  });

const notesIn = (filename: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly entity_id: string }>`
      SELECT entity_id FROM changes WHERE scope = 'test' ORDER BY seq
    `;
    return rows.map((row) => row.entity_id);
  }).pipe(Effect.provide(SqliteClient.layer({ filename })), Effect.scoped);

it.effect("a commit made while the disk is written waits for the next write, shared by all", () =>
  Effect.gen(function* () {
    const disk = yield* makeDisk;
    let writes = 0;
    yield* Effect.gen(function* () {
      const { settled } = yield* Durability;
      const before = writes;
      const first = yield* disk.hold;
      yield* note("first");
      const one = yield* Effect.forkScoped(settled);
      yield* first.asked;
      yield* note("second");
      const others = yield* Effect.forEach([1, 2, 3], () =>
        Effect.forkScoped(settled, { startImmediately: true }),
      );
      const second = yield* disk.hold;
      yield* first.release;
      yield* Fiber.join(one);
      assert.deepStrictEqual(yield* notesIn(NodePath.join(yield* disk.cut, DATABASE)), ["first"]);
      yield* second.release;
      yield* Fiber.joinAll(others);
      assert.deepStrictEqual(yield* notesIn(NodePath.join(yield* disk.cut, DATABASE)), [
        "first",
        "second",
      ]);
      yield* settled;
      assert.strictEqual(writes - before, 2);
    }).pipe(
      Effect.provide(
        TestDatabase.layerAt(disk.home, () =>
          Effect.andThen(
            Effect.sync(() => writes++),
            disk.sync(),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);

it.effect("a long log moves into the database, and begins again", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped();
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE filler (bytes BLOB)`;
      yield* sql`INSERT INTO filler VALUES (zeroblob(${MOVE_AT * PAGE_BYTES}))`;
      yield* note("kept");
      assert.isAbove((yield* logState(sql)).log, MOVE_AT);
      yield* TestClock.adjust("30 seconds");
      yield* until(logState(sql).pipe(Effect.map(({ log }) => log < MOVE_AT)));
      const alone = NodePath.join(yield* fs.makeTempDirectoryScoped(), DATABASE);
      yield* fs.copyFile(NodePath.join(home, DATABASE), alone);
      assert.deepStrictEqual(yield* notesIn(alone), ["kept"]);
    }).pipe(Effect.provide(ChangeLog.layer.pipe(Layer.provideMerge(TestDatabase.layerAt(home)))));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a write the disk refused is made good without trusting the log again", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped();
    let refuses = false;
    yield* Effect.gen(function* () {
      const { settled } = yield* Durability;
      yield* note("kept");
      refuses = true;
      assert.isTrue(Exit.isFailure(yield* Effect.exit(settled)));
      yield* settled;
      // The database alone: what the log held may be gone.
      const alone = NodePath.join(yield* fs.makeTempDirectoryScoped(), DATABASE);
      yield* fs.copyFile(NodePath.join(home, DATABASE), alone);
      assert.deepStrictEqual(yield* notesIn(alone), ["kept"]);
    }).pipe(
      Effect.provide(
        TestDatabase.layerAt(home, () =>
          refuses ? Effect.fail(new NotOnDisk({ code: "EIO" })) : Effect.void,
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
