// SPDX-License-Identifier: AGPL-3.0-or-later
import { type FakePageHost, makeFakePageHost } from "@j3-bots/browser/testing";
import {
  type BotId,
  type BrowserExtensionCard,
  type BrowserExtensionId,
  BrowserHostError,
  type BrowserHeldExtension,
  type BrowserTabRef,
  type DeviceId,
} from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { Browser, type PageReader } from "../browser/Browser.ts";
import type { RenderedPage } from "../browser/server/ServerHost.ts";
import { ServerBrowser, ServerBrowserUnavailable } from "../browser/server/ServerBrowser.ts";
import {
  type CardFailure,
  changedIn,
  changesIn,
  decidedIn,
  type Followed,
  followsIn,
  forgottenIn,
  heardIn,
  mostWaitingIn,
} from "../browser/server/storeExtensions.ts";
import { Devices } from "../devices/Devices.ts";
import { SessionRowId } from "../turns/model.ts";

/** The server's browser in tests: a fake page host, started like the real one. */
export class TestServerBrowser extends Context.Service<
  TestServerBrowser,
  {
    /** The browser running now, if one is. */
    readonly current: Effect.Effect<Option.Option<FakePageHost>>;
    /** The browser running now: a test that needs one fails without it. */
    readonly running: Effect.Effect<FakePageHost>;
    /** From now on the browser does not start, as `reason` says; null starts it again. */
    readonly refuse: (reason: ServerBrowserUnavailable["reason"] | null) => Effect.Effect<void>;
    /** From now on a start takes until `ready` ends, as a first one downloads the browser. */
    readonly startsTake: (ready: Effect.Effect<void>) => Effect.Effect<void>;
    /** From now on a page takes until `ready` ends to open in it. */
    readonly opensTake: (ready: Effect.Effect<void>) => Effect.Effect<void>;
    /** How many times the browser began to start. */
    readonly starts: Effect.Effect<number>;
    /**
     * What the browser shows a page watch at `url` from now on: `page`, or
     * no page at all, as one that does not load.
     */
    readonly show: (url: string, page: RenderedPage | null) => Effect.Effect<void>;
    /** The extensions from the store each desktop has, as the server follows them. */
    readonly followed: Effect.Effect<ReadonlyMap<DeviceId, ReadonlyArray<BrowserHeldExtension>>>;
    /** What the store gives a bot's card of `id` from now on: its card, or why there is none. */
    readonly storeHas: (
      id: BrowserExtensionId,
      card: BrowserExtensionCard | CardFailure,
    ) => Effect.Effect<void>;
    /** The card the server's own copy of `id` gives from now on. */
    readonly keeps: (card: BrowserExtensionCard) => Effect.Effect<void>;
    /** The next yes recorded fails, as one the server stopped before it could record. */
    readonly failNextDecide: Effect.Effect<void>;
  }
>()("@j3-bots/server/testing/browser/TestServerBrowser") {}

