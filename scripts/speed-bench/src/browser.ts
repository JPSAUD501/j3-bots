// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- a tool run by plain Node, outside any Effect program.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { type BrowserContext, type CDPSession, chromium, type Page } from "playwright-core";
import type { Fixture, FixturePaths, Target } from "./fixture.ts";
import type { Samples } from "./report.ts";

// The web client as a person meets it, in Chromium, driven by Playwright:
// a first visit, a return, opening conversations, sending, and coming back
// online, under a profile of network and CPU set over the DevTools protocol.

/** Chromium, as playwright-core installs it, unless `J3_BENCH_CHROMIUM` names another. */
export const chromiumPath = () => {
  const path = process.env["J3_BENCH_CHROMIUM"] ?? chromium.executablePath();
  if (!NodeFS.existsSync(path))
    throw new Error(
      `No Chromium at ${path}. Run \`pnpm exec playwright-core install chromium\`, or set J3_BENCH_CHROMIUM.`,
    );
  return path;
};

/** The client's language in every run, so its sentences, and what they weigh, are the same on every machine. */
export const BROWSER_LOCALE = "en-US";

export interface Profile {
  /** Added to every round trip, in ms. */
  readonly latency: number;
  /** Bytes per second. */
  readonly download: number;
  readonly upload: number;
  /** How many times slower the CPU runs. */
  readonly cpu: number;
}

/**
 * `desktop`: this machine as it is, on loopback. `phone`: a mid-range phone on
 * 4G reaching a home server over Tailscale: 150 ms round trips, 4 Mbit/s down,
 * 1.5 Mbit/s up, a CPU four times slower.
 */
const PROFILES = {
  desktop: null,
  phone: { latency: 150, download: 4_000_000 / 8, upload: 1_500_000 / 8, cpu: 4 },
} as const satisfies Record<string, Profile | null>;
export type ProfileName = keyof typeof PROFILES;
export const isProfileName = (name: string): name is ProfileName => name in PROFILES;

/** A timeline counts as shown once it draws this many new rows: a screenful, or a page of earlier ones begun. */
const SHOWN_ROWS = 8;
/** A conversation's rows, in the timeline. */
const ROWS = "[data-slot='timeline'] [data-seen-id]";
const TIMEOUT = 120_000;

interface RpcProbe {
  readonly tag: string;
  readonly sent: number;
  first: number | null;
  bytes: number;
  /** The `_tag` of the first chunk's first value: `snapshot`, `changed`… */
  kind: string | null;
}

/** What the page records of itself, from the first script it runs. */
interface BenchProbe {
  readonly rpc: Record<string, RpcProbe>;
  readonly longTasks: Array<readonly [start: number, duration: number]>;
  readonly wsCreate: Array<number>;
  readonly wsOpen: Array<number>;
  readonly wsClose: Array<number>;
  shown: number | null;
}

declare global {
  interface Window {
    __bench: BenchProbe;
  }
}

/**
 * Runs in the page before its own scripts: wraps WebSocket to time each RPC
 * from its request to its first answer, and records long tasks.
 */
const probe = () => {
  const bench: BenchProbe = {
    rpc: {},
    longTasks: [],
    wsCreate: [],
    wsOpen: [],
    wsClose: [],
    shown: null,
  };
  window.__bench = bench;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        bench.longTasks.push([entry.startTime, entry.duration]);
    }).observe({ type: "longtask", buffered: true });
  } catch {
    // No long tasks in this browser.
  }
  const field = (value: unknown, key: string): unknown =>
    typeof value === "object" && value !== null && key in value
      ? Object.getOwnPropertyDescriptor(value, key)?.value
      : undefined;
  const Native = window.WebSocket;
  class Probe extends Native {
    readonly #rpc: boolean;
    constructor(url: string | URL, protocols?: string | Array<string>) {
      super(url, protocols);
      this.#rpc = new URL(String(url), location.href).pathname === "/ws";
      if (!this.#rpc) return;
      bench.wsCreate.push(performance.now());
      this.addEventListener("open", () => bench.wsOpen.push(performance.now()));
      this.addEventListener("close", () => bench.wsClose.push(performance.now()));
      this.addEventListener("message", (event: MessageEvent<unknown>) => {
        const at = performance.now();
        if (typeof event.data !== "string") return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          return;
        }
        const messages: ReadonlyArray<unknown> = Array.isArray(parsed) ? parsed : [parsed];
        for (const message of messages) {
          const rpc = bench.rpc[String(field(message, "requestId"))];
          if (rpc === undefined) continue;
          rpc.bytes += event.data.length;
          if (rpc.first !== null) continue;
          rpc.first = at;
          const values = field(message, "values");
          const kind = Array.isArray(values) ? field(values[0], "_tag") : undefined;
          rpc.kind = typeof kind === "string" ? kind : null;
        }
      });
    }
    override send(data: Parameters<WebSocket["send"]>[0]) {
      if (this.#rpc && typeof data === "string") {
        try {
          const message: unknown = JSON.parse(data);
          const tag = field(message, "tag");
          if (field(message, "_tag") === "Request" && typeof tag === "string")
            bench.rpc[String(field(message, "id"))] = {
              tag,
              sent: performance.now(),
              first: null,
              bytes: 0,
              kind: null,
            };
        } catch {
          // Not JSON: not an RPC message.
        }
      }
      super.send(data);
    }
  }
  window.WebSocket = Probe;
};

