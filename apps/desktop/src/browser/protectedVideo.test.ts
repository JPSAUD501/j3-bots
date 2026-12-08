// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- The page the watch reaches runs its script in a plain node:vm context, on the platform's timers, which the test's fake clock drives.
import * as NodeVm from "node:vm";
import { assert, describe, it } from "@effect/vitest";
import type { PageCommand, PageListener, PageReach } from "@j3-bots/browser";
import type { ProtectedMediaState } from "@j3-bots/desktop-bridge/protectedMedia";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, vi } from "vite-plus/test";
import {
  LICENSE_WAIT_MS,
  offersAnotherBrowser,
  type ProtectedVideoWatch,
  watchProtectedVideo,
} from "./protectedVideo.ts";

const READY: ProtectedMediaState = { _tag: "ready", version: "4.10.2830.0" };
const MISSING: ProtectedMediaState = { _tag: "failed", reason: "failed" };

describe("when the browser offers another browser for protected video", () => {
  it("offers one wherever Widevine was unavailable because the CDM is not set up", () => {
    for (const platform of ["linux", "win32", "darwin"] as const) {
      for (const signature of ["development", "production"] as const) {
        assert.isTrue(
          offersAnotherBrowser({ failure: "unavailable", cdm: MISSING, platform, signature }),
        );
      }
    }
  });

  it("offers none when Widevine was unavailable with the CDM set up: the page asked for what Chrome lacks too", () => {
    assert.isFalse(
      offersAnotherBrowser({
        failure: "unavailable",
        cdm: READY,
        platform: "linux",
        signature: "development",
      }),
    );
  });

  it("offers one for a refused license only on Windows and macOS with the development signature", () => {
    const refused = (platform: NodeJS.Platform, signature: "development" | "production") =>
      offersAnotherBrowser({ failure: "refused", cdm: READY, platform, signature });
    assert.isTrue(refused("win32", "development"));
    assert.isTrue(refused("darwin", "development"));
    assert.isFalse(refused("win32", "production"));
    assert.isFalse(refused("darwin", "production"));
    assert.isFalse(refused("linux", "development"));
  });

  it("offers none while nothing failed", () => {
    assert.isFalse(
      offersAnotherBrowser({
        failure: null,
        cdm: MISSING,
        platform: "win32",
        signature: "development",
      }),
    );
  });
});

// The browser's EME, as far as the watch's script uses it, written in the
// page's own world: a key system Widevine is supported or not, and a
// session the test drives as a license server would answer it.
const FAKE_EME = `
  globalThis.supported = true;
  class MediaKeyStatusMap {
    #statuses;
    constructor(statuses) { this.#statuses = statuses; }
    forEach(each) { for (const [key, status] of this.#statuses) each(status, key, this); }
  }
  class MediaKeyMessageEvent extends Event {
    #type;
    constructor(name, init) { super(name); this.#type = init.messageType; }
    get messageType() { return this.#type; }
  }
  class MediaKeySession extends EventTarget {
    #statuses = new Map();
    #closed;
    #close;
    answer = "accepted";
    constructor() {
      super();
      this.#closed = new Promise((resolve) => { this.#close = resolve; });
    }
    get keyStatuses() { return new MediaKeyStatusMap(this.#statuses); }
    get closed() { return this.#closed; }
    update() {
      return this.answer === "accepted" ? Promise.resolve() : Promise.reject(new Error("refused"));
    }
    ask() { this.dispatchEvent(new MediaKeyMessageEvent("message", { messageType: "license-request" })); }
    keys(status) { this.#statuses.set("key", status); this.dispatchEvent(new Event("keystatuseschange")); }
    close() { this.#close(); }
  }
  class MediaKeys { createSession() { return new MediaKeySession(); } }
  class MediaKeySystemAccess {
    #keySystem;
    constructor(keySystem) { this.#keySystem = keySystem; }
    get keySystem() { return this.#keySystem; }
    createMediaKeys() { return Promise.resolve(new MediaKeys()); }
  }
  class Navigator {
    requestMediaKeySystemAccess(keySystem) {
      return supported ? Promise.resolve(new MediaKeySystemAccess(keySystem)) : Promise.reject(new Error("unsupported"));
    }
  }
  Object.assign(globalThis, {
    MediaKeyStatusMap, MediaKeyMessageEvent, MediaKeySession, MediaKeys, MediaKeySystemAccess, Navigator,
  });
  globalThis.navigator = new Navigator();
  globalThis.session = (keySystem) =>
    navigator.requestMediaKeySystemAccess(keySystem)
      .then((access) => access.createMediaKeys())
      .then((keys) => keys.createSession());
`;

