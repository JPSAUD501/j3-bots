// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId } from "@j3-bots/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { makeSessions } from "../connection/sessions.ts";
import { Cell } from "../Store.ts";
import { type Change, makePending } from "./pending.ts";

class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}
class SignedOut extends Schema.TaggedError<SignedOut>()("SignedOut", {}) {}

/** The switches the server of these tests keeps, by name. */
type Switches = { readonly [name: string]: string };

/** One change as the server received it, waiting for its answer. */
interface Received {
  readonly name: string;
  readonly value: string;
  readonly commandId: CommandId;
  readonly answer: Deferred.Deferred<string, Refused>;
}

interface Client {
  readonly set: (
    name: string,
    value: string,
    commandId: CommandId,
  ) => Effect.Effect<string, Refused>;
}

const set = (name: string, value: string): Change<Switches, Client, string, Refused> => ({
  about: [name],
  sets: name,
  apply: (switches) => (switches[name] === value ? switches : { ...switches, [name]: value }),
  send: (client, commandId) => client.set(name, value, commandId),
});

/** Pending changes over a connection that opens and closes when told, to a server that answers when told. */
const setup = Effect.gen(function* () {
  const received = yield* Queue.unbounded<Received>();
  const client: Client = {
    set: (name, value, commandId) =>
      Effect.gen(function* () {
        const answer = yield* Deferred.make<string, Refused>();
        yield* Queue.offer(received, { name, value, commandId, answer });
        return yield* Deferred.await(answer);
      }),
  };
  const pairing = new Cell<string | null>("phone");
  const sessions = yield* makeSessions<Client, string, SignedOut>({
    current: () => pairing.get(),
    ended: () => new SignedOut(),
  });
  let closed = yield* Deferred.make<void>();
  const online = Effect.gen(function* () {
    closed = yield* Deferred.make<void>();
    yield* sessions.open(client, "phone", closed);
  });
  const offline = Effect.suspend(() =>
    Effect.andThen(sessions.close, Deferred.succeed(closed, undefined)),
  );
  let commands = 0;
  const pending = yield* makePending<Switches, Client, SignedOut>({
    initial: { a: "old", b: "old" },
    connection: { pairing, call: sessions.call },
    commandId: Effect.sync(() => CommandId.make(`command-${++commands}`)),
  });
  /** Makes a change as a screen does, which goes on without waiting for it. */
  const change = (name: string, value: string) =>
    Effect.forkChild(Effect.exit(pending.run(set(name, value))), { startImmediately: true });
  return { pending, change, received, pairing, sessions, online, offline };
});