interface Request {
  readonly url: string;
  bytes: number;
  cached: boolean;
}

/** The requests the page makes from the last `reset`, as the network sees them. */
const recordRequests = (cdp: CDPSession) => {
  const requests = new Map<string, Request>();
  cdp.on("Network.requestWillBeSent", (event) =>
    requests.set(event.requestId, { url: event.request.url, bytes: 0, cached: false }),
  );
  cdp.on("Network.responseReceived", (event) => {
    const request = requests.get(event.requestId);
    if (request !== undefined)
      request.cached = Boolean(event.response.fromDiskCache || event.response.fromServiceWorker);
  });
  cdp.on("Network.requestServedFromCache", (event) => {
    const request = requests.get(event.requestId);
    if (request !== undefined) request.cached = true;
  });
  cdp.on("Network.loadingFinished", (event) => {
    const request = requests.get(event.requestId);
    if (request !== undefined) request.bytes = event.encodedDataLength;
  });
  return { all: () => [...requests.values()], reset: () => requests.clear() };
};

const applyProfile = async (cdp: CDPSession, profile: Profile | null) => {
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: profile?.latency ?? 0,
    downloadThroughput: profile?.download ?? -1,
    uploadThroughput: profile?.upload ?? -1,
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: profile?.cpu ?? 1 });
};

/** Main-thread script time so far, in ms. */
const scriptMs = async (cdp: CDPSession) =>
  1000 *
  ((await cdp.send("Performance.getMetrics")).metrics.find(
    (metric) => metric.name === "ScriptDuration",
  )?.value ?? 0);

const now = (page: Page) => page.evaluate(() => performance.now());
const bench = (page: Page) => page.evaluate(() => window.__bench);
const rpcsOf = (probe: BenchProbe, tag: string, after: number) =>
  Object.values(probe.rpc).filter((rpc) => rpc.tag === tag && rpc.sent >= after);

/** When the roster first showed `count` rows. */
const rosterShown = async (page: Page, count: number) => {
  await page.waitForFunction(
    (count) =>
      document.querySelectorAll("[data-roster-row^='bot:'], [data-roster-row^='room:']").length >=
      count,
    count,
    { polling: "raf", timeout: TIMEOUT },
  );
  return now(page);
};

/** Marks the rows the timeline shows now, so `timelineShown` waits for others. */
const markRows = (page: Page) =>
  page.evaluate((rows) => {
    for (const row of document.querySelectorAll(rows)) row.setAttribute("data-bench-seen", "");
  }, ROWS);

/** When the timeline first showed a screenful of rows `markRows` had not marked. */
const timelineShown = async (page: Page) => {
  await page.waitForFunction(
    ({ rows, shown }) => {
      if (document.querySelectorAll(`${rows}:not([data-bench-seen])`).length < shown) return false;
      window.__bench.shown ??= performance.now();
      return true;
    },
    { rows: ROWS, shown: SHOWN_ROWS },
    { polling: "raf", timeout: TIMEOUT },
  );
  return page.evaluate(() => {
    const shown = window.__bench.shown ?? performance.now();
    window.__bench.shown = null;
    return shown;
  });
};

/** A copy of the paired profile, so every run starts from the same browser. */
const launch = async (paths: FixturePaths) => {
  const copy = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-speed-bench-profile-"));
  NodeFS.cpSync(paths.profile, copy, { recursive: true });
  const context: BrowserContext = await chromium.launchPersistentContext(copy, {
    executablePath: chromiumPath(),
    headless: true,
    viewport: { width: 1280, height: 800 },
    locale: BROWSER_LOCALE,
    serviceWorkers: "allow",
  });
  const page = context.pages()[0] ?? (await context.newPage());
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Performance.enable");
  await page.addInitScript(probe);
  return {
    page,
    cdp,
    close: async () => {
      await context.close();
      NodeFS.rmSync(copy, { recursive: true, force: true });
    },
  };
};

