// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId } from "@j3-bots/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { makeSessions } from "../connection/sessions.ts";
import { Cell, waitFor } from "../Store.ts";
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

/** What the server says from one time it is read to the next. */
type Reading = Queue.Queue<Switches, Refused | Cause.Done>;

/** Pending changes over a connection that opens and closes when told, to a server that answers and speaks when told. */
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
  const readings = yield* Queue.unbounded<Reading>();
  const connect = Effect.gen(function* () {
    closed = yield* Deferred.make<void>();
    // Each socket has a client of its own.
    yield* sessions.open({ ...client }, "phone", closed);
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
  const frames = Stream.unwrap(
    Effect.gen(function* () {
      const reading: Reading = yield* Queue.unbounded<Switches, Refused | Cause.Done>();
      yield* Queue.offer(readings, reading);
      return Stream.fromQueue(reading);
    }),
  );
  yield* sessions
    .eachSession((open) => pending.follow(open, frames, (switches) => switches))
    .pipe(Effect.forkScoped);
  /** The server says all its switches, and this device has heard them. */
  const say = (reading: Reading, switches: Switches) =>
    Queue.offer(reading, switches).pipe(
      Effect.andThen(waitFor(pending.confirmed, (now) => now === switches)),
      // Resumed from within the step that takes them, which then draws them.
      Effect.andThen(Effect.yieldNow),
    );
  /** The next time the server is read. */
  const read = Queue.take(readings);
  /** Opens a socket, on which the server says `switches` first. */
  const online = Effect.fnUntraced(function* (switches: Switches = { a: "old", b: "old" }) {
    yield* connect;
    const reading = yield* read;
    yield* say(reading, switches);
    return reading;
  });
  /** Makes a change as a screen does, which goes on without waiting for it. */
  const change = (name: string, value: string) =>
    Effect.forkChild(Effect.exit(pending.run(set(name, value))), { startImmediately: true });
  return { pending, change, received, pairing, sessions, connect, online, offline, read, say };
});

