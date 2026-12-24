// SPDX-License-Identifier: AGPL-3.0-or-later
import type { UpdateChannel } from "@j3-bots/contracts";
import type { UpdatePhase } from "@j3-bots/desktop-bridge";

// Updating the app, as a pure model: where it stands, and what each thing
// that happens does to it. The updater module feeds it electron-updater's
// events, the verdict on each download, the page's reports and the
// operator's requests, and acts only when a step says so. Four rules live
// here and nowhere else: a version downloads and is checked in the
// background, and the app stays as it is, fully usable, until the operator
// restarts into it; it installs by itself only where "Update automatically"
// is on, and then only as the app quits or while the operator is away from
// it (decision 0158), with the server the app talks to current, no bot of
// this computer at work and no page of its browser with work not saved; never while the page reports a save under way;
// and never a download that has not matched the release's signed checksums.

/**
 * How a build updates: it downloads and installs a newer version itself
 * (`install`), it only says one is out and where to get it (`notify`), or it
 * does neither (`off`).
 */
export type UpdateMode = "install" | "notify" | "off";

export interface Updates {
  readonly phase: UpdatePhase;
  /** The releases the app follows: stable ones only, or nightly builds too. */
  readonly channel: UpdateChannel;
  /** Whether the page reports a save under way. */
  readonly saving: boolean;
  /** Whether this build installs a newer version itself, rather than only saying it is out. */
  readonly installs: boolean;
  /** Whether a verified version installs by itself as the app quits, as the operator chose ("Update automatically"). */
  readonly automatic: boolean;
  /** Whether the app is restarting on the version it runs, which nothing installs into as it quits. */
  readonly relaunching: boolean;
  /**
   * Whether the operator is away from the app: every window of it hidden or
   * minimized, the screen locked, or the system idle with none of its
   * windows focused, as the updater last looked.
   */
  readonly away: boolean;
  /**
   * Whether the page last said the server it talks to is current, so the app
   * may follow it by itself: the server goes first (decision 0051). False
   * until the page says so.
   */
  readonly serverCurrent: boolean;
  /**
   * Whether bots of the server this computer runs are at work, or a page of
   * its browser holds work not saved, which a restart by itself cuts short:
   * not asked since the updater last looked (`unasked`), being asked, or
   * found at work, which waits for its next look.
   */
  readonly work: "unasked" | "asking" | "running";
}

export type UpdateEvent =
  /** A check starts: at launch, on the schedule, or when the operator asks. */
  | { readonly _tag: "check-started" }
  | { readonly _tag: "not-available" }
  /** A newer version was found; where the build installs, its download starts at once. */
  | { readonly _tag: "available"; readonly version: string }
  | { readonly _tag: "progress"; readonly percent: number }
  | { readonly _tag: "downloaded"; readonly version: string }
  /** The download of `version` matched the release's signed checksums (`matched`), or did not. */
  | { readonly _tag: "verified"; readonly version: string; readonly matched: boolean }
  /** A check, a download or an install failed. */
  | { readonly _tag: "failed" }
  /** The page reports whether a save is under way; a page that went away has none. */
  | { readonly _tag: "saving"; readonly saving: boolean }
  /** The operator pressed "Restart to update". */
  | { readonly _tag: "restart-requested" }
  /** The operator called off a restart that waits for a save. */
  | { readonly _tag: "restart-cancelled" }
  /** The operator stays on a page of the browser with work not saved, so the restart they asked for is off. */
  | { readonly _tag: "restart-declined" }
  /** A save began while the browser's pages were asked about the restart the operator wants. */
  | { readonly _tag: "restart-held" }
  /** The operator chose the releases the app follows. */
  | { readonly _tag: "channel-chosen"; readonly channel: UpdateChannel }
  /** The operator turned "Update automatically" on or off. */
  | { readonly _tag: "automatic-chosen"; readonly on: boolean }
  /** The page asks the app to restart, as after a keyring is unlocked. */
  | { readonly _tag: "relaunch-requested" }
  /** The app quits for good: its window has closed, and the server it ran has stopped. */
  | { readonly _tag: "quitting" }
  /** Whether the operator is away from the app now (`Updates.away`). */
  | { readonly _tag: "presence"; readonly away: boolean }
  /** The page says whether the server it talks to is current (`Updates.serverCurrent`). */
  | { readonly _tag: "server-current"; readonly current: boolean }
  /** Whether a restart by itself would cut work short (`Updates.work`), asked right before it. */
  | { readonly _tag: "work-checked"; readonly running: boolean };

