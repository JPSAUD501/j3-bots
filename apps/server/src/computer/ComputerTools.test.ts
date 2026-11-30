// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { type BotId, WorkStep, WorkStepId } from "@j3-bots/contracts";
import type { SessionId, TurnId } from "@j3-bots/engine-t3";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import { COMPUTER_NOTES } from "@j3-bots/prompts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Devices } from "../devices/Devices.ts";
import { json } from "../persistence/columns.ts";
import { linkComputer, openComputerLink } from "../testing/computer.ts";
import * as TestDomain from "../testing/domain.ts";
import {
  createBot,
  engineSession,
  eventually,
  nextTurn,
  sendToBot,
  turnEnded,
} from "../testing/turns.ts";
import { BotTools } from "../tools/BotTools.ts";
import type { ToolCallResponse } from "../tools/protocol.ts";
import { ToolLists } from "../tools/ToolLists.ts";
import { ComputerAccess } from "./ComputerAccess.ts";

let calls = 0;

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const COMPUTER_BLOCK =
  /^<data-([0-9a-f]{12}) source="computer" computer="([^"]*)" action="([^"]*)">\n(.*)\n<\/data-\1>$/su;

/** What the bot reads from the computer: its answer's one `data-` block, and the JSON in it. */
const fromComputer = (response: ToolCallResponse) => {
  const text = response._tag === "text" ? response.text : "";
  const [, , computer, action, body = "null"] = COMPUTER_BLOCK.exec(text) ?? [];
  return { computer, action, value: decodeJson(body) };
};

const pairComputer = (name: string) =>
  Effect.gen(function* () {
    const devices = yield* Devices;
    const { code } = yield* devices.startPairing;
    return (yield* devices.pair({ code, name })).deviceId;
  });

/** Ana, the primary bot, which a computer linked for the first time lets use it. */
const primaryBot = Effect.gen(function* () {
  const ana = yield* createBot("Ana");
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE bots SET is_primary = 1 WHERE id = ${ana.id}`;
  return ana;
});

const listsTool = (session: SessionId, tool: string) =>
  Effect.gen(function* () {
    const list = yield* (yield* ToolLists).list(session);
    return list.tools.some(({ name }) => name === tool);
  });

/** A bot's session, and the turn it is working on. */
interface Working {
  readonly botId: BotId;
  readonly session: SessionId;
  readonly turnId: TurnId;
}

const working = (botId: BotId) =>
  Effect.gen(function* () {
    const session = yield* engineSession(botId);
    yield* sendToBot(botId, "Build the site on my computer.");
    return { botId, session, turnId: yield* nextTurn(botId) } satisfies Working;
  });

/**
 * The bot starts calling `tool` in its running turn, which the engine records
 * first: the call's id, and its answer once it comes.
 */
const startTool = (at: Working, tool: string, args: { readonly [key: string]: string | number }) =>
  Effect.gen(function* () {
    const callId = yield* (yield* TestEngineControl).toolCall({
      sessionId: at.session,
      turnId: at.turnId,
      tool,
      input: args,
      recorded: "now",
    });
    const answer = yield* (yield* BotTools)
      .call({ requestId: `computer-${++calls}`, sessionId: at.session, tool, arguments: args })
      .pipe(Effect.forkScoped({ startImmediately: true }));
    return { callId, answer };
  });

/** What the bot reads back from `tool`, once it is answered. */
const useTool = (at: Working, tool: string, args: { readonly [key: string]: string | number }) =>
  Effect.flatMap(startTool(at, tool, args), ({ answer }) => Fiber.join(answer));

const ran = (output: string, exitCode: number | null = 0) => ({
  exitCode,
  timedOut: false,
  cwd: "/home/ana",
  output,
  cut: false,
});

it.effect(
  "lets the primary bot use a computer linked for the first time, and only the bots chosen there",
  () =>
    Effect.gen(function* () {
      const ana = yield* primaryBot;
      const bia = yield* createBot("Bia");
      const computer = yield* pairComputer("Studio PC");
      const link = yield* linkComputer(computer);
      const at = yield* working(ana.id);
      const biaSession = yield* engineSession(bia.id);
      assert.isTrue(yield* listsTool(at.session, "computer_run"));
      assert.isFalse(yield* listsTool(biaSession, "computer_run"));

      const asked = yield* startTool(at, "computer_run", { command: "npm test" });
      const call = yield* link.nextCall;
      assert.deepStrictEqual(call.request, { action: "run", command: "npm test", seconds: 120 });
      yield* link.say({
        type: "answer",
        id: call.id,
        outcome: { _tag: "done", value: ran("12 passed\n") },
      });
      assert.deepStrictEqual(fromComputer(yield* Fiber.join(asked.answer)), {
        computer: "Studio PC",
        action: "run",
        value: ran("12 passed\n"),
      });

      // Bia is chosen there too, and Ana is left out.
      yield* (yield* ComputerAccess).setBots(computer, [bia.id]);
      assert.isTrue(yield* listsTool(biaSession, "computer_run"));
      assert.isFalse(yield* listsTool(at.session, "computer_run"));
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "answers at once that a computer is out of reach, keeps the choice, and works again once it is back",
  () =>
    Effect.gen(function* () {
      const access = yield* ComputerAccess;
      const ana = yield* primaryBot;
      const computer = yield* pairComputer("Studio PC");
      const first = yield* linkComputer(computer);
      const heard = yield* DateTime.now;
      const at = yield* working(ana.id);

      // The computer sleeps, or the app quits: the link drops with no goodbye.
      yield* first.hangUp;
      yield* first.ended;
      yield* TestClock.adjust(Duration.hours(1));
      assert.deepStrictEqual(yield* useTool(at, "computer_list", { path: "/home/ana" }), {
        _tag: "refused",
        message: COMPUTER_NOTES.outOfReach("Studio PC", DateTime.formatIso(heard)),
      });
      assert.isTrue(yield* listsTool(at.session, "computer_list"));
      assert.deepStrictEqual((yield* access.grantOf(computer))?.botIds, [ana.id]);

      const second = yield* linkComputer(computer);
      const asked = yield* startTool(at, "computer_list", { path: "/home/ana/projects" });
      const call = yield* second.nextCall;
      const listing = { path: "/home/ana/projects", entries: [], cut: false };
      yield* second.say({ type: "answer", id: call.id, outcome: { _tag: "done", value: listing } });
      assert.deepStrictEqual(fromComputer(yield* Fiber.join(asked.answer)).value, listing);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "forgets the computer and its bots once the person turns bots off there, and lists the tools again without it",
  () =>
    Effect.gen(function* () {
      const access = yield* ComputerAccess;
      const lists = yield* ToolLists;
      const ana = yield* primaryBot;
      const computer = yield* pairComputer("Studio PC");
      const link = yield* linkComputer(computer);
      const at = yield* working(ana.id);
      const before = yield* lists.list(at.session);

      yield* link.say({ type: "bye" });
      yield* link.ended;
      const changed = yield* lists.changes({ sessionId: at.session, since: before.version });
      assert.isTrue(Option.exists(changed, ({ version }) => version !== before.version));
      assert.isFalse(yield* listsTool(at.session, "computer_run"));
      assert.isNull(yield* access.grantOf(computer));
      const refused = yield* access.setBots(computer, [ana.id]).pipe(Effect.flip);
      assert.strictEqual(refused.reason, "computer-link-off");
      assert.deepStrictEqual(yield* useTool(at, "computer_run", { command: "ls" }), {
        _tag: "refused",
        message: COMPUTER_NOTES.notAllowed,
      });
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "forgets a computer that only says goodbye without letting the primary bot use it first",
  () =>
    Effect.gen(function* () {
      const access = yield* ComputerAccess;
      const lists = yield* ToolLists;
      const ana = yield* primaryBot;
      const studio = yield* pairComputer("Studio PC");
      const laptop = yield* pairComputer("Laptop");
      // The person turned bots on and off on the laptop while it could not reach the server.
      const open = yield* linkComputer(studio);
      const at = yield* working(ana.id);
      const before = yield* lists.list(at.session);

      const leaving = yield* openComputerLink(laptop);
      yield* leaving.say({ type: "bye" });
      assert.strictEqual(yield* leaving.closedWith, 1000);
      assert.isNull(yield* access.grantOf(laptop));
      assert.strictEqual((yield* lists.list(at.session)).version, before.version);

      // A goodbye from a computer with its link still open ends that link too.
      const again = yield* openComputerLink(studio);
      yield* again.say({ type: "bye" });
      assert.strictEqual(yield* again.closedWith, 1000);
      yield* open.ended;
      assert.isNull(yield* access.grantOf(studio));
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("tells the computer to stop a command once its turn ends", () =>
  Effect.gen(function* () {
    const ana = yield* primaryBot;
    const computer = yield* pairComputer("Studio PC");
    const link = yield* linkComputer(computer);
    const at = yield* working(ana.id);

    const asked = yield* startTool(at, "computer_run", { command: "npm run dev" });
    const call = yield* link.nextCall;
    yield* (yield* TestEngineControl).finishTurn({
      sessionId: at.session,
      turnId: at.turnId,
      outcome: { _tag: "interrupted" },
    });
    yield* turnEnded(ana.id);
    yield* TestClock.adjust(Duration.seconds(2));
    assert.deepStrictEqual(yield* link.next, { type: "cancel", id: call.id });
    assert.deepStrictEqual(yield* Fiber.join(asked.answer), {
      _tag: "refused",
      message: COMPUTER_NOTES.unanswered,
    });
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("tells the computer to stop a command it did not answer for in time", () =>
  Effect.gen(function* () {
    const ana = yield* primaryBot;
    const computer = yield* pairComputer("Studio PC");
    const link = yield* linkComputer(computer);
    const at = yield* working(ana.id);

    const asked = yield* startTool(at, "computer_run", { command: "sleep 100", timeout: 5 });
    const call = yield* link.nextCall;
    // Each check that the turn still runs takes the clock along; the answer's wait runs out first.
    for (let second = 0; second < 24; second += 2) {
      yield* TestClock.adjust(Duration.seconds(2));
      yield* link.settled;
    }
    assert.deepStrictEqual(yield* link.next, { type: "cancel", id: call.id });
    assert.deepStrictEqual(yield* Fiber.join(asked.answer), {
      _tag: "refused",
      message: COMPUTER_NOTES.unanswered,
    });
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("tells several computers apart by name or id", () =>
  Effect.gen(function* () {
    const ana = yield* primaryBot;
    const studio = yield* pairComputer("Studio PC");
    const laptop = yield* pairComputer("Laptop");
    yield* linkComputer(studio);
    const onLaptop = yield* linkComputer(laptop);
    const at = yield* working(ana.id);

    assert.deepStrictEqual(yield* useTool(at, "computer_run", { command: "ls" }), {
      _tag: "refused",
      message: COMPUTER_NOTES.which([
        { id: studio, name: "Studio PC" },
        { id: laptop, name: "Laptop" },
      ]),
    });
    for (const named of ["laptop", laptop]) {
      const asked = yield* startTool(at, "computer_run", { command: "ls", computer: named });
      const call = yield* onLaptop.nextCall;
      yield* onLaptop.say({
        type: "answer",
        id: call.id,
        outcome: { _tag: "done", value: ran("") },
      });
      assert.strictEqual(fromComputer(yield* Fiber.join(asked.answer)).computer, "Laptop");
    }
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("says why the computer did not do it, in the bot's words", () =>
  Effect.gen(function* () {
    const ana = yield* primaryBot;
    const computer = yield* pairComputer("Studio PC");
    const link = yield* linkComputer(computer);
    const at = yield* working(ana.id);

    const asked = yield* startTool(at, "computer_read", { path: "/etc/passwd" });
    const call = yield* link.nextCall;
    yield* link.say({
      type: "answer",
      id: call.id,
      outcome: { _tag: "failed", reason: "outside" },
    });
    assert.deepStrictEqual(yield* Fiber.join(asked.answer), {
      _tag: "refused",
      message: COMPUTER_NOTES.failed.outside,
    });
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

/** The step `stepId` as the conversation keeps it, once `ready` says it is. */
const keptStep = (stepId: WorkStepId, ready: (step: WorkStep) => boolean) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decode = Schema.decodeUnknownEffect(json(WorkStep));
    return yield* eventually(
      Effect.gen(function* () {
        const rows = yield* sql<{ readonly step_json: string }>`
          SELECT step_json FROM work_steps WHERE step_id = ${stepId}
        `;
        const [row] = rows;
        if (row === undefined) return Option.none();
        const step = yield* decode(row.step_json);
        return ready(step) ? Option.some(step) : Option.none();
      }).pipe(Effect.orDie),
    );
  });

it.effect(
  "shows the command on its step, the last line it wrote while it runs, and how it ended",
  () =>
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      const ana = yield* primaryBot;
      const computer = yield* pairComputer("Studio PC");
      const link = yield* linkComputer(computer);
      const at = yield* working(ana.id);

      const asked = yield* startTool(at, "computer_run", { command: "npm test" });
      const call = yield* link.nextCall;
      const stepId = WorkStepId.make(asked.callId);
      const now = yield* DateTime.now;
      const engineStep = (status: WorkStep["status"]) =>
        control.step({
          sessionId: at.session,
          turnId: at.turnId,
          step: {
            id: stepId,
            kind: "tool",
            tool: "computer",
            label: "Used a computer",
            status,
            startedAt: now,
            finishedAt: status === "running" ? null : now,
            computer: { action: "run" },
          },
        });
      yield* engineStep("running");
      yield* link.say({ type: "output", id: call.id, text: "> vitest\n  ✓ links  \n" });
      const running = yield* keptStep(stepId, (kept) => kept.progress !== undefined);
      assert.strictEqual(running.progress, "✓ links");
      assert.deepStrictEqual(running.computer, {
        action: "run",
        computer: "Studio PC",
        about: "npm test",
      });

      yield* link.say({
        type: "answer",
        id: call.id,
        outcome: { _tag: "done", value: ran("1 failed\n", 1) },
      });
      yield* Fiber.join(asked.answer);
      yield* engineStep("completed");
      const done = yield* keptStep(stepId, (kept) => kept.status === "completed");
      assert.isUndefined(done.progress);
      assert.deepStrictEqual(done.computer, {
        action: "run",
        computer: "Studio PC",
        about: "npm test",
        exitCode: 1,
        output: "1 failed\n",
      });
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);
