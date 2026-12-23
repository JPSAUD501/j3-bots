// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReleaseVersion, UpdateStatus } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { ReleaseFeed } from "../releases/ReleaseFeed.ts";
import { SettingsService } from "../settings/SettingsService.ts";
import { RunningWork } from "../turns/RunningWork.ts";
import { type RunsView, UpdateRuns } from "./UpdateRuns.ts";

// The server updating itself (decision 0158): once its feed offers a
// verified, newer release on its channel, and no bot has had work running for
// `QUIET_FOR`, it starts the same update a client's "Update now" starts, with
// its snapshot, health check and rollback, as no device's. Never while work
// runs: the update is not allowed to stop any, and work begun once it is
// under way makes it give up with nothing changed and wait for quiet again.
// A release whose update by itself rolled back or failed is not tried again
// by itself: the update prompt asks the operator, with Try again.

/** How often the server looks at whether it may update itself. */
const LOOK_EVERY = Duration.minutes(1);

/** How long no bot must have had work running before the server updates itself. */
const QUIET_FOR = Duration.minutes(10);

/** What the server knows at one look. */
export interface Facts {
  /** The operator's `Settings.automaticUpdates`. */
  readonly on: boolean;
  /** The runs' view: whether the server can update itself, and how the last update ended. */
  readonly runs: Pick<RunsView, "canUpdate" | "state" | "lastResult">;
  /** The feed's verified, newer release on the server's channel, if any. */
  readonly available: ReleaseVersion | null;
  /** How many bots have work running now. */
  readonly bots: number;
  readonly now: DateTime.Utc;
}

/**
 * Where the server stands: since when no bot has had work running while a
 * release waited, or none while one of the conditions does not hold.
 */
export interface Quiet {
  readonly since: DateTime.Utc | null;
}

export interface Look {
  readonly next: Quiet;
  /** The release to update to now, if the time has come. */
  readonly start: ReleaseVersion | null;
}

/** Whether `result`, the last update's, asks the operator before `version` is tried again. */
const failedOn = (result: UpdateStatus["lastResult"], version: ReleaseVersion): boolean =>
  result !== null &&
  result.to === version &&
  result.outcome !== "done" &&
  // Work that began while it ran made it give up with nothing changed: that is no failure.
  result.reason !== "work-running";

/** One look: whether the server updates itself now, and since when it has been quiet. */
export const look = (quiet: Quiet, facts: Facts): Look => {
  const { runs, available } = facts;
  const waiting =
    facts.on &&
    available !== null &&
    runs.canUpdate._tag === "able" &&
    runs.state._tag === "idle" &&
    !failedOn(runs.lastResult, available);
  if (!waiting || facts.bots > 0) return { next: { since: null }, start: null };
  const since = quiet.since ?? facts.now;
  const long = Duration.isGreaterThanOrEqualTo(DateTime.distance(since, facts.now), QUIET_FOR);
  return long ? { next: { since: null }, start: available } : { next: { since }, start: null };
};

/** The server updating itself, for as long as it runs. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const runs = yield* UpdateRuns;
    const feed = yield* ReleaseFeed;
    const settings = yield* SettingsService;
    const runningWork = yield* RunningWork;
    let quiet: Quiet = { since: null };

    /** The feed's verified release on the channel the settings name now, as the start route takes it. */
    const offered = Effect.gen(function* () {
      const status = yield* feed.status;
      const { updateChannel } = yield* settings.get;
      return Option.filter(
        Option.fromNullishOr(status.available),
        () => status.channel === updateChannel,
      ).pipe(Option.map(({ version }) => version));
    });

    const once = Effect.gen(function* () {
      const { automaticUpdates } = yield* settings.get;
      const on = automaticUpdates !== false;
      const view = yield* runs.view;
      const available = on ? Option.getOrNull(yield* offered) : null;
      // Read only while a release waits: the engine is asked for each session.
      const bots = available === null ? 0 : (yield* runningWork.everywhere).length;
      const taken = look(quiet, { on, runs: view, available, bots, now: yield* DateTime.now });
      quiet = taken.next;
      if (taken.start === null) return;
      const version = taken.start;
      yield* Effect.logInfo("No bot has had work running for a while: updating by itself", {
        to: version,
      });
      // No change of the channel between the offer read and the run recorded, as for a client's.
      yield* settings
        .channelSteady(
          Effect.flatMap(offered, (now) =>
            runs.start({ version, stopWork: false, device: null, available: now }),
          ),
        )
        .pipe(
          Effect.catchTag("UpdateRefused", (refused) =>
            Effect.logInfo("The update by itself did not start", { reason: refused.reason }),
          ),
        );
    });

    yield* once.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Looking for an update by itself failed", cause),
      ),
      Effect.andThen(Effect.sleep(LOOK_EVERY)),
      Effect.forever,
      Effect.forkScoped,
    );
  }),
);
