// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- the test waits on the page's messages as a frame's would arrive, outside any Effect program.
import {
  type AppRecord,
  AppRecordId,
  type AppWriteOp,
  BotAppId,
  BotAppSlug,
  type BotAppView,
  BotId,
} from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at } from "../../test/fixtures.ts";
import { Cell } from "../Store.ts";
import type { AppDataEvent, AppViewRecord } from "../stores/appData.ts";
import type { AppDataState, AppWriteResult } from "../stores/BotApps.ts";
import { botAppDocument, botAppHost, type BotAppStatus } from "./botApp.ts";
import { BOT_APP_PRELUDE } from "./botAppPrelude.ts";
import type { ConnectorAppPlace, HostMessage } from "./mcpAppHost.ts";

const lia = BotId.make("lia");
const milk = AppRecordId.make("rec_milk00000000");

const view: BotAppView = {
  app: {
    id: BotAppId.make("bapp_shoppinglist0000"),
    madeBy: lia,
    slug: BotAppSlug.make("shopping-list"),
    name: "Shopping list",
    description: null,
    icon: "shopping-basket",
    version: 2,
    note: null,
    pinned: false,
    archived: false,
    createdAt: at("2026-11-01T00:00:00Z"),
    publishedAt: at("2026-11-02T00:00:00Z"),
  },
  version: 2,
  manifest: {
    format: 1,
    name: "Shopping list",
    icon: "shopping-basket",
    collections: { items: { fields: { name: { type: "text" }, done: { type: "boolean" } } } },
  },
  html: "<ul id=list></ul>",
  writable: true,
};

const place: ConnectorAppPlace = {
  appearance: "light",
  locale: "en",
  timeZone: "America/Sao_Paulo",
  platform: "web",
  touch: false,
  hover: true,
  display: { mode: "inline", width: 480 },
  modes: ["inline", "fullscreen", "pip"],
};

const record = (fields: AppRecord["fields"], pending = false): AppViewRecord => ({
  id: milk,
  collection: "items",
  fields,
  rev: 1,
  createdAt: at("2026-11-20T10:00:00Z"),
  updatedAt: at("2026-11-20T10:00:00Z"),
  createdBy: { _tag: "bot", botId: lia },
  updatedBy: { _tag: "operator" },
  pending,
});

/** A host over `base`, with records the test sets and writes it answers. */
const hosted = (base: BotAppView = view) => {
  const sent: Array<HostMessage> = [];
  const state = new Cell<AppDataState>({ phase: "loading", records: new Map() });
  const listeners = new Set<(event: AppDataEvent) => void>();
  const writes: Array<{
    ops: ReadonlyArray<AppWriteOp>;
    answer: (result: AppWriteResult) => void;
  }> = [];
  const statuses: Array<BotAppStatus> = [];
  const host = botAppHost({
    view: base,
    place,
    send: (message) => sent.push(message),
    data: {
      state,
      onChange: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      write: (_version, ops) =>
        new Promise((answer) => {
          writes.push({ ops, answer });
        }),
    },
    people: () => ({
      operator: "Rafa",
      bot: (id) => (id === lia ? { name: "Lia", color: "cobalt" } : null),
      deletedBot: "a deleted bot",
    }),
    proposeMessage: () => Promise.resolve(false),
    openLink: () => Promise.resolve(false),
    setDisplayMode: (mode) => mode,
    onModes: () => {},
    onHeight: () => {},
    onStatus: (status) => statuses.push(status),
  });
  const load = (records: ReadonlyArray<AppViewRecord>, phase: AppDataState["phase"] = "live") =>
    state.set({ phase, records: new Map(records.map((each) => [each.id, each])) });
  const change = (event: AppDataEvent) => {
    for (const listener of listeners) listener(event);
  };
  const ask = (id: string, method: string, params: object = {}) =>
    host.receive({ jsonrpc: "2.0", id, method, params });
  const answerTo = (id: string) =>
    sent.find((message) => "id" in message && message.id === id && !("method" in message));
  const notices = (method: string) =>
    sent.flatMap((message) =>
      "method" in message && message.method === method ? [message.params] : [],
    );
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { host, sent, state, writes, statuses, load, change, ask, answerTo, notices, flush };
};