/** What the updater does after a step, besides reporting the new phase. */
export type Action =
  /** Checks the download of `version` against the release's signed checksums. */
  | { readonly _tag: "verify"; readonly version: string }
  /**
   * Quits and installs the downloaded version now, then starts it: as the
   * operator asked (`asked`), or by itself while they are away (`away`).
   */
  | { readonly _tag: "install"; readonly reason: "asked" | "away" }
  /** Asks the server this computer runs and the browser's pages for work a restart would cut short. */
  | { readonly _tag: "check-work" }
  /** Installs the downloaded version as the app goes, without starting it. */
  | { readonly _tag: "install-on-quit" }
  /** Follows the channel now in `next`, and checks it. */
  | { readonly _tag: "follow-channel" }
  /** Restarts the app on the version it runs. */
  | { readonly _tag: "relaunch" }
  /** The app stays after all: the browser's pages that agreed to go are asked again the next time. */
  | { readonly _tag: "stay" };

export interface Step {
  readonly next: Updates;
  readonly action: Action | null;
}

/** Where a build starts, following `channel`. */
export const initial = (mode: UpdateMode, channel: UpdateChannel, automatic: boolean): Updates => ({
  phase: mode === "off" ? { _tag: "unavailable" } : { _tag: "idle", checked: false },
  channel,
  saving: false,
  installs: mode === "install",
  automatic,
  relaunching: false,
  away: false,
  serverCurrent: false,
  work: "unasked",
});

/** Whether a check may start from `phase`: none is under way, and nothing is downloading or ready. */
const checkable = (phase: UpdatePhase): boolean =>
  phase._tag === "idle" || phase._tag === "failed" || phase._tag === "released";

/** Whether a check may start: none is under way, and nothing is downloading or ready. */
export const mayCheck = ({ phase }: Updates): boolean => checkable(phase);

/**
 * Whether the last check failed to reach the release, as one made before the
 * network is up does: worth trying again soon, unlike a download that did not
 * match or an install that failed, which would only fail the same way.
 */
export const checkFailed = ({ phase }: Updates): boolean =>
  phase._tag === "failed" && phase.stage === "check";

/**
 * Whether the operator may choose another channel now: not while a version
 * is on its way, being checked or installing, so what is found, downloaded
 * and offered always belongs to the channel the app shows.
 */
export const mayChooseChannel = ({ phase }: Updates): boolean =>
  checkable(phase) || phase._tag === "downloaded";

const stay = (current: Updates): Step => ({ next: current, action: null });
const go = (current: Updates, phase: UpdatePhase): Step => ({
  next: { ...current, phase },
  action: null,
});
const install = (current: Updates, version: string, reason: "asked" | "away" = "asked"): Step => ({
  next: { ...current, phase: { _tag: "installing", version }, work: "unasked" },
  action: { _tag: "install", reason },
});

/**
 * Whether the app may restart into the version that waits, by itself: the
 * operator turned "Update automatically" on, is away from the app, has no
 * save under way, and the server the page talks to is current. Whether bots
 * of this computer are at work is asked last (`check-work`).
 */
const mayRestartAway = (current: Updates): boolean =>
  current.automatic &&
  current.away &&
  current.serverCurrent &&
  !current.saving &&
  !current.relaunching &&
  current.phase._tag === "downloaded" &&
  current.phase.restart === "offered";

/** `taken`, or, when it leaves the app free to restart by itself, the ask that comes first. */
const orRestartAway = (taken: Step): Step =>
  taken.action === null && taken.next.work === "unasked" && mayRestartAway(taken.next)
    ? { next: { ...taken.next, work: "asking" }, action: { _tag: "check-work" } }
    : taken;
/** Restarts into `version` now, or as soon as no save is under way. */
const restart = (current: Updates, version: string): Step =>
  current.saving
    ? go(current, { _tag: "downloaded", version, restart: "waiting-for-save" })
    : install(current, version);

/** Whether a version is on its way: found, but neither verified nor installing. */
const inFlight = (phase: UpdatePhase): boolean =>
  phase._tag === "checking" || phase._tag === "available" || phase._tag === "downloading";

export const step = (current: Updates, event: UpdateEvent): Step =>
  orRestartAway(decide(current, event));

