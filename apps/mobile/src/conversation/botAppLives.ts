// SPDX-License-Identifier: AGPL-3.0-or-later
import { Cell, type BotAppDataHandle, type J3Client, type Readable } from "@j3-bots/client-runtime";
import {
  appStartHeight,
  type BotAppHost,
  type BotAppPeople,
  type BotAppStatus,
  botAppDocument,
  botAppHost,
  type ConnectorAppDisplay,
  type ConnectorAppDisplayMode,
  connectorAppShell,
} from "@j3-bots/client-runtime/presentation";
import type { Bot, BotAppId, BotAppSummary, BotId } from "@j3-bots/contracts";
import { resolveAvatar } from "@j3-bots/design-tokens";
import type { I18n } from "@j3-bots/i18n";
import { Linking } from "react-native";
import type { PlaceBase } from "./AppStage.tsx";
import {
  closeFrame,
  deliverToFrame,
  frameKey,
  listenToFrame,
  NativeAppFrame,
} from "./appFrames.ts";

// The frames of the person's bot apps (decision 0131) on Android: each in
// its own isolated frame (`appFrames.ts`), inside `connectorAppShell`'s
// sandboxed page, driven by `botAppHost` over the app's records. As a
// connector's app does (`AppStage.tsx`), a frame runs while a view holds
// it and a while after, and moves between the reply, full screen and
// pinned without loading again. It never loads a new version under the
// person: one in view keeps what it shows until Reload, and only reads once
// the new version changed the data's shape; one nobody holds is let go, so
// it takes the new version as it is drawn again.
// docs/architecture/clients.md, "Bot apps".

/** How long an app keeps running after nothing draws it, in ms. */
const KEPT_OUT_OF_VIEW = 20_000;

/** An app as its header names it: from the library once it has loaded, from the entry that showed it before. */
export type BotAppShown = Pick<BotAppSummary, "id" | "name" | "icon" | "madeBy">;

/** What an app asked that waits on the person, in the client's own line under the frame. */
export type BotAppAsk = { readonly id: number } & (
  | { readonly _tag: "message"; readonly text: string; readonly done: (send: boolean) => void }
  | { readonly _tag: "link"; readonly url: URL; readonly done: (open: boolean) => void }
);

export interface LiveBotAppState {
  /** Its frame, once a version is opened: the key of its `NativeAppFrame` and the page it loads. */
  readonly frame: { readonly key: string; readonly page: string } | null;
  /** Why there is no frame for good: the app was deleted, or it cannot be shown here. */
  readonly ended: "gone" | "failed" | null;
  /** The version the frame shows, once opened. */
  readonly version: number | null;
  /** The height it asked for in the reply, within bounds; the last it had while it opens again. */
  readonly height: number;
  /** The height it asked for pinned; null until it did. */
  readonly pinnedHeight: number | null;
  /** The modes it can be shown in here, once it said. */
  readonly modes: ReadonlyArray<ConnectorAppDisplayMode>;
  readonly asks: ReadonlyArray<BotAppAsk>;
  /** Where its data stands, as the app is told. */
  readonly status: BotAppStatus;
  /** A newer version changed the data's shape: the one shown only reads until it is reloaded. */
  readonly stale: boolean;
}

/** A bot app that runs, or opens to run. */
export interface LiveBotApp {
  readonly app: BotAppShown;
  readonly state: Readable<LiveBotAppState>;
  /** Where a view draws it in `mode`, which the app is told while it is shown so. */
  readonly placed: (
    mode: ConnectorAppDisplayMode,
    size: { readonly width: number; readonly height: number },
  ) => void;
  /** Lets the version shown go and opens the app's newest, in a new frame. */
  readonly reload: () => void;
}

/** What the apps reach of where they are drawn. */
export interface BotAppSurroundings {
  readonly client: J3Client;
  readonly base: PlaceBase;
  readonly i18n: I18n;
  /** Every bot, read as an app names an author or its maker. */
  readonly bots: ReadonlyMap<BotId, Bot>;
  /** Shows the app in `mode`, and returns the mode it is shown in now. */
  readonly show: (appId: BotAppId, mode: ConnectorAppDisplayMode) => ConnectorAppDisplayMode;
}

