// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppDataEvent,
  type AppDataState,
  type AppViewRecord,
  type BotAppDataHandle,
  Cell,
  diffViews,
} from "@j3-bots/client-runtime";
import {
  type AppFields,
  type AppRecord,
  AppRecordId,
  type AppWriteOp,
  BotAppId,
  type BotAppManifest,
  type BotAppSummary,
  type BotAppVersion,
  BotAppSlug,
  BotId,
  type BotAppView,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import type { BotAppAccess, BotAppServer } from "../components/apps/access";
import { ids, SAMPLE_NOW } from "./sample";

// The bot apps of the sample team: a shopping list Juniper keeps with the
// person, a scoreboard Scout made, and a pantry log whose bot was deleted
// and which the person archived. Their records live in memory, so a change
// shows at once and is gone with the page.

const minutesAgo = (minutes: number) =>
  DateTime.makeUnsafe(DateTime.toEpochMillis(SAMPLE_NOW) - minutes * 60_000);

export const sampleAppIds = {
  shopping: BotAppId.make("bapp_shopping0000000000"),
  scores: BotAppId.make("bapp_scores000000000000"),
  pantry: BotAppId.make("bapp_pantry000000000000"),
};

/** A bot deleted since it made the pantry log. */
const retired = BotId.make("retired-bot");

const summary = (
  id: BotAppId,
  madeBy: BotId,
  slug: string,
  fields: Pick<BotAppSummary, "name" | "icon" | "version" | "note" | "pinned" | "archived">,
  publishedMinutesAgo: number,
): BotAppSummary => ({
  id,
  madeBy,
  slug: BotAppSlug.make(slug),
  description: null,
  createdAt: minutesAgo(publishedMinutesAgo + 60 * 24 * 3),
  publishedAt: minutesAgo(publishedMinutesAgo),
  ...fields,
});

/** The library, most recently published first. */
export const sampleBotApps: ReadonlyArray<BotAppSummary> = [
  summary(
    sampleAppIds.shopping,
    ids.juniper,
    "shopping-list",
    {
      name: "Shopping list",
      icon: "shopping-cart",
      version: 3,
      note: "Each item has a price, and who paid.",
      pinned: true,
      archived: false,
    },
    12,
  ),
  summary(
    sampleAppIds.scores,
    ids.scout,
    "board-games",
    {
      name: "Board games",
      icon: "trophy",
      version: 1,
      note: null,
      pinned: false,
      archived: false,
    },
    60 * 26,
  ),
  summary(
    sampleAppIds.pantry,
    retired,
    "pantry",
    { name: "Pantry", icon: "package", version: 2, note: null, pinned: false, archived: true },
    60 * 24 * 9,
  ),
];

const manifest: BotAppManifest = {
  format: 1,
  name: "Shopping list",
  icon: "shopping-cart",
  collections: {
    items: {
      fields: {
        name: { type: "text", required: true, maxLength: 80 },
        done: { type: "boolean", default: false },
      },
      order: { field: "createdAt", direction: "asc" },
    },
  },
};

/**
 * One document for every sample app: a list the person adds to and ticks
 * off, through `window.j3`, drawn in the theme's colors.
 */
const listHtml = (title: string) => `<!doctype html>
<html><head><style>
  body { margin: 0; padding: 14px 16px; font: 14px/1.4 var(--font-sans, system-ui); color: var(--color-text-primary, inherit); }
  h1 { font-size: 15px; margin: 0 0 10px; }
  ul { list-style: none; margin: 0 0 10px; padding: 0; }
  li { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--color-border-primary, #ddd); }
  li.done span { text-decoration: line-through; opacity: .6; }
  small { margin-inline-start: auto; opacity: .7; }
  form { display: flex; gap: 8px; }
  input[type=text] { flex: 1; padding: 6px 8px; border-radius: 8px; border: 1px solid var(--color-border-primary, #ccc); background: transparent; color: inherit; }
  button { padding: 6px 12px; border-radius: 8px; border: 0; background: var(--color-text-primary, #222); color: var(--color-background-primary, #fff); }
</style></head><body>
<h1>${title}</h1>
<ul id="list"></ul>
<form id="add"><input type="text" name="name" placeholder="Add an item" autocomplete="off"><button>Add</button></form>
<script>
  const items = j3.collection("items");
  const list = document.getElementById("list");
  items.subscribe((records) => {
    list.replaceChildren(...records.map((record) => {
      const li = document.createElement("li");
      li.className = record.fields.done ? "done" : "";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = record.fields.done === true;
      box.disabled = j3.status === "read-only";
      box.onchange = () => items.update(record.id, { done: box.checked }).catch(() => {});
      const name = document.createElement("span");
      name.textContent = record.fields.name;
      const who = document.createElement("small");
      who.textContent = record.updatedBy.name;
      who.style.color = record.updatedBy.color;
      li.append(box, name, who);
      return li;
    }));
  });
  document.getElementById("add").onsubmit = (event) => {
    event.preventDefault();
    const field = event.target.elements.name;
    const name = field.value.trim();
    if (name !== "") items.create({ name, done: false }).catch(() => {});
    field.value = "";
  };
</script>
</body></html>`;

const record = (id: string, fields: AppFields, by: BotId | null, minutes: number): AppRecord => ({
  id: AppRecordId.make(id),
  collection: "items",
  fields,
  rev: 1,
  createdAt: minutesAgo(minutes),
  updatedAt: minutesAgo(minutes),
  createdBy: by === null ? { _tag: "operator" } : { _tag: "bot", botId: by },
  updatedBy: by === null ? { _tag: "operator" } : { _tag: "bot", botId: by },
});

const startingRecords: Readonly<Record<BotAppId, ReadonlyArray<AppRecord>>> = {
  [sampleAppIds.shopping]: [
    record("rec_milk00000000", { name: "Milk", done: false }, ids.juniper, 90),
    record("rec_bread0000000", { name: "Sourdough bread", done: true }, null, 70),
    record("rec_lemons000000", { name: "Lemons", done: false }, null, 15),
  ],
  [sampleAppIds.scores]: [
    record("rec_catan0000000", { name: "Catan: Ana 10, Bruno 8", done: true }, ids.scout, 60 * 26),
  ],
  [sampleAppIds.pantry]: [
    record("rec_rice00000000", { name: "Rice", done: false }, retired, 60 * 24 * 9),
  ],
};

const versions = (app: BotAppSummary): ReadonlyArray<BotAppVersion> =>
  Array.from({ length: app.version }, (_, index) => {
    const version = app.version - index;
    return {
      version,
      note: version === app.version ? app.note : version === 2 ? "Items can be ticked off." : null,
      publishedAt: minutesAgo(12 + index * 60 * 24),
      migrated: version === 3,
      // Another bot published the second version of an app it did not make.
      publishedBy: version === 2 && app.madeBy !== ids.scout ? ids.scout : app.madeBy,
      restoresData: version < 3 && app.version >= 3 ? true : null,
    };
  });

const asView = (records: ReadonlyArray<AppRecord>): ReadonlyMap<AppRecordId, AppViewRecord> =>
  new Map(records.map((each) => [each.id, { ...each, pending: false }]));

/** Applies a write as the server would, by the person, at the sample's moment. */
const applied = (
  records: ReadonlyMap<AppRecordId, AppViewRecord>,
  ops: ReadonlyArray<AppWriteOp>,
): Map<AppRecordId, AppViewRecord> => {
  const next = new Map(records);
  const operator = { _tag: "operator" } as const;
  let made = 0;
  for (const op of ops) {
    if (op.op === "create") {
      const id = op.id ?? AppRecordId.make(`rec_sample${String(++made).padStart(6, "0")}`);
      next.set(id, {
        id,
        collection: op.collection,
        fields: op.fields,
        rev: 1,
        createdAt: SAMPLE_NOW,
        updatedAt: SAMPLE_NOW,
        createdBy: operator,
        updatedBy: operator,
        pending: false,
      });
      continue;
    }
    const was = next.get(op.id);
    if (was === undefined) continue;
    if (op.op === "remove") {
      next.delete(op.id);
      continue;
    }
    const fields =
      op.op === "patch"
        ? { ...was.fields, ...op.fields }
        : {
            ...was.fields,
            [op.field]:
              (typeof was.fields[op.field] === "number" ? Number(was.fields[op.field]) : 0) + op.by,
          };
    next.set(op.id, {
      ...was,
      fields,
      rev: was.rev + 1,
      updatedAt: SAMPLE_NOW,
      updatedBy: operator,
    });
  }
  return next;
};

/** One app's records, held in memory while the page lives. */
const dataOf = (appId: BotAppId): BotAppDataHandle => {
  const state = new Cell<AppDataState>({
    phase: "live",
    records: asView(startingRecords[appId] ?? []),
  });
  const listeners = new Set<(event: AppDataEvent) => void>();
  return {
    state,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    write: (_version, ops) => {
      const before = state.get().records;
      const after = applied(before, ops);
      state.set({ phase: "live", records: after });
      const event = diffViews(before, after, true);
      for (const listener of listeners) listener(event);
      const touched = ops.flatMap((op) =>
        op.op === "create" || op.op === "remove" ? [] : [op.id],
      );
      return Promise.resolve({
        _tag: "applied",
        records: [...after.values()].filter(
          (each) => !before.has(each.id) || touched.includes(each.id),
        ),
        removed: ops.flatMap((op) => (op.op === "remove" ? [op.id] : [])),
      });
    },
    release: () => {},
  };
};

/**
 * The sample's bot apps, over `library`, the apps as they are now, and
 * `change`, which changes one of them as the server would.
 */
export function sampleBotAppServer(
  library: () => ReadonlyArray<BotAppSummary>,
  change: (appId: BotAppId, apply: (app: BotAppSummary) => BotAppSummary | null) => void,
): BotAppServer {
  const held = new Map<BotAppId, BotAppDataHandle>();
  const find = (appId: BotAppId) => library().find((app) => app.id === appId) ?? null;
  return {
    platform: "web",
    open: (appId, version) => {
      const app = find(appId);
      if (app === null) return Promise.resolve({ _tag: "gone" });
      const view: BotAppView = {
        app,
        version: version ?? app.version,
        manifest: { ...manifest, name: app.name, icon: app.icon },
        html: listHtml(app.name),
        writable: !app.archived && (version === undefined || version === app.version),
      };
      return Promise.resolve({ _tag: "opened", view });
    },
    data: (appId) => {
      const known = held.get(appId);
      if (known !== undefined) return known;
      const made = dataOf(appId);
      held.set(appId, made);
      return made;
    },
    operatorName: () => "Sam",
    sendMessage: () => Promise.resolve(true),
    openLink: () => {},
    update: (appId, changes) => {
      change(appId, (app) => ({
        ...app,
        ...(changes.archived === undefined ? {} : { archived: changes.archived }),
        // Archiving unpins it, as the server does.
        pinned: changes.archived === true ? false : (changes.pinned ?? app.pinned),
      }));
      return Promise.resolve(true);
    },
    remove: (appId) => {
      change(appId, () => null);
      return Promise.resolve(true);
    },
    versions: (appId) => {
      const app = find(appId);
      return Promise.resolve(app === null ? null : versions(app));
    },
    restore: (appId, version) => {
      change(appId, (app) => ({
        ...app,
        version: app.version + 1,
        note: `Version ${version} again.`,
      }));
      return Promise.resolve(true);
    },
    // A browser's page: an app has no window of its own.
    openWindow: null,
  };
}

/** The sample's apps where nothing changes them and nothing opens the Apps page. */
export const sampleBotAppAccess: BotAppAccess = {
  ...sampleBotAppServer(
    () => sampleBotApps,
    () => {},
  ),
  show: () => {},
};
