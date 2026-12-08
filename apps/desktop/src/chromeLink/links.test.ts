// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import type { AppMessage, ExtensionMessage } from "@j3-bots/chrome-link/protocol";
import { DeviceId, ServerOrigin } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { ServerLink } from "../browser/link.ts";
import { AskFailed, type KeptLinks, type Links, makeLinks, NOTHING_KEPT } from "./links.ts";

// The app's side of J3 Link's connections, before anything is relayed:
// which server a browser is linked to, the person's answers, and an Unlink
// the app did not hear. The person's answers and the relays to a server are
// played by the test.

const origin = Schema.decodeSync(ServerOrigin);
const SERVER_A = origin("https://bots-a.example.test");
const SERVER_B = origin("https://bots-b.example.test");

const signedIn = (server: ServerOrigin): ServerLink => ({
  server,
  device: DeviceId.make("device-1"),
  token: Redacted.make("fake-device-token"),
});

const HELLO = {
  _tag: "hello",
  protocol: 1,
  link: "link-0000000000000001",
  browser: { kind: "chrome", version: "142.0.0.0" },
  extension: "1.0.0",
  cookieStore: "store-000000000000001",
  browserRun: "run-0000000000000001",
  scope: ["x.test"],
} satisfies ExtensionMessage;

const LINKED_TO_A: KeptLinks = {
  ...NOTHING_KEPT,
  links: [{ id: HELLO.link, browser: "chrome", sites: ["x.test"], server: SERVER_A }],
};

/** Lets the links' fibers run. */
const settle = Effect.repeat(Effect.yieldNow, { times: 50 });

/** The app's links over what is kept in memory, signed in to `server`, the person answering `answers` in turn. */
const appLinks = Effect.fn(function* (options: {
  readonly kept: KeptLinks;
  readonly server: ServerOrigin;
  readonly answers: Array<Effect.Effect<boolean, AskFailed>>;
}) {
  let kept = options.kept;
  const serverLink = yield* SubscriptionRef.make<ServerLink | null>(signedIn(options.server));
  const asked: Array<ServerOrigin> = [];
  const relayed: Array<ServerOrigin> = [];
  const links = yield* makeLinks({
    kept: {
      get: () => kept,
      set: (next) => {
        kept = next;
      },
    },
    serverLink,
    ask: (_link, server) =>
      Effect.suspend(() => {
        asked.push(server);
        return options.answers.shift() ?? Effect.succeed(false);
      }),
    relay: (_link, server) =>
      Effect.andThen(
        Effect.sync(() => relayed.push(server.server)),
        Effect.never,
      ),
    changed: () => undefined,
    history: () => undefined,
    historyForgotten: () => undefined,
  });
  return { links, serverLink, asked, relayed, kept: () => kept };
});

/** A connection the test plays the extension on, which says `first`. */
const connect = Effect.fn(function* (links: Links, first: ExtensionMessage) {
  const posted: Array<AppMessage> = [];
  let closed = false;
  const accepted = links.accept({
    post: (message) => void posted.push(message),
    close: () => {
      closed = true;
    },
  });
  accepted.message(first);
  yield* settle;
  return { posted, closed: () => closed };
});

/** Of two profiles of Chrome on this computer, each linked to the same server. */
const WORK = {
  ...HELLO,
  protocol: 2,
  link: "link-0000000000000002",
  cookieStore: "store-000000000000002",
  name: "Work",
} satisfies ExtensionMessage;
const TWO_LINKED: KeptLinks = {
  ...NOTHING_KEPT,
  links: [...LINKED_TO_A.links, { id: WORK.link, browser: "chrome", sites: [], server: SERVER_A }],
};

const statuses = (posted: ReadonlyArray<AppMessage>) =>
  posted.flatMap((message) => (message._tag === "status" ? [message.status] : []));

describe("J3 Link's connections, as the app takes them", () => {
  it.effect("relays a browser only to the server it was linked to, and asks before another", () =>
    Effect.gen(function* () {
      const app = yield* appLinks({
        kept: LINKED_TO_A,
        server: SERVER_A,
        answers: [Effect.succeed(false), Effect.succeed(true)],
      });
      const first = yield* connect(app.links, HELLO);
      assert.deepStrictEqual(app.relayed, [SERVER_A]);
      assert.deepStrictEqual(app.asked, []);

      // Signed in to another server: nothing goes there until the person says so.
      yield* SubscriptionRef.set(app.serverLink, signedIn(SERVER_B));
      yield* settle;
      assert.deepStrictEqual(app.asked, [SERVER_B]);
      assert.deepStrictEqual(app.relayed, [SERVER_A]);
      assert.deepStrictEqual(statuses(first.posted), ["linked", "asking", "declined"]);
      assert.isTrue(first.closed());

      yield* connect(app.links, HELLO);
      assert.deepStrictEqual(app.relayed, [SERVER_A, SERVER_B]);
      assert.deepStrictEqual(
        app.kept().links.map((link) => link.server),
        [SERVER_B],
      );
    }).pipe(Effect.scoped),
  );

  it.effect("asks again on the next connection when the question could not be put", () =>
    Effect.gen(function* () {
      const app = yield* appLinks({
        kept: NOTHING_KEPT,
        server: SERVER_A,
        answers: [
          Effect.fail(new AskFailed({ cause: "The window closed." })),
          Effect.succeed(true),
        ],
      });
      const first = yield* connect(app.links, HELLO);
      assert.isTrue(first.closed());
      assert.notInclude(statuses(first.posted), "declined");

      yield* connect(app.links, HELLO);
      assert.deepStrictEqual(app.asked, [SERVER_A, SERVER_A]);
      assert.deepStrictEqual(app.relayed, [SERVER_A]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "forgets a link unlinked while the app did not hear it, its sites left to the person",
    () =>
      Effect.gen(function* () {
        const app = yield* appLinks({ kept: LINKED_TO_A, server: SERVER_A, answers: [] });
        const told = yield* connect(app.links, {
          _tag: "unheard",
          protocol: 1,
          link: HELLO.link,
          scope: ["x.test"],
        });
        assert.deepStrictEqual(told.posted, [{ _tag: "unlink" }]);
        assert.isTrue(told.closed());
        assert.deepStrictEqual(app.kept(), {
          links: [],
          revoked: [],
          unlinked: [{ id: HELLO.link, browser: "chrome", sites: ["x.test"] }],
        });
        assert.deepStrictEqual(app.relayed, []);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the bookmarks of one profile on at a time: the one turned on last", () =>
    Effect.gen(function* () {
      const app = yield* appLinks({ kept: TWO_LINKED, server: SERVER_A, answers: [] });
      const work = yield* connect(app.links, { ...WORK, sync: { bookmarks: 200, history: false } });
      const personal = yield* connect(app.links, {
        ...HELLO,
        protocol: 2,
        sync: { bookmarks: 100, history: true },
      });
      const turnedOff = (posted: ReadonlyArray<AppMessage>) =>
        posted.filter((message) => message._tag === "setSync");
      assert.deepStrictEqual(turnedOff(personal.posted), [{ _tag: "setSync", bookmarks: false }]);
      assert.deepStrictEqual(turnedOff(work.posted), []);
      assert.deepStrictEqual(
        app.kept().links.map((link) => [link.name, link.sync?.bookmarks]),
        [
          ["", 100],
          ["Work", 200],
        ],
      );
    }).pipe(Effect.scoped),
  );
});