describe("botAppDocument", () => {
  it("reaches no network, and runs the guard and window.j3 before the bot's markup", () => {
    const document = botAppDocument(view) ?? "";
    expect(document).toContain("connect-src 'none'");
    expect(document).not.toContain("https:");
    expect(document.indexOf('Object.defineProperty(own, "j3"')).toBeLessThan(
      document.indexOf(view.html),
    );
  });

  it("refuses markup the guard could not watch", () => {
    expect(botAppDocument({ html: '<template shadowrootmode="open"></template>' })).toBeNull();
  });
});

describe("botAppHost", () => {
  it("says it has the data extension, and answers the subscription once the records loaded", () => {
    const app = hosted();
    app.ask("init", "ui/initialize", { appCapabilities: { availableDisplayModes: ["inline"] } });
    expect(app.answerTo("init")).toMatchObject({
      result: { hostCapabilities: { experimental: { "j3-bots/data": { version: 1 } } } },
    });
    app.ask("sub", "j3/data/subscribe");
    expect(app.answerTo("sub")).toBeUndefined();
    app.load([record({ name: "Milk" })]);
    expect(app.answerTo("sub")).toMatchObject({
      result: {
        app: { id: view.app.id, name: "Shopping list", version: 2, writable: true },
        viewer: { name: "Rafa" },
        status: "live",
        records: [
          {
            id: milk,
            fields: { name: "Milk" },
            createdAt: "2026-11-20T10:00:00.000Z",
            createdBy: { kind: "bot", name: "Lia", botId: lia },
            updatedBy: { kind: "operator", name: "Rafa" },
            pending: false,
          },
        ],
      },
    });
  });

  it("tells each change with its record alone, and a confirmation with no change", () => {
    const app = hosted();
    app.load([]);
    app.ask("sub", "j3/data/subscribe");
    const drawn = record({ name: "Milk" }, true);
    app.load([drawn]);
    app.change({
      upsert: [drawn],
      remove: [],
      changes: [
        { kind: "put", id: milk, by: { _tag: "operator" }, local: true, fields: drawn.fields },
      ],
    });
    app.change({ upsert: [{ ...drawn, pending: false }], remove: [], changes: [] });
    expect(app.notices("j3/data/changed")).toMatchObject([
      {
        upsert: [{ id: milk, pending: true }],
        remove: [],
        change: { kind: "put", id: milk, by: { kind: "operator" }, local: true },
      },
      { upsert: [{ id: milk, pending: false }], change: null },
    ]);
  });

  it("answers an applied write with the records as they are", async () => {
    const app = hosted();
    app.load([]);
    app.ask("w", "j3/data/write", {
      ops: [{ op: "create", collection: "items", fields: { name: "Milk" } }],
    });
    expect(app.writes.map(({ ops }) => ops)).toEqual([
      [{ op: "create", collection: "items", fields: { name: "Milk" } }],
    ]);
    app.writes[0]?.answer({ _tag: "applied", records: [record({ name: "Milk" })], removed: [] });
    await app.flush();
    expect(app.answerTo("w")).toMatchObject({ result: { records: [{ id: milk }], removed: [] } });
  });

  it("refuses a write with its reason, and turns read-only once the version is stale", async () => {
    const app = hosted();
    app.load([]);
    app.ask("sub", "j3/data/subscribe");
    app.ask("w", "j3/data/write", { ops: [{ op: "remove", id: milk }] });
    app.writes[0]?.answer({ _tag: "refused", reason: "stale", detail: "Published again." });
    await app.flush();
    expect(app.answerTo("w")).toEqual({
      jsonrpc: "2.0",
      id: "w",
      error: { code: -32000, message: "Published again.", data: { reason: "stale" } },
    });
    expect(app.notices("j3/data/status")).toEqual([{ status: "read-only" }]);
    app.ask("again", "j3/data/write", { ops: [{ op: "remove", id: milk }] });
    await app.flush();
    expect(app.writes).toHaveLength(1);
    expect(app.answerTo("again")).toMatchObject({ error: { data: { reason: "stale" } } });
  });

  it("answers writes to an archived app at once, as read-only", async () => {
    const app = hosted({ ...view, app: { ...view.app, archived: true }, writable: false });
    app.load([]);
    app.ask("sub", "j3/data/subscribe");
    expect(app.answerTo("sub")).toMatchObject({
      result: { status: "read-only", app: { writable: false } },
    });
    app.ask("w", "j3/data/write", { ops: [{ op: "remove", id: milk }] });
    await app.flush();
    expect(app.writes).toHaveLength(0);
    expect(app.answerTo("w")).toMatchObject({
      error: { code: -32000, data: { reason: "archived" } },
    });
  });

  it("refuses ops it cannot read without passing them on", async () => {
    const app = hosted();
    app.load([]);
    app.ask("w", "j3/data/write", {
      ops: [{ op: "create", collection: "items", id: "1", fields: {} }],
    });
    await app.flush();
    expect(app.writes).toHaveLength(0);
    expect(app.answerTo("w")).toMatchObject({ error: { code: -32602 } });
  });

  it("says when its data waits for the server, and takes writes meanwhile", () => {
    const app = hosted();
    app.load([]);
    app.ask("sub", "j3/data/subscribe");
    app.load([], "offline");
    app.ask("w", "j3/data/write", { ops: [{ op: "remove", id: milk }] });
    expect(app.notices("j3/data/status")).toEqual([{ status: "offline" }]);
    expect(app.writes).toHaveLength(1);
    app.load([], "live");
    expect(app.statuses).toEqual(["live", "offline", "live"]);
  });

  it("goes read-only when the client finds a newer version changed the collections", () => {
    const app = hosted();
    app.load([]);
    app.ask("sub", "j3/data/subscribe");
    app.host.readOnly("stale");
    expect(app.notices("j3/data/status")).toEqual([{ status: "read-only" }]);
  });

  it("names a deleted author as a deleted bot, and tells every record again in a new theme", () => {
    const app = hosted();
    app.load([{ ...record({}), updatedBy: { _tag: "bot", botId: BotId.make("gone") } }]);
    app.ask("sub", "j3/data/subscribe");
    expect(app.answerTo("sub")).toMatchObject({
      result: { records: [{ updatedBy: { kind: "bot", name: "a deleted bot", botId: "gone" } }] },
    });
    app.host.placeChanged({ ...place, appearance: "dark" });
    expect(app.notices("j3/data/changed")).toMatchObject([
      { upsert: [{ id: milk }], change: null },
    ]);
  });
});