/** One run of every flow, its timings added to `samples` under `name.`. */
export const runFlows = async (
  paths: FixturePaths,
  fixture: Fixture,
  origin: string,
  name: ProfileName,
  samples: Samples,
) => {
  const profile = PROFILES[name];
  const ms = (metric: string, value: number | null) =>
    samples.add(`${name}.${metric}`, "ms", value);
  const { page, cdp, close } = await launch(paths);
  const requests = recordRequests(cdp);
  try {
    // A first visit: no HTTP cache and no service worker; the pairing kept.
    await cdp.send("Network.clearBrowserCache");
    await cdp.send("Storage.clearDataForOrigin", {
      origin,
      storageTypes: "cache_storage,service_workers",
    });
    await applyProfile(cdp, profile);
    await page.goto(`${origin}/`, { waitUntil: "commit" });
    const coldRoster = await rosterShown(page, 20);
    const cold = await bench(page);
    const coldPaint = await page.evaluate(
      () => performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null,
    );
    ms("cold.firstPaint", coldPaint);
    ms("cold.socketOpen", cold.wsOpen[0] ?? null);
    ms("cold.roster", coldRoster);
    ms("cold.script", await scriptMs(cdp));
    const coldRequests = requests.all();
    samples.add(`${name}.cold.requests`, "count", coldRequests.length);
    samples.add(
      `${name}.cold.bytes`,
      "B",
      coldRequests.reduce((sum, request) => sum + request.bytes, 0),
    );
    // The service worker installs the shell, as it does after a first visit.
    await page.waitForTimeout(profile === null ? 4000 : 20_000);

    // A return: the HTTP cache and the service worker in place.
    requests.reset();
    await page.reload({ waitUntil: "commit" });
    const warmRoster = await rosterShown(page, 20);
    const warm = await bench(page);
    ms(
      "warm.firstPaint",
      await page.evaluate(
        () => performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null,
      ),
    );
    ms("warm.socketOpen", warm.wsOpen[0] ?? null);
    ms("warm.roster", warmRoster);
    // The page's metrics start again with the reload.
    ms("warm.script", await scriptMs(cdp));
    samples.add(
      `${name}.warm.networkRequests`,
      "count",
      requests.all().filter((request) => !request.cached).length,
    );

    /** Opens a roster row: when its timeline showed, and when its first frame came. */
    const open = async (target: Target) => {
      await markRows(page);
      const start = await now(page);
      await page.click(`[data-roster-row="${target.key}"]`);
      const shown = await timelineShown(page);
      const subscribe = rpcsOf(await bench(page), "entries.subscribe", start).at(-1);
      return {
        shown: shown - start,
        frame: subscribe?.first == null ? null : subscribe.first - start,
      };
    };
    const opened = async (metric: string, target: Target) => {
      const result = await open(target);
      ms(`open.${metric}`, result.shown);
      ms(`open.${metric}.frame`, result.frame);
      // Until the rest of the snapshot is drawn.
      await page.waitForTimeout(profile === null ? 500 : 1500);
    };
    await opened("big", fixture.big);
    await opened("second", fixture.second);
    await opened("room", fixture.room);
    await opened("bigAgain", fixture.big);

    // Switching: one conversation after another, each as soon as it shows.
    for (const target of fixture.switches) ms("switch", (await open(target)).shown);

    // Earlier messages, a page at a time.
    await open(fixture.big);
    await page.waitForTimeout(profile === null ? 500 : 1500);
    for (let index = 0; index < 5; index++) {
      await markRows(page);
      const start = await now(page);
      await page.getByRole("button", { name: "Show earlier messages" }).click({ timeout: 10_000 });
      ms("earlier", (await timelineShown(page)) - start);
      await page.waitForTimeout(300);
    }

    // Sending: from Enter to the bubble, to the request, to the server's answer.
    const text = `bench message ${Date.now()}`;
    await page.locator("[data-composer]").last().click();
    await page.keyboard.type(text);
    const enter = await now(page);
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      ({ text }) =>
        [...document.querySelectorAll("[data-slot='timeline'] *")].some(
          (element) => element.textContent === text,
        ),
      { text },
      { polling: "raf", timeout: TIMEOUT },
    );
    ms("send.bubble", (await now(page)) - enter);
    await page.waitForFunction(
      (enter) =>
        Object.values(window.__bench.rpc).some(
          (rpc) => rpc.tag === "message.send" && rpc.sent >= enter && rpc.first !== null,
        ),
      enter,
      { polling: 50, timeout: TIMEOUT },
    );
    const send = rpcsOf(await bench(page), "message.send", enter)[0];
    ms("send.request", send === undefined ? null : send.sent - enter);
    ms("send.answer", send?.first == null ? null : send.first - enter);

    // Coming back online after three seconds without a network.
    await cdp.send("Network.emulateNetworkConditions", {
      offline: true,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await page.waitForTimeout(3000);
    const opens = (await bench(page)).wsOpen.length;
    const online = await now(page);
    await applyProfile(cdp, profile);
    await page.waitForFunction(
      ({ online }) => {
        const answered = (tag: string) =>
          Object.values(window.__bench.rpc).some(
            (rpc) => rpc.tag === tag && rpc.sent >= online && rpc.first !== null,
          );
        return answered("roster.subscribe") && answered("entries.subscribe");
      },
      { online },
      { polling: 50, timeout: TIMEOUT },
    );
    const back = await bench(page);
    const reopened = back.wsOpen[opens];
    ms("reconnect.socket", reopened === undefined ? null : reopened - online);
    const roster = rpcsOf(back, "roster.subscribe", online)[0];
    const entries = rpcsOf(back, "entries.subscribe", online)[0];
    ms("reconnect.roster", roster?.first == null ? null : roster.first - online);
    ms("reconnect.entries", entries?.first == null ? null : entries.first - online);
    samples.add(`${name}.reconnect.rosterBytes`, "B", roster === undefined ? null : roster.bytes);
  } finally {
    await close();
  }
};
