// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReceivedUpdateRefused } from "@j3-bots/contracts";
import { isRunning, type ServerUpdateView, type UpdateResult } from "./ServerUpdate.ts";

// The update prompt, as a pure model: when the big "Update now" dialog opens
// in front of the app, and what pressing it does, step by step. Where updates
// are automatic (decision 0158), the server and the app update by themselves
// and the dialog opens only when the operator is needed: an update by itself
// that did not go through, or the operator asking from Settings. The server
// goes first and this client follows it, as decision 0051 sets: the server
// updates through its own update (snapshot, health check, rollback), the
// client waits until it answers on the new version, then updates itself, or
// reloads where it comes with the server. A server update that does not end
// on the new version stops the sequence there. With the server current and
// only this app behind, the app's part runs alone. A runner feeds it what the
// server and the app report and the operator's choices, and does only what a
// step returns.

/** A newer release one side can be updated to, and what it brings. */
export interface Release {
  readonly version: string;
  /** Its page, with its notes. */
  readonly notesUrl: string;
  /** Its highlights, from its notes; empty when it has none. */
  readonly highlights: ReadonlyArray<string>;
}

/**
 * What the server brings to the prompt, as this client last read it:
 *
 * - `release`: a release this client can start now; `automatic` when the
 *   server updates itself to it once no bot has work running, and `stuck`
 *   with how its last update to it ended when that did not go through, which
 *   the server does not try again by itself;
 * - `current`: nothing to start, and no update runs; `version` is what the
 *   server runs, null for a server from before the update routes;
 * - `unknown`: not read yet, not answering, or updating.
 *
 * Only a server known to be current lets the app's part run alone.
 */
export type ServerOffer =
  | {
      readonly _tag: "release";
      readonly release: Release;
      readonly automatic: boolean;
      readonly stuck: UpdateResult | null;
    }
  | { readonly _tag: "current"; readonly version: string | null }
  | { readonly _tag: "unknown" };

/** The release a server offers, or null. */
export const offeredRelease = (offer: ServerOffer): Release | null =>
  offer._tag === "release" ? offer.release : null;

/**
 * A newer version of this app: one it installs itself (`install`), or one
 * the operator downloads by hand, as for a build that cannot install it
 * (`download`).
 */
export interface AppRelease extends Release {
  readonly how: "install" | "download";
}

/**
 * How this client follows an update of its server: it installs a newer
 * version of itself when there is one (the desktop app and the Android app
 * where they update themselves), it reloads because it comes with the server
 * (a browser's page), or it does nothing, being updated another way.
 */
export type ClientFollow = "install" | "reload" | "none";

/** What this client brings to the prompt, as its platform reports it now. */
export interface ClientSide {
  readonly follow: ClientFollow;
  /** A newer version of this app ready for the operator; null when there is none. */
  readonly app: AppRelease | null;
  /**
   * How many bots have work running that this client's own restart stops:
   * those of the server it runs, in the desktop app's local mode; 0 elsewhere.
   * Null while it is not known yet, which asks as work that may be running.
   */
  readonly workItStops: number | null;
}

/** What "Update now" set out to do, kept for the steps after the first. */
export interface Plan {
  /** The server's release, or null when the server is current. */
  readonly server: Release | null;
  /** The app's release known when it started, if any. */
  readonly app: AppRelease | null;
  /** How this client follows the server, or updates alone: null when it does nothing. */
  readonly client: "install" | "reload" | null;
}

/** Why the server's part did not end on the new version. */
export type ServerFailure =
  /** The server would not start it. */
  | { readonly _tag: "refused"; readonly reason: ReceivedUpdateRefused["reason"] }
  /** The request to start it did not reach the server. */
  | { readonly _tag: "unreachable" }
  /** It ran and ended elsewhere: rolled back, or failed with its rollback. */
  | { readonly _tag: "ended"; readonly result: UpdateResult }
  /**
   * It ended, but the server does not say it runs `version`: it kept no
   * result, or runs another version than the one its result names.
   */
  | { readonly _tag: "unconfirmed"; readonly version: string }
  /** It started and the server has not answered since, for as long as an update may take. */
  | { readonly _tag: "lost" };