/** What a test reads of `window.j3`, as the bot's script would use it. */
interface J3 {
  readonly ready: Promise<void>;
  readonly status: string;
  readonly collection: (name: string) => {
    readonly records: () => ReadonlyArray<{
      readonly id: string;
      readonly fields: object;
      readonly pending: boolean;
    }>;
    readonly subscribe: (
      listener: (
        records: ReadonlyArray<{ readonly id: string }>,
        change: { readonly kind: string } | null,
      ) => void,
    ) => () => void;
    readonly create: (fields: object) => Promise<{ readonly id: string }>;
  };
}

/** The prelude in a page of its own, talking to a host over `postMessage` as a frame does. */
const page = (base: BotAppView, data: AppDataState) => {
  const app = hosted(base);
  const own: { j3?: J3 } & Record<string, unknown> = {};
  const listeners: Array<(event: { source: unknown; data: unknown }) => void> = [];
  const parent = {
    postMessage: (message: unknown) =>
      queueMicrotask(() => app.host.receive(structuredClone(message))),
  };
  Object.assign(own, {
    parent,
    addEventListener: (
      type: string,
      listener: (event: { source: unknown; data: unknown }) => void,
    ) => {
      if (type === "message") listeners.push(listener);
    },
  });
  // The host's own messages reach the page as its parent's.
  const deliver = () => {
    for (const message of app.sent.splice(0)) {
      for (const listener of listeners)
        listener({ source: parent, data: structuredClone(message) });
    }
  };
  const root = {
    style: { setProperty: () => {}, colorScheme: "" },
    setAttribute: () => {},
    getBoundingClientRect: () => ({ height: 120 }),
  };
  const run = new Function(
    "window",
    "document",
    "requestAnimationFrame",
    "ResizeObserver",
    BOT_APP_PRELUDE,
  );
  run(
    own,
    { documentElement: root, body: null, addEventListener: () => {} },
    queueMicrotask,
    undefined,
  );
  app.state.set(data);
  const settle = async () => {
    for (let round = 0; round < 20; round++) {
      await app.flush();
      deliver();
    }
  };
  return { ...app, own, settle };
};

