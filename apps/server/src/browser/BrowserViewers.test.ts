// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { type FakePageHost, makeFakePageHost } from "@j3-bots/browser/testing";
import {
  type BrowserClientFrame,
  type BrowserController,
  type BrowserHostHello,
  type BrowserServerFrame,
  BrowserTabRef,
  type BrowserTabWhere,
  type DeviceId,
} from "@j3-bots/contracts";
import { BROWSER_NOTES } from "@j3-bots/prompts";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { Devices } from "../devices/Devices.ts";
import { botOpens, by, TestServerBrowser } from "../testing/browser.ts";
import * as TestDomain from "../testing/domain.ts";
import { createNewBot } from "../testing/turns.ts";
import { Browser, DESKTOP_GRACE } from "./Browser.ts";
import {
  BrowserViewers,
  type ClientLink,
  DEFAULT_VIEW_SIZE,
  LinkClosed,
  SILENT_LIMIT,
} from "./BrowserViewers.ts";
import { TabAccess } from "./TabAccess.ts";
import { BOT_LEASE, PERSON_HOLD } from "./TabControl.ts";

type Received = Uint8Array | BrowserServerFrame;

/** Lets the fibers the test started run until they wait. */
const settle = Effect.repeat(Effect.yieldNow, { times: 50 });

/** A client's media socket, without the socket: what it was sent, and what it says. */
const fakeLink = Effect.gen(function* () {
  const received = yield* Queue.unbounded<Received>();
  const incoming = yield* Queue.unbounded<BrowserClientFrame, Cause.Done>();
  const closed = yield* Deferred.make<{ readonly code: number; readonly reason: string }>();
  const link: ClientLink = {
    send: (message) =>
      Deferred.isDone(closed).pipe(
        Effect.flatMap((done) =>
          done ? Effect.fail(new LinkClosed()) : Queue.offer(received, message).pipe(Effect.asVoid),
        ),
      ),
    close: (code, reason) =>
      Deferred.succeed(closed, { code, reason }).pipe(Effect.andThen(Queue.end(incoming))),
    incoming: Stream.fromQueue(incoming),
  };
  /** The next message that `keep` is true of, passing over the others. */
  const nextWhere = <A extends Received>(keep: (message: Received) => message is A) =>
    Effect.gen(function* () {
      while (true) {
        const message = yield* Queue.take(received);
        if (keep(message)) return message;
      }
    });
  return {
    link,
    next: Queue.take(received),
    nextWhere,
    /** Every message sent so far and not taken yet. */
    pending: settle.pipe(Effect.andThen(Queue.clear(received))),
    say: (frame: BrowserClientFrame) => Queue.offer(incoming, frame).pipe(Effect.asVoid),
    closed: Deferred.await(closed),
  };
});

const isPicture = (message: Received): message is Uint8Array => message instanceof Uint8Array;
const isControl = (
  message: Received,
): message is Extract<BrowserServerFrame, { readonly type: "control" }> =>
  !(message instanceof Uint8Array) && message.type === "control";
const isGone = (
  message: Received,
): message is Extract<BrowserServerFrame, { readonly type: "gone" }> =>
  !(message instanceof Uint8Array) && message.type === "gone";
const isPing = (
  message: Received,
): message is Extract<BrowserServerFrame, { readonly type: "ping" }> =>
  !(message instanceof Uint8Array) && message.type === "ping";
const isRefused = (
  message: Received,
): message is Extract<BrowserServerFrame, { readonly type: "refused" }> =>
  !(message instanceof Uint8Array) && message.type === "refused";
const isProbe = (
  message: Received,
): message is Extract<BrowserServerFrame, { readonly type: "probe" }> =>
  !(message instanceof Uint8Array) && message.type === "probe";

const isWhere = (
  message: Received,
): message is Extract<BrowserServerFrame, { readonly type: "where" }> =>
  !(message instanceof Uint8Array) && message.type === "where";

