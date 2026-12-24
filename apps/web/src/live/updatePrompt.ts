// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppRelease,
  type ClientSide,
  followServerChannel,
  type J3Client,
  makeUpdatePrompt,
  type Readable,
  offeredRelease,
  serverOffer,
  snoozeStore,
  type UpdatePrompt,
  type UpdatePromptEntry,
  type UpdatePromptInput,
  updatePromptEntry,
  updatePromptShown,
  waitFor,
} from "@j3-bots/client-runtime";
import { useJ3Client, useReadable, useServerUpdate } from "@j3-bots/client-runtime/react";
import { serverUpdateLine } from "@j3-bots/client-runtime/wording";
import type { RosterItem } from "@j3-bots/contracts";
import { releasePage, type UpdateStatus } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import { useEffect, useState } from "react";
import { useI18n } from "../app/context";
import { useUpdateLine } from "../components/AppUpdate";
import type { UpdatePromptView } from "../components/UpdatePrompt";
import {
  desktopAppChannel,
  desktopUpdateStatus,
  installDesktopUpdate,
  useDesktopUpdate,
} from "./appUpdate";
import { desktop } from "./desktop";

// The update prompt on the web and in the desktop app: what this client
// brings to it, and one runner per client, which outlives the screens it is
// shown over (the shell, and the one for a server this app no longer speaks
// with), so an update under way carries on across them.

/**
 * A newer version of the desktop app the operator can take now: downloaded,
 * checked and waiting for its restart, or out for a build that does not
 * install it itself. A browser has none: its page comes with the server.
 */
const appRelease = (status: UpdateStatus | null): AppRelease | null => {
  if (status === null) return null;
  const { phase } = status;
  const page = (version: string) => ({
    version,
    notesUrl: releasePage(version),
    highlights: [],
  });
  switch (phase._tag) {
    case "downloaded":
      return { ...page(phase.version), how: "install" };
    case "released":
      return { ...page(phase.version), how: "download" };
    default:
      return null;
  }
};

/** Bots with a turn under way, which a restart of the server they run on stops. */
const atWork = (roster: ReadonlyArray<RosterItem>): number =>
  roster.filter(
    (item) =>
      item._tag === "bot" &&
      (item.bot.state._tag === "thinking" ||
        item.bot.state._tag === "working" ||
        (item.bot.state._tag === "waiting" && item.bot.state.since !== null)),
  ).length;

/**
 * What this client brings to the prompt: a browser reloads after the
 * server; the desktop app installs itself where its build does, and in
 * local mode its restart stops the bots it runs.
 */
const clientSideOf = (
  status: UpdateStatus | null,
  roster: ReadonlyArray<RosterItem> | null,
): ClientSide => {
  if (desktop === null) return { follow: "reload", app: null, workItStops: 0 };
  const installs = status !== null && status.automatic !== null;
  return {
    follow: installs ? "install" : "none",
    app: appRelease(status),
    // Not read yet, the roster cannot say none are at work.
    workItStops: desktop.mode !== "local" ? 0 : roster === null ? null : atWork(roster),
  };
};

const rosterOf = (j3: J3Client): ReadonlyArray<RosterItem> | null => {
  const synced = j3.roster.get();
  return synced._tag === "ready" ? synced.value : null;
};

const SNOOZE_KEY = "j3:updatePromptSnooze";

/** Whether the desktop app restarts into its own update by itself: its "Update automatically". */
const appAutomatic = (status: UpdateStatus | null): boolean => status?.automatic === true;

/**
 * Tells the desktop app, as it changes, whether the server runs its newest
 * release: the app restarts into its own by itself only after its server
 * (decision 0158).
 */
const reportServerCurrent = (j3: J3Client) => {
  const app = desktop;
  if (app === null) return;
  let last: boolean | null = null;
  const report = () => {
    const current = serverOffer(j3.serverUpdate.view.get())._tag === "current";
    if (current === last) return;
    last = current;
    app.reportServerCurrent(current);
  };
  j3.serverUpdate.view.subscribe(report);
  report();
};

/**
 * Tells the server, once, the update the desktop app just restarted into,
 * with how long each step took (`app.updated`), once its settings are read:
 * only a server whose settings carry `automaticUpdates` knows the event.
 */
const tellAppUpdated = (j3: J3Client) => {
  const app = desktop;
  if (app === null) return;
  void app.takeAppUpdated().then((report) => {
    if (report === null) return;
    let stop: (() => void) | null = null;
    const tell = () => {
      const settings = j3.settings.get();
      if (settings._tag !== "ready") return;
      stop?.();
      stop = null;
      if (settings.value.automaticUpdates !== undefined) {
        j3.recordUsage({ event: "app.updated", properties: report });
      }
    };
    stop = j3.settings.subscribe(tell);
    tell();
  });
};

