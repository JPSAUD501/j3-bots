// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type BrowserCookie,
  type BrowserHostCapabilities,
  type BrowserIndexedDb,
  type BrowserOriginStorage,
  type BrowserSignIns,
  BrowserTabRef,
  DeviceId,
} from "@j3-bots/contracts";
import { type FakePageHost, makeFakePageHost } from "@j3-bots/browser/testing";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as TestClock from "effect/testing/TestClock";
import { keyOfCookie, makeDigests } from "./canonical.ts";
import { openJarFile } from "./JarFile.ts";
import {
  DATABASE_LIMITS,
  type DatabaseLimits,
  makeSignIns,
  type SignInsAttachment,
  type SignInsHost,
} from "./SignIns.ts";

// The sync of the shared sign-ins against fake hosts in memory, over a jar
// in a temporary file. A fake host with change events reports nothing on
// its own here: each test hands the attachment the event a real host would
// send, so what reaches the jar, and when, is the test's to say.

/** Far in the future, in Unix seconds: a cookie that lasts. */
const LASTS = 4_000_000_000;

const cookie = (name: string, value: string, domain: string): BrowserCookie => ({
  name,
  value,
  domain,
  hostOnly: false,
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "unspecified",
  expires: LASTS,
});

/** A cookie that lasts until the browser closes. */
const sessionCookie = (name: string, value: string, domain: string): BrowserCookie => {
  const { expires: _expires, ...session } = cookie(name, value, domain);
  return session;
};

const stored = (origin: string, token: string): BrowserOriginStorage => ({
  origin,
  localStorage: [{ name: "token", value: token }],
});

/** A site's database whose one record holds `size` characters, a little more encoded. */
const databasesOf = (size: number): ReadonlyArray<BrowserIndexedDb> => [
  {
    name: "auth",
    version: 1,
    stores: [
      {
        name: "users",
        autoIncrement: false,
        keyPath: "id",
        records: [{ value: { id: "me", token: "x".repeat(size) } }],
        indexes: [],
      },
    ],
  },
];

const EVENTS: BrowserHostCapabilities = {
  cookies: true,
  storage: true,
  changeEvents: true,
};
const READ_ONLY_AGAIN: BrowserHostCapabilities = { cookies: true, storage: true };
/** A browser the person linked: cookies alone, which it reports as they change. */
const LINKED: BrowserHostCapabilities = { cookies: true, changeEvents: true };

/** A new key for a jar. */
const newKey = () => globalThis.crypto.getRandomValues(new Uint8Array(32));

/** A jar in `folder`, or a new one, under `key`, or a new one, and the sign-ins over it. */
const signInsIn = Effect.fn(function* (
  folder?: string,
  key = newKey(),
  limits: DatabaseLimits = DATABASE_LIMITS,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const where = folder ?? (yield* fs.makeTempDirectoryScoped({ prefix: "j3-signins-" }));
  const jar = yield* openJarFile(path.join(where, "signins.sqlite"), key).pipe(
    Effect.provide(SecureRandom.layerWebCrypto),
  );
  return yield* makeSignIns({ jar, digests: makeDigests(key) }, limits);
});

/** A jar as J3 Bots before 0.21 left it: sites listed and signed out of by the names it gave them. */
const olderJar = Effect.fn(function* (kept: {
  readonly listed?: ReadonlyArray<string>;
  readonly signedOut?: ReadonlyArray<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "j3-signins-" });
  const key = newKey();
  const digests = makeDigests(key);
  yield* Effect.gen(function* () {
    const jar = yield* openJarFile(path.join(folder, "signins.sqlite"), key);
    if (jar._tag !== "open") return yield* Effect.die(new Error("A new jar did not open."));
    yield* jar.file.commit({
      version: 1,
      sites: {
        set: (kept.listed ?? []).map((site) => [digests.siteId(site), site] as const),
        removed: [],
      },
      signouts: (kept.signedOut ?? []).map((site) => [digests.siteId(site), 1] as const),
    });
  }).pipe(Effect.provide(SecureRandom.layerWebCrypto), Effect.scoped);
  return { folder, key };
});

type Signins = Effect.Success<ReturnType<typeof signInsIn>>;

/** Attaches `host` until `detach`, or the test's end. */
const attach = Effect.fn(function* (signIns: Signins, host: FakePageHost) {
  const scope = yield* Scope.fork(yield* Scope.Scope);
  const hello = yield* host.hello;
  const attached: SignInsAttachment = yield* signIns.attach(host, hello).pipe(Scope.provide(scope));
  yield* settle;
  return { ...attached, detach: Scope.close(scope, Exit.void) };
});

/**
 * Attaches `link` as a browser the person linked, which shares only the
 * sites of `scope`, until `detach`, or the test's end.
 */
const attachLinked = Effect.fn(function* (
  signIns: Signins,
  link: FakePageHost,
  scope: ReadonlyArray<string>,
  as: SignInsHost = link,
) {
  const scoped = yield* Scope.fork(yield* Scope.Scope);
  const { cookieStore, browserRun } = yield* link.hello;
  const attached: SignInsAttachment = yield* signIns
    .attach(as, {
      cookieStore,
      browserRun,
      capabilities: LINKED,
      tabs: [],
      scope,
    })
    .pipe(Scope.provide(scoped));
  yield* settle;
  return { ...attached, detach: Scope.close(scoped, Exit.void) };
});

/**
 * `link` as a linked browser reads its cookies: only those of the sites it
 * shares as it reads, which it names with them.
 */
const readsUnder = (link: FakePageHost, sharing: () => ReadonlyArray<string>): SignInsHost => ({
  readCookies: Effect.map(link.readCookies, ({ cookies }) => {
    const scope = sharing();
    return {
      cookies: cookies.filter((each) =>
        scope.some((site) => each.domain === site || each.domain.endsWith(`.${site}`)),
      ),
      scope,
    };
  }),
  writeCookies: link.writeCookies,
  readStorage: link.readStorage,
  writeStorage: link.writeStorage,
  clearStorage: link.clearStorage,
});