/**
 * Where the sequence stands:
 *
 * - `idle`: nothing started; the prompt opens when something is on offer;
 * - `work-running`: bots have work running that the update would stop,
 *   on the server (`server`) or on this computer (`client`): the operator
 *   stops it or comes back later;
 * - `server`: the server updates, from the request until it answers on the
 *   new version;
 * - `client`: this client updates, or reloads;
 * - `server-failed`, `client-failed`: that part did not go through, and
 *   nothing after it ran;
 * - `done`: the server runs the new version, and this client had nothing to
 *   install.
 *
 * `hidden`: the operator put the dialog aside while the part runs; it comes
 * back when the sequence needs them.
 */
export type Run =
  | { readonly _tag: "idle" }
  | {
      readonly _tag: "work-running";
      readonly side: "server" | "client";
      /** How many bots; null when this client cannot tell yet. */
      readonly runningBots: number | null;
      readonly plan: Plan;
    }
  | { readonly _tag: "server"; readonly plan: Plan; readonly hidden: boolean }
  | { readonly _tag: "client"; readonly plan: Plan; readonly hidden: boolean }
  | { readonly _tag: "server-failed"; readonly plan: Plan; readonly failure: ServerFailure }
  | { readonly _tag: "client-failed"; readonly plan: Plan }
  | { readonly _tag: "done"; readonly plan: Plan };

/**
 * "Later": the prompt stays closed until `until` for exactly these versions.
 * A newer release on either side opens it again sooner.
 */
export interface Snooze {
  readonly until: number;
  readonly server: string | null;
  readonly app: string | null;
}

/** How long "Later" keeps the prompt closed. */
export const SNOOZE_MS = 24 * 60 * 60 * 1000;

export interface Prompt {
  readonly run: Run;
  readonly snooze: Snooze | null;
  /**
   * The operator asked for the dialog, from Settings' "Update now" or the
   * quiet entry point: it opens for what is on offer, an update that would
   * come by itself included, until it is put away.
   */
  readonly asked: boolean;
}

export const initial = (snooze: Snooze | null): Prompt => ({
  run: { _tag: "idle" },
  snooze,
  asked: false,
});

export type PromptEvent =
  /** The operator pressed "Update now" at `now`, with what is on offer at that moment. */
  | {
      readonly _tag: "update-now";
      readonly server: ServerOffer;
      readonly client: ClientSide;
      readonly now: number;
    }
  /** The operator agreed that the update stops the bots' running work. */
  | { readonly _tag: "stop-work" }
  /** The server refused to start. */
  | {
      readonly _tag: "server-refused";
      readonly reason: ReceivedUpdateRefused["reason"];
      readonly runningBots: number | null;
    }
  /** The request to start did not reach the server. */
  | { readonly _tag: "server-unreachable" }
  /**
   * The server's update ended, and the server answered: how it ended, when
   * it kept that, and the version it runs now.
   */
  | {
      readonly _tag: "server-ended";
      readonly result: UpdateResult | null;
      readonly runs: string;
    }
  /** The server's update stopped answering for as long as one may take. */
  | { readonly _tag: "server-lost" }
  /** This client found nothing newer to install. */
  | { readonly _tag: "client-current" }
  /** This client's update did not go through. */
  | { readonly _tag: "client-failed" }
  /** The operator pressed "Try again" at `now`, with what is on offer at that moment. */
  | {
      readonly _tag: "retry";
      readonly server: ServerOffer;
      readonly client: ClientSide;
      readonly now: number;
    }
  /** The operator pressed "Later" at `now`, with the versions on offer then. */
  | {
      readonly _tag: "later";
      readonly now: number;
      readonly server: string | null;
      readonly app: string | null;
    }
  /** The operator put the dialog aside while a part runs, or closed it once it ended. */
  | { readonly _tag: "hide" }
  /** The operator opened it again from its quiet entry point, or from Settings. */
  | { readonly _tag: "reopen" }
  /** The server now runs another version than this client read before. */
  | { readonly _tag: "server-moved" };