type Size = { readonly width: number; readonly height: number };

/** An app shown other than in the reply. */
interface Staged {
  readonly appId: BotAppId;
  readonly mode: Exclude<ConnectorAppDisplayMode, "inline">;
}

interface Entry {
  readonly live: LiveBotApp;
  readonly state: Cell<LiveBotAppState>;
  holds: number;
  idle: ReturnType<typeof setTimeout> | null;
  host: BotAppHost | null;
  data: BotAppDataHandle | null;
  mode: ConnectorAppDisplayMode;
  readonly sizes: Record<ConnectorAppDisplayMode, Size>;
  /** Counts each opening, so an answer for one let go since is not drawn. */
  opening: number;
  /** The version whose writability was asked, once a newer one is out. */
  checked: number | null;
  /** Whether it is asked if the app takes writes again, once out of the archive. */
  reopening: boolean;
  ended: boolean;
}

const blank: Size = { width: 0, height: 0 };

const displayOf = (entry: Entry): ConnectorAppDisplay => {
  const { width, height } = entry.sizes[entry.mode];
  return entry.mode === "fullscreen"
    ? { mode: "fullscreen", width, height }
    : { mode: entry.mode, width };
};

/** What an app shows before it opens: blank, at the height it last had. */
export const openingState = (appId: BotAppId): LiveBotAppState => ({
  frame: null,
  ended: null,
  version: null,
  height: appStartHeight(appId),
  pinnedHeight: null,
  modes: [],
  asks: [],
  status: "live",
  stale: false,
});

/**
 * The bot apps that run in one place, a conversation or an app's own
 * screen: each from the first view that holds it to `KEPT_OUT_OF_VIEW` after
 * the last one lets go, when it is told it goes and its frame closes once it
 * answered. `unstage` hears of an app that can no longer be shown where it is.
 */