describe("makePending", () => {
  it.effect("draws a change at once, and until the server is read again after its answer", () =>
    Effect.gen(function* () {
      const { pending, change, received, online, read, say } = yield* setup;
      const before = yield* online();
      const changing = yield* change("a", "new");
      assert.deepStrictEqual(pending.drawn.get(), { a: "new", b: "old" });
      assert.isTrue(pending.unsaved.get());

      const seen: Array<Switches> = [];
      pending.drawn.subscribe(() => seen.push(pending.drawn.get()));
      yield* Deferred.succeed((yield* Queue.take(received)).answer, "new");
      // Read by the server just before it took the change, and told with the answer.
      yield* Queue.offer(before, { a: "old", b: "elsewhere" });
      assert.strictEqual((yield* Fiber.join(changing))._tag, "Success");
      assert.isFalse(pending.unsaved.get());
      const after = yield* read;
      yield* say(after, { a: "new", b: "elsewhere" });
      assert.deepStrictEqual(pending.drawn.get(), { a: "new", b: "elsewhere" });
      assert.isTrue(seen.every((switches) => switches["a"] === "new"));

      // It arrived: what another device sets after it shows.
      yield* say(after, { a: "elsewhere", b: "elsewhere" });
      assert.strictEqual(pending.drawn.get()["a"], "elsewhere");
    }),
  );

  it.effect("hears the news while read marks are answered one after another", () =>
    Effect.gen(function* () {
      const { pending, received, online, read, say } = yield* setup;
      yield* online();
      const mark = Effect.fnUntraced(function* (name: string) {
        const marking = yield* Effect.forkChild(
          pending.run({ ...set(name, "read"), passing: true }),
          { startImmediately: true },
        );
        yield* Deferred.succeed((yield* Queue.take(received)).answer, "read");
        yield* Fiber.join(marking);
      });
      yield* mark("a");
      const first = yield* read;
      yield* mark("b");
      // Read by the server between the two answers.
      yield* say(first, { a: "read", b: "old", c: "news" });
      assert.deepStrictEqual(pending.drawn.get(), { a: "read", b: "read", c: "news" });
      const second = yield* read;
      yield* say(second, { a: "read", b: "elsewhere", c: "news" });
      assert.strictEqual(pending.drawn.get()["b"], "elsewhere");
    }),
  );

  it.effect("takes back only the change the server refuses, over what the server says since", () =>
    Effect.gen(function* () {
      const { pending, change, received, online, say } = yield* setup;
      const reading = yield* online();
      const refused = yield* change("a", "new");
      yield* change("b", "new");
      const first = yield* Queue.take(received);
      assert.strictEqual(first.name, "a");
      // Changes about other things do not wait for each other.
      assert.strictEqual((yield* Queue.take(received)).name, "b");

      yield* say(reading, { a: "elsewhere", b: "old", c: "added" });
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
      yield* online();
      assert.strictEqual((yield* Queue.take(received)).value, "last");
      assert.strictEqual((yield* Fiber.join(replaced))._tag, "Superseded");
      assert.strictEqual(yield* Queue.size(received), 0);
    }),
  );

  it.effect("sends a change after the earlier one about the same thing has its answer", () =>
    Effect.gen(function* () {
      const { pending, change, received, online } = yield* setup;
      yield* online();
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
      assert.strictEqual(pending.drawn.get()["a"], "second");
    }),
  );

  it.effect("draws a change at once, and sends it after what another store has on its way", () =>
    Effect.gen(function* () {
      const { pending, change, received, online } = yield* setup;
      yield* online({});
      const elsewhere = yield* Latch.make(false);
      yield* Effect.forkChild(pending.run({ ...set("a", "new"), after: elsewhere.await }), {
        startImmediately: true,
      });
      yield* change("b", "new");
      assert.deepStrictEqual(pending.drawn.get(), { a: "new", b: "new" });
      assert.strictEqual((yield* Queue.take(received)).name, "b");
      yield* elsewhere.open;
      assert.strictEqual((yield* Queue.take(received)).name, "a");
    }),
  );

  it.effect("keeps two moves, one made from the other, in the order they give", () =>
    Effect.gen(function* () {
      const { pending, received, online, read, say } = yield* setup;
      yield* online({ order: "ABC" });
      const move = (value: string, to: (order: string) => string) =>
        Effect.forkChild(
          pending.run({
            about: ["order"],
            apply: (switches: Switches) => ({ order: to(switches["order"] ?? "") }),
            send: (client: Client, commandId) => client.set("order", value, commandId),
          }),
          { startImmediately: true },
        );
      const bFirst = yield* move("BAC", (order) => order.replace("B", "").replace("A", "BA"));
      const aLast = yield* move("BCA", (order) => `${order.replace("A", "")}A`);
      const seen = [pending.drawn.get()["order"]];
      pending.drawn.subscribe(() => seen.push(pending.drawn.get()["order"]));

      yield* Deferred.succeed((yield* Queue.take(received)).answer, "BAC");
      yield* Fiber.join(bFirst);
      const second = yield* Queue.take(received);
      // The server took the second move too, and says so before it answers.
      yield* say(yield* read, { order: "BCA" });
      yield* Deferred.succeed(second.answer, "BCA");
      yield* Fiber.join(aLast);
      yield* say(yield* read, { order: "BCA" });
      assert.deepStrictEqual([...new Set(seen)], ["BCA"]);
    }),
  );

  it.effect("never sent when its socket closed first, still gives way to a later change", () =>
    Effect.gen(function* () {
      const { pending, change, received, connect, online, offline, read } = yield* setup;
      // This socket closes before the server said anything on it.
      yield* connect;
      yield* read;
      const replaced = yield* change("a", "first");
      yield* offline;
      const changing = yield* change("a", "last");
      yield* online();
      const sent = yield* Queue.take(received);
      assert.strictEqual(sent.value, "last");
      assert.strictEqual((yield* Fiber.join(replaced))._tag, "Failure");
      yield* Deferred.succeed(sent.answer, "last");
      yield* Fiber.join(changing);
      assert.strictEqual(pending.drawn.get()["a"], "last");
      assert.strictEqual(yield* Queue.size(received), 0);
    }),
  );

  it.effect("is sent on a socket where the server was never heard, once it cannot be", () =>
    Effect.gen(function* () {
      const { pending, change, received, connect, read } = yield* setup;
      const changing = yield* change("a", "new");
      yield* connect;
      const reading = yield* read;
      yield* Effect.yieldNow;
      assert.strictEqual(yield* Queue.size(received), 0);
      yield* Queue.failCause(reading, Cause.die("the server failed to read them"));
      yield* Deferred.succeed((yield* Queue.take(received)).answer, "new");
      assert.strictEqual((yield* Fiber.join(changing))._tag, "Success");
      assert.isFalse(pending.unsaved.get());
    }),
  );

  it.effect("is sent again on the next socket when what it follows is gone from the server", () =>
    Effect.gen(function* () {
      const { pending, change, received, connect, offline, read } = yield* setup;
      const changing = yield* change("a", "new");
      yield* connect;
      // Its own error ends the subscription for good: no later socket has one.
      yield* Queue.fail(yield* read, new Refused());
      const lost = yield* Queue.take(received);
      yield* offline;
      yield* connect;
      const again = yield* Queue.take(received);
      assert.strictEqual(again.commandId, lost.commandId);
      yield* Deferred.fail(again.answer, new Refused());
      assert.strictEqual((yield* Fiber.join(changing))._tag, "Failure");
      assert.isFalse(pending.unsaved.get());
    }),
  );

  it.effect(
    "sends an unanswered change again under the same id, and lets another device's since stand",
    () =>
      Effect.gen(function* () {
        const { pending, change, received, online, offline, read, say } = yield* setup;
        yield* online();
        const changing = yield* change("a", "new");
        const lost = yield* Queue.take(received);
        yield* offline;
        assert.strictEqual(pending.drawn.get()["a"], "new");
        // The server had taken it, and then another device's change over it.
        yield* online({ a: "elsewhere", b: "old" });
        const again = yield* Queue.take(received);
        assert.strictEqual(pending.drawn.get()["a"], "new");
        assert.strictEqual(again.commandId, lost.commandId);
        yield* Deferred.succeed(again.answer, "new");
        assert.strictEqual((yield* Fiber.join(changing))._tag, "Success");
        yield* say(yield* read, { a: "elsewhere", b: "old" });
        assert.strictEqual(pending.drawn.get()["a"], "elsewhere");
      }),
  );

  it.effect("puts in what the server answered when the change says how", () =>
    Effect.gen(function* () {
      const { pending, received, online } = yield* setup;
      yield* online();
      const made = yield* Effect.forkChild(
        pending.run({
          ...set("a", "new"),
          answered: (answer) => (switches) => ({ ...switches, a: answer }),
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
      yield* online();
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