/** Lets the sign-ins' work in the background, an origin's reconcile or a retry, run to its end. */
const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

const host = (capabilities: BrowserHostCapabilities, cookieStore?: string) =>
  makeFakePageHost({
    host: { kind: "desktop", device: DeviceId.make("device-1") },
    capabilities,
    ...(cookieStore === undefined ? {} : { cookieStore }),
  });

/** A shared tab of the host shows `url`, loaded. */
const visits = (attached: SignInsAttachment, url: string, tab = "tab-1") =>
  attached.event({
    type: "tab.changed",
    page: {
      tab: BrowserTabRef.make(tab),
      url,
      title: "",
      loading: false,
      loadError: null,
      dialog: null,
    },
  });

/** What `host` holds, by name and value. */
const held = (on: FakePageHost) =>
  Effect.map(on.cookies, (cookies) => cookies.map(({ name, value }) => `${name}=${value}`).sort());

/** The tokens `host` keeps, by origin, leaving out origins that keep none. */
const tokens = (on: FakePageHost) =>
  Effect.map(on.storage, (origins) =>
    origins
      .filter((origin) => origin.localStorage.length > 0)
      .map((origin) => `${origin.origin}=${origin.localStorage.map(({ value }) => value).join()}`)
      .sort(),
  );

/** What `host` holds, by domain, name and value. */
const heldBySite = (on: FakePageHost) =>
  Effect.map(on.cookies, (cookies) =>
    cookies.map(({ domain, name, value }) => `${domain} ${name}=${value}`).sort(),
  );

const writes = (on: FakePageHost) =>
  Effect.map(on.calls, (calls) => calls.filter(({ call }) => call === "cookies.write").length);

const sitesOf = (signIns: Signins) =>
  Effect.map(
    Stream.runHead(signIns.view),
    Option.getOrElse((): BrowserSignIns => ({ status: "unreadable", sites: [] })),
  );

const listed = (signIns: Signins) =>
  Effect.map(sitesOf(signIns), ({ sites }) => sites.map(({ site }) => site));

/** The host's site sets cookies, and the host reports it. */
const siteSets = (
  on: FakePageHost,
  attached: SignInsAttachment,
  ...cookies: ReadonlyArray<BrowserCookie>
) =>
  on
    .siteCookies({ set: cookies, removed: [] })
    .pipe(
      Effect.andThen(
        attached.event({ type: "cookies.changed", changes: { set: cookies, removed: [] } }),
      ),
    );

/** The host's site keeps `storage`, and the host reports it. */
const siteKeeps = (on: FakePageHost, attached: SignInsAttachment, storage: BrowserOriginStorage) =>
  on
    .siteStorage(storage)
    .pipe(Effect.andThen(attached.event({ type: "storage.changed", origins: [storage.origin] })));

