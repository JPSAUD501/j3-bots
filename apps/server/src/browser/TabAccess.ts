// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BotId,
  BrowserPageState,
  BrowserTabRef,
  DeviceId,
  FormKind,
  SharedBrowserTab,
} from "@j3-bots/contracts";
import type { PageHost } from "@j3-bots/browser";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import type { SessionRowId } from "../turns/model.ts";

// What the login fill and browser help need of J3 Bots' shared tabs
// (decision 0110; `docs/architecture/server.md`, "Filling a login" and
// "Help in the browser"). The Browser service, which keeps the tabs, their
// leases and the person's hold, provides it. Nothing here knows a host's
// kind: a tab may run on a desktop or on the server's own browser.

/**
 * Why the server could not hold a tab to type a saved login.
 *
 * - `no-tab`: the tab is gone, or parked: a parked tab has no page to type
 *   into, and is not reopened for a fill.
 * - `held`: a person holds the tab, or a browser help card waits on it.
 * - `unavailable`: its host did not answer, or the tab's lease did not come
 *   free in time.
 */
export class FillHoldRefused extends Schema.TaggedError<FillHoldRefused>()("FillHoldRefused", {
  reason: Schema.Literals(["no-tab", "held", "unavailable"]),
}) {}

/** A tab the server holds to type a saved login, for as long as the hold's scope lives. */
export interface FillHold {
  /** The host the tab runs on now, for `tab.fill`. */
  readonly host: PageHost;
  /** The tab's page as its host last reported it, once the hold was taken. */
  readonly page: BrowserPageState;
  /** Whether a person's input took the tab since the hold began. */
  readonly preempted: Effect.Effect<boolean>;
  /** The bots on the tab when the hold was taken, which can read what its page shows. */
  readonly onIt: ReadonlyArray<BotId>;
}

/** A tab of a desktop's app, for the person there to save or fill one of their logins or addresses in. */
export interface PersonTab {
  /** The desktop's host, which has what was asked of it (`logins` or `forms`). */
  readonly host: PageHost;
  /** The tab's page as its host last reported it. */
  readonly page: BrowserPageState;
  /** The bots on the tab now, which can read what its page shows. */
  readonly onIt: ReadonlyArray<BotId>;
}

/** A tab a person holds now: their input, or their "wait for me". */
export interface PersonHold {
  readonly tab: BrowserTabRef;
  /** The bots on the tab when the person took it, the most recent first. */
  readonly onIt: ReadonlyArray<BotId>;
}

/** A bot's main session, an action of which the person's hold on `tab` kept from running, at `at`. */
export interface TurnedAway {
  readonly sessionId: SessionRowId;
  readonly botId: BotId;
  readonly tab: BrowserTabRef;
  readonly at: DateTime.Utc;
  /** The tab has closed since: there is nothing of it to go on with. */
  readonly closed: boolean;
}

export class TabAccess extends Context.Service<
  TabAccess,
  {
    /**
     * The tab a bot's tool call works on: `tab` when it names one, otherwise
     * the bot's current tab, as for the `browser_*` tools. None when there is
     * no such tab. A private tab is never one.
     */
    readonly toolTab: (
      botId: BotId,
      tab: BrowserTabRef | undefined,
    ) => Effect.Effect<Option.Option<SharedBrowserTab>>;
    /**
     * Holds `tab` as the server's fill (`BrowserTabHolder` `fill`) until the
     * scope closes, which releases it. It waits only for a bot's action that
     * runs now, and goes before bots that queue. A person's input still takes
     * the tab at once; `preempted` then says so.
     */
    readonly holdForFill: (
      tab: BrowserTabRef,
    ) => Effect.Effect<FillHold, FillHoldRefused, Scope.Scope>;
    /**
     * `tab`, when it runs now in the app of the desktop `device`, whose host
     * saves and fills the person's logins (`logins`, decision 0114), or
     * their addresses (`forms`, decision 0144), or their cards too
     * (`cards`, decision 0146), or signs in where a site asks over HTTP
     * (`siteSignIns`, decision 0162), as `needs` says. None otherwise.
     */
    readonly personTab: (
      tab: BrowserTabRef,
      device: DeviceId,
      needs: "logins" | "forms" | "cards" | "siteSignIns",
    ) => Effect.Effect<Option.Option<PersonTab>>;
    /**
     * Whether `tab`'s host fills forms with a saved address (`forms`,
     * decision 0144) or card (`cards`, decision 0146), as `kind` says, for a
     * bot's fill: a host before it has no such call.
     */
    readonly fillsForms: (tab: BrowserTabRef, kind: FormKind) => Effect.Effect<boolean>;
    /**
     * The person on `device` uses `tab`: they hold it, as their own input
     * does. False when the tab is gone, or a person on another device holds it.
     */
    readonly personUses: (tab: BrowserTabRef, device: DeviceId) => Effect.Effect<boolean>;
    /** Every tab open or parked, now and on every change. */
    readonly present: Stream.Stream<ReadonlySet<BrowserTabRef>>;
    /** Every tab a person holds, now and on every change. */
    readonly personHolds: Stream.Stream<ReadonlyArray<PersonHold>>;
    /** Ends the person's hold on `tab` at once, as a help card's Done does. */
    readonly endPersonHold: (tab: BrowserTabRef) => Effect.Effect<void>;
    /**
     * The tabs a browser help card waits on now, every one of them, as the
     * cards say (decision 0185). Until its card closes no bot works in such a
     * tab: the bots' page work there and the server's fills are refused, and
     * its pages say no automation drives them.
     */
    readonly helpWaits: (tabs: ReadonlySet<BrowserTabRef>) => Effect.Effect<void>;
    /**
     * The sessions a person's hold turned away, once for each tab it was, once
     * they gave that tab back, with no help card waiting on it, or it closed.
     * One leaves the list as it uses the tab again, or once it is `settled`.
     * Kept across a restart: each was told that a turn comes to it.
     */
    readonly turnedAway: Effect.Effect<ReadonlyArray<TurnedAway>>;
    /** What was owed to the session for being turned away there then is done, or is nothing. */
    readonly settled: (away: TurnedAway) => Effect.Effect<void>;
  }
>()("@j3-bots/server/browser/TabAccess") {}