const item = (id: string, name: string, createdAt: string): AppViewRecord => ({
  ...record({ name }),
  id: AppRecordId.make(id),
  createdAt: at(createdAt),
});

describe("window.j3", () => {
  const ordered: BotAppView = {
    ...view,
    manifest: {
      ...view.manifest,
      collections: {
        items: {
          fields: { name: { type: "text" }, done: { type: "boolean" } },
          order: { field: "name", direction: "asc" },
        },
      },
    },
  };

  it("is ready with the records, in the manifest's order, and tells each change", async () => {
    const records = [
      item("rec_pears0000000", "Pears", "2026-11-20T10:00:00Z"),
      item("rec_apples000000", "Apples", "2026-11-20T11:00:00Z"),
    ];
    const frame = page(ordered, {
      phase: "live",
      records: new Map(records.map((each) => [each.id, each])),
    });
    await frame.settle();
    const j3 = frame.own.j3;
    if (j3 === undefined) throw new Error("No window.j3");
    await j3.ready;
    expect(j3.status).toBe("live");
    const items = j3.collection("items");
    expect(items.records().map((each) => each.id)).toEqual([
      "rec_apples000000",
      "rec_pears0000000",
    ]);
    const seen: Array<[ReadonlyArray<string>, string | null]> = [];
    items.subscribe((list, change) =>
      seen.push([list.map((each) => each.id), change?.kind ?? null]),
    );
    const bread = item("rec_bread0000000", "Bread", "2026-11-20T12:00:00Z");
    // As the store does: the records as drawn first, then the change.
    frame.state.set({
      phase: "live",
      records: new Map([...records, bread].map((each) => [each.id, each])),
    });
    frame.change({
      upsert: [bread],
      remove: [],
      changes: [
        { kind: "put", id: bread.id, by: { _tag: "operator" }, local: false, fields: bread.fields },
      ],
    });
    await frame.settle();
    expect(seen).toEqual([
      [["rec_apples000000", "rec_pears0000000"], null],
      [["rec_apples000000", "rec_bread0000000", "rec_pears0000000"], "put"],
    ]);
  });

  it("creates with an id of its own, and rejects a refused write as a J3WriteError", async () => {
    const frame = page(view, { phase: "live", records: new Map() });
    await frame.settle();
    const j3 = frame.own.j3;
    if (j3 === undefined) throw new Error("No window.j3");
    await j3.ready;
    const made = j3
      .collection("items")
      .create({ name: "Milk" })
      .then(
        () => null,
        (error: unknown) => error,
      );
    await frame.settle();
    const [write] = frame.writes;
    const op = write?.ops[0];
    expect(op?.op === "create" ? op.id : undefined).toMatch(/^rec_[0-9a-z]{16}$/);
    write?.answer({ _tag: "refused", reason: "quota", detail: "Too many records." });
    await frame.settle();
    expect(await made).toMatchObject({
      name: "J3WriteError",
      reason: "quota",
      detail: "Too many records.",
    });
  });
});