describe("makePending", () => {
  it.effect("draws a change before the server answers, and confirms it once it does", () =>
    Effect.gen(function* () {
      const { pending, change, received, online } = yield* setup;
      yield* online;
      const changing = yield* change("a", "new");
      assert.deepStrictEqual(pending.drawn.get(), { a: "new", b: "old" });
      assert.deepStrictEqual(pending.confirmed.get(), { a: "old", b: "old" });

      const seen: Array<Switches> = [];
      pending.drawn.subscribe(() => seen.push(pending.drawn.get()));
      yield* Deferred.succeed((yield* Queue.take(received)).answer, "new");
      assert.strictEqual((yield* Fiber.join(changing))._tag, "Success");
      assert.deepStrictEqual(pending.confirmed.get(), { a: "new", b: "old" });
      assert.isTrue(seen.every((switches) => switches["a"] === "new"));
    }),
  );

  it.effect("takes back only the change the server refuses, over what the server says since", () =>
    Effect.gen(function* () {
      const { pending, change, received, online } = yield* setup;
      yield* online;
      const refused = yield* change("a", "new");
      yield* change("b", "new");
      const first = yield* Queue.take(received);
      assert.strictEqual(first.name, "a");
      // Changes about other things do not wait for each other.
      assert.strictEqual((yield* Queue.take(received)).name, "b");

      pending.confirm((switches) => ({ ...switches, a: "elsewhere", c: "added" }));
      assert.deepStrictEqual(pending.drawn.get(), { a: "new", b: "new", c: "added" });

      yield* Deferred.fail(first.answer, new Refused());
      assert.strictEqual((yield* Fiber.join(refused))._tag, "Failure");
      assert.deepStrictEqual(pending.drawn.get(), { a: "elsewhere", b: "new", c: "added" });
    }),
  );

  it.effect("sends only the last of the changes made offline to the same thing", () =>
    Effect.gen(function* () {
      const { pending, change, received, online } = yield* setup;
      const replaced = yield* Effect.forkChild(Effect.flip(pending.run(set("a", "first"))), {
        startImmediately: true,
      });
      yield* change("a", "last");
      assert.strictEqual(pending.drawn.get()["a"], "last");
      yield* online;
      assert.strictEqual((yield* Queue.take(received)).value, "last");
      assert.strictEqual((yield* Fiber.join(replaced))._tag, "Superseded");
      assert.strictEqual(yield* Queue.size(received), 0);
    }),
  );

  it.effect("sends a change after the earlier one about the same thing has its answer", () =>
    Effect.gen(function* () {
      const { pending, change, received, online } = yield* setup;
      yield* online;
      yield* change("a", "first");
      const first = yield* Queue.take(received);
      const second = yield* change("a", "second");
      assert.strictEqual(pending.drawn.get()["a"], "second");
      assert.strictEqual(yield* Queue.size(received), 0);

      yield* Deferred.fail(first.answer, new Refused());
      const next = yield* Queue.take(received);
      assert.strictEqual(next.value, "second");
      yield* Deferred.succeed(next.answer, "second");
      yield* Fiber.join(second);
      assert.strictEqual(pending.confirmed.get()["a"], "second");
    }),
  );

  it.effect(
    "sends an unanswered change again under the same id, and lets what the server says since stand",
    () =>
      Effect.gen(function* () {
        const { pending, change, received, online, offline } = yield* setup;
        yield* online;
        const changing = yield* change("a", "new");
        const lost = yield* Queue.take(received);
        yield* offline;
        assert.strictEqual(pending.drawn.get()["a"], "new");
        // The server had taken it, and then another device's change over it.
        pending.confirm((switches) => ({ ...switches, a: "elsewhere" }));
        yield* online;
        const again = yield* Queue.take(received);
        assert.strictEqual(again.commandId, lost.commandId);
        yield* Deferred.succeed(again.answer, "new");
        assert.strictEqual((yield* Fiber.join(changing))._tag, "Success");
        assert.strictEqual(pending.drawn.get()["a"], "elsewhere");
      }),
  );

  it.effect("puts in what the server answered when the change says how", () =>
    Effect.gen(function* () {
      const { pending, received, online } = yield* setup;
      yield* online;
      const made = yield* Effect.forkChild(
        pending.run({
          ...set("a", "new"),
          settle: (switches, answer) => ({ ...switches, a: answer }),
        }),
        { startImmediately: true },
      );
      yield* Deferred.succeed((yield* Queue.take(received)).answer, "as the server has it");
      yield* Fiber.join(made);
      assert.strictEqual(pending.drawn.get()["a"], "as the server has it");
    }),
  );

  it.effect("goes on when the screen that made the change stops waiting", () =>
    Effect.gen(function* () {
      const { pending, change, received, online } = yield* setup;
      const changing = yield* change("a", "new");
      yield* Fiber.interrupt(changing);
      assert.strictEqual(pending.drawn.get()["a"], "new");
      yield* online;
      assert.strictEqual((yield* Queue.take(received)).value, "new");
    }),
  );

  it.effect("drops the changes of a pairing that ended", () =>
    Effect.gen(function* () {
      const { pending, pairing, sessions } = yield* setup;
      const waiting = yield* Effect.forkChild(Effect.flip(pending.run(set("a", "new"))), {
        startImmediately: true,
      });
      pairing.set(null);
      assert.strictEqual(pending.drawn.get()["a"], "old");
      yield* sessions.end;
      assert.strictEqual((yield* Fiber.join(waiting))._tag, "SignedOut");
    }),
  );
});
