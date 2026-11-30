// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppAuthor,
  type AppRecordId,
  AppWriteOps,
  type AppWriteOp,
  type AppWriteRefusal,
  type BotAppView,
  type BotId,
  connectorAppContentPolicy,
  visualEscapesGuard,
} from "@j3-bots/contracts";
import { type BotColor, botPalette, stockPalette } from "@j3-bots/design-tokens";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Readable } from "../Store.ts";
import type { AppChange, AppDataEvent, AppViewRecord } from "../stores/appData.ts";
import type { AppDataState, AppWriteResult } from "../stores/BotApps.ts";
import { BOT_APP_PRELUDE } from "./botAppPrelude.ts";
import {
  type ConnectorAppDisplayMode,
  type ConnectorAppPlace,
  DENIED,
  type HostMessage,
  INTERNAL_ERROR,
  INVALID_PARAMS,
  mcpAppHost,
  type RequestId,
} from "./mcpAppHost.ts";
import { PAGE_GUARD } from "./visual.ts";

/**
 * A bot app drawn (decision 0131): its document, and the host side of the
 * `j3-bots/data` extension of MCP Apps it speaks, over the core every app
 * shares (`mcpAppHost.ts`). `docs/architecture/clients.md`, "Bot apps".
 */

/** The extension a bot app's host says it has, under `hostCapabilities.experimental`. */
export const BOT_APP_DATA_EXTENSION = "j3-bots/data";

// Before the bot's own markup, so a bare app reads as J3 Bots does: the
// theme's type and colors, through the variables the prelude sets.
//
// Form controls take them too. Chromium gives a button or a field the
// system's font and colors, not the page's, so a control an app left bare
// spoke another type and kept the system's colors in either theme, and one
// it gave only a dark background had a black label on it. A button is the
// inverse pair, as J3 Bots' own main action is, so a background an app sets
// alone keeps a light label in the light theme. A field is the page's
// background and text, with the theme's border and placeholder. Each rule
// is in `:where`, of no specificity, and comes first: any rule of the bot's
// that sets the same property wins.
const BUTTONS = "button,input:is([type=button],[type=submit],[type=reset])";
const FIELDS =
  "input:not([type=button],[type=submit],[type=reset],[type=checkbox],[type=radio],[type=range],[type=color],[type=file]),select,textarea";
const BASE_STYLE =
  "html{color-scheme:light dark}" +
  "body{margin:0;font-family:var(--font-sans);font-size:var(--font-text-md-size);" +
  "line-height:var(--font-text-md-line-height);color:var(--color-text-primary);background:transparent}" +
  ":where(button,input,select,textarea){font:inherit;color:inherit;accent-color:var(--color-background-inverse)}" +
  `:where(${BUTTONS}){background:var(--color-background-inverse);color:var(--color-text-inverse);` +
  "border:1px solid transparent;border-radius:8px}" +
  `:where(:is(${BUTTONS}):disabled){background:var(--color-background-disabled);color:var(--color-text-disabled)}` +
  `:where(${FIELDS}){background:var(--color-background-primary);color:var(--color-text-primary);` +
  "border:1px solid var(--color-border-primary);border-radius:8px}" +
  ":where(input,textarea)::placeholder{color:var(--color-text-tertiary);opacity:1}";

/**
 * A version of a bot app, ready for the client's app page (the same as a
 * connector's, `CONNECTOR_APP_FRAME_PATH`) or Android's shell: a policy that
 * reaches no network at all, the guard, the base style and `window.j3`
 * (`BOT_APP_PRELUDE`), then the bot's document. They come before any of it,
 * so they run first. Null when the markup holds what the guard could not
 * watch (`visualEscapesGuard`): the client shows that it could not show it.
 */
export const botAppDocument = (view: Pick<BotAppView, "html">): string | null =>
  visualEscapesGuard(view.html)
    ? null
    : "<!doctype html>" +
      `<meta http-equiv="Content-Security-Policy" content="${connectorAppContentPolicy({
        connectDomains: [],
        resourceDomains: [],
        baseUriDomains: [],
      })}">` +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      `<script>${PAGE_GUARD}</script>` +
      `<style>${BASE_STYLE}</style>` +
      `<script>${BOT_APP_PRELUDE}</script>` +
      view.html;

/**
 * Where an app's data stands, as the app reads it (`j3.status`): `live`,
 * `offline` while writes wait for the server, or `read-only` for a version
 * that takes no writes (archived, published again with other collections,
 * or deleted).
 */
export type BotAppStatus = "live" | "offline" | "read-only";

/** One app's records as the host reads and writes them: `BotApps.data`, as a client holds it. */
export interface BotAppDataPort {
  readonly state: Readable<AppDataState>;
  readonly onChange: (listener: (event: AppDataEvent) => void) => () => void;
  readonly write: (version: number, ops: ReadonlyArray<AppWriteOp>) => Promise<AppWriteResult>;
}