/** A page the watch reaches: its documents run the watch's script over the fake EME. */
const fakePage = () => {
  const sent: Array<{ readonly session: string; readonly command: PageCommand }> = [];
  const listeners = new Set<PageListener>();
  let binding: string | null = null;
  const reach: PageReach = {
    send: (session, command) => {
      sent.push({ session, command });
      return Promise.resolve({});
    },
    listen: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    release: () => undefined,
    bound: (name) => {
      binding = name;
    },
  };
  const event = (method: string, params: unknown) => {
    for (const listener of listeners) listener.event("", method, params);
  };
  /** A new document: what the watch's script and the page then do in it. */
  const document = () => {
    event("Runtime.executionContextsCleared", {});
    const name = binding;
    const script = sent.find(
      (each) => each.command.method === "Page.addScriptToEvaluateOnNewDocument",
    )?.command;
    if (name === null || script?.method !== "Page.addScriptToEvaluateOnNewDocument") {
      throw new Error("The watch installed nothing");
    }
    const page = NodeVm.createContext({
      EventTarget,
      Event,
      // The host's timers, read when called, so the test's fake clock drives them.
      setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
      clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
      [name]: (payload: string) => event("Runtime.bindingCalled", { name, payload }),
    });
    NodeVm.runInContext(FAKE_EME, page);
    NodeVm.runInContext(script.params.source, page);
    return {
      run: <A>(code: string): A => NodeVm.runInContext(code, page),
      hasBinding: () => NodeVm.runInContext(`typeof globalThis[${JSON.stringify(name)}]`, page),
      /** What the page itself could tell the host, as the binding is the page's to call if it finds it. */
      tell: (payload: string) => event("Runtime.bindingCalled", { name, payload }),
    };
  };
  return { reach, document };
};

/** Lets the page's promises settle. */
const settle = () => Effect.promise(() => vi.advanceTimersByTimeAsync(0));

const watched = (counts: () => boolean = () => true) =>
  Effect.gen(function* () {
    const page = fakePage();
    let changes = 0;
    const watch: ProtectedVideoWatch = yield* watchProtectedVideo({
      reach: page.reach,
      counts,
      changed: () => {
        changes += 1;
      },
    });
    return { page, watch, changes: () => changes };
  });

describe("the watch of a tab's protected video", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.effect("takes its binding off the page before the page runs", () =>
    Effect.gen(function* () {
      const { page } = yield* watched();
      assert.strictEqual(page.document().hasBinding(), "undefined");
    }),
  );

  it.effect("sees Widevine unavailable, and nothing for another key system", () =>
    Effect.gen(function* () {
      const { page, watch, changes } = yield* watched();
      const document = page.document();
      document.run("supported = false; session('org.w3.clearkey').catch(() => {})");
      yield* settle();
      assert.isNull(watch.failure());
      document.run("session('com.widevine.alpha').catch(() => {})");
      yield* settle();
      assert.strictEqual(watch.failure(), "unavailable");
      assert.strictEqual(changes(), 1);
    }),
  );

  it.effect("sees a license refused when the page hands the browser a bad answer", () =>
    Effect.gen(function* () {
      const { page, watch } = yield* watched();
      const document = page.document();
      document.run(
        "session('com.widevine.alpha').then((s) => { s.answer = 'bad'; s.ask(); return s.update(new Uint8Array()); }).catch(() => {})",
      );
      yield* settle();
      assert.strictEqual(watch.failure(), "refused");
    }),
  );

  it.effect("sees a license refused when no key comes in time, and nothing before", () =>
    Effect.gen(function* () {
      const { page, watch } = yield* watched();
      page.document().run("session('com.widevine.alpha').then((s) => s.ask())");
      yield* settle();
      yield* Effect.promise(() => vi.advanceTimersByTimeAsync(LICENSE_WAIT_MS - 1));
      assert.isNull(watch.failure());
      yield* Effect.promise(() => vi.advanceTimersByTimeAsync(1));
      assert.strictEqual(watch.failure(), "refused");
    }),
  );

  it.effect("sees a license that came: the page plays, whatever else failed", () =>
    Effect.gen(function* () {
      const { page, watch } = yield* watched();
      const document = page.document();
      document.run("session('com.widevine.alpha').then((s) => { s.ask(); s.keys('usable'); })");
      yield* settle();
      yield* Effect.promise(() => vi.advanceTimersByTimeAsync(LICENSE_WAIT_MS));
      assert.isNull(watch.failure());
      document.run("supported = false; session('com.widevine.alpha').catch(() => {})");
      yield* settle();
      assert.isNull(watch.failure());
    }),
  );

  it.effect("starts each new document with nothing failed", () =>
    Effect.gen(function* () {
      const { page, watch } = yield* watched();
      page.document().run("supported = false; session('com.widevine.alpha').catch(() => {})");
      yield* settle();
      assert.strictEqual(watch.failure(), "unavailable");
      page.document();
      assert.isNull(watch.failure());
    }),
  );

  it.effect("takes nothing a document tells while a bot is on the tab", () =>
    Effect.gen(function* () {
      let bot = true;
      const { page, watch } = yield* watched(() => !bot);
      const document = page.document();
      document.run("supported = false; session('com.widevine.alpha').catch(() => {})");
      yield* settle();
      assert.isNull(watch.failure());
      bot = false;
      document.run("session('com.widevine.alpha').catch(() => {})");
      yield* settle();
      assert.strictEqual(watch.failure(), "unavailable");
    }),
  );

  it.effect("takes nothing that lacks the watch's nonce", () =>
    Effect.gen(function* () {
      const { page, watch } = yield* watched();
      const document = page.document();
      document.tell("refused");
      document.tell("0123 refused");
      assert.isNull(watch.failure());
    }),
  );
});
