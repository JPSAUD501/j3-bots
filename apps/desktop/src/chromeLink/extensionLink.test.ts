// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { type AppMessage, MAX_MESSAGE_TO_EXTENSION } from "@j3-bots/chrome-link/protocol";
import { type BrowserCookie, DeviceId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { type ExtensionHello, makeExtensionLink } from "./extensionLink.ts";
import { frame } from "./framing.ts";

// The app's side of a connection from J3 Link: the server's calls relayed to
// the extension and answered by the number each names, its writes in parts
// the browser takes, and the extension's changes relayed to the server.

const HELLO: ExtensionHello = {
  _tag: "hello",
  protocol: 1,
  link: "link-0000000000000001",
  browser: { kind: "chrome", version: "142.0.0.0" },
  extension: "1.0.0",
  cookieStore: "store-000000000000001",
  browserRun: "run-0000000000000001",
  scope: ["x.test"],
};

const cookie = (name: string, value: string): BrowserCookie => ({
  name,
  value,
  domain: "x.test",
  hostOnly: false,
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "lax",
  expires: 4_000_000_000,
});

/** A connection whose extension the test plays: what the app posted, and whether it closed. */
const fakeConnection = () => {
  const posted: Array<AppMessage> = [];
  let closed = false;
  return {
    posted,
    closed: () => closed,
    connection: {
      post: (message: AppMessage) => void posted.push(message),
      close: () => {
        closed = true;
      },
    },
  };
};

const linked = Effect.fn(function* () {
  const fake = fakeConnection();
  const unlinked: Array<ReadonlyArray<string>> = [];
  const link = yield* makeExtensionLink({
    connection: fake.connection,
    hello: HELLO,
    scopeChanged: () => undefined,
    unlinked: (scope) => void unlinked.push(scope),
  });
  return { fake, link, host: link.host(DeviceId.make("device-1")), unlinked };
});

describe("a linked browser, as the app relays it", () => {
  it.effect("answers each of the server's reads with the cookies its own call got", () =>
    Effect.gen(function* () {
      const { fake, link, host } = yield* linked();
      const first = yield* Effect.forkChild(host.readCookies);
      const second = yield* Effect.forkChild(host.readCookies);
      yield* Effect.yieldNow;
      const calls = fake.posted.flatMap((message) =>
        message._tag === "readCookies" ? [message.call] : [],
      );
      assert.strictEqual(calls.length, 2);
      const [one, two] = calls;
      const answer = (call: number | undefined, cookies: ReadonlyArray<BrowserCookie>) =>
        link.received({ _tag: "cookies", call, cookies, scope: ["x.test"], last: true });
      answer(two, [cookie("b", "2")]);
      answer(one, [cookie("a", "1")]);
      assert.deepStrictEqual((yield* Fiber.join(first)).cookies, [cookie("a", "1")]);
      assert.deepStrictEqual((yield* Fiber.join(second)).cookies, [cookie("b", "2")]);
    }),
  );

  it.effect("writes in parts the browser takes, each once the one before is written", () =>
    Effect.gen(function* () {
      const { fake, link, host } = yield* linked();
      const many = Array.from({ length: 600 }, (_, at) => cookie(`c${at}`, "v".repeat(3000)));
      const writing = yield* Effect.forkChild(host.writeCookies({ set: many, removed: [] }));
      const written: Array<BrowserCookie> = [];
      let answered = 0;
      while (written.length < many.length) {
        yield* Effect.yieldNow;
        const parts = fake.posted.flatMap((message) =>
          message._tag === "writeCookies" ? [message] : [],
        );
        // One part at a time: the next goes once this one is written.
        assert.strictEqual(parts.length, answered + 1);
        const part = parts[answered];
        if (part === undefined) return assert.fail("No part was sent.");
        assert.isAtMost(frame(part).length - 4, MAX_MESSAGE_TO_EXTENSION);
        written.push(...part.changes.set);
        link.received({ _tag: "written", call: part.call });
        answered += 1;
      }
      yield* Fiber.join(writing);
      assert.deepStrictEqual(written, many);
    }),
  );

  it.effect("gathers a read the browser answers in parts, with the sites it read them under", () =>
    Effect.gen(function* () {
      const { fake, link, host } = yield* linked();
      const reading = yield* Effect.forkChild(host.readCookies);
      yield* Effect.yieldNow;
      const [asked] = fake.posted.flatMap((message) =>
        message._tag === "readCookies" ? [message.call] : [],
      );
      link.received({
        _tag: "cookies",
        call: asked,
        cookies: [cookie("a", "1")],
        scope: ["x.test"],
        last: false,
      });
      link.received({
        _tag: "cookies",
        call: asked,
        cookies: [cookie("b", "2")],
        scope: ["x.test"],
        last: true,
      });
      assert.deepStrictEqual(yield* Fiber.join(reading), {
        cookies: [cookie("a", "1"), cookie("b", "2")],
        scope: ["x.test"],
      });
    }),
  );

  it.effect("fails a call the browser failed at once, without waiting for it to time out", () =>
    Effect.gen(function* () {
      const { fake, link, host } = yield* linked();
      const writing = yield* Effect.forkChild(
        host.writeCookies({ set: [cookie("sid", "x")], removed: [] }),
      );
      yield* Effect.yieldNow;
      const [asked] = fake.posted.flatMap((message) =>
        message._tag === "writeCookies" ? [message.call] : [],
      );
      link.received({ _tag: "failed", call: asked });
      const exit = yield* Fiber.await(writing);
      assert.isTrue(Exit.isFailure(exit));
    }),
  );

  it.effect("tells the server the sites shared first, then every change from then on", () =>
    Effect.gen(function* () {
      const { link, host } = yield* linked();
      const events = yield* Effect.forkChild(Stream.runCollect(Stream.take(host.events, 3)));
      yield* Effect.yieldNow;
      const changes = { set: [cookie("sid", "new")], removed: [] };
      link.received({ _tag: "cookiesChanged", changes });
      link.received({ _tag: "scopeChanged", scope: ["x.test", "y.test"] });
      assert.deepStrictEqual(yield* Fiber.join(events), [
        { type: "scope.changed", scope: ["x.test"] },
        { type: "cookies.changed", changes },
        { type: "scope.changed", scope: ["x.test", "y.test"] },
      ]);
      assert.deepStrictEqual(link.scope(), ["x.test", "y.test"]);
    }),
  );

  it.effect("fails the calls not answered when the browser goes", () =>
    Effect.gen(function* () {
      const { link, host } = yield* linked();
      const reading = yield* Effect.forkChild(host.readCookies);
      yield* Effect.yieldNow;
      link.closed();
      const exit = yield* Fiber.await(reading);
      assert.isTrue(Exit.isFailure(exit));
      const again = yield* Effect.exit(host.readCookies);
      assert.isTrue(Exit.isFailure(again));
    }),
  );

  it.effect("closes a connection that says what the extension never would", () =>
    Effect.gen(function* () {
      const { fake, link } = yield* linked();
      link.received({ _tag: "cookies", call: "one" });
      assert.isTrue(fake.closed());
    }),
  );
});