/**
 * How long the reload after a server's update waits for the changes shown at
 * once meanwhile, as a switch or a deletion, which only this page holds, to
 * reach the server. No longer: this page may not speak the new server's
 * protocol, and then only the reload brings it back.
 */
const RELOAD_WAIT = "10 seconds";

const prompts = new WeakMap<J3Client, UpdatePrompt>();

/** The update prompt's runner for `j3`, made on first use. */
const updatePromptOf = (j3: J3Client): UpdatePrompt => {
  const made = prompts.get(j3);
  if (made !== undefined) return made;
  const side: Readable<ClientSide> = {
    get: () => clientSideOf(desktopUpdateStatus.get(), rosterOf(j3)),
    subscribe: desktopUpdateStatus.subscribe,
  };
  const prompt = makeUpdatePrompt({
    server: j3.serverUpdate,
    client: {
      side,
      update: async (how) => {
        if (how === "install") return installDesktopUpdate();
        await Effect.runPromise(
          waitFor(j3.unanswered, (unanswered) => !unanswered).pipe(
            Effect.timeoutOption(RELOAD_WAIT),
          ),
        );
        // The page comes with the server: loading it again loads the new one.
        window.location.reload();
        return new Promise<never>(() => {});
      },
      openDownload: (url) => {
        window.open(url, "_blank", "noopener");
      },
      check: () => desktop?.checkForUpdates(),
    },
    snooze: snoozeStore({
      get: () => window.localStorage.getItem(SNOOZE_KEY),
      set: (value) =>
        value === null
          ? window.localStorage.removeItem(SNOOZE_KEY)
          : window.localStorage.setItem(SNOOZE_KEY, value),
    }),
    now: Date.now,
  });
  // The app updates on the channel its server is on, kept for as long as the runner.
  if (desktopAppChannel !== null) followServerChannel(j3.serverUpdate.view, desktopAppChannel);
  reportServerCurrent(j3);
  tellAppUpdated(j3);
  prompts.set(j3, prompt);
  return prompt;
};

/** When the next "Later" runs out, so the prompt is looked at again then. */
const useNow = (until: number | null): number => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (until === null || until <= now) return;
    // From the time now, not the last render's: "Later" is often pressed
    // long after it. Timers take at most about 24.8 days; a longer wait
    // looks again then.
    const wait = Math.max(0, Math.min(until - Date.now(), 2 ** 31 - 1));
    const timer = window.setTimeout(() => setNow(Date.now()), wait);
    return () => window.clearTimeout(timer);
  }, [until, now]);
  return now;
};

/** The update prompt as this page shows it, and its quiet entry point. */
export interface UpdatePromptHandle {
  readonly view: UpdatePromptView;
  readonly entry: UpdatePromptEntry | null;
  readonly reopen: () => void;
}

/**
 * The update prompt for the page: what the dialog shows and whether it is
 * in front, with `blocked` when another screen already asks in front.
 */
export function useUpdatePrompt(blocked: boolean): UpdatePromptHandle {
  const j3 = useJ3Client();
  const i18n = useI18n();
  const prompt = updatePromptOf(j3);
  const state = useReadable(prompt.state);
  const serverView = useServerUpdate();
  const roster = useReadable(j3.roster);
  const pairing = useReadable(j3.pairing);
  const update = useDesktopUpdate();
  const status = update?.status ?? null;
  const side = clientSideOf(status, roster._tag === "ready" ? roster.value : null);
  const appLine = useUpdateLine(update);
  const now = useNow(state.snooze?.until ?? null);
  const input: UpdatePromptInput = {
    paired: pairing !== null,
    blocked,
    server: serverOffer(serverView),
    app: side.app,
    appAutomatic: side.follow === "install" && appAutomatic(status),
    now,
  };
  return {
    view: {
      open: updatePromptShown(state, input),
      run: state.run,
      server: offeredRelease(input.server),
      stuck: input.server._tag === "release" ? input.server.stuck : null,
      app: side.app,
      follow: side.follow,
      local: desktop?.mode === "local",
      serverLine: serverUpdateLine(serverView, i18n),
      appLine,
      cancelRestart:
        update !== undefined &&
        status?.phase._tag === "downloaded" &&
        status.phase.restart === "waiting-for-save"
          ? update.cancelRestart
          : null,
      updateNow: prompt.updateNow,
      later: prompt.later,
      stopWork: prompt.stopWork,
      retry: prompt.retry,
      hide: prompt.hide,
    },
    entry: updatePromptEntry(state, input),
    reopen: prompt.reopen,
  };
}