const decide = (current: Updates, event: UpdateEvent): Step => {
  const { phase } = current;
  if (event._tag === "saving") {
    const next = { ...current, saving: event.saving };
    return !event.saving && phase._tag === "downloaded" && phase.restart === "waiting-for-save"
      ? install(next, phase.version)
      : stay(next);
  }
  switch (event._tag) {
    case "check-started":
      return mayCheck(current) ? go(current, { _tag: "checking" }) : stay(current);
    case "not-available":
      return phase._tag === "checking"
        ? go(current, { _tag: "idle", checked: true })
        : stay(current);
    case "available":
      if (!inFlight(phase)) return stay(current);
      return go(
        current,
        current.installs
          ? { _tag: "available", version: event.version }
          : { _tag: "released", version: event.version },
      );
    case "progress":
      return phase._tag === "available" || phase._tag === "downloading"
        ? go(current, {
            _tag: "downloading",
            version: phase.version,
            percent: Math.min(100, Math.max(0, event.percent)),
          })
        : stay(current);
    case "downloaded":
      return inFlight(phase)
        ? {
            next: { ...current, phase: { _tag: "verifying", version: event.version } },
            action: { _tag: "verify", version: event.version },
          }
        : stay(current);
    case "verified":
      // A verdict on another version than the one being checked is stale.
      if (phase._tag !== "verifying" || phase.version !== event.version) return stay(current);
      if (!event.matched) return go(current, { _tag: "failed", stage: "verify" });
      // The restart is offered, and the version waits for it, or installs as the app quits.
      return go(current, { _tag: "downloaded", version: event.version, restart: "offered" });
    case "failed":
      // A stray error once a version is ready leaves it ready; one while
      // installing means the install failed and the app did not quit.
      if (phase._tag === "installing") {
        return go(current, { _tag: "failed", stage: "install", version: phase.version });
      }
      return inFlight(phase) ? go(current, { _tag: "failed", stage: "check" }) : stay(current);
    case "restart-requested":
      if (phase._tag !== "downloaded" || phase.restart !== "offered") return stay(current);
      return restart(current, phase.version);
    case "restart-cancelled":
      // The version stays ready, and installs as the app quits where it would have.
      return phase._tag === "downloaded" && phase.restart === "waiting-for-save"
        ? {
            next: {
              ...current,
              phase: { _tag: "downloaded", version: phase.version, restart: "offered" },
            },
            action: { _tag: "stay" },
          }
        : stay(current);
    case "restart-declined": {
      const kept: Updates = { ...current, relaunching: false };
      return phase._tag === "installing"
        ? go(kept, { _tag: "downloaded", version: phase.version, restart: "offered" })
        : stay(kept);
    }
    case "restart-held":
      return phase._tag === "installing" ? restart(current, phase.version) : stay(current);
    case "channel-chosen":
      if (event.channel === current.channel || !mayChooseChannel(current)) return stay(current);
      // What was found or downloaded on the other channel is not offered.
      return {
        next: {
          ...current,
          channel: event.channel,
          phase: { _tag: "idle", checked: false },
        },
        action: { _tag: "follow-channel" },
      };
    case "automatic-chosen":
      return stay({ ...current, automatic: event.on });
    case "relaunch-requested":
      // The restart goes into the version that would install as the app
      // quits, rather than starting the old one beside its installer.
      return current.automatic && phase._tag === "downloaded"
        ? install(current, phase.version)
        : { next: { ...current, relaunching: true }, action: { _tag: "relaunch" } };
    case "quitting":
      // The page went with the window, and any save it had under way with
      // it: installing now cuts nothing short.
      // A restart on the version that runs, which a version verified since
      // it was asked for must not race with its installer, leaves it for the
      // next launch.
      return current.automatic && !current.relaunching && phase._tag === "downloaded"
        ? {
            next: { ...current, phase: { _tag: "installing", version: phase.version } },
            action: { _tag: "install-on-quit" },
          }
        : stay(current);
    case "presence":
      // Each look asks again about work found at the last one.
      return stay({
        ...current,
        away: event.away,
        work: current.work === "running" ? "unasked" : current.work,
      });
    case "server-current":
      return stay({ ...current, serverCurrent: event.current });
    case "work-checked": {
      if (current.work !== "asking") return stay(current);
      if (event.running) return stay({ ...current, work: "running" });
      const asked: Updates = { ...current, work: "unasked" };
      // Things may have changed while it asked.
      return mayRestartAway(asked) && phase._tag === "downloaded"
        ? install(asked, phase.version, "away")
        : stay(asked);
    }
  }
};