export function botAppLives(first: BotAppSurroundings, unstage: (appId: BotAppId) => void) {
  let surroundings = first;
  const now = () => surroundings;
  const lives = new Cell<ReadonlyMap<BotAppId, LiveBotApp>>(new Map());
  const entries = new Map<BotAppId, Entry>();
  let staged: Staged | null = null;
  // The library is followed while any app runs.
  let following: (() => void) | null = null;

  const publish = () => {
    lives.set(new Map([...entries].map(([appId, entry]) => [appId, entry.live])));
    if (entries.size > 0 && following === null) {
      following = now().client.apps.library.subscribe(() => {
        for (const entry of entries.values()) follow(entry);
      });
    } else if (entries.size === 0 && following !== null) {
      following();
      following = null;
    }
  };

  const summaryOf = (appId: BotAppId): BotAppSummary | null | undefined => {
    const library = now().client.apps.library.get();
    // Undefined until the library loads; null once it no longer has the app.
    return library._tag === "ready"
      ? (library.value.apps.find((app) => app.id === appId) ?? null)
      : undefined;
  };

  const tell = (entry: Entry) =>
    entry.host?.placeChanged({ ...now().base, display: displayOf(entry) });

  /** Lets the frame go: the app is told, and its frame closes and its records go once it answered. */
  const letGo = (entry: Entry, reason: string) => {
    entry.opening += 1;
    const { host, data } = entry;
    const frame = entry.state.get().frame;
    entry.host = null;
    entry.data = null;
    const close = () => {
      if (frame !== null) closeFrame(frame.key);
      data?.release();
    };
    if (host === null) close();
    else void host.teardown(reason).then(close, close);
  };

  const end = (entry: Entry, reason: string) => {
    if (entry.ended) return;
    entry.ended = true;
    if (entry.idle !== null) clearTimeout(entry.idle);
    entries.delete(entry.live.app.id);
    publish();
    letGo(entry, reason);
  };

  /** No frame for good: the app went, or cannot show here. */
  const stop = (entry: Entry, why: "gone" | "failed") => {
    letGo(entry, why === "gone" ? "The app was deleted." : "The app could not be shown.");
    entry.state.update((state) => ({ ...state, frame: null, ended: why, asks: [] }));
    unstage(entry.live.app.id);
  };

  const people = (): BotAppPeople => {
    const { client, i18n, bots } = now();
    const settings = client.settings.get();
    return {
      operator:
        (settings._tag === "ready" ? settings.value.operatorName : null) ?? i18n.t("botApp.you"),
      bot: (botId) => {
        const bot = bots.get(botId);
        return bot === undefined
          ? null
          : { name: bot.profile.name, color: resolveAvatar(bot.profile.avatar).color };
      },
      deletedBot: i18n.t("bot.unknown"),
    };
  };

  const start = (entry: Entry) => {
    const appId = entry.live.app.id;
    if (NativeAppFrame === null) {
      entry.state.update((state) => ({ ...state, ended: "failed" }));
      return;
    }
    const run = (entry.opening += 1);
    void now()
      .client.apps.open(appId)
      .then((result) => {
        if (entry.ended || entry.opening !== run) return;
        if (result._tag !== "opened") {
          stop(entry, result._tag);
          return;
        }
        const { view } = result;
        const document = botAppDocument(view);
        if (document === null) {
          stop(entry, "failed");
          return;
        }
        const { client } = now();
        const key = frameKey(appId);
        const data = client.apps.openData(appId);
        let next = 0;
        const asked = <A>(make: (id: number, done: (answer: A) => void) => BotAppAsk) =>
          new Promise<A>((resolve) => {
            const ask = make((next += 1), (answer) => {
              entry.state.update((state) => ({
                ...state,
                asks: state.asks.filter((other) => other !== ask),
              }));
              resolve(answer);
            });
            entry.state.update((state) => ({ ...state, asks: [...state.asks, ask] }));
          });
        const { madeBy } = view.app;
        const host = botAppHost({
          view,
          place: { ...now().base, display: displayOf(entry) },
          send: (message) => deliverToFrame(key, message),
          data,
          people,
          // Sent only when the person presses Send, as their own message to the bot that made it.
          proposeMessage: (text) =>
            now().bots.has(madeBy)
              ? asked<boolean>((id, done) => ({ _tag: "message", id, text, done })).then((send) =>
                  send
                    ? client
                        .send({ target: { _tag: "conversation", botId: madeBy }, text })
                        .then((sent) => sent._tag === "done")
                    : false,
                )
              : Promise.resolve(false),
          openLink: (url) =>
            asked<boolean>((id, done) => ({ _tag: "link", id, url, done })).then((open) => {
              if (open) void Linking.openURL(url.href).catch(() => undefined);
              return open;
            }),
          setDisplayMode: (mode) => now().show(appId, mode),
          onModes: (modes) => entry.state.update((state) => ({ ...state, modes })),
          // Full screen, it fills the room it has: what it reports there says nothing of the reply.
          onHeight: (height, mode) =>
            entry.state.update((state) =>
              mode === "inline"
                ? { ...state, height }
                : mode === "pip"
                  ? { ...state, pinnedHeight: height }
                  : state,
            ),
          onStatus: (status) => entry.state.update((state) => ({ ...state, status })),
        });
        if (summaryOf(appId)?.archived === true) host.readOnly("archived");
        entry.host = host;
        entry.data = data;
        entry.checked = null;
        listenToFrame(key, {
          message: (message) => host.receive(message),
          failed: () => stop(entry, "failed"),
        });
        entry.state.update((state) => ({
          ...state,
          frame: { key, page: connectorAppShell(document) },
          ended: null,
          version: view.version,
          status: host.status(),
          stale: false,
        }));
        follow(entry);
      });
  };

  /**
   * Starts an app again once the server takes its writes: a frame told that it
   * only reads stays so. Until then it can still be read.
   */
  const reopen = (entry: Entry) => {
    if (entry.reopening) return;
    entry.reopening = true;
    const run = entry.opening;
    void now()
      .client.apps.open(entry.live.app.id)
      .then((result) => {
        entry.reopening = false;
        if (entry.ended || entry.opening !== run) return;
        if (result._tag === "opened" && result.view.writable) entry.live.reload();
      });
  };

  /**
   * Follows the library for one app: deleted, its frame goes; archived, it
   * stops writing, and starts again once it is out of the archive; a newer
   * version out, one nobody holds is let go, and one in view asks whether the
   * version it shows still writes.
   */
  const follow = (entry: Entry) => {
    const appId = entry.live.app.id;
    const summary = summaryOf(appId);
    if (summary === undefined) return;
    if (summary === null) {
      if (entry.state.get().ended === null) stop(entry, "gone");
      return;
    }
    if (summary.archived) entry.host?.readOnly("archived");
    const shown = entry.state.get().version;
    if (shown === null) return;
    if (summary.version <= shown) {
      if (!summary.archived && entry.host?.status() === "read-only") reopen(entry);
      return;
    }
    if (entry.holds === 0) {
      end(entry, "A newer version of the app is out.");
      return;
    }
    if (entry.checked === shown) return;
    entry.checked = shown;
    const run = entry.opening;
    void now()
      .client.apps.open(appId, shown)
      .then((result) => {
        if (entry.ended || entry.opening !== run) return;
        if (result._tag !== "opened" || result.view.writable) return;
        entry.host?.readOnly("stale");
        entry.state.update((state) => ({ ...state, stale: true }));
      });
  };

  const make = (app: BotAppShown): Entry => {
    const state = new Cell<LiveBotAppState>(openingState(app.id));
    const entry: Entry = {
      live: {
        app,
        state,
        placed: (mode, size) => {
          const known = entry.sizes[mode];
          if (known.width === size.width && known.height === size.height) return;
          entry.sizes[mode] = size;
          if (mode === entry.mode) tell(entry);
        },
        reload: () => {
          if (entry.ended) return;
          letGo(entry, "The app is reloading.");
          entry.state.update((current) => ({
            ...current,
            frame: null,
            version: null,
            asks: [],
            stale: false,
          }));
          start(entry);
        },
      },
      state,
      holds: 0,
      idle: null,
      host: null,
      data: null,
      mode: staged?.appId === app.id ? staged.mode : "inline",
      sizes: { inline: blank, fullscreen: blank, pip: blank },
      opening: 0,
      checked: null,
      reopening: false,
      ended: false,
    };
    return entry;
  };

  return {
    lives,
    /** Keeps `app` running until the function it returns is called, and a while after. */
    hold: (app: BotAppShown) => {
      let entry = entries.get(app.id);
      if (entry === undefined) {
        entry = make(app);
        entries.set(app.id, entry);
        publish();
        start(entry);
      }
      const held = entry;
      held.holds += 1;
      if (held.idle !== null) clearTimeout(held.idle);
      held.idle = null;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        held.holds -= 1;
        if (held.holds > 0 || held.ended) return;
        held.idle = setTimeout(() => end(held, "The app scrolled out of view."), KEPT_OUT_OF_VIEW);
      };
    },
    /** Tells every app where it is shown now: `staged`'s app as staged, every other one in the reply. */
    stage: (next: Staged | null) => {
      staged = next;
      for (const entry of entries.values()) {
        const mode = staged?.appId === entry.live.app.id ? staged.mode : "inline";
        if (entry.mode === mode) continue;
        entry.mode = mode;
        // Shown in a mode for the first time, the app is told once its frame is laid out there.
        if (entry.sizes[mode].width > 0) tell(entry);
      }
    },
    /** What the apps reach of where they are as it is now: a new theme or language reaches every app. */
    surround: (next: BotAppSurroundings) => {
      const moved = next.base !== surroundings.base;
      surroundings = next;
      if (moved) for (const entry of entries.values()) tell(entry);
    },
    endAll: () => {
      for (const entry of entries.values()) end(entry, "The app is no longer shown.");
    },
  };
}