/** Who the app names as a record's author (`Who`): the operator, or a bot as it is now. */
export interface BotAppPeople {
  /** What the operator is called. */
  readonly operator: string;
  /** A bot's name and face's color, or null once it is deleted. */
  readonly bot: (botId: BotId) => { readonly name: string; readonly color: BotColor } | null;
  /** What a deleted bot is called. */
  readonly deletedBot: string;
}

export interface BotAppHostOptions {
  readonly view: BotAppView;
  readonly place: ConnectorAppPlace;
  readonly send: (message: HostMessage) => void;
  readonly data: BotAppDataPort;
  /** Read each time an author is named, so a renamed bot shows. */
  readonly people: () => BotAppPeople;
  /** As for a connector's app (`McpAppHostOptions`). */
  readonly proposeMessage: (text: string) => Promise<boolean>;
  readonly openLink: (url: URL) => Promise<boolean>;
  readonly setDisplayMode: (mode: ConnectorAppDisplayMode) => ConnectorAppDisplayMode;
  readonly onModes: (modes: ReadonlyArray<ConnectorAppDisplayMode>) => void;
  readonly onHeight: (height: number, mode: ConnectorAppDisplayMode) => void;
  /** Where its data stands, each time that changes, for the client's own word on it. */
  readonly onStatus?: (status: BotAppStatus) => void;
}

export interface BotAppHost {
  readonly receive: (data: unknown) => void;
  readonly placeChanged: (place: ConnectorAppPlace) => void;
  /**
   * The version drawn takes no more writes: a newer one changed the
   * collections (`stale`), or the app was archived. It says so to the app,
   * which stays as it is until the client reloads it.
   */
  readonly readOnly: (reason: "stale" | "archived") => void;
  readonly teardown: (reason: string) => Promise<void>;
  readonly status: () => BotAppStatus;
}

const WriteParams = Schema.Struct({ ops: AppWriteOps });
const decodeWrite = Schema.decodeUnknownOption(WriteParams);

/** A record's author as the app reads it. */
type Who = Schema.JsonObject;

const iso = (at: DateTime.Utc) => DateTime.formatIso(at);

/**
 * The host side of a bot app: what every app has (`mcpAppHost`), and the
 * app's records. The app subscribes (`j3/data/subscribe`) and is answered
 * with every record once they have loaded; then it is told each change
 * (`j3/data/changed`), one notification for each change worth telling with
 * that record alone, and where its data stands (`j3/data/status`). A write
 * (`j3/data/write`) is drawn at once, waits while offline, and answers with
 * the records as they are, or as an error with the refusal's reason.
 */
