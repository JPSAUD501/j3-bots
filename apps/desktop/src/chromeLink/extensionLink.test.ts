// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import {
  type AppMessage,
  type HistoryPage,
  MAX_MESSAGE_TO_EXTENSION,
} from "@j3-bots/chrome-link/protocol";
import { BookmarkId, type BrowserCookie, DeviceId, type LinkedBookmarks } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { type ExtensionHello, makeExtensionLink } from "./extensionLink.ts";
import { frame } from "./framing.ts";

// The app's side of a connection from J3 Link: the server's calls relayed to
// the extension and answered by the number each names, its writes in parts
// the browser takes, and the extension's changes relayed to the server: its
// cookies, and its bookmarks and history while the person has them on.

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

const linked = Effect.fn(function* (hello: ExtensionHello = HELLO) {
  const fake = fakeConnection();
  const unlinked: Array<ReadonlyArray<string>> = [];
  const history: Array<ReadonlyArray<HistoryPage>> = [];
  const link = yield* makeExtensionLink({
    connection: fake.connection,
    hello,
    scopeChanged: () => undefined,
    unlinked: (scope) => void unlinked.push(scope),
    syncChanged: () => undefined,
    named: () => undefined,
    history: (pages) => void history.push(pages),
    historyForgotten: () => undefined,
  });
  return { fake, link, host: link.host(DeviceId.make("device-1")), unlinked, history };
});

/** An extension of protocol 2 with its bookmarks on. */
const SYNCING: ExtensionHello = {
  ...HELLO,
  protocol: 2,
  sync: { bookmarks: 1_000, history: false },
  name: "Work",
};

const BOOKMARKS: LinkedBookmarks = {
  roots: { bar: ["1"], other: ["2"] },
  nodes: [
    { _tag: "link", id: "10", parent: "1", index: 0, title: "Docs", url: "https://docs.example/" },
  ],
};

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

describe("a linked browser's bookmarks and history, as the app relays them", () => {
  it.effect("names the link to the server only for an extension that keeps bookmarks", () =>
    Effect.gen(function* () {
      const older = yield* linked();
      assert.isUndefined((yield* older.host.hello).link);
      const newer = yield* linked(SYNCING);
      assert.strictEqual((yield* newer.host.hello).link, SYNCING.link);
    }),
  );

  it.effect("relays the bookmarks while they are on, and that they are off once turned off", () =>
    Effect.gen(function* () {
      const { link, host } = yield* linked(SYNCING);
      const events = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(host.bookmarkEvents, 2)),
      );
      yield* Effect.yieldNow;
      link.received({ _tag: "bookmarks", bookmarks: BOOKMARKS });
      link.received({ _tag: "syncChanged", sync: { bookmarks: null, history: false } });
      // Told before the extension heard they are off: kept out.
      link.received({ _tag: "bookmarks", bookmarks: BOOKMARKS });
      assert.deepStrictEqual(yield* Fiber.join(events), [
        { _tag: "bookmarks", bookmarks: BOOKMARKS },
        { _tag: "off" },
      ]);
      // A server that subscribes later hears they are off.
      assert.deepStrictEqual(yield* Stream.runCollect(Stream.take(host.bookmarkEvents, 1)), [
        { _tag: "off" },
      ]);
    }),
  );

  it.effect("answers the server's write with what the browser made", () =>
    Effect.gen(function* () {
      const { fake, link, host } = yield* linked(SYNCING);
      const ref = BookmarkId.make("bookmark-made-in-j3");
      const writing = yield* Effect.forkChild(
        host.writeBookmarks([
          {
            _tag: "create",
            ref,
            parent: { _tag: "root", root: "bar" },
            after: null,
            title: "From J3",
            url: "https://j3.example/",
          },
        ]),
      );
      yield* Effect.yieldNow;
      const [call] = fake.posted.flatMap((message) =>
        message._tag === "writeBookmarks" ? [message.call] : [],
      );
      if (call === undefined) return assert.fail("No write was sent.");
      link.received({
        _tag: "bookmarksWritten",
        call,
        made: [{ ref, id: "11" }],
        bookmarks: BOOKMARKS,
      });
      assert.deepStrictEqual(yield* Fiber.join(writing), {
        made: [{ ref, id: "11" }],
        bookmarks: BOOKMARKS,
      });
    }),
  );

  it.effect("brings the history only while it is on", () =>
    Effect.gen(function* () {
      const { link, history } = yield* linked(SYNCING);
      const pages: ReadonlyArray<HistoryPage> = [
        { url: "https://a.example/", title: "A", visits: [{ at: 1 }] },
      ];
      link.received({ _tag: "history", pages, whole: true });
      link.received({ _tag: "syncChanged", sync: { bookmarks: 1_000, history: true } });
      link.received({ _tag: "history", pages, whole: true });
      assert.deepStrictEqual(history, [pages]);
    }),
  );
});