it.layer(NodeServices.layer)("the shared sign-ins", (it) => {
  it.effect("a cookie one host's site sets reaches the others, and its echo changes nothing", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const b = yield* host(EVENTS, "store-b-0000000000");
      const onA = yield* attach(signIns, a);
      yield* attach(signIns, b);

      // The page is the site's; the tracker it embeds sets a cookie too, and
      // is not a site the person signed in to.
      yield* visits(onA, "https://mail.x.test/inbox");
      yield* siteSets(a, onA, cookie("sid", "one", "mail.x.test"), cookie("uid", "u", "ads.test"));
      assert.deepStrictEqual(yield* held(b), ["sid=one", "uid=u"]);
      assert.deepStrictEqual(yield* listed(signIns), ["x.test"]);

      // Chromium replaces a cookie as a removal and a set in one batch: the
      // others get the new value, and lose nothing.
      const next = cookie("sid", "two", "mail.x.test");
      yield* a.siteCookies({ set: [next], removed: [keyOfCookie(next)] });
      yield* onA.event({
        type: "cookies.changed",
        changes: { set: [next], removed: [keyOfCookie(next)] },
      });
      assert.deepStrictEqual(yield* held(b), ["sid=two", "uid=u"]);

      // A's write coming back from B as B's own change moves nothing.
      const before = yield* writes(a);
      const onB = yield* attach(signIns, b);
      yield* onB.event({ type: "cookies.changed", changes: { set: [next], removed: [] } });
      assert.strictEqual(yield* writes(a), before);
      assert.deepStrictEqual(yield* held(a), ["sid=two", "uid=u"]);
    }).pipe(Effect.scoped),
  );

  it.effect("cookies one partition keeps apart reach the other hosts apart", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const b = yield* host(EVENTS, "store-b-0000000000");
      const onA = yield* attach(signIns, a);
      yield* attach(signIns, b);
      const partitioned = (value: string, hasCrossSiteAncestor: boolean): BrowserCookie => ({
        ...cookie("chat", value, "widget.test"),
        partition: { topLevelSite: "https://x.test", hasCrossSiteAncestor },
      });
      yield* siteSets(a, onA, partitioned("top", false), partitioned("nested", true));
      assert.deepStrictEqual(yield* held(b), ["chat=nested", "chat=top"]);
    }).pipe(Effect.scoped),
  );

  it.effect("a host that restarts gets back the session cookies it lost, as renewed since", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const b = yield* host(EVENTS, "store-b-0000000000");
      const onA = yield* attach(signIns, a);
      const onB = yield* attach(signIns, b);
      yield* siteSets(
        a,
        onA,
        sessionCookie("session", "s1", "x.test"),
        cookie("remember", "r", "x.test"),
      );
      yield* onA.detach;
      // Another host's site renews the session while A is away.
      yield* siteSets(b, onB, sessionCookie("session", "s2", "x.test"));

      yield* a.restart;
      assert.deepStrictEqual(yield* held(a), ["remember=r"]);
      yield* attach(signIns, a);
      assert.deepStrictEqual(yield* held(a), ["remember=r", "session=s2"]);
      assert.deepStrictEqual(yield* held(b), ["remember=r", "session=s2"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "what a host changed while away goes to the jar, and what the jar changed goes to it",
    () =>
      Effect.gen(function* () {
        const signIns = yield* signInsIn();
        const a = yield* host(EVENTS, "store-a-0000000000");
        const b = yield* host(EVENTS, "store-b-0000000000");
        const onA = yield* attach(signIns, a);
        const onB = yield* attach(signIns, b);
        yield* siteSets(a, onA, cookie("sid", "one", "x.test"), cookie("gone", "g", "x.test"));
        yield* onA.detach;

        // Away: its site renews one cookie and removes another, and nothing hears it.
        yield* a.siteCookies({
          set: [cookie("sid", "renewed", "x.test")],
          removed: [keyOfCookie(cookie("gone", "g", "x.test"))],
        });
        yield* siteSets(b, onB, cookie("theme", "dark", "y.test"));

        yield* attach(signIns, a);
        assert.deepStrictEqual(yield* held(a), ["sid=renewed", "theme=dark"]);
        assert.deepStrictEqual(yield* held(b), ["sid=renewed", "theme=dark"]);
      }).pipe(Effect.scoped),
  );

  it.effect("signing out of a site wins over what a host that was away changed", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const b = yield* host(EVENTS, "store-b-0000000000");
      const onA = yield* attach(signIns, a);
      yield* attach(signIns, b);
      yield* visits(onA, "https://x.test/");
      yield* visits(onA, "https://y.test/");
      yield* siteSets(a, onA, cookie("sid", "one", "x.test"), cookie("theme", "dark", "y.test"));
      yield* siteKeeps(a, onA, stored("https://x.test", "t1"));
      yield* onA.detach;

      yield* a.siteCookies({ set: [cookie("sid", "renewed", "x.test")], removed: [] });
      yield* a.siteStorage(stored("https://x.test", "t2"));
      yield* signIns.signOutSite("x.test");
      assert.deepStrictEqual(yield* held(b), ["theme=dark"]);
      assert.deepStrictEqual(yield* tokens(b), []);
      assert.deepStrictEqual(yield* listed(signIns), ["y.test"]);

      yield* attach(signIns, a);
      assert.deepStrictEqual(yield* held(a), ["theme=dark"]);
      assert.deepStrictEqual(yield* tokens(a), []);
      assert.deepStrictEqual(yield* held(b), ["theme=dark"]);
    }).pipe(Effect.scoped),
  );

  it.effect("a sign-out a host failed to take reaches it when it is synced again", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const onA = yield* attach(signIns, a);
      yield* siteSets(a, onA, cookie("sid", "one", "x.test"));
      yield* siteKeeps(a, onA, stored("https://x.test", "t1"));

      yield* a.failNext("storage.clear");
      yield* signIns.signOutSite("x.test");
      assert.deepStrictEqual(yield* tokens(a), ["https://x.test=t1"]);
      // Meanwhile its site's report of what it kept is not taken.
      yield* onA.event({ type: "storage.changed", origins: ["https://x.test"] });

      yield* TestClock.adjust("5 seconds");
      yield* settle;
      assert.deepStrictEqual(yield* held(a), []);
      assert.deepStrictEqual(yield* tokens(a), []);
    }).pipe(Effect.scoped),
  );

  it.effect("a host that was away has everything its signed-out sites stored cleared", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const onA = yield* attach(signIns, a);
      yield* visits(onA, "https://x.test/");
      yield* siteKeeps(a, onA, stored("https://x.test", "t1"));
      yield* onA.detach;

      // Meanwhile its site keeps more than the jar syncs.
      yield* a.siteStorage({ ...stored("https://x.test", "t2"), indexedDb: [] });
      yield* signIns.signOutSite("x.test");
      yield* attach(signIns, a);
      const origins = yield* Effect.map(a.storage, (kept) => kept.map(({ origin }) => origin));
      assert.notInclude(origins, "https://x.test");
    }).pipe(Effect.scoped),
  );

  it.effect("a report a host queued before a slow sign-out does not sign back in", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const b = yield* host(EVENTS, "store-b-0000000000");
      const onA = yield* attach(signIns, a);
      yield* attach(signIns, b);
      yield* visits(onA, "https://x.test/");
      yield* siteSets(a, onA, cookie("sid", "one", "x.test"));

      const release = yield* a.holdNext("storage.clear");
      const signingOut = yield* Effect.forkChild(signIns.signOutSite("x.test"));
      yield* settle;
      yield* TestClock.adjust("11 seconds");
      yield* release;
      yield* Fiber.join(signingOut);
      // The report the host sent before the clear, delivered only now.
      yield* onA.event({
        type: "cookies.changed",
        changes: { set: [cookie("sid", "one", "x.test")], removed: [] },
      });
      assert.deepStrictEqual(yield* held(b), []);
      assert.deepStrictEqual(yield* listed(signIns), []);
    }).pipe(Effect.scoped),
  );

  it.effect("a host's report from before the server's write to it does not undo the write", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const b = yield* host(EVENTS, "store-b-0000000000");
      const onA = yield* attach(signIns, a);
      const onB = yield* attach(signIns, b);
      yield* a.siteCookies({ set: [cookie("sid", "from-a", "x.test")], removed: [] });
      yield* siteSets(b, onB, cookie("sid", "from-b", "x.test"));
      // A's report of its own renewal, sent before B's reached it.
      yield* onA.event({
        type: "cookies.changed",
        changes: { set: [cookie("sid", "from-a", "x.test")], removed: [] },
      });
      assert.deepStrictEqual(yield* held(a), ["sid=from-b"]);
      assert.deepStrictEqual(yield* held(b), ["sid=from-b"]);
    }).pipe(Effect.scoped),
  );

  it.effect("a sign-out goes on to its end when whoever asked for it stops waiting", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const onA = yield* attach(signIns, a);
      yield* siteSets(a, onA, cookie("sid", "one", "x.test"));

      const release = yield* a.holdNext("cookies.read");
      const asked = yield* Effect.forkChild(signIns.signOutSite("x.test"));
      yield* settle;
      yield* Fiber.interrupt(asked);
      yield* release;
      yield* settle;
      assert.deepStrictEqual(yield* held(a), []);
    }).pipe(Effect.scoped),
  );

  it.effect("a host's report sent before it took a sign-out does not sign back in", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const b = yield* host(EVENTS, "store-b-0000000000");
      const onA = yield* attach(signIns, a);
      yield* attach(signIns, b);
      yield* visits(onA, "https://x.test/");
      const signedIn = cookie("sid", "one", "x.test");
      yield* siteSets(a, onA, signedIn);

      yield* signIns.signOutSite("x.test");
      yield* onA.event({ type: "cookies.changed", changes: { set: [signedIn], removed: [] } });
      assert.deepStrictEqual(yield* held(b), []);
      assert.deepStrictEqual(yield* listed(signIns), []);
    }).pipe(Effect.scoped),
  );

  it.effect("a host new to the jar adds what it holds, but not a cookie the jar removed", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const onA = yield* attach(signIns, a);
      const old = cookie("sid", "old", "x.test");
      yield* siteSets(a, onA, old, cookie("theme", "dark", "y.test"));
      yield* a.siteCookies({ set: [], removed: [keyOfCookie(old)] });
      yield* onA.event({
        type: "cookies.changed",
        changes: { set: [], removed: [keyOfCookie(old)] },
      });

      // A store the jar never saw: a desktop's, made again after it was signed out.
      const fresh = yield* host(EVENTS, "store-n-0000000000");
      yield* fresh.siteCookies({
        set: [old, cookie("lang", "pt", "z.test"), cookie("theme", "light", "y.test")],
        removed: [],
      });
      yield* attach(signIns, fresh);
      assert.deepStrictEqual(yield* held(fresh), ["lang=pt", "theme=dark"]);
      assert.deepStrictEqual(yield* held(a), ["lang=pt", "theme=dark"]);
    }).pipe(Effect.scoped),
  );

  it.effect("a host without change events is read again before it closes", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const desktop = yield* host(EVENTS, "store-a-0000000000");
      const server = yield* host(READ_ONLY_AGAIN);
      yield* attach(signIns, desktop);
      const onServer = yield* attach(signIns, server);

      yield* server.siteCookies({ set: [sessionCookie("sid", "one", "x.test")], removed: [] });
      yield* onServer.flush;
      assert.deepStrictEqual(yield* held(desktop), ["sid=one"]);

      // In one run of its browser, a session cookie that is gone was removed by its site.
      yield* server.siteCookies({
        set: [],
        removed: [keyOfCookie(sessionCookie("sid", "one", "x.test"))],
      });
      yield* onServer.flush;
      assert.deepStrictEqual(yield* held(desktop), []);

      // What the last tab's site kept is read once more after the tab closes.
      yield* visits(onServer, "https://app.x.test/", "tab-9");
      yield* server.siteStorage(stored("https://app.x.test", "t1"));
      yield* onServer.event({
        type: "tab.closed",
        tab: BrowserTabRef.make("tab-9"),
        crashed: false,
      });
      yield* onServer.flush;
      assert.deepStrictEqual(yield* tokens(desktop), ["https://app.x.test=t1"]);
    }).pipe(Effect.scoped),
  );

  it.effect("a site's storage reaches the other hosts, the origin a tab opens first", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const b = yield* host(EVENTS, "store-b-0000000000");
      const onA = yield* attach(signIns, a);
      const onB = yield* attach(signIns, b);
      const saved = stored("https://app.x.test", "t1");
      yield* siteKeeps(a, onA, saved);
      assert.deepStrictEqual(yield* b.storage, [saved]);

      yield* onB.detach;
      const renewed = stored("https://app.x.test", "t2");
      yield* siteKeeps(a, onA, renewed);
      // B's page reports what it still keeps, from before: the jar's newer
      // storage wins over it, whichever comes first.
      const again = yield* attach(signIns, b);
      yield* again.event({ type: "storage.changed", origins: [saved.origin] });
      yield* again.prepare(`${saved.origin}/inbox`);
      assert.deepStrictEqual(yield* b.storage, [renewed]);
      assert.deepStrictEqual(yield* a.storage, [renewed]);
    }).pipe(Effect.scoped),
  );

  it.effect("an origin whose databases a host cannot read is left as it is, on both sides", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const kept: BrowserOriginStorage = {
        ...stored("https://app.x.test", "t1"),
        indexedDb: [{ name: "auth", version: 1, stores: [] }],
      };
      yield* signIns.bringIn({
        cookies: [],
        origins: [kept],
        sites: [],
      });
      const server = yield* host({ ...READ_ONLY_AGAIN, indexedDb: true });
      const onServer = yield* attach(signIns, server);
      yield* onServer.prepare(`${kept.origin}/`);
      assert.deepStrictEqual(yield* server.storage, [kept]);

      // The site stores a value the host's read cannot carry, so the host
      // gives the origin without its databases, as often as it is read.
      const unreadable = stored(kept.origin, "t2");
      yield* server.siteStorage(unreadable);
      yield* server.databasesUnreadable(kept.origin);
      yield* visits(onServer, `${kept.origin}/`);
      yield* onServer.flush;
      yield* onServer.flush;
      assert.deepStrictEqual(yield* server.storage, [unreadable]);

      const desktop = yield* host({ ...EVENTS, indexedDb: true }, "store-a-0000000000");
      const onDesktop = yield* attach(signIns, desktop);
      yield* onDesktop.prepare(`${kept.origin}/`);
      assert.deepStrictEqual(yield* desktop.storage, [kept]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a site's databases reach every host that reads them, from wherever they were made",
    () =>
      Effect.gen(function* () {
        const signIns = yield* signInsIn();
        const a = yield* host({ ...EVENTS, indexedDb: true }, "store-a-0000000000");
        const b = yield* host({ ...EVENTS, indexedDb: true }, "store-b-0000000000");
        const c = yield* host(EVENTS, "store-c-0000000000");
        const onA = yield* attach(signIns, a);
        yield* attach(signIns, b);
        yield* attach(signIns, c);
        const saved = { ...stored("https://app.x.test", "t1"), indexedDb: databasesOf(10) };
        yield* siteKeeps(a, onA, saved);
        assert.deepStrictEqual(yield* b.storage, [saved]);
        assert.deepStrictEqual(yield* c.storage, [stored("https://app.x.test", "t1")]);
      }).pipe(Effect.scoped),
  );

  it.effect("databases over a limit stay where they are, and their site is marked", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn(undefined, undefined, { origin: 1_000, total: 1_500 });
      const a = yield* host({ ...EVENTS, indexedDb: true }, "store-a-0000000000");
      const b = yield* host({ ...EVENTS, indexedDb: true }, "store-b-0000000000");
      const onA = yield* attach(signIns, a);
      yield* attach(signIns, b);
      // Over the limit of one origin; within it; within it, but over the
      // limit of them all with the one before.
      const big = { ...stored("https://x.test", "x1"), indexedDb: databasesOf(1_000) };
      const fits = { ...stored("https://y.test", "y1"), indexedDb: databasesOf(600) };
      const late = { ...stored("https://z.test", "z1"), indexedDb: databasesOf(600) };
      for (const [storage, tab] of [
        [big, "tab-1"],
        [fits, "tab-2"],
        [late, "tab-3"],
      ] as const) {
        yield* visits(onA, `${storage.origin}/`, tab);
        yield* siteKeeps(a, onA, storage);
      }

      assert.deepStrictEqual(
        [...(yield* b.storage)].sort((one, other) => one.origin.localeCompare(other.origin)),
        [stored(big.origin, "x1"), fits, stored(late.origin, "z1")],
      );
      assert.deepStrictEqual((yield* sitesOf(signIns)).sites, [
        { site: "x.test", tooBig: true },
        { site: "y.test" },
        { site: "z.test", tooBig: true },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("databases a tab holds back wait alone: a cookie and a sign-out reach the host", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const desktop = yield* host({ ...EVENTS, indexedDb: true }, "store-a-0000000000");
      const server = yield* host({ ...READ_ONLY_AGAIN, indexedDb: true });
      const onDesktop = yield* attach(signIns, desktop);
      yield* attach(signIns, server);
      const app = "https://app.x.test";
      const first = { ...stored(app, "t1"), indexedDb: databasesOf(10) };
      yield* siteKeeps(desktop, onDesktop, first);
      assert.deepStrictEqual(yield* server.storage, [first]);

      // A tab of the app on the server holds its database open.
      yield* server.holdDatabases(app, true);
      const second = { ...stored(app, "t2"), indexedDb: databasesOf(20) };
      yield* siteKeeps(desktop, onDesktop, second);
      assert.deepStrictEqual(yield* server.storage, [first]);

      // Everything else goes on at once.
      yield* siteSets(desktop, onDesktop, cookie("sid", "s1", "y.test"));
      assert.deepStrictEqual(yield* held(server), ["sid=s1"]);
      const other = stored("https://z.test", "z1");
      yield* siteKeeps(desktop, onDesktop, other);
      assert.deepStrictEqual(yield* tokens(server), [`${app}=t1`, "https://z.test=z1"]);
      yield* signIns.signOutSite("y.test");
      assert.deepStrictEqual(yield* held(server), []);

      // Once the tab lets go, the app's origin is written on its own try.
      yield* server.holdDatabases(app, false);
      yield* TestClock.adjust("5 seconds");
      yield* settle;
      assert.deepStrictEqual(
        (yield* server.storage).find((storage) => storage.origin === app),
        second,
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "while an origin waits, its host's other changes count, and its old databases stay",
    () =>
      Effect.gen(function* () {
        const signIns = yield* signInsIn();
        const desktop = yield* host({ ...EVENTS, indexedDb: true }, "store-a-0000000000");
        const server = yield* host({ ...READ_ONLY_AGAIN, indexedDb: true });
        const onDesktop = yield* attach(signIns, desktop);
        const onServer = yield* attach(signIns, server);
        const app = "https://app.x.test";
        const first = { ...stored(app, "t1"), indexedDb: databasesOf(10) };
        yield* siteKeeps(desktop, onDesktop, first);
        yield* server.holdDatabases(app, true);
        const second = { ...stored(app, "t2"), indexedDb: databasesOf(20) };
        yield* siteKeeps(desktop, onDesktop, second);

        // The server's page of the app writes its localStorage: that goes to
        // the jar, and the databases it still holds from before do not.
        yield* visits(onServer, `${app}/`);
        yield* server.siteStorage({ ...first, localStorage: [{ name: "token", value: "t3" }] });
        yield* onServer.flush;
        assert.deepStrictEqual(
          (yield* desktop.storage).find((storage) => storage.origin === app),
          { ...second, localStorage: [{ name: "token", value: "t3" }] },
        );

        // A failed call makes the server be agreed again while the app waits.
        yield* server.failNext("storage.write");
        yield* siteKeeps(desktop, onDesktop, stored("https://z.test", "z1"));
        yield* TestClock.adjust("5 seconds");
        yield* settle;
        assert.include(yield* tokens(server), "https://z.test=z1");

        // A sign-out reached the server while the app waits: signing in to
        // that site again there is taken, not undone as from before it.
        yield* signIns.signOutSite("y.test");
        yield* visits(onServer, "https://y.test/", "tab-2");
        yield* server.siteStorage({ ...stored("https://y.test", "y1"), indexedDb: [] });
        yield* onServer.flush;
        assert.include(yield* tokens(desktop), "https://y.test=y1");
      }).pipe(Effect.scoped),
  );

  it.effect("an origin that waits is tried on its own, not over and over", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const desktop = yield* host({ ...EVENTS, indexedDb: true }, "store-a-0000000000");
      const server = yield* host({ ...READ_ONLY_AGAIN, indexedDb: true });
      const onDesktop = yield* attach(signIns, desktop);
      yield* attach(signIns, server);
      const app = "https://app.x.test";
      yield* siteKeeps(desktop, onDesktop, { ...stored(app, "t1"), indexedDb: databasesOf(10) });
      yield* server.holdDatabases(app, true);
      const newer = { ...stored(app, "t2"), indexedDb: databasesOf(20) };
      yield* siteKeeps(desktop, onDesktop, newer);

      // A failed call makes the server be agreed again: the app is pending
      // with the rest, and the rest is done.
      const other = stored("https://z.test", "z1");
      yield* server.failNext("storage.write");
      yield* siteKeeps(desktop, onDesktop, other);
      yield* TestClock.adjust("5 seconds");
      yield* settle;
      assert.include(yield* tokens(server), "https://z.test=z1");
      const reads = yield* Effect.map(
        server.calls,
        (calls) => calls.filter(({ call }) => call === "storage.read").length,
      );
      yield* settle;
      assert.strictEqual(
        yield* Effect.map(
          server.calls,
          (calls) => calls.filter(({ call }) => call === "storage.read").length,
        ),
        reads,
      );
    }).pipe(Effect.scoped),
  );

  it.effect("an empty read of databases teaches the jar nothing", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const app = "https://app.x.test";
      // A desktop that read no databases agreed on the app's localStorage alone.
      const before = yield* host(EVENTS, "store-a-0000000000");
      const onBefore = yield* attach(signIns, before);
      yield* siteKeeps(before, onBefore, stored(app, "t1"));
      yield* onBefore.detach;
      // Updated, it reads databases now, and its app keeps its sign-in there.
      const desktop = yield* host({ ...EVENTS, indexedDb: true }, "store-a-0000000000");
      const signedIn = { ...stored(app, "t1"), indexedDb: databasesOf(10) };
      yield* desktop.siteStorage(signedIn);
      yield* attach(signIns, desktop);

      // A fresh server browser, whose app has no databases yet, reads it.
      const server = yield* host({ ...READ_ONLY_AGAIN, indexedDb: true });
      const onServer = yield* attach(signIns, server);
      yield* visits(onServer, `${app}/`);
      yield* onServer.flush;
      assert.deepStrictEqual(yield* desktop.storage, [signedIn]);
    }).pipe(Effect.scoped),
  );

  it.effect("signing out of all sites empties every host it can reach, and the jar", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const b = yield* host(EVENTS, "store-b-0000000000");
      const onA = yield* attach(signIns, a);
      yield* attach(signIns, b);
      yield* siteSets(a, onA, cookie("sid", "one", "x.test"), cookie("theme", "dark", "y.test"));
      yield* siteKeeps(a, onA, stored("https://x.test", "t1"));
      // What the jar has not heard of yet goes too.
      yield* b.siteCookies({ set: [cookie("late", "l", "z.test")], removed: [] });
      yield* b.siteStorage(stored("https://z.test", "t9"));
      // A store away now, new to the jar when it comes back.
      const away = yield* host(EVENTS, "store-n-0000000000");
      yield* away.siteCookies({ set: [cookie("sid", "kept", "x.test")], removed: [] });

      yield* signIns.signOut;
      assert.deepStrictEqual(yield* held(a), []);
      assert.deepStrictEqual(yield* held(b), []);
      assert.deepStrictEqual(yield* tokens(a), []);
      assert.deepStrictEqual(yield* tokens(b), []);
      assert.deepStrictEqual(yield* sitesOf(signIns), { status: "ready", sites: [] });

      yield* attach(signIns, away);
      assert.deepStrictEqual(yield* held(away), []);
      assert.deepStrictEqual(yield* held(a), []);
    }).pipe(Effect.scoped),
  );

  it.effect("a store away over 90 days after a sign-out of all comes back empty", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectoryScoped({ prefix: "j3-signins-" });
      const key = newKey();
      const before = yield* signInsIn(folder, key);
      const a = yield* host(EVENTS, "store-a-0000000000");
      const onA = yield* attach(before, a);
      yield* siteSets(a, onA, cookie("sid", "one", "x.test"));
      yield* onA.detach;

      yield* TestClock.adjust("2 days");
      yield* before.signOut;
      yield* TestClock.adjust("98 days");
      // The next start drops what the store held, and keeps its version.
      const signIns = yield* signInsIn(folder, key);
      const b = yield* host(EVENTS, "store-b-0000000000");
      yield* attach(signIns, b);
      yield* attach(signIns, a);
      assert.deepStrictEqual(yield* held(a), []);
      assert.deepStrictEqual(yield* held(b), []);
    }).pipe(Effect.scoped),
  );

  it.effect("signing out of all sites starts an unreadable jar again, and empties its hosts", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectoryScoped({ prefix: "j3-signins-" });
      yield* signInsIn(folder);
      const signIns = yield* signInsIn(folder);
      assert.strictEqual((yield* sitesOf(signIns)).status, "unreadable");

      const a = yield* host(EVENTS, "store-a-0000000000");
      yield* a.siteCookies({ set: [cookie("sid", "one", "x.test")], removed: [] });
      yield* a.siteStorage(stored("https://x.test", "t1"));
      yield* attach(signIns, a);
      assert.deepStrictEqual(yield* held(a), ["sid=one"]);

      yield* signIns.signOut;
      assert.deepStrictEqual(yield* held(a), []);
      assert.deepStrictEqual(yield* tokens(a), []);
      assert.strictEqual((yield* sitesOf(signIns)).status, "ready");
      // The engine's sign-ins of before, still to move, are from before too.
      yield* signIns.bringIn({ cookies: [cookie("sid", "old", "x.test")], origins: [], sites: [] });
      assert.deepStrictEqual(yield* held(a), []);
      assert.strictEqual(yield* signIns.toBringIn, "done");
    }).pipe(Effect.scoped),
  );

  it.effect("the sign-ins of before are brought in once, without the sites signed out of", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      yield* signIns.signOutSite("x.test");
      yield* signIns.bringIn({
        cookies: [cookie("sid", "old", "x.test"), cookie("sid", "old", "y.test")],
        origins: [stored("https://x.test", "t0"), stored("https://y.test", "t0")],
        sites: ["x.test", "y.test"],
      });
      assert.deepStrictEqual(yield* listed(signIns), ["y.test"]);
      assert.strictEqual(yield* signIns.toBringIn, "done");

      const a = yield* host(EVENTS, "store-a-0000000000");
      yield* attach(signIns, a);
      assert.deepStrictEqual(yield* held(a), ["sid=old"]);
      assert.deepStrictEqual(yield* tokens(a), ["https://y.test=t0"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a linked browser takes and gives the cookies of the sites it shares, and no other",
    () =>
      Effect.gen(function* () {
        const signIns = yield* signInsIn();
        const a = yield* host(EVENTS, "store-a-0000000000");
        const onA = yield* attach(signIns, a);
        yield* siteSets(a, onA, cookie("sid", "j3", "x.test"), cookie("sid", "j3", "y.test"));

        const chrome = yield* host(LINKED, "store-chrome-00000");
        yield* chrome.siteCookies({
          set: [cookie("pref", "dark", "x.test"), cookie("sid", "chrome", "z.test")],
          removed: [],
        });
        const onChrome = yield* attachLinked(signIns, chrome, ["x.test"]);
        // It shares x.test: the jar's cookie of it, and none of y.test's.
        assert.deepStrictEqual(yield* heldBySite(chrome), [
          "x.test pref=dark",
          "x.test sid=j3",
          "z.test sid=chrome",
        ]);
        // Its x.test cookie reaches the other hosts; its z.test one does not.
        assert.deepStrictEqual(yield* heldBySite(a), [
          "x.test pref=dark",
          "x.test sid=j3",
          "y.test sid=j3",
        ]);
        assert.deepStrictEqual(yield* listed(signIns), ["x.test"]);

        // Its sites change: only a shared site's change crosses.
        yield* siteSets(
          chrome,
          onChrome,
          cookie("sid", "new", "x.test"),
          cookie("a", "1", "z.test"),
        );
        assert.deepStrictEqual(yield* heldBySite(a), [
          "x.test pref=dark",
          "x.test sid=new",
          "y.test sid=j3",
        ]);
        yield* siteSets(a, onA, cookie("sid", "again", "y.test"));
        assert.strictEqual(
          (yield* heldBySite(chrome)).some((held) => held.startsWith("y.test")),
          false,
        );
      }).pipe(Effect.scoped),
  );

  it.effect("a cookie a linked browser lacks of a site it does not share is never removed", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const onA = yield* attach(signIns, a);
      yield* siteSets(a, onA, cookie("sid", "j3", "x.test"));

      const chrome = yield* host(LINKED, "store-chrome-00000");
      const onChrome = yield* attachLinked(signIns, chrome, ["x.test"]);
      assert.deepStrictEqual(yield* heldBySite(chrome), ["x.test sid=j3"]);

      // The person stops sharing x.test; Chrome's x.test cookie then goes.
      yield* onChrome.rescope([]);
      yield* settle;
      yield* chrome.siteCookies({ set: [], removed: [keyOfCookie(cookie("sid", "j3", "x.test"))] });
      yield* onChrome.event({
        type: "cookies.changed",
        changes: { set: [], removed: [keyOfCookie(cookie("sid", "j3", "x.test"))] },
      });
      assert.deepStrictEqual(yield* heldBySite(a), ["x.test sid=j3"]);

      // Back later, in the same run of its browser, still without it.
      yield* onChrome.detach;
      yield* attachLinked(signIns, chrome, []);
      assert.deepStrictEqual(yield* heldBySite(a), ["x.test sid=j3"]);
      assert.deepStrictEqual(yield* heldBySite(chrome), []);
    }).pipe(Effect.scoped),
  );

  it.effect("a site a linked browser shares later is brought together both ways", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const onA = yield* attach(signIns, a);
      yield* siteSets(a, onA, cookie("sid", "j3", "y.test"));

      const chrome = yield* host(LINKED, "store-chrome-00000");
      yield* chrome.siteCookies({ set: [cookie("pref", "dark", "y.test")], removed: [] });
      const onChrome = yield* attachLinked(signIns, chrome, ["x.test"]);
      assert.deepStrictEqual(yield* heldBySite(a), ["y.test sid=j3"]);

      yield* onChrome.rescope(["x.test", "y.test"]);
      yield* settle;
      assert.deepStrictEqual(yield* heldBySite(a), ["y.test pref=dark", "y.test sid=j3"]);
      assert.deepStrictEqual(yield* heldBySite(chrome), ["y.test pref=dark", "y.test sid=j3"]);
      // Listed as the sites that hold a sign-in: x.test, shared, holds none yet.
      assert.deepStrictEqual(yield* listed(signIns), ["y.test"]);
    }).pipe(Effect.scoped),
  );

  it.effect("signing out of all sites clears only the shared sites on a linked browser", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const onA = yield* attach(signIns, a);
      yield* siteSets(a, onA, cookie("sid", "j3", "x.test"));

      const chrome = yield* host(LINKED, "store-chrome-00000");
      yield* chrome.siteCookies({ set: [cookie("sid", "chrome", "z.test")], removed: [] });
      yield* attachLinked(signIns, chrome, ["x.test"]);
      assert.deepStrictEqual(yield* heldBySite(chrome), ["x.test sid=j3", "z.test sid=chrome"]);

      yield* signIns.signOut;
      assert.deepStrictEqual(yield* heldBySite(chrome), ["z.test sid=chrome"]);
      assert.deepStrictEqual(yield* heldBySite(a), []);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a site a linked browser stopped sharing unheard of is left as it is, on both sides",
    () =>
      Effect.gen(function* () {
        const signIns = yield* signInsIn();
        const a = yield* host(EVENTS, "store-a-0000000000");
        const onA = yield* attach(signIns, a);
        yield* siteSets(a, onA, cookie("sid", "j3", "x.test"), cookie("sid", "j3", "y.test"));

        const chrome = yield* host(LINKED, "store-chrome-00000");
        let sharing: ReadonlyArray<string> = ["x.test", "y.test"];
        const onChrome = yield* attachLinked(
          signIns,
          chrome,
          sharing,
          readsUnder(chrome, () => sharing),
        );
        assert.deepStrictEqual(yield* heldBySite(chrome), ["x.test sid=j3", "y.test sid=j3"]);
        yield* onChrome.detach;

        // The person stops sharing y.test while the sync is away, and the
        // sync comes back with the sites it last heard of: Chrome's reads
        // leave y.test's cookie out, which is no sign-out.
        sharing = ["x.test"];
        yield* attachLinked(
          signIns,
          chrome,
          ["x.test", "y.test"],
          readsUnder(chrome, () => sharing),
        );
        assert.deepStrictEqual(yield* heldBySite(a), ["x.test sid=j3", "y.test sid=j3"]);
        yield* siteSets(a, onA, cookie("sid", "again", "y.test"));
        assert.deepStrictEqual(yield* heldBySite(chrome), ["x.test sid=j3", "y.test sid=j3"]);
      }).pipe(Effect.scoped),
  );

  it.effect("a partitioned cookie crosses only when the site it is under is shared too", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const onA = yield* attach(signIns, a);
      const under = (value: string, top: string): BrowserCookie => ({
        ...cookie("chat", value, "widget.test"),
        partition: { topLevelSite: `https://${top}`, hasCrossSiteAncestor: false },
      });
      yield* siteSets(a, onA, under("on-x", "x.test"), under("on-y", "y.test"));

      const chrome = yield* host(LINKED, "store-chrome-00000");
      yield* chrome.siteCookies({ set: [under("chrome-on-z", "z.test")], removed: [] });
      yield* attachLinked(signIns, chrome, ["widget.test", "x.test"]);
      assert.deepStrictEqual(yield* held(chrome), ["chat=chrome-on-z", "chat=on-x"]);
      assert.deepStrictEqual(yield* held(a), ["chat=on-x", "chat=on-y"]);
    }).pipe(Effect.scoped),
  );

  it.effect("a site under a private suffix is shared alone, not with its neighbours", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const onA = yield* attach(signIns, a);
      yield* siteSets(
        a,
        onA,
        cookie("sid", "mine", "myapp.vercel.app"),
        cookie("sid", "theirs", "otherapp.vercel.app"),
      );

      const chrome = yield* host(LINKED, "store-chrome-00000");
      yield* attachLinked(signIns, chrome, ["myapp.vercel.app", "vercel.app"]);
      assert.deepStrictEqual(yield* heldBySite(chrome), ["myapp.vercel.app sid=mine"]);
    }).pipe(Effect.scoped),
  );

  it.effect("a linked browser never shares an address or localhost", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const onA = yield* attach(signIns, a);
      yield* siteSets(a, onA, cookie("sid", "j3", "localhost"), cookie("sid", "j3", "127.0.0.1"));

      const chrome = yield* host(LINKED, "store-chrome-00000");
      yield* chrome.siteCookies({ set: [cookie("dev", "chrome", "localhost")], removed: [] });
      yield* attachLinked(signIns, chrome, ["localhost", "127.0.0.1"]);
      assert.deepStrictEqual(yield* heldBySite(chrome), ["localhost dev=chrome"]);
      assert.deepStrictEqual(yield* heldBySite(a), ["127.0.0.1 sid=j3", "localhost sid=j3"]);
    }).pipe(Effect.scoped),
  );

  it.effect("J3's list and sign-out keep each site under a private suffix apart", () =>
    Effect.gen(function* () {
      const signIns = yield* signInsIn();
      const a = yield* host(EVENTS, "store-a-0000000000");
      const onA = yield* attach(signIns, a);
      yield* visits(onA, "https://myapp.vercel.app/", "tab-1");
      yield* visits(onA, "https://otherapp.vercel.app/", "tab-2");
      yield* siteSets(
        a,
        onA,
        cookie("sid", "mine", "myapp.vercel.app"),
        cookie("sid", "theirs", "otherapp.vercel.app"),
      );
      yield* settle;
      assert.deepStrictEqual(yield* listed(signIns), ["myapp.vercel.app", "otherapp.vercel.app"]);

      // A name under the site, as a page's permissions give it, is the site's.
      yield* signIns.signOutSite("www.myapp.vercel.app");
      assert.deepStrictEqual(yield* heldBySite(a), ["otherapp.vercel.app sid=theirs"]);
      assert.deepStrictEqual(yield* listed(signIns), ["otherapp.vercel.app"]);
    }).pipe(Effect.scoped),
  );

  it.effect("a jar from before 0.21 lists the sites under a private suffix it kept as one", () =>
    Effect.gen(function* () {
      const older = yield* olderJar({ listed: ["vercel.app"] });
      const signIns = yield* signInsIn(older.folder, older.key);
      const a = yield* host(EVENTS, "store-a-0000000000");
      yield* a.siteCookies({
        set: [
          cookie("sid", "mine", "myapp.vercel.app"),
          cookie("sid", "theirs", "otherapp.vercel.app"),
        ],
        removed: [],
      });
      yield* attach(signIns, a);
      assert.deepStrictEqual(yield* listed(signIns), ["myapp.vercel.app", "otherapp.vercel.app"]);

      yield* signIns.signOutSite("myapp.vercel.app");
      assert.deepStrictEqual(yield* heldBySite(a), ["otherapp.vercel.app sid=theirs"]);
    }).pipe(Effect.scoped),
  );

  it.effect("a sign-out a jar from before 0.21 kept under a private suffix still holds", () =>
    Effect.gen(function* () {
      const older = yield* olderJar({ signedOut: ["vercel.app"] });
      const signIns = yield* signInsIn(older.folder, older.key);
      yield* signIns.bringIn({
        cookies: [cookie("sid", "old", "myapp.vercel.app"), cookie("sid", "old", "y.test")],
        origins: [],
        sites: ["myapp.vercel.app", "y.test"],
      });
      assert.deepStrictEqual(yield* listed(signIns), ["y.test"]);
    }).pipe(Effect.scoped),
  );
});