/** Waits until `check` holds, letting other fibers run meanwhile. */
const eventually = (check: Effect.Effect<boolean>) =>
  Effect.gen(function* () {
    for (let round = 0; round < 1000; round++) {
      if (yield* check) return;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die("The condition never held");
  });

let pairings = 0;
const pairDevice = (name: string) =>
  Effect.gen(function* () {
    const devices = yield* Devices;
    const { code } = yield* devices.startPairing;
    return (yield* devices.pair({ code, name: `${name} ${++pairings}` })).deviceId;
  });

let tabs = 0;

/**
 * A laptop whose app's browser is attached, a phone, and a tab the person
 * opened on the laptop, which no bot is on.
 */
const sceneWith = (capabilities?: BrowserHostHello["capabilities"]) =>
  Effect.gen(function* () {
    const laptop = yield* pairDevice("Laptop");
    const phone = yield* pairDevice("Phone");
    const browser = yield* Browser;
    const host = yield* makeFakePageHost({
      host: { kind: "desktop", device: laptop },
      ...(capabilities === undefined ? {} : { capabilities }),
    });
    yield* browser.attachHost(host, yield* host.hello.pipe(Effect.orDie));
    const ref = BrowserTabRef.make(`tab-${++tabs}`);
    yield* browser.openForPerson({ device: laptop, ref, url: "https://example.com/" });
    return { browser, host, laptop, phone, ref };
  });
const scene = sceneWith();

/** Connects `link` as `deviceId` to the tab, only for one picture if `still`: the socket's fiber. */
const connect = (deviceId: DeviceId, ref: BrowserTabRef, link: ClientLink, still = false) =>
  Effect.gen(function* () {
    const viewers = yield* BrowserViewers;
    return yield* viewers
      .connect({ deviceId, ref, size: DEFAULT_VIEW_SIZE, still, link })
      .pipe(Effect.forkScoped);
  });

const callsOf = (host: FakePageHost, call: string) =>
  Effect.map(host.calls, (calls) => calls.filter((each) => each.call === call).length);

/** The frames of the host's screencast acknowledged so far. */
const ackedFrames = (host: FakePageHost) =>
  Effect.map(host.acked, (acked) => acked.map((each) => each.frame));

/** Waits for a control frame saying `controller`. */
const controlSays = (client: Effect.Success<typeof fakeLink>, controller: BrowserController) =>
  Effect.gen(function* () {
    while (true) {
      const frame = yield* client.nextWhere(isControl);
      if (frame.controller === controller) return frame;
    }
  });

/** Where the tab runs, once the client hears of a place that `keep` is true of. */
const whereSays = (
  client: Effect.Success<typeof fakeLink>,
  keep: (where: BrowserTabWhere) => boolean,
) =>
  Effect.gen(function* () {
    while (true) {
      const { where } = yield* client.nextWhere(isWhere);
      if (keep(where)) return where;
    }
  });

const textInput = { type: "text", text: "hello" } as const;
const pointerMove = {
  type: "pointer",
  action: "move",
  x: 10,
  y: 10,
  button: "none",
  buttons: 0,
  clickCount: 0,
  modifiers: 0,
} as const;

it.effect(
  "shares one screencast between two devices, paced by the fastest, and gives a slow socket only the newest picture",
  () =>
    Effect.gen(function* () {
      const { host, laptop, phone, ref } = yield* scene;
      const fast = yield* fakeLink;
      const slow = yield* fakeLink;
      yield* connect(laptop, ref, fast.link);
      yield* connect(phone, ref, slow.link);
      yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n === 1));

      yield* host.paint(ref);
      yield* fast.nextWhere(isPicture);
      yield* slow.nextWhere(isPicture);
      yield* fast.say({ type: "ack" });
      yield* eventually(Effect.map(ackedFrames(host), (frames) => frames.length === 1));

      // Two more while the slow socket still draws the first.
      yield* host.paint(ref);
      yield* fast.nextWhere(isPicture);
      yield* host.paint(ref);
      yield* fast.say({ type: "ack" });
      yield* fast.nextWhere(isPicture);
      assert.deepStrictEqual(yield* ackedFrames(host), [1, 2]);

      // The slow socket drew its first: it gets the newest, and none in between.
      yield* slow.say({ type: "ack" });
      yield* slow.nextWhere(isPicture);
      assert.isFalse((yield* slow.pending).some(isPicture));
      assert.deepStrictEqual(yield* ackedFrames(host), [1, 2]);

      // Whichever socket draws the newest first lets the host send the next.
      yield* slow.say({ type: "ack" });
      yield* eventually(Effect.map(ackedFrames(host), (frames) => frames.length === 3));
      assert.deepStrictEqual(yield* ackedFrames(host), [1, 2, 3]);
      assert.strictEqual(yield* callsOf(host, "tab.screencast"), 1);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("gives a socket that joins the page's size, who acts on it, and its latest picture", () =>
  Effect.gen(function* () {
    const { host, laptop, phone, ref } = yield* scene;
    const first = yield* fakeLink;
    yield* connect(laptop, ref, first.link);
    yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n === 1));
    yield* host.paint(ref);
    yield* first.nextWhere(isPicture);

    const joining = yield* fakeLink;
    yield* connect(phone, ref, joining.link);
    assert.deepStrictEqual(yield* joining.next, { type: "viewport", width: 1280, height: 800 });
    assert.deepStrictEqual(yield* joining.next, {
      type: "where",
      where: { kind: "desktop", device: laptop },
    });
    const control = yield* joining.next;
    assert.isTrue(isControl(control) && control.controller === "nobody");
    assert.isTrue(isPicture(yield* joining.next));
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("wakes a tab that sleeps for who looks at it, not for a still, which ends at once", () =>
  Effect.gen(function* () {
    const { host, laptop, phone, ref } = yield* scene;
    yield* host.sleeps(ref);
    const none = yield* fakeLink;
    yield* connect(phone, ref, none.link, true);
    assert.deepStrictEqual(yield* none.closed, { code: 1000, reason: "no-picture" });
    assert.strictEqual(yield* callsOf(host, "tab.screencast"), 0);

    const viewer = yield* fakeLink;
    const viewing = yield* connect(laptop, ref, viewer.link);
    yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n === 1));
    yield* Fiber.interrupt(viewing);

    // Someone looks at a tab that is awake while a still of it is on its way: it is watched from
    // then on, and the still has its picture too.
    const still = yield* fakeLink;
    yield* connect(phone, ref, still.link, true);
    yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n === 2));
    const joining = yield* fakeLink;
    yield* connect(laptop, ref, joining.link);
    yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n === 3));
    yield* host.paint(ref);
    yield* still.nextWhere(isPicture);
    yield* joining.nextWhere(isPicture);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("closes a device's socket on a tab once its next one there opens", () =>
  Effect.gen(function* () {
    const { host, laptop, ref } = yield* scene;
    const older = yield* fakeLink;
    const olderSocket = yield* connect(laptop, ref, older.link);
    yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n === 1));

    const newer = yield* fakeLink;
    yield* connect(laptop, ref, newer.link);
    assert.deepStrictEqual(yield* older.closed, { code: 4409, reason: "replaced" });
    yield* Fiber.join(olderSocket);

    yield* host.paint(ref);
    yield* newer.nextWhere(isPicture);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "tells each socket who acts on the tab: the person on it, on another device, a bot, or nobody",
  () =>
    Effect.gen(function* () {
      const { laptop, phone, ref } = yield* scene;
      const onLaptop = yield* fakeLink;
      const onPhone = yield* fakeLink;
      yield* connect(laptop, ref, onLaptop.link);
      yield* connect(phone, ref, onPhone.link);
      yield* controlSays(onLaptop, "nobody");
      yield* controlSays(onPhone, "nobody");

      yield* onLaptop.say({ type: "take" });
      const taken = yield* controlSays(onLaptop, "you");
      yield* controlSays(onPhone, "another-device");
      // The other device cannot take it meanwhile.
      yield* onPhone.say({ type: "take" });
      yield* onLaptop.say({ type: "release" });
      const released = yield* controlSays(onLaptop, "nobody");
      yield* controlSays(onPhone, "nobody");
      assert.isAbove(released.generation, taken.generation);

      // Let go once idle: the hold lapses after the person's hold time.
      yield* onPhone.say(textInput);
      yield* controlSays(onPhone, "you");
      yield* onPhone.say({ type: "release", idle: true });
      yield* settle;
      yield* TestClock.adjust(PERSON_HOLD);
      yield* controlSays(onPhone, "nobody");

      const bot = yield* createNewBot("Scout");
      const botTab = yield* botOpens(bot.id, "https://example.com/news");
      const onBotTab = yield* fakeLink;
      yield* connect(laptop, botTab, onBotTab.link);
      yield* controlSays(onBotTab, "bot");
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "drops a device's page input while a person on another device holds the tab, and passes on the holder's",
  () =>
    Effect.gen(function* () {
      const { browser, host, laptop, phone, ref } = yield* scene;
      const onLaptop = yield* fakeLink;
      const onPhone = yield* fakeLink;
      yield* connect(laptop, ref, onLaptop.link);
      yield* connect(phone, ref, onPhone.link);
      // The page is there to use.
      yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n === 1));
      yield* onPhone.say(textInput);
      yield* controlSays(onPhone, "you");
      yield* eventually(Effect.map(callsOf(host, "tab.input"), (n) => n === 1));

      yield* onLaptop.say(textInput);
      yield* onLaptop.say(pointerMove);
      yield* onLaptop.say({ type: "reload" });
      // A probe is answered after what came before it on the socket.
      yield* onLaptop.say({ type: "probe", x: 5, y: 6 });
      assert.deepStrictEqual(yield* onLaptop.nextWhere(isProbe), {
        type: "probe",
        x: 5,
        y: 6,
        editable: false,
      });
      assert.strictEqual(yield* callsOf(host, "tab.input"), 1);
      assert.strictEqual(yield* callsOf(host, "tab.navigate"), 0);

      yield* onPhone.say(pointerMove);
      yield* onPhone.say(textInput);
      yield* eventually(Effect.map(callsOf(host, "tab.input"), (n) => n === 3));

      // Asked to wait for them, the bots do so whichever device they use.
      yield* onPhone.say({ type: "take" });
      const { control } = Option.getOrThrow(yield* browser.handsOf(ref));
      yield* eventually(
        Effect.map(control.state, ({ holder }) => holder?.kind === "person" && !holder.until),
      );
      yield* onLaptop.say(textInput);
      yield* eventually(Effect.map(callsOf(host, "tab.input"), (n) => n === 4));
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("lets go of a page whose keyboard was up on a phone that left", () =>
  Effect.gen(function* () {
    const { browser, phone, ref } = yield* scene;
    const control = Effect.map(browser.handsOf(ref), (hands) => Option.getOrThrow(hands).control);
    const held = Effect.map(
      Effect.flatMap(control, (each) => each.state),
      ({ holder }) => (holder?.kind === "person" ? holder : null),
    );
    const onPhone = yield* fakeLink;
    const viewing = yield* connect(phone, ref, onPhone.link);
    yield* onPhone.say({ type: "take", typing: true });
    yield* eventually(Effect.map(held, (hold) => hold !== null && hold.until === null));
    yield* onPhone.link.close(1000, "Gone");
    yield* Fiber.await(viewing);
    assert.isNotNull((yield* held)?.until);
    yield* TestClock.adjust(PERSON_HOLD);
    assert.isNull(yield* held);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "gives a bot that names no tab the one the person looks at live, and leaves the bot on it as they scroll",
  () =>
    Effect.gen(function* () {
      const browser = yield* Browser;
      const phone = yield* pairDevice("Phone");
      const ref = yield* botOpens((yield* createNewBot("Ana")).id, "https://example.com/");
      const host = yield* (yield* TestServerBrowser).running;
      const bot = yield* createNewBot("Scout");
      // The bot that opened it leaves it be.
      yield* TestClock.adjust(BOT_LEASE);
      const front = Effect.map(browser.tools.tabs(bot.id), (tabs) =>
        tabs.filter((tab) => tab.looking).map((tab) => tab.tab),
      );
      const onPhone = yield* fakeLink;
      const viewing = yield* connect(phone, ref, onPhone.link);
      yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n === 1));
      yield* onPhone.say({ type: "view", width: 390, height: 700, scale: 3, touch: true });
      yield* eventually(Effect.map(front, (tabs) => tabs.includes(ref)));

      yield* onPhone.say({ type: "wheel", x: 10, y: 10, deltaX: 0, deltaY: 200, modifiers: 0 });
      yield* eventually(Effect.map(callsOf(host, "tab.input"), (n) => n === 1));
      const hands = Option.getOrThrow(yield* browser.handsOf(ref));
      assert.isNull((yield* hands.control.state).holder);

      yield* onPhone.link.close(1000, "Gone");
      yield* Fiber.await(viewing);
      assert.notInclude(yield* front, ref);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("says a tab is gone once it closes, and of a tab it does not know", () =>
  Effect.gen(function* () {
    const { browser, laptop, ref } = yield* scene;
    const client = yield* fakeLink;
    const socket = yield* connect(laptop, ref, client.link);
    yield* controlSays(client, "nobody");

    yield* browser.close(ref);
    assert.deepStrictEqual(yield* client.nextWhere(isGone), {
      type: "gone",
    });
    assert.strictEqual((yield* client.closed).code, 1000);
    yield* Fiber.join(socket);

    const unknown = yield* fakeLink;
    yield* connect(laptop, BrowserTabRef.make("no-such-tab"), unknown.link);
    assert.deepStrictEqual(yield* unknown.next, { type: "gone" });
    assert.strictEqual((yield* unknown.closed).code, 1000);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("closes a revoked device's socket as invalid", () =>
  Effect.gen(function* () {
    const { phone, ref } = yield* scene;
    const client = yield* fakeLink;
    const socket = yield* connect(phone, ref, client.link);
    yield* controlSays(client, "nobody");

    yield* (yield* DeviceAuth).revoke(phone);
    assert.strictEqual((yield* client.closed).code, 1008);
    yield* Fiber.join(socket);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("pings a socket, keeps one that answers, and ends one silent for the limit", () =>
  Effect.gen(function* () {
    const { laptop, phone, ref } = yield* scene;
    const answering = yield* fakeLink;
    const silent = yield* fakeLink;
    const kept = yield* connect(laptop, ref, answering.link);
    const ended = yield* connect(phone, ref, silent.link);
    yield* settle;

    const ping = Duration.toMillis(SILENT_LIMIT) / 3;
    for (let round = 0; round < 3; round++) {
      yield* TestClock.adjust(ping);
      yield* answering.nextWhere(isPing);
      yield* answering.say({ type: "pong" });
      yield* settle;
    }
    yield* Fiber.join(ended);
    assert.isUndefined(kept.pollUnsafe());
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "refuses a person's input while the tab's app is away, holding nothing, and says the tab is parked once the grace ends",
  () =>
    Effect.gen(function* () {
      const laptop = yield* pairDevice("Laptop");
      const phone = yield* pairDevice("Phone");
      const browser = yield* Browser;
      const host = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
      const attached = yield* Scope.make();
      yield* browser
        .attachHost(host, yield* host.hello.pipe(Effect.orDie))
        .pipe(Scope.provide(attached));
      const ref = BrowserTabRef.make(`tab-${++tabs}`);
      yield* browser.openForPerson({ device: laptop, ref, url: "https://example.com/" });
      const client = yield* fakeLink;
      yield* connect(phone, ref, client.link);
      yield* controlSays(client, "nobody");

      yield* Scope.close(attached, Exit.void);
      yield* settle;
      yield* client.say(textInput);
      assert.deepStrictEqual(yield* client.nextWhere(isRefused), {
        type: "refused",
        reason: "away",
      });
      assert.strictEqual(yield* callsOf(host, "tab.input"), 0);
      const hands = Option.getOrThrow(yield* browser.handsOf(ref));
      assert.isNull((yield* hands.control.state).holder);

      // The grace passes on a socket that keeps answering its pings.
      const step = Duration.toMillis(DESKTOP_GRACE) / 3;
      for (let round = 0; round < 3; round++) {
        yield* TestClock.adjust(step);
        yield* client.say({ type: "pong" });
        yield* settle;
      }
      yield* client.say({ type: "reload" });
      assert.deepStrictEqual(yield* client.nextWhere(isRefused), {
        type: "refused",
        reason: "parked",
      });
      assert.strictEqual(yield* callsOf(host, "tab.navigate"), 0);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "refuses input that waited behind a fill once the tab's app went away meanwhile, and keeps reading the socket",
  () =>
    Effect.gen(function* () {
      const laptop = yield* pairDevice("Laptop");
      const phone = yield* pairDevice("Phone");
      const browser = yield* Browser;
      const host = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
      const attached = yield* Scope.make();
      yield* browser
        .attachHost(host, yield* host.hello.pipe(Effect.orDie))
        .pipe(Scope.provide(attached));
      const ref = BrowserTabRef.make(`tab-${++tabs}`);
      yield* browser.openForPerson({ device: laptop, ref, url: "https://example.com/" });
      const client = yield* fakeLink;
      yield* connect(phone, ref, client.link);
      yield* controlSays(client, "nobody");

      // The server types a saved login: the person's input waits for it to end.
      const filling = yield* Scope.make();
      yield* (yield* TabAccess).holdForFill(ref).pipe(Effect.orDie, Scope.provide(filling));
      yield* client.say(textInput);
      yield* settle;
      yield* Scope.close(attached, Exit.void);
      yield* settle;
      yield* Scope.close(filling, Exit.void);

      assert.deepStrictEqual(yield* client.nextWhere(isRefused), {
        type: "refused",
        reason: "away",
      });
      yield* client.say(textInput);
      assert.deepStrictEqual(yield* client.nextWhere(isRefused), {
        type: "refused",
        reason: "away",
      });
      assert.strictEqual(yield* callsOf(host, "tab.input"), 0);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "keeps the screencast going for those who stay when a socket leaves with a picture it never drew",
  () =>
    Effect.gen(function* () {
      const { host, laptop, phone, ref } = yield* scene;
      const staying = yield* fakeLink;
      yield* connect(laptop, ref, staying.link);
      yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n === 1));

      // A still on the phone takes the newest picture with the laptop and leaves without drawing it.
      const still = yield* fakeLink;
      const stillSocket = yield* connect(phone, ref, still.link);
      yield* host.paint(ref);
      yield* staying.nextWhere(isPicture);
      yield* still.nextWhere(isPicture);
      yield* Fiber.interrupt(stillSocket);
      yield* staying.say({ type: "ack" });
      yield* eventually(Effect.map(ackedFrames(host), (frames) => frames.length === 1));
      yield* host.paint(ref);
      yield* staying.nextWhere(isPicture);

      // Again with the still leaving behind the newest picture, waiting for the one it draws.
      const second = yield* fakeLink;
      const secondSocket = yield* connect(phone, ref, second.link);
      yield* second.nextWhere(isPicture);
      yield* staying.say({ type: "ack" });
      yield* eventually(Effect.map(ackedFrames(host), (frames) => frames.length === 2));
      yield* host.paint(ref);
      yield* staying.nextWhere(isPicture);
      yield* settle;
      yield* Fiber.interrupt(secondSocket);
      yield* staying.say({ type: "ack" });
      yield* eventually(Effect.map(ackedFrames(host), (frames) => frames.length === 3));
      yield* host.paint(ref);
      yield* staying.nextWhere(isPicture);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "gives the host the picture it waits on when the last socket leaves still drawing an older one",
  () =>
    Effect.gen(function* () {
      const { host, laptop, phone, ref } = yield* scene;
      const fast = yield* fakeLink;
      const slow = yield* fakeLink;
      const fastSocket = yield* connect(laptop, ref, fast.link);
      const slowSocket = yield* connect(phone, ref, slow.link);
      yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n === 1));
      yield* host.paint(ref);
      yield* fast.nextWhere(isPicture);
      yield* slow.nextWhere(isPicture);
      yield* fast.say({ type: "ack" });
      yield* eventually(Effect.map(ackedFrames(host), (frames) => frames.length === 1));
      // The host's second goes to the fast socket and waits for the slow one, which draws the first.
      yield* host.paint(ref);
      yield* fast.nextWhere(isPicture);
      yield* Fiber.interrupt(fastSocket);
      yield* Fiber.interrupt(slowSocket);
      yield* eventually(Effect.map(ackedFrames(host), (frames) => frames.length === 2));
      assert.deepStrictEqual(yield* ackedFrames(host), [1, 2]);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("asks the host again for a screencast that failed, while the feed lives", () =>
  Effect.gen(function* () {
    const { host, laptop, phone, ref } = yield* scene;
    yield* host.failNext("tab.screencast");
    const viewer = yield* fakeLink;
    yield* connect(laptop, ref, viewer.link);
    yield* settle;
    assert.strictEqual(yield* callsOf(host, "tab.screencast"), 0);

    yield* TestClock.adjust(Duration.seconds(1));
    yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n === 1));
    yield* host.paint(ref);
    yield* viewer.nextWhere(isPicture);
    // A still that joins the feed has its picture at once.
    const still = yield* fakeLink;
    yield* connect(phone, ref, still.link);
    yield* still.nextWhere(isPicture);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "lays a desktop's tab out for the phone its person uses it from, also once their hold ends, until the desktop's person uses it or a bot acts",
  () =>
    Effect.gen(function* () {
      const { host, laptop, phone, ref } = yield* sceneWith({
        screencast: true,
        input: true,
        emulation: true,
      });
      const phoneArea = { width: 390, height: 720, scale: 3, touch: true } as const;
      const onLaptop = yield* fakeLink;
      const onPhone = yield* fakeLink;
      yield* connect(laptop, ref, onLaptop.link);
      yield* connect(phone, ref, onPhone.link);
      // The page is there to use.
      yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n === 1));
      yield* onLaptop.say({ type: "view", width: 1200, height: 760, scale: 1, touch: false });
      yield* onPhone.say({ type: "view", ...phoneArea });
      const emulated = Effect.map(host.calls, (calls) =>
        calls.filter((call) => call.call === "tab.emulate").map((call) => call.view),
      );
      const wheel = { type: "wheel", x: 10, y: 10, deltaX: 0, deltaY: 200, modifiers: 0 } as const;

      // The page keeps its place under their finger, and is laid out for them once it lifts.
      const press = { ...pointerMove, button: "left", clickCount: 1 } as const;
      yield* onPhone.say({ ...press, action: "down", buttons: 1 });
      yield* eventually(Effect.map(callsOf(host, "tab.input"), (n) => n === 1));
      yield* settle;
      assert.deepStrictEqual(yield* emulated, []);
      yield* onPhone.say({ ...press, action: "up" });
      yield* eventually(Effect.map(emulated, (views) => views.length === 1));
      assert.deepStrictEqual(yield* emulated, [phoneArea]);
      assert.strictEqual(yield* callsOf(host, "tab.input"), 2);

      yield* onPhone.say({ type: "release" });
      yield* controlSays(onPhone, "nobody");
      // They go on reading it there: the page does not change its size under them.
      yield* onPhone.say(wheel);
      yield* eventually(Effect.map(callsOf(host, "tab.input"), (n) => n === 3));
      yield* settle;
      assert.deepStrictEqual(yield* emulated, [phoneArea]);

      // The desktop's own person sees the page at the size of its own view.
      yield* onLaptop.say({ type: "take" });
      yield* controlSays(onLaptop, "you");
      yield* eventually(Effect.map(emulated, (views) => views.length === 2));
      assert.deepStrictEqual(yield* emulated, [phoneArea, null]);
      yield* onLaptop.say({ type: "release" });
      yield* controlSays(onLaptop, "nobody");

      // A bot works on the page at its own size: what it measured at the phone's is refused.
      yield* onPhone.say({ type: "take" });
      yield* eventually(Effect.map(emulated, (views) => views.length === 3));
      yield* onPhone.say({ type: "release" });
      const bot = yield* createNewBot("Scout");
      const { tools } = yield* Browser;
      const boxes = tools.snapshot(by(bot.id), { tab: ref, boxes: true }).pipe(Effect.orDie);
      const click = tools.act(by(bot.id), ref, { action: "click", x: 5, y: 5 });
      yield* boxes;
      assert.strictEqual((yield* click.pipe(Effect.flip)).text, BROWSER_NOTES.pointsMoved);
      assert.deepStrictEqual(yield* emulated, [phoneArea, null, phoneArea, null]);
      assert.strictEqual(yield* callsOf(host, "tab.act"), 0);
      yield* boxes;
      yield* click;

      // Scrolling the tab of a bot moves its page too, and lays it out for nobody.
      yield* boxes;
      yield* onPhone.say(wheel);
      yield* eventually(Effect.map(callsOf(host, "tab.input"), (n) => n === 4));
      yield* settle;
      assert.strictEqual((yield* click.pipe(Effect.flip)).text, BROWSER_NOTES.pointsMoved);
      yield* boxes;
      yield* click;
      assert.strictEqual((yield* emulated).length, 4);

      // The phone going away gives the page its own size back too.
      yield* onPhone.say({ type: "take" });
      yield* eventually(Effect.map(emulated, (views) => views.length === 5));
      yield* onPhone.link.close(1000, "Gone");
      yield* onLaptop.link.close(1000, "Gone");
      yield* eventually(Effect.map(emulated, (views) => views.length === 6));
      assert.isNull((yield* emulated).at(-1));
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "opens a tab the server let go for the person who looks at it, once with a bot's call",
  () =>
    Effect.gen(function* () {
      const { tools } = yield* Browser;
      const server = yield* TestServerBrowser;
      const phone = yield* pairDevice("Phone");
      const bot = yield* createNewBot("Ana");
      const ref = yield* botOpens(bot.id, "https://example.com/");
      // Unused and unwatched, the server's browser lets it go.
      yield* TestClock.adjust(Duration.minutes(6));
      const client = yield* fakeLink;
      yield* connect(phone, ref, client.link);
      assert.deepStrictEqual(yield* whereSays(client, () => true), {
        kind: "parked",
        opens: "now",
      });

      // The browser takes its time: the person and the bot wait for the same opening.
      const ready = yield* Deferred.make<void>();
      yield* server.startsTake(Deferred.await(ready));
      const before = yield* Effect.flatMap(server.current, (running) =>
        Option.isNone(running) ? Effect.succeed(0) : callsOf(running.value, "tab.open"),
      );
      yield* client.say({ type: "open" });
      const read = yield* tools.snapshot(by(bot.id), { tab: ref }).pipe(Effect.forkChild);
      yield* settle;
      yield* Deferred.succeed(ready, undefined);
      yield* Fiber.join(read);
      yield* whereSays(client, (where) => where.kind === "server");
      const host = yield* server.running;
      assert.strictEqual(yield* callsOf(host, "tab.open"), before + 1);
      yield* eventually(Effect.map(callsOf(host, "tab.screencast"), (n) => n > 0));
      yield* host.paint(ref);
      yield* client.nextWhere(isPicture);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "opens a tab its app left once the person asks, and says why when no browser takes it",
  () =>
    Effect.gen(function* () {
      const server = yield* TestServerBrowser;
      const laptop = yield* pairDevice("Laptop");
      const phone = yield* pairDevice("Phone");
      const browser = yield* Browser;
      const host = yield* makeFakePageHost({ host: { kind: "desktop", device: laptop } });
      const attached = yield* Scope.make();
      yield* browser
        .attachHost(host, yield* host.hello.pipe(Effect.orDie))
        .pipe(Scope.provide(attached));
      const ref = BrowserTabRef.make(`tab-${++tabs}`);
      yield* browser.openForPerson({ device: laptop, ref, url: "https://example.com/" });
      yield* Scope.close(attached, Exit.void);
      yield* TestClock.adjust(DESKTOP_GRACE);

      const client = yield* fakeLink;
      yield* connect(phone, ref, client.link);
      const asked = { kind: "parked", opens: "asked", device: laptop } as const;
      assert.deepStrictEqual(yield* whereSays(client, () => true), asked);

      yield* server.refuse("sandbox");
      yield* client.say({ type: "open" });
      assert.deepStrictEqual(
        yield* whereSays(client, (where) => where.kind === "parked" && where.opens === "asked"),
        { ...asked, problem: "browser-unavailable" },
      );
      yield* server.refuse(null);
      yield* client.say({ type: "open" });
      assert.deepStrictEqual(yield* whereSays(client, (where) => where.kind !== "parked"), {
        kind: "server",
      });
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("keeps a page open for the person who looks away from it for a moment", () =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const phone = yield* pairDevice("Phone");
    const bot = yield* createNewBot("Ana");
    const ref = yield* botOpens(bot.id, "https://example.com/");
    const where = browser.all.pipe(
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.map((list) => list.tabs.find((tab) => tab.ref === ref)?.where.kind),
    );
    const client = yield* fakeLink;
    const viewing = yield* connect(phone, ref, client.link);
    yield* whereSays(client, (at) => at.kind === "server");
    // They read it for longer than the server's browser keeps a tab no one uses.
    for (let minute = 0; minute < 10; minute += 0.5) {
      yield* TestClock.adjust(Duration.seconds(30));
      yield* client.say({ type: "pong" });
      yield* settle;
    }
    yield* client.link.close(1000, "Gone");
    yield* Fiber.await(viewing);
    yield* TestClock.adjust(Duration.minutes(2));
    assert.strictEqual(yield* where, "server");
    yield* TestClock.adjust(Duration.minutes(4));
    assert.strictEqual(yield* where, "parked");
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);