export const botAppHost = (options: BotAppHostOptions): BotAppHost => {
  const { view, data } = options;
  let readOnly: AppWriteRefusal | null = view.writable
    ? null
    : view.app.archived
      ? "archived"
      : "stale";
  let subscribed = false;
  let told: BotAppStatus | null = null;
  const stops: Array<() => void> = [];

  const colorOf = (
    author: AppAuthor,
  ): { readonly name: string; readonly color: string; readonly botId?: BotId } => {
    const place = core.place();
    const people = options.people();
    const palette = place.palette ?? stockPalette(place.appearance);
    if (author._tag === "operator") return { name: people.operator, color: palette.accent };
    const bot = people.bot(author.botId);
    return bot === null
      ? { name: people.deletedBot, color: palette["muted-foreground"], botId: author.botId }
      : { name: bot.name, color: botPalette[bot.color][place.appearance], botId: author.botId };
  };
  const who = (author: AppAuthor): Who => {
    const named = colorOf(author);
    return {
      kind: author._tag,
      name: named.name,
      color: named.color,
      ...(named.botId === undefined ? {} : { botId: named.botId }),
    };
  };
  const recordOf = (record: AppViewRecord): Schema.JsonObject => ({
    id: record.id,
    collection: record.collection,
    fields: { ...record.fields },
    rev: record.rev,
    createdAt: iso(record.createdAt),
    updatedAt: iso(record.updatedAt),
    createdBy: who(record.createdBy),
    updatedBy: who(record.updatedBy),
    pending: record.pending,
  });
  const changeOf = (change: AppChange): Schema.JsonObject => ({
    kind: change.kind,
    id: change.id,
    by: change.by === null ? null : who(change.by),
    local: change.local,
    fields: { ...change.fields },
  });

  const statusOf = (state: AppDataState): BotAppStatus =>
    readOnly !== null || state.phase === "gone"
      ? "read-only"
      : state.phase === "live"
        ? "live"
        : "offline";

  const tellStatus = () => {
    const status = statusOf(data.state.get());
    if (status === told) return;
    told = status;
    options.onStatus?.(status);
    if (subscribed) core.replies.notify("j3/data/status", { status });
  };

  const tellChanges = (event: AppDataEvent) => {
    if (!subscribed) return;
    const { records } = data.state.get();
    const told = new Set<AppRecordId>();
    for (const change of event.changes) {
      told.add(change.id);
      const record = change.kind === "put" ? records.get(change.id) : undefined;
      core.replies.notify("j3/data/changed", {
        upsert: record === undefined ? [] : [recordOf(record)],
        remove: change.kind === "remove" ? [change.id] : [],
        change: changeOf(change),
      });
    }
    const upsert = event.upsert.filter((record) => !told.has(record.id));
    const remove = event.remove.filter((id) => !told.has(id));
    if (upsert.length > 0 || remove.length > 0) {
      core.replies.notify("j3/data/changed", {
        upsert: upsert.map(recordOf),
        remove,
        change: null,
      });
    }
  };

  /** Every record again, as their authors' colors follow the theme. */
  const tellAll = () => {
    if (!subscribed) return;
    const records = [...data.state.get().records.values()];
    if (records.length === 0) return;
    core.replies.notify("j3/data/changed", {
      upsert: records.map(recordOf),
      remove: [],
      change: null,
    });
  };

  const subscribe = (id: RequestId) => {
    const answer = () => {
      const state = data.state.get();
      if (state.phase === "loading") return false;
      subscribed = true;
      const status = statusOf(state);
      if (status !== told) options.onStatus?.(status);
      told = status;
      core.replies.result(id, {
        app: {
          id: view.app.id,
          name: view.app.name,
          version: view.version,
          writable: readOnly === null,
        },
        viewer: { name: options.people().operator },
        collections: view.manifest.collections,
        records: [...state.records.values()].map(recordOf),
        status,
      });
      return true;
    };
    if (subscribed || answer()) return;
    const stop = data.state.subscribe(() => {
      if (answer()) stop();
    });
    stops.push(stop);
  };

  const refuse = (id: RequestId, reason: AppWriteRefusal, detail: string) =>
    core.replies.error(id, DENIED, detail, { reason });

  const write = async (id: RequestId, params: unknown) => {
    const decoded = decodeWrite(params);
    if (Option.isNone(decoded)) return core.replies.error(id, INVALID_PARAMS, "Invalid write");
    if (readOnly !== null) {
      return refuse(
        id,
        readOnly,
        readOnly === "archived"
          ? "The app is archived and takes no changes."
          : "This version of the app is read-only until it is reloaded.",
      );
    }
    if (data.state.get().phase === "gone") return refuse(id, "missing", "The app was deleted.");
    const result = await data.write(view.version, decoded.value.ops);
    switch (result._tag) {
      case "applied":
        return core.replies.result(id, {
          records: result.records.map(recordOf),
          removed: [...result.removed],
        });
      case "refused":
        if (result.reason === "stale" || result.reason === "archived") {
          readOnly = result.reason;
          tellStatus();
        }
        return refuse(id, result.reason, result.detail);
      case "failed":
        return core.replies.error(id, INTERNAL_ERROR, "The write could not reach J3 Bots.");
    }
  };

  const core = mcpAppHost({
    place: options.place,
    send: options.send,
    heightKey: view.app.id,
    hostCapabilities: {
      openLinks: {},
      logging: {},
      message: { text: {} },
      // No network, no nested frame, no device permission.
      sandbox: {
        permissions: {},
        csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] },
      },
      experimental: { [BOT_APP_DATA_EXTENSION]: { version: 1 } },
    },
    hostContext: {},
    proposeMessage: options.proposeMessage,
    openLink: options.openLink,
    setDisplayMode: options.setDisplayMode,
    onModes: options.onModes,
    onHeight: options.onHeight,
    onInitialized: () => {},
    request: (id, method, params) => {
      switch (method) {
        case "j3/data/subscribe":
          subscribe(id);
          return true;
        case "j3/data/write":
          void write(id, params);
          return true;
        default:
          return false;
      }
    },
  });

  stops.push(data.onChange(tellChanges), data.state.subscribe(tellStatus));

  return {
    receive: core.receive,
    placeChanged: (place) => {
      const before = core.place();
      core.placeChanged(place);
      if (before.appearance !== place.appearance || before.palette !== place.palette) tellAll();
    },
    readOnly: (reason) => {
      if (readOnly !== null) return;
      readOnly = reason;
      tellStatus();
    },
    teardown: (reason) => {
      for (const stop of stops.splice(0)) stop();
      return core.teardown(reason);
    },
    status: () => statusOf(data.state.get()),
  };
};