export type PromptAction =
  /** Ask the server to update to `version`. */
  | { readonly _tag: "start-server"; readonly version: string; readonly stopWork: boolean }
  /** Update this client: install what is newer, or reload. */
  | { readonly _tag: "update-client"; readonly how: "install" | "reload" }
  /** Open the page the app's new version is downloaded from. */
  | { readonly _tag: "open-download"; readonly url: string }
  /** Look for a newer version of this app now, which follows the server's. */
  | { readonly _tag: "check-client" };

export interface Step {
  readonly next: Prompt;
  readonly action: PromptAction | null;
}

const IDLE: Run = { _tag: "idle" };

const stay = (prompt: Prompt): Step => ({ next: prompt, action: null });

/** Back to nothing under way, the dialog no longer asked for. */
const rest = (prompt: Prompt): Prompt => ({ ...prompt, run: IDLE, asked: false });

/** This client's part, once the server's is over or not needed. */
const clientPart = (
  prompt: Prompt,
  plan: Plan,
  stopWork: boolean,
  workItStops: number | null,
): Step => {
  if (plan.client === null) {
    return stay(plan.server === null ? rest(prompt) : { ...prompt, run: { _tag: "done", plan } });
  }
  if (plan.client === "install" && (workItStops === null || workItStops > 0) && !stopWork) {
    return stay({
      ...prompt,
      run: { _tag: "work-running", side: "client", runningBots: workItStops, plan },
    });
  }
  return {
    next: { ...prompt, run: { _tag: "client", plan, hidden: false } },
    action: { _tag: "update-client", how: plan.client },
  };
};

/** What "Update now" and "Try again" start: the server first, when it has a release. */
const begin = (
  prompt: Prompt,
  event: { readonly server: ServerOffer; readonly client: ClientSide; readonly now: number },
): Step => {
  // Whether the server is behind is not known: nothing starts on a guess.
  if (event.server._tag === "unknown") return stay(prompt);
  const { client } = event;
  const server = offeredRelease(event.server);
  // A build that cannot install itself, with a current server: the
  // operator downloads the new version, and the prompt rests as after "Later".
  if (server === null && client.app?.how === "download") {
    return {
      next: {
        run: IDLE,
        snooze: { until: event.now + SNOOZE_MS, server: null, app: client.app.version },
        asked: false,
      },
      action: { _tag: "open-download", url: client.app.notesUrl },
    };
  }
  const follows = server === null ? client.app !== null : client.follow !== "none";
  const plan: Plan = {
    server,
    app: client.app,
    client: !follows ? null : server === null || client.follow === "install" ? "install" : "reload",
  };
  if (server === null) return clientPart(prompt, plan, false, client.workItStops);
  return {
    next: { ...prompt, run: { _tag: "server", plan, hidden: false } },
    action: { _tag: "start-server", version: server.version, stopWork: false },
  };
};