/** `ServerBrowser` as a fake page host, with `TestServerBrowser` to reach it. */
export const testServerBrowserLayer = Layer.effectContext(
  Effect.gen(function* () {
    const current = yield* Ref.make(Option.none<FakePageHost>());
    const refused = yield* Ref.make<ServerBrowserUnavailable["reason"] | null>(null);
    const shown = yield* Ref.make(new Map<string, RenderedPage>());
    const followed = yield* Ref.make<Followed>({ devices: [], changes: [] });
    const cards = yield* Ref.make(
      new Map<BrowserExtensionId, BrowserExtensionCard | CardFailure>(),
    );
    const kept = yield* Ref.make(new Map<BrowserExtensionId, BrowserExtensionCard>());
    const decideFails = yield* Ref.make(false);
    const startTakes = yield* Ref.make<Effect.Effect<void>>(Effect.void);
    const openTakes = yield* Ref.make<Effect.Effect<void>>(Effect.void);
    const starts = yield* Ref.make(0);
    const control = TestServerBrowser.of({
      followed: Effect.map(
        Ref.get(followed),
        (now) =>
          new Map(
            now.devices.flatMap(({ device, extensions }) =>
              extensions.length === 0 ? [] : [[device, extensions] as const],
            ),
          ),
      ),
      storeHas: (id, card) => Ref.update(cards, (now) => new Map(now).set(id, card)),
      keeps: (card) => Ref.update(kept, (now) => new Map(now).set(card.id, card)),
      failNextDecide: Ref.set(decideFails, true),
      current: Ref.get(current),
      running: Ref.get(current).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.die("The server's browser is not running"),
            onSome: Effect.succeed,
          }),
        ),
      ),
      refuse: (reason) => Ref.set(refused, reason),
      startsTake: (ready) => Ref.set(startTakes, ready),
      opensTake: (ready) => Ref.set(openTakes, ready),
      starts: Ref.get(starts),
      show: (url, page) =>
        Ref.update(shown, (pages) => {
          const next = new Map(pages);
          if (page === null) next.delete(url);
          else next.set(url, page);
          return next;
        }),
    });
    const server = ServerBrowser.of({
      hostStatus: Stream.make(Option.some({ _tag: "ready" as const })),
      storeExtensions: {
        heard: (device, extensions) =>
          Ref.update(followed, (now) => heardIn(now, device, extensions)),
        forget: (device) => Ref.update(followed, (now) => forgottenIn(now, device)),
        devices: Effect.map(Ref.get(followed), (now) => now.devices.map((each) => each.device)),
        follows: (id) => Effect.map(Ref.get(followed), (now) => followsIn(now, id)),
        mostWaiting: Effect.map(Ref.get(followed), mostWaitingIn),
        cardToAdd: (id) =>
          Effect.flatMap(Ref.get(cards), (now) => {
            const card = now.get(id) ?? "unknown";
            return typeof card === "string" ? Effect.fail(card) : Effect.succeed(card);
          }),
        keptCard: (id) => Effect.map(Ref.get(kept), (now) => Option.fromUndefinedOr(now.get(id))),
        decide: (decision) =>
          Effect.gen(function* () {
            if (yield* Ref.getAndSet(decideFails, false))
              return yield* Effect.die("The server stopped before it recorded the yes");
            const at = yield* Clock.currentTimeMillis;
            yield* Ref.update(followed, (now) => decidedIn(now, decision, at));
          }),
        changesFor: (device) => Effect.map(Ref.get(followed), (now) => changesIn(now, device)),
        changed: (device, done, outcome) =>
          Effect.flatMap(Clock.currentTimeMillis, (at) =>
            Ref.modify(followed, (now) => {
              const next = changedIn(now, device, done, outcome, at);
              return [next.notAdded, next.followed];
            }),
          ),
      },
      launch: Effect.gen(function* () {
        yield* Ref.update(starts, (n) => n + 1);
        yield* Effect.flatten(Ref.get(startTakes));
        const reason = yield* Ref.get(refused);
        if (reason !== null) return yield* new ServerBrowserUnavailable({ reason });
        // As the server's own host: it fills forms too.
        const host = yield* makeFakePageHost({
          host: { kind: "server" },
          capabilities: {
            screencast: true,
            input: true,
            cookies: true,
            storage: true,
            files: true,
            forms: true,
          },
        });
        yield* Ref.set(current, Option.some(host));
        yield* Effect.addFinalizer(() => Ref.set(current, Option.none()));
        return {
          ...host,
          open: (input) => Effect.tap(host.open(input), () => Effect.flatten(Ref.get(openTakes))),
          tabCount: Effect.map(host.tabs, (tabs) => tabs.length),
          turnSite: ({ extension, site, to }) =>
            host.extensionSite({ extension, site, on: to.on }).pipe(Effect.as(null)),
          readPage: (url: string) =>
            Effect.flatMap(Ref.get(shown), (pages) => {
              const page = pages.get(url);
              return page === undefined
                ? Effect.fail(
                    new BrowserHostError({ reason: "page", detail: "The page did not load." }),
                  )
                : Effect.succeed(page);
            }),
        };
      }),
    });
    return Context.make(TestServerBrowser, control).pipe(Context.add(ServerBrowser, server));
  }),
);

/** `botId` in one of its sessions, its main one when none is named, as a tool that gives a page is called. */
export const by = (botId: BotId, session = "main"): PageReader => ({
  id: SessionRowId.make(`${session}-${botId}`),
  botId,
});

/** `botId` opens `url` in a new tab, as its `browser_open` would: the tab is its current one. */
export const botOpens = (botId: BotId, url: string) =>
  Effect.gen(function* () {
    const browser = yield* Browser;
    const opened = yield* browser.tools.open(by(botId), { url }).pipe(Effect.orDie);
    return opened.tab satisfies BrowserTabRef;
  });

/** The devices each test's server paired through `operatorDevice`, by name. */
const pairedByServer = new WeakMap<Devices["Service"], Map<string, DeviceId>>();

/**
 * The operator's device called `name`, paired the first time a test's server
 * is asked for it. A person holds a tab from a paired device: a hold from a
 * device the server does not know ends at once, as a revoked one's does.
 */
export const operatorDevice = (name: string) =>
  Effect.gen(function* () {
    const devices = yield* Devices;
    const paired = pairedByServer.get(devices) ?? new Map<string, DeviceId>();
    pairedByServer.set(devices, paired);
    const known = paired.get(name);
    if (known !== undefined) return known;
    const { code } = yield* devices.startPairing;
    const { deviceId } = yield* devices.pair({ code, name }).pipe(Effect.orDie);
    paired.set(name, deviceId);
    return deviceId;
  });