export const step = (prompt: Prompt, event: PromptEvent): Step => {
  const { run } = prompt;
  switch (event._tag) {
    case "update-now":
      return run._tag === "idle" || run._tag === "done" ? begin(prompt, event) : stay(prompt);
    case "retry":
      switch (run._tag) {
        case "server-failed":
          // The update may have gone through after this client lost sight of it.
          if (
            event.server._tag === "current" &&
            event.server.version !== null &&
            event.server.version === run.plan.server?.version
          ) {
            return clientPart(prompt, run.plan, false, event.client.workItStops);
          }
          // Only the server's own release starts it again: a server that
          // offers none is not current for this, it did not reach the version.
          return event.server._tag === "release" ? begin(prompt, event) : stay(prompt);
        case "client-failed":
          // Work may have started since the last try: it is counted again.
          return clientPart(prompt, run.plan, false, event.client.workItStops);
        default:
          return stay(prompt);
      }
    case "stop-work":
      if (run._tag !== "work-running") return stay(prompt);
      if (run.side === "client") return clientPart(prompt, run.plan, true, 0);
      return run.plan.server === null
        ? stay(prompt)
        : {
            next: { ...prompt, run: { _tag: "server", plan: run.plan, hidden: false } },
            action: { _tag: "start-server", version: run.plan.server.version, stopWork: true },
          };
    case "server-refused":
      if (run._tag !== "server") return stay(prompt);
      return stay({
        ...prompt,
        run:
          event.reason === "work-running"
            ? {
                _tag: "work-running",
                side: "server",
                runningBots: event.runningBots ?? 1,
                plan: run.plan,
              }
            : {
                _tag: "server-failed",
                plan: run.plan,
                failure: { _tag: "refused", reason: event.reason },
              },
      });
    case "server-unreachable":
    case "server-lost":
      return run._tag === "server"
        ? stay({
            ...prompt,
            run: {
              _tag: "server-failed",
              plan: run.plan,
              failure: { _tag: event._tag === "server-lost" ? "lost" : "unreachable" },
            },
          })
        : stay(prompt);
    case "server-ended": {
      if (run._tag !== "server" || run.plan.server === null) return stay(prompt);
      const { result, runs } = event;
      const target = run.plan.server.version;
      // Only an update that ended on the version asked for, on a server that
      // runs it, lets the client follow.
      if (result !== null && result.outcome !== "done") {
        return stay({
          ...prompt,
          run: { _tag: "server-failed", plan: run.plan, failure: { _tag: "ended", result } },
        });
      }
      if (result === null || result.to !== target || runs !== target) {
        return stay({
          ...prompt,
          run: {
            _tag: "server-failed",
            plan: run.plan,
            failure: { _tag: "unconfirmed", version: target },
          },
        });
      }
      // The server this client runs is never the one updated here, so its restart stops nothing.
      return clientPart(prompt, run.plan, false, 0);
    }
    case "client-current":
      return run._tag === "client"
        ? stay(
            run.plan.server === null
              ? rest(prompt)
              : { ...prompt, run: { _tag: "done", plan: run.plan } },
          )
        : stay(prompt);
    case "client-failed":
      return run._tag === "client"
        ? stay({ ...prompt, run: { _tag: "client-failed", plan: run.plan } })
        : stay(prompt);
    case "later":
      switch (run._tag) {
        case "idle":
        case "work-running":
        case "server-failed":
        case "client-failed":
          return stay({
            run: IDLE,
            snooze: { until: event.now + SNOOZE_MS, server: event.server, app: event.app },
            asked: false,
          });
        default:
          return stay(prompt);
      }
    case "hide":
      switch (run._tag) {
        case "server":
        case "client":
          return stay({ ...prompt, run: { ...run, hidden: true } });
        case "done":
          return stay(rest(prompt));
        default:
          return stay(prompt);
      }
    case "reopen":
      switch (run._tag) {
        case "idle":
          return stay({ ...prompt, snooze: null, asked: true });
        case "server":
        case "client":
          return stay({ ...prompt, run: { ...run, hidden: false } });
        default:
          return stay(prompt);
      }
    case "server-moved":
      // A sequence under way updates this client itself; otherwise the app
      // looks for its own version now rather than at its next scheduled check.
      return run._tag === "idle"
        ? { next: prompt, action: { _tag: "check-client" } }
        : stay(prompt);
  }
};

/** What the prompt is shown with: who looks, and what is on offer now. */
export interface PromptInput {
  /**
   * Whether this client holds the operator's credential for its server: a
   * paired device. Nobody else is shown anything.
   */
  readonly paired: boolean;
  /**
   * Whether another screen already asks in front, as the one for a server
   * this client cannot talk to: the prompt then shows only a sequence under
   * way, and opens nothing of its own.
   */
  readonly blocked: boolean;
  /** What the server offers now (`serverOffer`). */
  readonly server: ServerOffer;
  /** A newer version of this app ready for the operator. */
  readonly app: AppRelease | null;
  /**
   * Whether this app restarts into `app` by itself once the operator is not
   * using it (the desktop app's "Update automatically", decision 0158).
   */
  readonly appAutomatic: boolean;
  readonly now: number;
}

/** Whether "Later" still keeps the prompt closed for what is on offer. */
const snoozed = (snooze: Snooze | null, input: PromptInput): boolean => {
  const server = offeredRelease(input.server);
  return (
    snooze !== null &&
    input.now < snooze.until &&
    (server === null || server.version === snooze.server) &&
    (input.app === null || input.app.version === snooze.app)
  );
};

/**
 * What the prompt offers: the server's release, or the app's alone once the
 * server is known to be current. Null when there is nothing.
 */
const onOffer = (input: PromptInput): Release | null =>
  offeredRelease(input.server) ?? (input.server._tag === "current" ? input.app : null);

/**
 * What on offer needs the operator: a release that does not come by itself,
 * or the server's whose update by itself did not go through. Null when
 * nothing does: what is on offer, if anything, updates by itself.
 */
const needsOperator = (input: PromptInput): Release | null => {
  const { server } = input;
  if (server._tag === "release") {
    return !server.automatic || server.stuck !== null ? server.release : null;
  }
  return server._tag === "current" && !input.appAutomatic ? input.app : null;
};

/** Whether the dialog is in front now. */
export const shown = (prompt: Prompt, input: PromptInput): boolean => {
  if (!input.paired) return false;
  const { run } = prompt;
  switch (run._tag) {
    case "idle":
      if (input.blocked) return false;
      if (prompt.asked) return onOffer(input) !== null;
      return needsOperator(input) !== null && !snoozed(prompt.snooze, input);
    case "server":
    case "client":
      return !run.hidden;
    case "work-running":
    case "server-failed":
    case "client-failed":
    case "done":
      return true;
  }
};

/**
 * What the quiet entry point says while the dialog is not in front: a
 * release waits for the operator (after "Later"), or an update runs behind
 * it. Null when there is nothing to come back to, as while what is on offer
 * updates by itself.
 */
export type Entry =
  | { readonly _tag: "offer"; readonly version: string }
  | { readonly _tag: "running" };

export const entry = (prompt: Prompt, input: PromptInput): Entry | null => {
  if (!input.paired || input.blocked || shown(prompt, input)) return null;
  const { run } = prompt;
  if (run._tag === "server" || run._tag === "client") return { _tag: "running" };
  if (run._tag !== "idle") return null;
  const offer = needsOperator(input);
  return offer === null ? null : { _tag: "offer", version: offer.version };
};

const UNKNOWN: ServerOffer = { _tag: "unknown" };

/**
 * What the server offers this client, from how it last answered. A release
 * counts when this client can start it: a verified, newer one, on a server
 * that can update itself from a client and runs no update. A server that
 * cannot (as the one the desktop app runs, which updates with the app) is
 * current here: its Settings say why.
 */
export const serverOffer = (view: ServerUpdateView): ServerOffer => {
  switch (view._tag) {
    case "status": {
      const { available, canUpdate, state, current, automatic, lastResult } = view.status;
      if (isRunning(state)) return UNKNOWN;
      if (available !== null && canUpdate._tag === "able") {
        return {
          _tag: "release",
          release: {
            version: available.version,
            notesUrl: available.notesUrl,
            highlights: available.highlights,
          },
          automatic,
          stuck:
            lastResult !== null &&
            lastResult.to === available.version &&
            lastResult.outcome !== "done" &&
            // Work that began while it ran made it give up with nothing changed: it tries again.
            lastResult.reason !== "work-running"
              ? lastResult
              : null,
        };
      }
      return { _tag: "current", version: current.version };
    }
    case "unread":
    case "unreachable":
    case "restarting":
    case "lost":
      return UNKNOWN;
  }
};
