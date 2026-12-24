// SPDX-License-Identifier: AGPL-3.0-or-later
import { type PageHost, withoutBoxes, withoutFrameBoxes } from "@j3-bots/browser";
import { type SwitchableSite, switchableSite } from "@j3-bots/browser/extensions";
import {
  AvatarChoice,
  type BotId,
  type BrowserAction,
  type BrowserActOutcome,
  type BrowserActResult,
  type BrowserBotName,
  type BrowserDialog,
  type BrowserDialogResult,
  type BrowserDoneResult,
  type BrowserDownloadId,
  type BrowserEvaluateResult,
  type BrowserExtensionCard,
  type BrowserExtensionId,
  BrowserHostError,
  type BrowserHostEvent,
  type BrowserHostExtension,
  type BrowserHostHello,
  type BrowserLoadError,
  type BrowserOpenedTab,
  BrowserPageAfter,
  type BrowserPageState,
  type BrowserPointerAim,
  type BrowserPageSnapshot,
  type BrowserPasskey,
  type BrowserTab,
  type BrowserTabGroup,
  type BrowserTabIcon,
  type BrowserTabOpener,
  type BrowserTabProblem,
  type BrowserTabGroupAsked,
  BrowserTabRef,
  type BrowserTabResult,
  type BrowserTabs,
  type BrowserTabWhere,
  type BrowserToolTab,
  type BrowserTreeChange,
  Conflict,
  type DeviceId,
  type FormKind,
  Label,
  MAX_ATTACHMENT_NAME_LENGTH,
  DEFAULT_BROWSER_TIMEOUT_MS,
  MAX_ATTACHMENT_SIZE,
  NotFound,
  type SharedBrowserTab,
  type SharedBrowserTabs,
} from "@j3-bots/contracts";
import {
  BROWSER_NOTES,
  type BrowserToolInput,
  EXTENSION_NOTES,
  type ServerBrowserProblem,
} from "@j3-bots/prompts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { workspaceReader } from "../attachments/workspaceFile.ts";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { BotStore } from "../bots/BotStore.ts";
import type { BotSession } from "../bots/EngineSessions.ts";
import { Devices } from "../devices/Devices.ts";
import { Ids } from "../Ids.ts";
import { makeNewTabs, type NewTab } from "./newTabs.ts";
import { makeRegistryStore, type StoredTab } from "./registry.ts";
import { ServerBrowser, ServerBrowserUnavailable } from "./server/ServerBrowser.ts";
import type { NotAdded } from "./server/storeExtensions.ts";
import type { RenderedPage, ServerHost } from "./server/ServerHost.ts";
import { SignIns, type SignInsAttachment } from "./signins/SignIns.ts";
import { FillHoldRefused, type PersonTab, TabAccess, type TurnedAway } from "./TabAccess.ts";
import { ActRefused, makeTabControl, QUEUE_WAIT, type TabControl } from "./TabControl.ts";
import { type BatchDone, type BatchPlanStep, type BatchTools, runBatch } from "./batch.ts";
import { BROWSER_CALL_DEADLINE } from "../tools/protocol.ts";
import { BROWSER_HELP_WAIT } from "./browserHelpRules.ts";

// J3 Bots' browser (decision 0110): every tab, wherever it runs, as one
// shared list. Tabs belong to nobody: each bot that may browse sees every
// tab but the person's private ones and their new tabs with no page yet, and
// may act on any. A tab runs in one
// page host at a time, a desktop app's own browser or the server's, and
// keeps its ref when it moves. This service decides where a new tab opens
// (the desktop the person used last, else the server), parks a tab whose
// host went away, and opens a parked tab again where tabs open now when a
// bot uses it or the person looks at it. Who acts on a tab is each tab's `TabControl`.

/** How long a desktop's tabs wait for it to come back before they are parked. */
export const DESKTOP_GRACE = Duration.seconds(45);
/** The most tabs the server's browser keeps live: past it, the least used idle one is parked. */
export const SERVER_TAB_CAP = 3;
/** How long a server tab may go unused and unwatched before it is parked. */
const SERVER_TAB_IDLE = Duration.minutes(5);
/**
 * The same for one with something typed on its page, which parking would lose: a half-filled
 * form outlives the bot's question about it, as long as a browser help card waits.
 */
const TYPED_TAB_IDLE = BROWSER_HELP_WAIT;
/** How long a tab no person opened may go unused before it is closed. */
const UNUSED_TAB_LIFE = Duration.hours(24);
/** How long a bot counts as on a tab after it last used it. */
const ON_IT_FOR = Duration.minutes(30);
/** How often idle tabs are parked and closed, and an empty server browser closed. */
const SWEEP_EVERY = Duration.seconds(30);
/** How long a host has to answer whether a bot is on a tab, before it is told again later. */
const AUTOMATION_ANSWER = Duration.seconds(5);
/**
 * How long an action that made its page open a window waits for the tab, and for its page to
 * load, before it answers with the tab as it is.
 */
const OPENED_TAB_WAIT = Duration.seconds(3);
/** The actions on a tab whose authors a bot is told of. */
const ACTION_LOG = 20;
/** A bot's color, as a group of tabs wears it: one this version knows. */
const decodeGroupColor = Schema.decodeUnknownOption(AvatarChoice.fields.color);
/** Where a bot's downloads land in its workspace. */
const DOWNLOADS = "downloads";

/**
 * A tool call the browser refused, in words for the bot. `person`: the person's use of the tab
 * kept it from running; `page`, then, the page as they left it, once they have.
 */
export class BrowserToolRefused extends Schema.TaggedError<BrowserToolRefused>()(
  "BrowserToolRefused",
  {
    text: Schema.String,
    person: Schema.optionalKey(Schema.Literal(true)),
    page: Schema.optionalKey(BrowserPageAfter),
  },
) {
  override get message(): string {
    return this.text;
  }
}

const refusal = (text: string) => new BrowserToolRefused({ text });

/** The refusal of an action meant for the page before the person used it, once they stopped. */
const PERSON_STOPPED = new BrowserToolRefused({ text: BROWSER_NOTES.personStopped, person: true });

/** `refused` as it is, saying `lines` too. */
const refusalWith = ({ text, person, page }: BrowserToolRefused, lines: ReadonlyArray<string>) =>
  new BrowserToolRefused({
    text: [text, ...lines].join(" "),
    ...(person === undefined ? {} : { person }),
    ...(page === undefined ? {} : { page }),
  });

/** What changed on a page, as a bot reads it. */
const changeText = ({ kind, lines }: BrowserTreeChange): string => {
  switch (kind) {
    case "none":
      return BROWSER_NOTES.unchanged;
    case "focus":
      return `${BROWSER_NOTES.focusMoved}\n${lines}`;
    case "changed":
      return lines;
  }
};

/**
 * How long a batch's steps may take: the bridge's wait for a browser call,
 * less the time to match the call to its turn before the steps and to read
 * the page after them.
 */
const BATCH_STEPS_WITHIN = Duration.subtract(BROWSER_CALL_DEADLINE, Duration.seconds(30));

/**
 * The site of a page at `url`, as an extension's switch for one names it:
 * null for a page that is none, as a name such as `all-urls` is not.
 */
const siteOf = (url: string): SwitchableSite | null => {
  const parsed = URL.parse(url);
  if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return null;
  return switchableSite(parsed.hostname);
};

/**
 * No app is open on a computer, and the server's browser runs as many tabs
 * as it keeps, each in use.
 */
class ServerFull extends Schema.TaggedError<ServerFull>()("ServerFull", {}) {}

/** Why a new tab has nowhere to open. */
type NoPlace = ServerBrowserUnavailable | ServerFull;

/** Why a new tab has nowhere to open, in words for a bot. */
const noPlaceRefusal = (error: NoPlace) =>
  refusal(
    error._tag === "ServerFull"
      ? BROWSER_NOTES.serverFull
      : BROWSER_NOTES.unavailable(error.reason),
  );

/** A bot's call that found no place for a tab, refused in words for the bot. */
const refusingNoPlace = <A, E, R>(effect: Effect.Effect<A, E | NoPlace, R>) =>
  Effect.mapError(effect, (error) =>
    Schema.is(ServerFull)(error) || Schema.is(ServerBrowserUnavailable)(error)
      ? noPlaceRefusal(error)
      : error,
  );

/**
 * Why no tab opened for the person. A host's own words are not kept: they
 * may hold the address the person asked for.
 */
const openProblem = (
  error: NoPlace | BrowserHostError,
): Exclude<BrowserTabProblem, "browser-page-crashed"> => {
  switch (error._tag) {
    case "ServerFull":
      return "browser-full";
    case "ServerBrowserUnavailable":
      return error.reason === "off" || error.reason === "platform"
        ? "browser-app-only"
        : "browser-unavailable";
    case "BrowserHostError":
      return error.reason === "refused"
        ? "browser-address-refused"
        : error.reason === "timeout"
          ? "browser-page-timeout"
          : "browser-page-failed";
  }
};

/**
 * The person who asked for a tab to open again left before it did, and no bot
 * waits for it, so its place went to the next.
 */
class OpeningGivenUp extends Schema.TaggedError<OpeningGivenUp>()("OpeningGivenUp", {}) {}

/** A tab a viewer watches: its host while it has one, and who acts on it. */
export interface WatchedTab {
  readonly ref: BrowserTabRef;
  /**
   * The host the tab runs on now, and again whenever that changes; none
   * while it has none, from the moment its host goes, also while a desktop's
   * tab waits for its app to come back.
   */
  readonly host: Stream.Stream<Option.Option<PageHost>>;
  /** The tab as the list shows it, now and on every change, until it closes. */
  readonly tab: Stream.Stream<SharedBrowserTab>;
  readonly control: TabControl;
  /**
   * Opens the tab again for the person who watches it, while it is parked.
   * It opens on its own, once however many ask, a bot's call included, and
   * how it goes is in `tab`'s `where`.
   */
  readonly open: Effect.Effect<void>;
  /**
   * A person begins, or ends, looking at its page live in a viewer: a tab in front of them, as
   * one in a desktop's app is. Never for a still, which a list of tabs takes on its own.
   */
  readonly looked: (here: boolean) => Effect.Effect<void>;
  /**
   * The page moved under what a bot measured on it, by no action of a bot: a viewer scrolled it,
   * or it was laid out at another size. A point taken before is refused.
   */
  readonly shifted: Effect.Effect<void>;
  /** What to do before each action of a bot runs on the page, for as long as this watch lasts. */
  readonly beforeActs: (run: Effect.Effect<void>) => Effect.Effect<void>;
  /** Whether `host`, one the tab ran on, lays a page out at a viewer's size (`emulation`). */
  readonly emulates: (host: PageHost) => boolean;
  /** Ends once the tab closes. */
  readonly closed: Effect.Effect<void>;
}

/** Where a bot's action points while it runs, for its cursor, and what it is to do there. */
export interface BotPointer {
  readonly tab: BrowserTabRef;
  readonly botId: BotId | null;
  readonly action: "move" | "click";
  readonly x: number;
  readonly y: number;
  readonly aim?: BrowserPointerAim;
}

/** A tab's control and its live host, for the server's own fill. */
export interface TabHands {
  readonly control: TabControl;
  readonly host: Option.Option<PageHost>;
  readonly page: BrowserPageState;
  /** The desktop whose app runs the tab now, if one does. */
  readonly desktop: DeviceId | null;
  /** Whether its host saves and fills the person's logins (`logins`, decision 0114). */
  readonly logins: boolean;
  /** Whether its host fills forms with a saved address (`forms`, decision 0144). */
  readonly forms: boolean;
  /** Whether its host fills forms with a saved card too (`cards`, decision 0146). */
  readonly cards: boolean;
  /** Whether its host signs in with a saved login where a site asks over HTTP (`siteSignIns`, decision 0162). */
  readonly siteSignIns: boolean;
  /** The bots on it now, the most recent first. */
  readonly onIt: ReadonlyArray<BotId>;
  /** Whether a browser help card waits on it, so no bot works in it (decision 0185). */
  readonly helpWaits: boolean;
}

export type Noticed<A> = A & { readonly notice?: string };

/** A batch that runs. */
interface RunningBatch {
  /** How many tabs its page had opened as the first of its steps began there: null until one did. */
  openedBefore: number | null;
}

/** The batch a call is a step of, whose own answer tells the bot what its steps do not. */
const StepOfBatch = Context.Reference<RunningBatch | null>("@j3-bots/server/browser/StepOfBatch", {
  defaultValue: () => null,
});

/** The tabs whose page the call that runs has read, or asked its host to, as its session. */
const TabsRead = Context.Reference<Set<Tab> | null>("@j3-bots/server/browser/TabsRead", {
  defaultValue: () => null,
});

/**
 * The tab an action or a dialog's answer made its page open (`opened`), the bot's current tab as
 * the answer is made; or, `opening`, that the page asked for a window and no tab has come of it yet.
 */
export interface Opened {
  readonly opened?: BrowserOpenedTab;
  readonly opening?: true;
}

/**
 * Who a tool that gives a page answers: a bot, in one of its sessions. What changed on a page is
 * told since that session read it, as each has a context of its own: a routine's run, or the
 * session that replaces the main one, never saw what another read.
 */
export type PageReader = Pick<BotSession, "id" | "botId">;

/** The `browser_*` tools, as the bridge's handlers call them. */
export interface BrowserTools {
  readonly tabs: (botId: BotId) => Effect.Effect<ReadonlyArray<BrowserToolTab>>;
  readonly open: (
    reader: PageReader,
    input: BrowserToolInput<"browser_open">,
  ) => Effect.Effect<BrowserTabResult, BrowserToolRefused>;
  readonly navigate: (
    reader: PageReader,
    input: BrowserToolInput<"browser_navigate">,
  ) => Effect.Effect<BrowserTabResult, BrowserToolRefused>;
  readonly snapshot: (
    reader: PageReader,
    input: BrowserToolInput<"browser_snapshot">,
  ) => Effect.Effect<Noticed<BrowserPageSnapshot>, BrowserToolRefused>;
  /** Runs one action; what it did (`did`) is for its step, never for the bot. */
  readonly act: (
    reader: PageReader,
    tab: BrowserTabRef | undefined,
    action: BrowserAction,
  ) => Effect.Effect<
    BrowserActResult & Opened & Pick<BrowserActOutcome, "did">,
    BrowserToolRefused
  >;
  /**
   * Runs `steps` in order on one tab, the one `tab` names or the bot's
   * current tab, each through the tool it stands for, within the call's
   * time (`runBatch`).
   */
  readonly batch: (
    reader: PageReader,
    tab: BrowserTabRef | undefined,
    steps: ReadonlyArray<BatchPlanStep>,
  ) => Effect.Effect<BatchDone, BrowserToolRefused>;
  readonly evaluate: (
    reader: PageReader,
    input: BrowserToolInput<"browser_evaluate">,
  ) => Effect.Effect<BrowserEvaluateResult, BrowserToolRefused>;
  readonly waitFor: (
    reader: PageReader,
    input: BrowserToolInput<"browser_wait_for">,
  ) => Effect.Effect<BrowserDoneResult, BrowserToolRefused>;
  readonly dialog: (
    reader: PageReader,
    input: BrowserToolInput<"browser_dialog">,
  ) => Effect.Effect<BrowserDialogResult & Opened, BrowserToolRefused>;
  readonly close: (
    reader: PageReader,
    input: BrowserToolInput<"browser_close">,
  ) => Effect.Effect<BrowserDoneResult, BrowserToolRefused>;
  /**
   * The extensions the browser a tab runs in runs, and, for each with a
   * switch for one site, whether it is on for the tab's site. `site` is
   * that site, null for a page that is none.
   */
  readonly extensions: (
    reader: PageReader,
    tab: BrowserTabRef | undefined,
  ) => Effect.Effect<
    Noticed<{
      readonly site: SwitchableSite | null;
      readonly extensions: ReadonlyArray<BrowserHostExtension>;
    }>,
    BrowserToolRefused
  >;
  /**
   * Turns `extension` on or off for a tab's site, by its own switch for one
   * (decision 0129), in every tab of that site in that browser, and reloads
   * the tab so its page takes it. Refused for an extension with none.
   */
  readonly extensionSite: (
    reader: PageReader,
    input: {
      readonly tab: BrowserTabRef | undefined;
      readonly extension: BrowserExtensionId;
      readonly on: boolean;
    },
  ) => Effect.Effect<
    Noticed<{ readonly name: string; readonly site: SwitchableSite }>,
    BrowserToolRefused
  >;
}

export class Browser extends Context.Service<
  Browser,
  {
    /** Every tab, private ones included, now and on every change: the person's view. */
    readonly all: Stream.Stream<SharedBrowserTabs>;
    /** The tabs `botId` is on, as `device` sees them, now and on every change. */
    readonly ofBot: (botId: BotId, device: DeviceId) => Stream.Stream<BrowserTabs, NotFound>;
    /**
     * Opens a tab for the person on `device` as `ref`: on that desktop, else
     * where new tabs open. A tab already open as `ref` is left as it is. The
     * open runs on its own, as the start of the browser it may wait for: a
     * caller that stops waiting, as a request whose client's socket dropped,
     * leaves it to finish, and a call for `ref` meanwhile waits for it.
     * Fails with the `Conflict` `browser.open` answers: why no browser took
     * the tab, or why the one that did could not open its page.
     */
    readonly openForPerson: (input: {
      readonly device: DeviceId;
      readonly ref: BrowserTabRef;
      readonly url?: string | undefined;
    }) => Effect.Effect<void, Conflict>;
    /** Closes a tab for the person. */
    readonly close: (ref: BrowserTabRef) => Effect.Effect<void, NotFound>;
    /**
     * The person on `device` asks the bots to wait for them on `ref` (`wait`), or gives the tab
     * back to them now. Changes nothing while a person on another device holds it.
     */
    readonly hold: (input: {
      readonly device: DeviceId;
      readonly ref: BrowserTabRef;
      readonly wait: boolean;
    }) => Effect.Effect<void, NotFound>;
    /** A viewer of `ref` while the scope lives, which keeps the tab from being parked. */
    readonly watch: (
      ref: BrowserTabRef,
    ) => Effect.Effect<Option.Option<WatchedTab>, never, Scope.Scope>;
    /** Where bots' actions point, as they act. */
    readonly pointers: Stream.Stream<BotPointer>;
    /**
     * The person used `ref`'s page from `device`, through a viewer: they hold
     * it. False when the tab is gone, or a person on another device holds it:
     * their input is then not applied.
     */
    readonly personUsed: (ref: BrowserTabRef, device: DeviceId) => Effect.Effect<boolean>;
    /**
     * Something was typed on `ref`'s page, by the person or the server's fill,
     * that only its browser holds: the tab is kept open longer while unused.
     */
    readonly typedIn: (ref: BrowserTabRef) => Effect.Effect<void>;
    /**
     * `botId` may browse no more, its browser turned off or the bot deleted:
     * its queued actions fail, its leases end, and it is on no tab.
     */
    readonly withdraw: (botId: BotId) => Effect.Effect<void>;
    /**
     * Serves `host`, which said `hello`, until the scope closes or its events
     * end: its tabs join the list, and new tabs may open on it. A desktop's
     * tabs then wait `DESKTOP_GRACE` for it to come back before they are
     * parked. `hello` is the one the caller checked: the host is not asked
     * again, so it cannot say it is another. `ended` returns once its events
     * end.
     */
    readonly attachHost: (
      host: PageHost,
      hello: BrowserHostHello,
    ) => Effect.Effect<{ readonly ended: Effect.Effect<void> }, never, Scope.Scope>;
    /**
     * The person said yes to a change of the extensions of their browsers:
     * each desktop connected that takes such changes is given what it has
     * to do, in the background. One away is given it as it next connects.
     */
    readonly extensionsDecided: Effect.Effect<void>;
    /**
     * The adds the person said yes to that were dropped for every desktop,
     * as each is: one a desktop refused, its version from the store asking
     * for more than the card showed, and one the store did not give.
     */
    readonly extensionsNotAdded: Stream.Stream<NotAdded>;
    /**
     * The card of `id`, an extension from the store, read from a connected
     * desktop's own copy, for a bot's ask to remove it. None when no desktop
     * connected has it.
     */
    readonly extensionCardOf: (
      id: BrowserExtensionId,
    ) => Effect.Effect<Option.Option<BrowserExtensionCard>>;
    /** Why the server's own browser could not start the last time it was asked to; none once it did. */
    readonly serverProblem: Stream.Stream<Option.Option<ServerBrowserProblem>>;
    /** The tab a bot's call works on, as the `browser_*` tools resolve it. */
    readonly toolTab: (
      botId: BotId,
      ref: BrowserTabRef | undefined,
    ) => Effect.Effect<Option.Option<SharedBrowserTab>>;
    /** A tab's control and live host. */
    readonly handsOf: (ref: BrowserTabRef) => Effect.Effect<Option.Option<TabHands>>;
    /** The tabs a browser help card waits on now (`TabAccess.helpWaits`). */
    readonly helpWaits: (tabs: ReadonlySet<BrowserTabRef>) => Effect.Effect<void>;
    /** The bots a person's hold turned away, once it ended (`TabAccess.turnedAway`). */
    readonly turnedAway: Effect.Effect<ReadonlyArray<TurnedAway>>;
    /** `TabAccess.settled`. */
    readonly settled: (away: TurnedAway) => Effect.Effect<void>;
    /**
     * Reads `url` for a page watch (decision 0127) in the server's browser,
     * started if it is not running, in a page that is no tab, with the
     * jar's sign-ins for it put there first. The browser closes once idle,
     * as it does after its last tab.
     */
    readonly readPage: (
      url: string,
    ) => Effect.Effect<RenderedPage, ServerBrowserUnavailable | BrowserHostError>;
    readonly tools: BrowserTools;
  }
>()("@j3-bots/server/browser/Browser") {}

/** A host, by what it runs on: `server`, or `desktop:<device>`. */
type HostKey = string;
const SERVER: HostKey = "server";
const desktopKey = (device: DeviceId): HostKey => `desktop:${device}`;
const keyOfHello = (hello: BrowserHostHello): HostKey =>
  hello.host.kind === "server" ? SERVER : desktopKey(hello.host.device);

/** The host events the shared sign-ins follow. */
const SIGNINS_EVENTS: ReadonlySet<BrowserHostEvent["type"]> = new Set([
  "tab.opened",
  "tab.changed",
  "tab.closed",
  "cookies.changed",
  "storage.changed",
]);

interface Host {
  readonly key: HostKey;
  readonly host: PageHost;
  readonly hello: BrowserHostHello;
  /** Its sync with the shared sign-ins. */
  readonly signIns: SignInsAttachment;
  /** When the person last used this desktop, as far as its host says. */
  activeAt: number;
  /** The tab the person has in front of them in this desktop's app. */
  focused: BrowserTabRef | null;
  focusedAt: number;
  /** Whether a tab that opens on it now paints (`paints`): a bot's new tab opens elsewhere while not. */
  paints: boolean;
  /** The bot each download that is still running is for, decided as it started. */
  readonly downloads: Map<
    BrowserDownloadId,
    { readonly botId: BotId; readonly tab: BrowserTabRef }
  >;
}

interface Tab {
  readonly ref: BrowserTabRef;
  readonly openedBy: BrowserTabOpener;
  readonly private: boolean;
  readonly createdAt: number;
  url: string;
  title: string;
  loading: boolean;
  loadError: BrowserLoadError | null;
  dialog: BrowserDialog | null;
  /** The page's passkey request, as its host last reported it (decision 0145). */
  passkey: BrowserPasskey | null;
  /** The site's icon, as its host last reported it. */
  icon: BrowserTabIcon | null;
  /** The group its desktop's strip has it in, as that desktop last reported it. */
  group: BrowserTabGroup | null;
  /** Where it runs, also while it waits for its desktop to come back. */
  where: BrowserTabWhere;
  /** Where it last ran: null when no one knows, as for a tab parked since before a restart. */
  ranIn: "server" | DeviceId | null;
  /**
   * Why it did not open again, or that its page crashed, for the person who watched it then: until
   * it opens, or they leave. Whoever looks later tries afresh.
   */
  problem: BrowserTabProblem | null;
  /** The document its page shows, as the host it runs on counts them: null until it says one. */
  document: number | null;
  /**
   * The last document something was typed on, while its page may still show it. Typed before the
   * host said which it was, it is the next the host says.
   */
  typedOn: { readonly document: number | null } | null;
  /** When each bot last used it. */
  readonly bots: Map<BotId, number>;
  usedAt: number;
  /** When a viewer last left it: a page someone just looked at is not idle yet. */
  watchedAt: number;
  readonly control: TabControl;
  readonly scope: Scope.Closeable;
  /** Its last actions, with who made each. */
  readonly actions: Array<{ readonly n: number; readonly by: BotId }>;
  actionCount: number;
  /** How many times it was opened again after its host lost it. */
  reopened: number;
  /** How many times a person used its page, or a device told of it. */
  personUses: number;
  /** How many times its page moved under what a bot measured on it (`WatchedTab.shifted`). */
  shifts: number;
  /** `shifts` as each session last took points of its page: a snapshot with boxes, or a script. */
  readonly pointsFrom: Map<PageReader["id"], number>;
  /** What its viewers do before a bot's action runs there (`WatchedTab.beforeActs`). */
  beforeActs: Effect.Effect<void>;
  /** The device whose person asked the bots to wait for them here, as it is stored. */
  waitsFor: DeviceId | null;
  viewers: number;
  /** The viewers a person looks at its page live in, and when the last of them began to. */
  lookers: number;
  lookedAt: number;
  /** The host it runs on now: set as it moves, and as its host goes. */
  readonly hostChanges: SubscriptionRef.SubscriptionRef<Option.Option<PageHost>>;
  /** Its opening again after its host lost it, while that runs. */
  reopening: Reopening | null;
  /** What each bot saw of it when it last used it. */
  readonly seen: Map<BotId, Seen>;
  /** Lines each bot reads with its next result here: what happened meanwhile. */
  readonly pending: Map<BotId, Array<string>>;
  /** How many downloads of each bot ended that it neither waited for nor was told of yet. */
  readonly downloaded: Map<BotId, number>;
  /** Ends each bot's wait for a download of its to end. */
  readonly downloadWaits: Map<BotId, Deferred.Deferred<void>>;
  /** The bots' calls that run on it now. */
  readonly calls: Set<{ readonly botId: BotId }>;
  /** How many times each session missed a reading its host may count as read (`readerOf`). */
  readonly missed: Map<PageReader["id"], number>;
  /** Every tab its page opened, in order, closed ones included. */
  readonly opened: Array<BrowserTabRef>;
  /**
   * Whether its host was last told a bot is on it, or a browser help card
   * waits on it (`tab.automation`), on a host with `automation`: null until it
   * is told, and again once the tab runs on another host or its host connects
   * again.
   */
  automationTold: { readonly automated: boolean; readonly helpWaits: boolean } | null;
  /** One telling at a time, so the host hears them in the order they were decided. */
  readonly automationLock: Semaphore.Semaphore;
}

/** A tab's opening again, which runs on its own: whoever asks meanwhile waits for the same. */
interface Reopening {
  readonly done: Deferred.Deferred<Host, NoPlace | BrowserHostError | OpeningGivenUp>;
  /** Whether a bot asked for it: it then opens whether or not the person still looks. */
  forBot: boolean;
  /** The host it opens on, once it has a place there. */
  target: HostKey | null;
  /** The document its page shows, as that host counts them, while its tab is not there yet. */
  document: number | null;
  givenUp: boolean;
  fiber: Fiber.Fiber<void> | null;
}

/** When a person or a bot last used or looked at `tab`: it is idle from then. */
const idleSince = (tab: Tab) => Math.max(tab.usedAt, tab.watchedAt);

const keyOfWhere = (where: BrowserTabWhere): HostKey | null => {
  switch (where.kind) {
    case "parked":
      return null;
    case "server":
      return SERVER;
    case "desktop":
      return desktopKey(where.device);
  }
};

/** Where a tab at `where` runs, as `Tab.ranIn` keeps it, or null for one that runs nowhere. */
const runsIn = (where: BrowserTabWhere): Tab["ranIn"] => {
  switch (where.kind) {
    case "parked":
      return null;
    case "server":
      return "server";
    case "desktop":
      return where.device;
  }
};

const whereOfHello = (hello: BrowserHostHello): BrowserTabWhere =>
  hello.host.kind === "server"
    ? { kind: "server" }
    : {
        kind: "desktop",
        device: hello.host.device,
        ...(hello.capabilities.pointers === true ? { pointers: true } : {}),
      };

/** The actions that leave something on the page that only its browser holds. */
const FILLS: ReadonlySet<BrowserAction["action"]> = new Set(["type", "select", "upload"]);

/** Whether `action` is aimed at a point the bot took of the page, not at an element. */
const aimsByPoint = (action: BrowserAction): boolean => {
  switch (action.action) {
    case "click":
    case "hover":
      return action.x !== undefined;
    case "drag":
      return action.x !== undefined || action.toX !== undefined;
    // A scroll at a point only says what is to scroll, and changes nothing there.
    case "scroll":
    case "type":
    case "select":
    case "upload":
    case "press":
      return false;
  }
};

/** What a bot saw of a tab when it last used it, for the notice of its next call. */
interface Seen {
  readonly actions: number;
  readonly personUses: number;
  readonly reopened: number;
}

/** A file name with no folder in it, at most an attachment name's length. */
const plainName = (name: string): string => {
  const plain = name.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, MAX_ATTACHMENT_NAME_LENGTH);
  return plain.length === 0 || plain === "." || plain === ".." ? "file" : plain;
};

export const layer = Layer.effect(
  Browser,
  Effect.gen(function* () {
    const store = yield* makeRegistryStore;
    const bots = yield* BotStore;
    const devices = yield* Devices;
    const auth = yield* DeviceAuth;
    const ids = yield* Ids;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const readWorkspaceFile = yield* workspaceReader;
    const serverBrowser = yield* ServerBrowser;
    const signIns = yield* SignIns;
    const serviceScope = yield* Effect.scope;

    const tabs = new Map<BrowserTabRef, Tab>();
    const hosts = new Map<HostKey, Host>();
    /** Each bot's current tab: the one it last opened or used. */
    const current = new Map<BotId, BrowserTabRef>();
    const newTabs = makeNewTabs();
    /**
     * The current tab of each bot that closed by no doing of the bot, until the bot shows it knows
     * where it is: it reads the page it is on, names a tab or opens one. Being told is not enough:
     * a bot may have sent its next call before it read the answer.
     */
    const closedUnder = new Map<BotId, BrowserTabRef>();
    /**
     * The tabs a browser help card waits on, as `BrowserHelp` last said: no
     * bot works in one until its card closes (decision 0185).
     */
    let helpWaiting: ReadonlySet<BrowserTabRef> = new Set();
    /**
     * The last action of each main session on each tab that a person's hold kept from running,
     * until it goes on by itself on that tab or `BrowserHelp` settles it: as stored, since each was
     * promised a turn. By `awayKey`.
     */
    const awayKey = (sessionId: PageReader["id"], ref: BrowserTabRef) => `${sessionId} ${ref}`;
    const awayFrom = new Map(
      (yield* store.owed).map((owed) => [awayKey(owed.sessionId, owed.tab), owed]),
    );
    const graces = new Map<HostKey, Fiber.Fiber<void>>();
    /**
     * The tabs a desktop's hello did not name that the server forgot rather than parked, as a
     * person's tab with no address: by the host that held them. Nobody closed them, so one the
     * desktop tells it opened again is its own, not one to close.
     */
    const letGo = new Map<BrowserTabRef, HostKey>();
    /** Whether `ref`, which the server no longer knows, is one `key`'s hello let go. */
    const takenBack = (ref: BrowserTabRef, key: HostKey) => {
      if (letGo.get(ref) !== key) return false;
      letGo.delete(ref);
      return true;
    };
    const version = yield* SubscriptionRef.make(0);
    const pointers = yield* PubSub.unbounded<BotPointer>();
    const notAddedHub = yield* PubSub.unbounded<NotAdded>();
    const serverProblem = yield* SubscriptionRef.make<Option.Option<ServerBrowserProblem>>(
      Option.none(),
    );
    /** One start or stop of the server's browser at a time. */
    const serverLock = yield* Semaphore.make(1);
    const pushLock = yield* Semaphore.make(1);
    /** Placement, one at a time, so two tabs never take the server's last place. */
    const roomLock = yield* Semaphore.make(1);
    /** Server tabs placed and not registered there yet, counted against the cap. */
    let serverPending = 0;
    /** The openings again among them, until each is done: also of a tab that closed meanwhile. */
    const placed = new Set<Reopening>();
    let server: Scope.Closeable | null = null;
    /** The server's browser's start under way, which every caller waits for. */
    let serverStarting: Deferred.Deferred<Host, ServerBrowserUnavailable> | null = null;
    /** How many watches' pages the server's browser is reading now: it does not close meanwhile. */
    let serverReads = 0;
    /** The server's browser's reader of a watch's page, while it runs. */
    let serverReader: ServerHost["readPage"] | null = null;
    /** When the server's browser last started or had a tab used, so an empty one closes only once idle. */
    let serverUsedAt = 0;

    const now = Clock.currentTimeMillis;
    const bump = SubscriptionRef.update(version, (n) => n + 1);

    const nameOf = Effect.fnUntraced(function* (botId: BotId) {
      const found = yield* bots.find(botId);
      return Option.match(found, {
        onNone: () => "Another bot",
        onSome: (stored) => stored.bot.profile.name,
      });
    });

    const botName = Effect.fnUntraced(function* (botId: BotId) {
      return { bot: botId, name: Label.make(yield* nameOf(botId)) } satisfies BrowserBotName;
    });

    /** The group `botId`'s tab for `task` goes in: named for it, in the bot's color when it is one this version knows. */
    const groupAsked = Effect.fnUntraced(function* (botId: BotId, task: string) {
      const found = yield* bots.find(botId);
      const color = Option.flatMap(found, (stored) =>
        decodeGroupColor(stored.bot.profile.avatar.color),
      );
      return Option.match(color, {
        onNone: () => ({ name: task }),
        onSome: (color) => ({ name: task, color }),
      }) satisfies BrowserTabGroupAsked;
    });

    const deviceName = Effect.fnUntraced(function* (device: DeviceId) {
      const listed = yield* devices.list(device);
      const name = listed.find((each) => each.id === device)?.name ?? "";
      return name.length === 0 ? Option.none() : Option.some(Label.make(name.slice(0, 64)));
    });

    /** The bots on a tab within `ON_IT_FOR` of `at`, or every one it keeps, the most recent first. */
    const onItOf = (tab: Tab, at: number | null): ReadonlyArray<BotId> =>
      [...tab.bots.entries()]
        .filter(([, usedAt]) => at === null || at - usedAt < Duration.toMillis(ON_IT_FOR))
        .sort((left, right) => right[1] - left[1])
        .map(([botId]) => botId);

    const persist = (tab: Tab) =>
      tab.private
        ? Effect.void
        : store.save({
            ref: tab.ref,
            url: tab.url,
            title: tab.title,
            openedBy: tab.openedBy,
            onIt: onItOf(tab, null),
            createdAt: tab.createdAt,
            usedAt: tab.usedAt,
            waitsFor: tab.waitsFor,
          } satisfies StoredTab);

    /**
     * Owes the session of `reader` a turn once the person gives `tab` back, and says whether it
     * does: stored before the bot is told. A session that is not a bot's main one gets no turn.
     */
    const oweTurn = Effect.fnUntraced(function* ({ id, botId }: PageReader, tab: Tab) {
      const owed = { sessionId: id, botId, tab: tab.ref, at: yield* now };
      const main = yield* store.owe(owed);
      if (main) awayFrom.set(awayKey(id, tab.ref), owed);
      return main;
    }, Effect.uninterruptible);

    /** The session went on by itself on the tab `ref`, or is owed nothing for it. */
    const repayTurn = (sessionId: PageReader["id"], ref: BrowserTabRef) =>
      Effect.andThen(
        store.repay(sessionId, ref),
        Effect.sync(() => awayFrom.delete(awayKey(sessionId, ref))),
      ).pipe(Effect.uninterruptible);

    /**
     * A person's holds from `device` end once it is revoked: nobody can give
     * the tabs back from it then, and a "Wait for me" would hold them for
     * good. One watch per device that holds a tab.
     */
    const revokeWatched = new Set<DeviceId>();
    const endsOnRevoke = (device: DeviceId) =>
      Effect.suspend(() => {
        if (revokeWatched.has(device)) return Effect.void;
        revokeWatched.add(device);
        return auth.revoked(device).pipe(
          // Another device's release gives nothing back, so every tab is asked.
          Effect.andThen(
            Effect.suspend(() =>
              Effect.forEach(tabs.values(), (each) => each.control.release(device, false), {
                discard: true,
              }),
            ),
          ),
          Effect.ensuring(Effect.sync(() => revokeWatched.delete(device))),
          Effect.forkIn(serviceScope),
          Effect.asVoid,
        );
      });

    /**
     * What `device` runs from the Chrome Web Store stops being followed once
     * it is revoked (decision 0129). One watch per device the server's
     * browser follows.
     */
    const followWatched = new Set<DeviceId>();
    const forgottenOnRevoke = (device: DeviceId) =>
      Effect.suspend(() => {
        if (followWatched.has(device)) return Effect.void;
        followWatched.add(device);
        return auth
          .revoked(device)
          .pipe(
            Effect.andThen(serverBrowser.storeExtensions.forget(device)),
            Effect.ensuring(Effect.sync(() => followWatched.delete(device))),
            Effect.forkIn(serviceScope),
            Effect.asVoid,
          );
      });
    yield* Effect.forEach(yield* serverBrowser.storeExtensions.devices, forgottenOnRevoke, {
      discard: true,
    });

    const hostOf = (tab: Tab): Host | undefined => {
      const key = keyOfWhere(tab.where);
      return key === null ? undefined : hosts.get(key);
    };

    /** Tells the tab's viewers the host it runs on now. That host has not been told of its bots. */
    const hostMoved = (tab: Tab) =>
      Effect.suspend(() => {
        tab.automationTold = null;
        const host = hostOf(tab);
        // A host that reports no icons would never replace the last host's, as the tab goes on.
        if (host !== undefined && host.hello.capabilities.icons !== true) tab.icon = null;
        return SubscriptionRef.set(tab.hostChanges, Option.fromUndefinedOr(host?.host));
      });

    /**
     * Tells the tab's host whether a bot is on it now, when that changed
     * since it was last told: its pages say they are under automation while
     * one is (decision 0112), and not while a browser help card waits on it,
     * when no bot may work there (decision 0185): it is told of the card too,
     * as the page must stay as it is until the person comes. A host without `automation`
     * is never told. A host that did not answer within `AUTOMATION_ANSWER` may
     * still take it late, so what it was told is unknown, and it is told again
     * next time, whatever is wanted then.
     */
    const tellAutomation = (tab: Tab) =>
      tab.automationLock.withPermits(1)(
        Effect.gen(function* () {
          const host = hostOf(tab);
          if (host === undefined || host.hello.capabilities.automation !== true) return;
          const helpWaits = helpWaiting.has(tab.ref);
          const automated = !helpWaits && onItOf(tab, yield* now).length > 0;
          const told = tab.automationTold;
          if (told?.automated === automated && told.helpWaits === helpWaits) return;
          const answered = yield* host.host.automation({ tab: tab.ref, automated, helpWaits }).pipe(
            Effect.timeout(AUTOMATION_ANSWER),
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
          if (hostOf(tab) === host) tab.automationTold = answered ? { automated, helpWaits } : null;
        }),
      );

    /**
     * Tells the tab's host, in the background, whether a bot is on it: for
     * the sweep and a bot that leaves, which no host that is slow to answer
     * holds up.
     */
    const tellAutomationAside = (tab: Tab) =>
      Effect.asVoid(Effect.forkIn(tellAutomation(tab), serviceScope));

    /**
     * Records that `host` opened `tab` saying whether a bot is on it, unless
     * the tab was told something since: a bot's telling may come between the
     * host's report of the tab and this.
     */
    const openedTold = (tab: Tab, host: Host, automated: boolean) =>
      tab.automationLock.withPermits(1)(
        Effect.sync(() => {
          if (
            tab.automationTold === null &&
            host.hello.capabilities.automation === true &&
            hostOf(tab) === host
          )
            tab.automationTold = { automated, helpWaits: false };
        }),
      );

    const makeTab = Effect.fnUntraced(function* (input: {
      readonly ref: BrowserTabRef;
      readonly openedBy: BrowserTabOpener;
      readonly private: boolean;
      readonly createdAt: number;
      readonly usedAt: number;
      readonly url: string;
      readonly title: string;
      readonly where: BrowserTabWhere;
      readonly onIt: ReadonlyArray<BotId>;
      readonly waitsFor?: DeviceId | null;
    }) {
      const scope = yield* Scope.fork(serviceScope);
      const control = yield* makeTabControl.pipe(Scope.provide(scope));
      const { waitsFor = null } = input;
      if (waitsFor !== null) yield* control.waitForMe(waitsFor);
      const tab: Tab = {
        ref: input.ref,
        openedBy: input.openedBy,
        private: input.private,
        createdAt: input.createdAt,
        url: input.url,
        title: input.title,
        loading: false,
        loadError: null,
        dialog: null,
        passkey: null,
        icon: null,
        group: null,
        where: input.where,
        ranIn: runsIn(input.where),
        problem: null,
        document: null,
        typedOn: null,
        bots: new Map(input.onIt.map((botId) => [botId, input.usedAt])),
        usedAt: input.usedAt,
        watchedAt: input.usedAt,
        control,
        scope,
        actions: [],
        actionCount: 0,
        reopened: 0,
        personUses: 0,
        shifts: 0,
        pointsFrom: new Map(),
        beforeActs: Effect.void,
        waitsFor,
        viewers: 0,
        lookers: 0,
        lookedAt: 0,
        hostChanges: yield* SubscriptionRef.make(Option.none<PageHost>()),
        reopening: null,
        seen: new Map(),
        pending: new Map(),
        downloaded: new Map(),
        downloadWaits: new Map(),
        calls: new Set(),
        missed: new Map(),
        opened: [],
        automationTold: null,
        automationLock: yield* Semaphore.make(1),
      };
      tabs.set(tab.ref, tab);
      yield* hostMoved(tab);
      // Each change of hands changes the list. A "Wait for me" is stored: only the person ends it.
      yield* control.changes.pipe(
        Stream.runForEach(
          Effect.fnUntraced(function* ({ holder }) {
            const person = holder?.kind === "person" ? holder : null;
            const waits = person?.anywhere === true ? person.device : null;
            if (tab.waitsFor !== waits) {
              tab.waitsFor = waits;
              yield* persist(tab);
            }
            if (person !== null) yield* endsOnRevoke(person.device);
            yield* bump;
          }),
        ),
        Effect.forkIn(scope),
      );
      return tab;
    });

    const moveTo = Effect.fnUntraced(function* (tab: Tab, where: BrowserTabWhere) {
      const key = keyOfWhere(where);
      if (key !== keyOfWhere(tab.where)) {
        // A group is a strip's: a tab that goes to another host leaves it, and its new desktop says its own.
        tab.group = null;
        // Its page there is another, with nothing typed on it, and each host counts from its own start.
        tab.document = null;
        tab.typedOn = null;
      }
      tab.where = where;
      if (where.kind !== "parked") {
        tab.ranIn = runsIn(where);
        tab.problem = null;
      }
      if (where.kind === "server") serverUsedAt = yield* now;
      yield* hostMoved(tab);
      // It runs, so its opening on another host, as while its desktop was away, is for nothing.
      const { reopening } = tab;
      if (key !== null && reopening !== null && reopening.target !== key) yield* giveUp(reopening);
    });

    /**
     * Forgets a tab: it closed. A bot whose current tab it was is back on the page that opened it,
     * if that is still open and the bot was on it. It is to be told, unless it is back where it
     * thinks it is, never told of the tab that closed.
     */
    const forget = Effect.fnUntraced(function* (tab: Tab) {
      if (tabs.get(tab.ref) !== tab) return;
      tabs.delete(tab.ref);
      const opener = tab.openedBy.kind === "page" ? tabs.get(tab.openedBy.tab) : undefined;
      for (const [botId, ref] of current) {
        if (ref !== tab.ref) continue;
        const back = opener !== undefined && forBots(opener) && opener.bots.has(botId);
        if (back) current.set(botId, opener.ref);
        else current.delete(botId);
        const knew = newTabs.untold(botId, tab.ref) === undefined;
        if (knew || !back) closedUnder.set(botId, tab.ref);
      }
      newTabs.closed(tab.ref);
      if (tab.reopening !== null) yield* giveUp(tab.reopening);
      yield* tab.control.close;
      yield* store.remove(tab.ref);
      yield* Scope.close(tab.scope, Exit.void);
      yield* bump;
    });

    /**
     * Whether a bot may see and use `tab`: no private tab, and no new tab of the
     * person's that has no page yet, which waits for the address they type.
     */
    const forBots = (tab: Tab) =>
      !tab.private && !(tab.openedBy.kind === "person" && tab.url === "");

    /**
     * Parks a tab: its host lost it or let it go. It keeps its ref, address and title. One no
     * bot may use is forgotten instead: a private tab leaves nothing behind, and a new tab of
     * the person's that never went anywhere has nothing to open again. `crashed`: its page or
     * its browser stopped working, so under a person who watches it, it opens again only when
     * asked, rather than crash over and over in front of them.
     */
    const park = Effect.fnUntraced(function* (tab: Tab, crashed = false) {
      if (!forBots(tab)) return yield* forget(tab);
      yield* moveTo(tab, { kind: "parked" });
      tab.problem = crashed && tab.viewers > 0 ? "browser-page-crashed" : null;
      tab.loading = false;
      tab.dialog = null;
      tab.passkey = null;
      yield* bump;
    });

    const pageOf = (tab: Tab): BrowserPageState => ({
      tab: tab.ref,
      url: tab.url,
      title: tab.title,
      loading: tab.loading,
      loadError: tab.loadError,
      dialog: tab.dialog,
      passkey: tab.passkey,
    });

    const learnPage = (tab: Tab, page: BrowserPageState) => {
      tab.url = page.url;
      tab.title = page.title;
      tab.loading = page.loading;
      tab.loadError = page.loadError;
      tab.dialog = page.dialog;
      tab.passkey = page.passkey ?? null;
    };

    /** The icon a host's event gives, if it gives one: left out, the tab keeps its own. */
    const learnIcon = (tab: Tab, event: { readonly icon?: BrowserTabIcon | null | undefined }) => {
      if (event.icon !== undefined) tab.icon = event.icon;
    };

    /** The icon a host's hello names for the tab, or none: a host lists only the icons it has. */
    const helloIcon = (hello: BrowserHostHello, ref: BrowserTabRef): BrowserTabIcon | null =>
      hello.icons?.find((each) => each.tab === ref)?.icon ?? null;

    /** The group a host's event gives, if it gives one: left out, the tab stays in its own. */
    const learnGroup = (
      tab: Tab,
      event: { readonly group?: BrowserTabGroup | null | undefined },
    ) => {
      if (event.group !== undefined) tab.group = event.group;
    };

    /** The group a host's hello names for the tab, or none: a host lists only the tabs in one. */
    const helloGroup = (hello: BrowserHostHello, ref: BrowserTabRef): BrowserTabGroup | null =>
      hello.groups?.find((each) => each.tab === ref)?.group ?? null;

    // Notes are kept only for a bot on the tab: one withdrawn meanwhile,
    // whose action or download ended later, gets none.
    const tell = (botId: BotId, ref: BrowserTabRef, line: string) => {
      const tab = tabs.get(ref);
      if (tab === undefined || !tab.bots.has(botId)) return;
      const lines = tab.pending.get(botId) ?? [];
      lines.push(line);
      tab.pending.set(botId, lines);
    };

    // -----------------------------------------------------------------------
    // Downloads

    /** Tells the bot how its download from the tab ended, saved or not, waiting for it or not. */
    const tellDownload = (botId: BotId, ref: BrowserTabRef, line: string) => {
      tell(botId, ref, line);
      const tab = tabs.get(ref);
      if (tab === undefined || !tab.bots.has(botId)) return;
      tab.downloaded.set(botId, (tab.downloaded.get(botId) ?? 0) + 1);
      const wait = tab.downloadWaits.get(botId);
      if (wait !== undefined) Deferred.doneUnsafe(wait, Effect.void);
    };

    /**
     * Waits until a download of the bot's from `tab` ends, or has since its last result there: how
     * it went is among the news of the answer. Each wait takes one, so a batch waits for each file.
     */
    const downloadEnds = Effect.fnUntraced(function* (
      botId: BotId,
      host: Host,
      tab: Tab,
      timeoutMs: number,
    ) {
      const took = () => {
        const ends = tab.downloaded.get(botId) ?? 0;
        if (ends > 0) tab.downloaded.set(botId, ends - 1);
        return ends > 0;
      };
      if (took()) return;
      const ended = tab.downloadWaits.get(botId) ?? Deferred.makeUnsafe<void>();
      tab.downloadWaits.set(botId, ended);
      yield* Deferred.await(ended).pipe(
        Effect.timeoutOrElse({
          duration: timeoutMs,
          orElse: () =>
            Effect.suspend(() => {
              const running = [...host.downloads.values()].some(
                (download) => download.botId === botId && download.tab === tab.ref,
              );
              return Effect.fail(
                refusal(running ? BROWSER_NOTES.downloadRuns : BROWSER_NOTES.noDownload),
              );
            }),
        }),
        Effect.ensuring(
          Effect.sync(() => {
            if (tab.downloadWaits.get(botId) === ended) tab.downloadWaits.delete(botId);
          }),
        ),
      );
      took();
    });

    /** A free name in `folder` for `name`: `name`, then `name (2)`, and on. */
    const freeName = Effect.fnUntraced(function* (folder: string, name: string) {
      const dot = name.lastIndexOf(".");
      const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
      for (let count = 1; count < 1_000; count++) {
        const candidate = count === 1 ? name : `${stem} (${count})${extension}`;
        const taken = yield* fs
          .exists(path.join(folder, candidate))
          .pipe(Effect.orElseSucceed(() => true));
        if (!taken) return Option.some(candidate);
      }
      return Option.none<string>();
    });

    /**
     * Keeps a file a bot's action downloaded in the bot's workspace, and
     * tells the bot with its next result on the tab. A download no bot's
     * action made is let go.
     */
    const keepDownload = Effect.fnUntraced(function* (
      host: Host,
      event: Extract<BrowserHostEvent, { readonly type: "download.finished" }>,
    ) {
      const botId = host.downloads.get(event.download)?.botId ?? null;
      host.downloads.delete(event.download);
      // One that did not finish left the host no file to take.
      if (event.outcome === "cancelled" || event.outcome === "failed") {
        if (botId !== null)
          tellDownload(
            botId,
            event.tab,
            event.outcome === "cancelled"
              ? BROWSER_NOTES.downloadCancelled(event.name)
              : BROWSER_NOTES.downloadFailed(event.name),
          );
        return;
      }
      const letGo = host.host.takeDownload({ download: event.download }).pipe(Effect.ignore);
      if (botId === null) return yield* letGo;
      if (event.size > MAX_ATTACHMENT_SIZE) {
        tellDownload(botId, event.tab, BROWSER_NOTES.downloadTooLarge(event.name));
        return yield* letGo;
      }
      const stored = yield* bots.find(botId);
      const root = Option.flatMap(stored, (found) => found.workspaceRoot);
      if (Option.isNone(root)) return yield* letGo;
      const { bytes } = yield* host.host.takeDownload({ download: event.download });
      const folder = path.join(root.value, DOWNLOADS);
      yield* fs.makeDirectory(folder, { recursive: true });
      const name = yield* freeName(folder, plainName(event.name));
      if (Option.isNone(name)) return;
      yield* fs.writeFile(path.join(folder, name.value), bytes, { flag: "wx" });
      tellDownload(botId, event.tab, BROWSER_NOTES.downloaded(`${DOWNLOADS}/${name.value}`));
    });

    // -----------------------------------------------------------------------
    // Hosts

    /** A tab its host opened by itself: a pop-up, or a tab the person opened in the app. */
    const adoptUnknown = Effect.fnUntraced(function* (
      hello: BrowserHostHello,
      page: BrowserPageState,
      opener: BrowserTabRef | null,
      reportedPrivate: boolean,
      icon: BrowserTabIcon | null,
      group: BrowserTabGroup | null,
    ) {
      const at = yield* now;
      const openerTab = opener === null ? undefined : tabs.get(opener);
      // What a private tab opens is private too, whatever its host says.
      const isPrivate = reportedPrivate || openerTab?.private === true;
      const openedBy: BrowserTabOpener =
        opener !== null
          ? { kind: "page", tab: opener }
          : hello.host.kind === "desktop"
            ? { kind: "person", device: hello.host.device }
            : { kind: "page", tab: page.tab };
      const tab = yield* makeTab({
        ref: page.tab,
        openedBy,
        private: isPrivate,
        createdAt: at,
        usedAt: at,
        url: page.url,
        title: page.title,
        where: whereOfHello(hello),
        // The bots on its opener are on a pop-up, as on a sign-in's; never on a private tab.
        onIt: openerTab === undefined || isPrivate ? [] : onItOf(openerTab, at),
      });
      learnPage(tab, page);
      tab.icon = icon;
      tab.group = group;
      // A pop-up becomes the current tab of the bots whose current tab opened
      // it, unless it is private: no bot ever has one. They are told of it, and
      // so is a bot with a call on that page that is on another tab meanwhile.
      if (openerTab !== undefined && !isPrivate) {
        openerTab.opened.push(tab.ref);
        const toTell = new Set([...openerTab.calls].map(({ botId }) => botId));
        for (const [botId, ref] of current) {
          if (ref !== openerTab.ref) continue;
          current.set(botId, tab.ref);
          toTell.add(botId);
        }
        newTabs.opened({ tab: tab.ref, from: openerTab.ref }, toTell);
      }
      yield* persist(tab);
      yield* bump;
    });

    const onHostEvent = (entry: Host) =>
      Effect.fnUntraced(function* (event: BrowserHostEvent) {
        const { key, hello } = entry;
        // A connection another of the same host replaced says nothing more.
        if (hosts.get(key) !== entry) return;
        const own = (ref: BrowserTabRef) => {
          const tab = tabs.get(ref);
          return tab !== undefined && keyOfWhere(tab.where) === key ? tab : undefined;
        };
        switch (event.type) {
          case "tab.opened": {
            const known = tabs.get(event.page.tab);
            if (known === undefined && event.restored === true && !takenBack(event.page.tab, key))
              return yield* entry.host.close(event.page.tab).pipe(Effect.ignore);
            if (known === undefined)
              return yield* adoptUnknown(
                hello,
                event.page,
                event.opener,
                event.private,
                event.icon ?? null,
                null,
              );
            // A tab runs in one place: one that runs on another live host is closed here.
            const elsewhere = keyOfWhere(known.where);
            if (elsewhere !== null && elsewhere !== key && hosts.has(elsewhere)) {
              return yield* entry.host.close(event.page.tab).pipe(Effect.ignore);
            }
            learnPage(known, event.page);
            learnIcon(known, event);
            yield* moveTo(known, whereOfHello(hello));
            return yield* bump;
          }
          case "tab.changed": {
            const tab = own(event.page.tab);
            if (tab === undefined) {
              // Of a page that opens again here: its tab goes to it once it is open.
              const reopening = tabs.get(event.page.tab)?.reopening;
              if (reopening?.target === key && event.document !== undefined)
                reopening.document = event.document;
              return;
            }
            const moved = tab.url !== event.page.url || tab.title !== event.page.title;
            learnPage(tab, event.page);
            learnIcon(tab, event);
            learnGroup(tab, event);
            if (event.document !== undefined) {
              tab.document = event.document;
              const typedOn = tab.typedOn?.document;
              if (typedOn === null) tab.typedOn = { document: event.document };
              else if (typedOn !== undefined && typedOn < event.document) tab.typedOn = null;
            }
            if (moved) yield* persist(tab);
            return yield* bump;
          }
          case "tab.closed": {
            const tab = own(event.tab);
            if (tab === undefined) return;
            // A tab that crashed is parked, so the bots on it can open it again.
            return yield* event.crashed ? park(tab, true) : forget(tab);
          }
          case "tab.focused": {
            const at = yield* now;
            entry.focused = event.tab;
            entry.focusedAt = at;
            entry.activeAt = at;
            if (event.paints !== undefined) entry.paints = event.paints;
            return yield* bump;
          }
          case "person.input": {
            const tab = own(event.tab);
            const at = yield* now;
            entry.activeAt = at;
            if (tab === undefined || hello.host.kind !== "desktop") return;
            tab.usedAt = at;
            tab.personUses++;
            // Applied in the app already, also while another device holds
            // the tab: then it changes no hands.
            yield* tab.control.personInput(hello.host.device);
            return;
          }
          case "pointer": {
            const tab = own(event.tab);
            if (tab === undefined) return;
            const state = yield* tab.control.state;
            return yield* PubSub.publish(pointers, {
              tab: event.tab,
              botId: state.acting,
              action: event.action,
              x: event.x,
              y: event.y,
              // What a private tab's page holds is never told beyond it.
              ...(event.aim === undefined || tab.private ? {} : { aim: event.aim }),
            });
          }
          case "download.started": {
            // The bot whose action runs on the tab as it starts, which waits for one from it, as a
            // server may take a while to begin, or whose lease it is.
            const tab = own(event.tab);
            if (tab === undefined || tab.private) return;
            const state = yield* tab.control.state;
            const [waiting = null] = tab.downloadWaits.keys();
            const botId =
              state.acting ??
              (state.holder?.kind === "person" ? null : waiting) ??
              (state.holder?.kind === "bot" ? state.holder.botId : null);
            if (botId !== null) entry.downloads.set(event.download, { botId, tab: tab.ref });
            return;
          }
          case "download.finished":
            // Aside, so a slow transfer holds up none of the host's other events.
            return yield* keepDownload(entry, event).pipe(
              Effect.catchCause((cause) => Effect.logWarning("A download was not kept", cause)),
              Effect.forkIn(serviceScope),
              Effect.asVoid,
            );
          case "cookies.changed":
          case "storage.changed":
            // The shared sign-ins read these.
            return;
        }
      });

    /**
     * The host is gone: the server's tabs are parked now, a desktop's after
     * its grace. Meanwhile they are listed as away, and their viewers learn
     * at once that they have no host.
     */
    const detach = Effect.fnUntraced(function* (entry: Host) {
      if (hosts.get(entry.key) !== entry) return;
      hosts.delete(entry.key);
      if (entry.key === SERVER) {
        for (const tab of tabs.values())
          if (keyOfWhere(tab.where) === SERVER) yield* park(tab, true);
        return yield* bump;
      }
      for (const tab of tabs.values())
        if (keyOfWhere(tab.where) === entry.key) yield* hostMoved(tab);
      const fiber = yield* Effect.sleep(DESKTOP_GRACE).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            graces.delete(entry.key);
            if (hosts.has(entry.key)) return;
            for (const tab of tabs.values())
              if (keyOfWhere(tab.where) === entry.key) yield* park(tab);
          }),
        ),
        Effect.forkIn(serviceScope),
      );
      graces.set(entry.key, fiber);
      yield* bump;
    });

    const closeServerBrowser = Effect.suspend(() => {
      const running = server;
      if (running === null) return Effect.void;
      server = null;
      serverReader = null;
      return Scope.close(running, Exit.void);
    });

    const attach = Effect.fn("Browser.attachHost")(function* (
      host: PageHost,
      hello: BrowserHostHello,
    ) {
      const key = keyOfHello(hello);
      const at = yield* now;
      const grace = graces.get(key);
      if (grace !== undefined) {
        graces.delete(key);
        yield* Fiber.interrupt(grace);
      }
      // Its cookies agree with the shared sign-ins before any tab of it is used.
      const synced = yield* signIns.attach(host, hello);
      const entry: Host = {
        key,
        host,
        hello,
        signIns: synced,
        activeAt: at,
        focused: null,
        focusedAt: 0,
        paints: hello.paints ?? true,
        downloads: new Map(),
      };
      // Listed, and its detach set, in one step no interruption splits.
      yield* Effect.acquireRelease(
        Effect.sync(() => hosts.set(key, entry)),
        () => detach(entry),
      );
      // The host's tabs, matched with the registry. One that runs on another
      // live host since is closed here, so a tab runs in one place.
      const held = [
        ...hello.tabs.map((page) => ({ page, isPrivate: false })),
        ...(hello.privateTabs ?? []).map((page) => ({ page, isPrivate: true })),
      ];
      const restored = new Set(hello.restored ?? []);
      for (const { page, isPrivate } of held) {
        const known = tabs.get(page.tab);
        if (known === undefined) {
          // A tab the desktop opened again that closed while it was away stays closed.
          if (restored.has(page.tab) && !takenBack(page.tab, key))
            yield* host.close(page.tab).pipe(Effect.ignore);
          else
            yield* adoptUnknown(
              hello,
              page,
              null,
              isPrivate,
              helloIcon(hello, page.tab),
              helloGroup(hello, page.tab),
            );
          continue;
        }
        const elsewhere = keyOfWhere(known.where);
        if (elsewhere !== null && elsewhere !== key && hosts.has(elsewhere)) {
          yield* host.close(page.tab).pipe(Effect.ignore);
          continue;
        }
        learnPage(known, page);
        // A host that reports icons names each one it has: a tab it names none for has none.
        if (hello.capabilities.icons === true) known.icon = helloIcon(hello, page.tab);
        yield* moveTo(known, whereOfHello(hello));
        // And one that reports groups names each tab in one.
        if (hello.capabilities.groups === true) known.group = helloGroup(hello, page.tab);
      }
      // Tabs that waited for this desktop and that it no longer holds are parked. One parking
      // forgets is kept as let go, in case the desktop was still opening it again; what an
      // earlier hello let go and this one does not name is gone.
      for (const [ref, from] of letGo) if (from === key) letGo.delete(ref);
      for (const tab of tabs.values())
        if (keyOfWhere(tab.where) === key && !held.some(({ page }) => page.tab === tab.ref)) {
          if (!forBots(tab) && !tab.private) letGo.set(tab.ref, key);
          yield* park(tab);
        }
      yield* bump;
      const ended = yield* Deferred.make<void>();
      // What the sign-ins take of its events, in order, apart from the
      // registry's: their writes to other hosts never hold up its tabs.
      const toSignIns = yield* Queue.unbounded<BrowserHostEvent>();
      yield* Effect.forkScoped(
        Effect.forever(Queue.take(toSignIns).pipe(Effect.flatMap(synced.event))),
      );
      yield* host.events.pipe(
        Stream.runForEach((event) =>
          (SIGNINS_EVENTS.has(event.type) ? Queue.offer(toSignIns, event) : Effect.void).pipe(
            Effect.andThen(onHostEvent(entry)(event)),
          ),
        ),
        Effect.catchCause((cause) => Effect.logWarning("A browser host's events ended", cause)),
        Effect.ensuring(Deferred.succeed(ended, undefined)),
        // A host whose events end is gone. The server's own is closed too,
        // from outside the scope this runs in.
        Effect.andThen(
          key === SERVER
            ? Effect.asVoid(
                Effect.forkIn(serverLock.withPermits(1)(closeServerBrowser), serviceScope),
              )
            : detach(entry),
        ),
        Effect.forkScoped,
      );
      // A desktop where extensions cannot run has none to follow, and no change to take.
      if (hello.host.kind === "desktop" && hello.capabilities.storeExtensions !== true)
        yield* serverBrowser.storeExtensions.forget(hello.host.device);
      // The extensions from the store a desktop has, which the server's browser runs too.
      if (hello.host.kind === "desktop" && hello.capabilities.storeExtensions === true) {
        const { device } = hello.host;
        yield* forgottenOnRevoke(device);
        yield* host.storeExtensions.pipe(
          Stream.runForEach((extensions) =>
            serverBrowser.storeExtensions.heard(device, extensions),
          ),
          Effect.catchCause((cause) =>
            Effect.logWarning("A desktop's extensions from the store were not heard", cause),
          ),
          Effect.forkScoped,
        );
        // What the person said yes to on a bot's card while it was away.
        yield* Effect.forkScoped(pushChanges(entry));
      }
      // First of all, while the host still answers: what it changed since it
      // was last read goes to the sign-ins.
      yield* Effect.addFinalizer(() => synced.flush);
      return { ended: Deferred.await(ended) };
    });

    /**
     * Gives the desktop `entry` the changes of its extensions the person
     * said yes to that it has still to do, and records what it did. One at
     * a time, so a change is never given twice at once.
     */
    const pushChanges = Effect.fn("Browser.pushChanges")(
      function* (entry: Host) {
        if (entry.hello.host.kind !== "desktop") return;
        if (entry.hello.capabilities.extensionChanges !== true) return;
        const { device } = entry.hello.host;
        const changes = yield* serverBrowser.storeExtensions.changesFor(device);
        if (changes.add.length === 0 && changes.remove.length === 0) return;
        const outcome = yield* entry.host.changeExtensions(changes);
        const notAdded = yield* serverBrowser.storeExtensions.changed(device, changes, outcome);
        yield* PubSub.publishAll(notAddedHub, notAdded);
      },
      pushLock.withPermits(1),
      Effect.catchCause((cause) =>
        Effect.logWarning("A desktop was not given the changes of its extensions", cause),
      ),
    );

    const extensionCardOf = Effect.fn("Browser.extensionCardOf")(function* (
      id: BrowserExtensionId,
    ) {
      for (const entry of hosts.values()) {
        if (entry.hello.host.kind !== "desktop") continue;
        if (entry.hello.capabilities.extensionChanges !== true) continue;
        const card = yield* entry.host.extensionCard(id).pipe(Effect.option);
        if (Option.isSome(card)) return card;
      }
      return Option.none<BrowserExtensionCard>();
    });

    const extensionsDecided = Effect.suspend(() =>
      Effect.forEach(
        [...hosts.values()],
        (entry) => Effect.forkIn(pushChanges(entry), serviceScope),
        {
          discard: true,
        },
      ),
    );

    /**
     * Starts the server's browser, under the lock a stop takes too, and says
     * how it went to `started`: once it runs, or why it does not.
     */
    const startServer = (started: Deferred.Deferred<Host, ServerBrowserUnavailable>) =>
      serverLock
        .withPermits(1)(
          Effect.gen(function* () {
            const scope = yield* Scope.make();
            yield* serverBrowser.launch.pipe(
              Effect.tap((launched) =>
                Effect.sync(() => {
                  serverReader = launched.readPage;
                }),
              ),
              Effect.flatMap((launched) =>
                launched.hello.pipe(
                  Effect.flatMap((hello) => attach(launched, hello)),
                  Effect.tapError((cause) =>
                    Effect.logWarning("The server's browser started and did not answer", cause),
                  ),
                  Effect.mapError(() => new ServerBrowserUnavailable({ reason: "failed" })),
                ),
              ),
              Scope.provide(scope),
              Effect.tapError((error) =>
                SubscriptionRef.set(serverProblem, Option.some(error.reason)),
              ),
              // A start that failed or was stopped leaves nothing running.
              Effect.onExit((exit) =>
                Exit.isSuccess(exit)
                  ? Effect.void
                  : Effect.andThen(
                      Effect.sync(() => {
                        serverReader = null;
                      }),
                      Scope.close(scope, exit),
                    ),
              ),
            );
            yield* SubscriptionRef.set(serverProblem, Option.none());
            server = scope;
            // A start can take a while: its idle time counts from when it is ready.
            serverUsedAt = yield* now;
            const host = hosts.get(SERVER);
            if (host === undefined)
              return yield* new ServerBrowserUnavailable({ reason: "failed" });
            return host;
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                serverStarting = null;
              }),
            ),
          ),
        )
        .pipe(Effect.onExit((exit) => Deferred.done(started, exit)));

    /**
     * The server's browser, started if it is not running. A start runs on
     * its own, in the service's scope: a first one, which downloads the
     * browser, can take minutes on a small computer, and a caller that stops
     * waiting, as a request whose client's socket dropped, leaves it to
     * finish. A caller meanwhile waits for the same start.
     */
    const serverHost = Effect.flatten(
      serverLock.withPermits(1)(
        Effect.gen(function* () {
          serverUsedAt = yield* now;
          const running = hosts.get(SERVER);
          if (running !== undefined) return Effect.succeed(running);
          if (serverStarting === null) {
            const started = Deferred.makeUnsafe<Host, ServerBrowserUnavailable>();
            serverStarting = started;
            yield* Effect.forkIn(startServer(started), serviceScope);
          }
          return Deferred.await(serverStarting);
        }),
      ),
    );

    // -----------------------------------------------------------------------
    // Placement

    /**
     * Parks the least used server tab nobody acts on, holds or watches, and no
     * browser help card waits on, once the cap is reached: one with something
     * typed on its page only when every other is in use. With every one of them
     * in use, there is no room. A place its person just left is waited for first.
     */
    const makeRoomOnServer: Effect.Effect<void, ServerFull> = Effect.gen(function* () {
      const host = hosts.get(SERVER);
      if (host === undefined) return;
      const live = [...tabs.values()].filter((tab) => tab.where.kind === "server");
      if (live.length + serverPending < SERVER_TAB_CAP) return;
      const leaving = [...placed].find((reopening) => reopening.givenUp);
      if (leaving !== undefined) {
        yield* Effect.exit(Deferred.await(leaving.done));
        return yield* makeRoomOnServer;
      }
      const idle: Array<Tab> = [];
      for (const tab of live) {
        const state = yield* tab.control.state;
        if (
          state.acting === null &&
          state.holder === null &&
          tab.viewers === 0 &&
          !helpWaiting.has(tab.ref)
        )
          idle.push(tab);
      }
      idle.sort(
        (left, right) =>
          Number(left.typedOn !== null) - Number(right.typedOn !== null) ||
          idleSince(left) - idleSince(right),
      );
      const oldest = idle[0];
      if (oldest === undefined) return yield* new ServerFull();
      // Parked first, so the host's word that the tab closed is not taken for a close; and both or
      // neither, or its page would stay open with no tab to close it by.
      yield* park(oldest).pipe(
        Effect.andThen(host.host.close(oldest.ref).pipe(Effect.ignore)),
        Effect.uninterruptible,
      );
    });

    /**
     * Where a new tab opens: the desktop the person used last, when its new
     * tabs paint, else the server, not another desktop the person is not at.
     * One whose new tabs would send no picture, as one with no window on
     * screen on Wayland, takes the tab only when the server's browser cannot:
     * a tab without pictures still works.
     */
    const placement = Effect.gen(function* () {
      const desktops = [...hosts.values()].filter((host) => host.key !== SERVER);
      desktops.sort((left, right) => right.activeAt - left.activeAt);
      const last = desktops[0];
      if (last?.paints === true) return last;
      const onServer = Effect.tap(serverHost, () => makeRoomOnServer);
      if (last === undefined) return yield* onServer;
      return yield* onServer.pipe(Effect.orElseSucceed(() => last));
    });

    /**
     * Runs `place` with a place for one more tab, held until it ends, by
     * when the tab is registered where it opened. Whoever stops waiting for a
     * place, as a browser's first start takes minutes, takes none. `onServer`
     * runs with the server's place taken, before another can be asked for.
     */
    const withPlace = <A, E>(
      place: (target: Host) => Effect.Effect<A, E>,
      onServer: () => unknown = () => undefined,
    ): Effect.Effect<A, E | NoPlace> =>
      Effect.uninterruptibleMask((restore) =>
        roomLock
          .withPermits(1)(
            Effect.tap(restore(placement), (target) =>
              Effect.sync(() => {
                if (target.key !== SERVER) return;
                serverPending++;
                onServer();
              }),
            ),
          )
          .pipe(
            Effect.flatMap((target) =>
              Effect.ensuring(
                restore(place(target)),
                Effect.sync(() => {
                  if (target.key === SERVER) serverPending--;
                }),
              ),
            ),
          ),
      );

    const hostFailed = (error: BrowserHostError) => refusal(error.message);

    /**
     * Opens `tab` again where tabs open now, for a bot that works on it or the
     * person who looks at it. It keeps its ref and its last address, and each
     * bot's next result there says it was opened again. Given up, it leaves no
     * page behind.
     */
    const reopen = (tab: Tab, reopening: Reopening) =>
      withPlace(
        (target) =>
          Effect.gen(function* () {
            reopening.target = target.key;
            if (tab.url.length > 0) yield* target.signIns.prepare(tab.url);
            const at = yield* now;
            const automated =
              !helpWaiting.has(tab.ref) && (reopening.forBot || onItOf(tab, at).length > 0);
            // A host that took the tab may hold it though it did not open: its own, it keeps it, as
            // a desktop that brought the tab back meanwhile.
            const closeThere = Effect.suspend(() =>
              tabs.get(tab.ref) === tab && hostOf(tab) === target
                ? Effect.void
                : target.host.close(tab.ref).pipe(Effect.ignore),
            );
            const opening = target.host
              .open({
                tab: tab.ref,
                ...(tab.url.length === 0 ? {} : { url: tab.url }),
                background: true,
                private: false,
                automated,
                // The person watches the rest of the page load, as in any browser.
                ...(reopening.forBot ? {} : { readiness: "domContentLoaded" as const }),
              })
              .pipe(
                Effect.tapError(() => closeThere),
                Effect.onInterrupt(() => (reopening.givenUp ? closeThere : Effect.void)),
              );
            // The page open, its tab goes to it whoever left meanwhile.
            return yield* Effect.uninterruptibleMask((restore) =>
              Effect.flatMap(
                restore(opening),
                Effect.fnUntraced(function* (page) {
                  // While it opened, the tab closed, its desktop came back with it, or this host went.
                  const running = tabs.get(tab.ref) === tab ? hostOf(tab) : undefined;
                  if (running !== undefined && running !== target) {
                    yield* target.host.close(tab.ref).pipe(Effect.ignore);
                    return running;
                  }
                  if (tabs.get(tab.ref) !== tab || hosts.get(target.key) !== target) {
                    yield* target.host.close(tab.ref).pipe(Effect.ignore);
                    return yield* new BrowserHostError({ reason: "closed" });
                  }
                  learnPage(tab, page);
                  // Used now, also by a person: a tab they only looked at counts as unused from here.
                  tab.usedAt = yield* now;
                  yield* moveTo(tab, whereOfHello(target.hello));
                  // Unless its host said one since the tab went to it.
                  tab.document ??= reopening.document;
                  yield* openedTold(tab, target, automated);
                  tab.reopened++;
                  yield* persist(tab);
                  return target;
                }),
              ),
            );
          }),
        () => placed.add(reopening),
      );

    /**
     * The opening again of `tab`, which has no host: the one under way, or a new
     * one. It runs on its own, so whoever asked first and left, as a viewer that
     * closed, cuts it off for no one else (`passOver`).
     */
    const openAgain = (tab: Tab, by: "bot" | "person") =>
      Effect.suspend(() => {
        if (tab.reopening !== null) {
          if (by === "bot") tab.reopening.forBot = true;
          return Effect.succeed(tab.reopening);
        }
        const reopening: Reopening = {
          done: Deferred.makeUnsafe(),
          forBot: by === "bot",
          target: null,
          document: null,
          givenUp: false,
          fiber: null,
        };
        tab.reopening = reopening;
        tab.problem = null;
        return bump.pipe(
          Effect.andThen(reopen(tab, reopening)),
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (hostOf(tab) === undefined && tab.viewers > 0) tab.problem = openProblem(error);
            }),
          ),
          Effect.onExit((exit) =>
            Effect.suspend(() => {
              tab.reopening = null;
              placed.delete(reopening);
              Deferred.doneUnsafe(
                reopening.done,
                Exit.isFailure(exit) && reopening.givenUp ? Exit.fail(new OpeningGivenUp()) : exit,
              );
              return bump;
            }),
          ),
          // Whoever waits for it learns how it went by `done`.
          Effect.ignore,
          Effect.forkIn(serviceScope),
          Effect.map((fiber) => {
            reopening.fiber = fiber;
            return reopening;
          }),
        );
      });

    /** Gives an opening again up, for whoever asked for it. */
    const giveUp = (reopening: Reopening) =>
      Effect.suspend(() => {
        if (reopening.fiber === null) return Effect.void;
        reopening.givenUp = true;
        return Effect.asVoid(Effect.forkIn(Fiber.interrupt(reopening.fiber), serviceScope));
      });

    /**
     * The last person who looked at `tab` left: its opening again is given up unless a bot asked
     * for it, so one who looks through several paused tabs takes no place for those they passed.
     * One its host said it has runs already, and only its page still loads: nothing to give up.
     */
    const passOver = (tab: Tab) =>
      Effect.suspend(() =>
        tab.reopening === null || tab.reopening.forBot || hostOf(tab) !== undefined
          ? Effect.void
          : giveUp(tab.reopening),
      );

    /**
     * Opens `tab` again, parked, for the person who watches it. One given up meanwhile, as the
     * last viewer left before this one came, ends first, and it opens anew if they still watch.
     */
    const openForViewer = (tab: Tab): Effect.Effect<void> =>
      Effect.suspend(() => {
        if (tabs.get(tab.ref) !== tab || tab.where.kind !== "parked" || tab.viewers === 0)
          return Effect.void;
        const { reopening } = tab;
        if (reopening === null || !reopening.givenUp)
          return Effect.asVoid(openAgain(tab, "person"));
        return Effect.exit(Deferred.await(reopening.done)).pipe(
          Effect.andThen(openForViewer(tab)),
          Effect.forkIn(serviceScope),
          Effect.asVoid,
        );
      });

    /**
     * The host `tab` runs on, for the bot of `reader` that works on it, opening it again first when
     * it has none. Not while the person asked the bots to wait for them there, unless it last ran in
     * the server's browser: their computer may hold the page still, with what they typed, and
     * closes it when it comes back to find the tab open elsewhere.
     */
    const liveHost = (reader: PageReader, tab: Tab): Effect.Effect<Host, BrowserToolRefused> =>
      Effect.gen(function* () {
        if (tabs.get(tab.ref) !== tab) return yield* refusal(BROWSER_NOTES.closed);
        const running = tab.reopening === null ? hostOf(tab) : undefined;
        if (running !== undefined) return running;
        if (tab.reopening === null && tab.ranIn !== "server" && (yield* personAsked(tab)))
          return yield* refusalWith(yield* waitingRefusal(reader, tab), [
            BROWSER_NOTES.notOpenWhileWaiting,
          ]);
        const { done } = yield* openAgain(tab, "bot");
        return yield* Deferred.await(done).pipe(
          Effect.catchTags({
            BrowserHostError: (error) => Effect.fail(hostFailed(error)),
            // The bot asked as the person left: it opens anew, for the bot, unless it closed.
            OpeningGivenUp: () => liveHost(reader, tab),
          }),
          refusingNoPlace,
        );
      });

    // -----------------------------------------------------------------------
    // The tools

    /**
     * Refuses a bot whose browser was turned off since its call came in: a
     * call that waited for a browser or a lease checks again before the
     * page is touched.
     */
    const stillOn = (botId: BotId) =>
      Effect.flatMap(bots.find(botId), (found) =>
        Option.exists(found, (stored) => stored.bot.browser)
          ? Effect.void
          : Effect.fail(refusal(BROWSER_NOTES.off)),
      );

    /**
     * Refuses the bot's work in a tab a browser help card waits on: the person
     * has it until they answer the card (decision 0185).
     */
    const notWaitingForHelp = (tab: Tab) =>
      helpWaiting.has(tab.ref) ? Effect.fail(refusal(BROWSER_NOTES.helpWaits)) : Effect.void;

    /**
     * The bot uses `tab`: it is its current tab, the bot is on it, and it was
     * used now. Refused, changing nothing, while a browser help card waits on it.
     */
    const using = Effect.fnUntraced(function* (botId: BotId, tab: Tab) {
      yield* notWaitingForHelp(tab);
      const at = yield* now;
      tab.bots.set(botId, at);
      tab.usedAt = at;
      if (tab.where.kind === "server") serverUsedAt = at;
      current.set(botId, tab.ref);
      // Stored each time, so a restart keeps when the tab and each bot on it were last used.
      yield* persist(tab);
      yield* bump;
      // Before the bot's page work: the page says it is under automation first.
      yield* tellAutomation(tab);
    });

    const seenNow = (tab: Tab): Seen => ({
      actions: tab.actionCount,
      personUses: tab.personUses,
      reopened: tab.reopened,
    });

    /** The bot sees the tab as it is now. */
    const seesNow = (botId: BotId, tab: Tab) => {
      if (!tab.bots.has(botId)) return;
      tab.seen.set(botId, seenNow(tab));
    };

    /** How an answer about `tab` tells the bot of a tab a page of it opened. */
    const newTabLine = (botId: BotId, tab: Tab, opened: NewTab) =>
      current.get(botId) !== opened.tab
        ? BROWSER_NOTES.pageOpenedTab(opened.tab)
        : opened.tab === tab.ref
          ? BROWSER_NOTES.pageOpenedThis
          : BROWSER_NOTES.pageOpenedCurrent(opened.tab);

    /**
     * What changed `tab` since the bot last used it that it did not cause, a
     * line each, and the note that it sees the tab as it is now. A refusal says
     * nothing of what the page itself named, as a download's file, nor that the
     * person uses the tab, or did: a later result does. `told` is the new tab the
     * answer gives the bot as its current one, which it is from here.
     */
    const newsFor = Effect.fnUntraced(function* (
      botId: BotId,
      tab: Tab,
      answer: "result" | "refusal",
      told?: BrowserTabRef,
    ) {
      const before = tab.seen.get(botId);
      const sees: Seen = {
        ...seenNow(tab),
        ...(answer === "refusal" && before !== undefined ? { personUses: before.personUses } : {}),
      };
      const other =
        before === undefined
          ? undefined
          : tab.actions.findLast((action) => action.n > before.actions && action.by !== botId);
      const actedSince = other === undefined ? [] : [yield* nameOf(other.by)];
      const person = answer === "result" ? yield* personHold(tab) : null;
      if (
        told !== undefined &&
        current.get(botId) !== told &&
        tabs.get(told)?.bots.has(botId) === true
      ) {
        current.set(botId, told);
        yield* bump;
      }
      // All that is told is taken here, at once: an answer cut off before it takes nothing.
      if (tab.bots.has(botId)) tab.seen.set(botId, sees);
      const lines: Array<string> = [];
      if (answer === "result") {
        lines.push(...(tab.pending.get(botId) ?? []));
        tab.pending.delete(botId);
        tab.downloaded.delete(botId);
      }
      for (const opened of newTabs.tell(botId, told)) lines.push(newTabLine(botId, tab, opened));
      // Also when the tab this answer tells of, as the bot's current one, closed as it was made.
      if (told !== undefined && !tabs.has(told)) closedUnder.set(botId, told);
      const instead = closedUnder.has(botId) ? unnamedTab(botId) : undefined;
      if (instead !== undefined) lines.push(BROWSER_NOTES.currentClosed(instead.ref));
      if (person !== null)
        lines.push(
          person.anywhere === true ? BROWSER_NOTES.personAsked : BROWSER_NOTES.personUsing,
        );
      else if (before !== undefined && sees.personUses > before.personUses)
        lines.push(BROWSER_NOTES.personUsed);
      if (before !== undefined && sees.reopened > before.reopened)
        lines.push(BROWSER_NOTES.reopened);
      lines.push(...actedSince.map(BROWSER_NOTES.actedSince));
      return lines;
    });

    /**
     * `run`, a bot's call on `tab`, with the news of the tab in its answer, or in its refusal:
     * what a bot is not told, such as that it is on another tab now, is often why it was refused.
     * Read as the answer is made, so a call cut off before it takes no news with it. A step of a
     * batch answers the batch, not the bot, so it takes none. `told` gives the new tab the answer
     * itself tells of, as the bot's current one.
     */
    const answering = Effect.fnUntraced(function* <A extends object>(
      { id, botId }: PageReader,
      tab: Tab,
      run: Effect.Effect<A, BrowserToolRefused>,
      told: (value: A) => BrowserTabRef | undefined = () => undefined,
    ): Effect.fn.Return<Noticed<A>, BrowserToolRefused> {
      if ((yield* StepOfBatch) !== null) return yield* run;
      yield* goesOn(id, tab);
      const call = { botId };
      return yield* Effect.acquireUseRelease(
        Effect.sync(() => tab.calls.add(call)),
        () => run,
        () => Effect.sync(() => tab.calls.delete(call)),
      ).pipe(
        Effect.matchEffect({
          onFailure: (refused) =>
            Effect.flatMap(
              newsFor(botId, tab, refused.page === undefined ? "refusal" : "result"),
              (news) => Effect.fail(refusalWith(refused, news)),
            ),
          onSuccess: (value) =>
            Effect.map(newsFor(botId, tab, "result", told(value)), (news): Noticed<A> =>
              news.length === 0 ? value : { ...value, notice: news.join(" ") },
            ),
        }),
      );
    });

    /**
     * The person's tab in front of them now: the one they came to last of those in front in a
     * desktop's app and those they look at live in a viewer, as on their phone.
     */
    const lookingTab = (): Tab | undefined => {
      const inFront = [
        ...[...hosts.values()].flatMap(({ focused, focusedAt }) =>
          focused === null ? [] : [{ tab: tabs.get(focused), at: focusedAt }],
        ),
        ...[...tabs.values()].flatMap((tab) =>
          tab.lookers === 0 ? [] : [{ tab, at: tab.lookedAt }],
        ),
      ];
      const tab = inFront.sort((left, right) => right.at - left.at)[0]?.tab;
      return tab === undefined || !forBots(tab) ? undefined : tab;
    };

    /** The tab a call that names none works on: the bot's current tab, else the person's. */
    const unnamedTab = (botId: BotId): Tab | undefined => {
      const mine = current.get(botId);
      return (mine === undefined ? undefined : tabs.get(mine)) ?? lookingTab();
    };

    /**
     * Refuses an action that names no tab once the bot's current tab closed, until the bot knows
     * where it is (`closedUnder`): it was meant for that page, and would land on another. The
     * refusal tells it.
     */
    const notElsewhere = (botId: BotId, ref: BrowserTabRef | undefined) =>
      Effect.suspend(() =>
        ref === undefined && closedUnder.has(botId)
          ? Effect.fail(refusal(BROWSER_NOTES.closed))
          : Effect.void,
      );

    /** The tab a call works on: the one it names, else as `unnamedTab` says. */
    const resolve = (botId: BotId, ref: BrowserTabRef | undefined) =>
      Effect.suspend(() => {
        if (ref !== undefined) {
          const named = tabs.get(ref);
          return named === undefined || !forBots(named)
            ? Effect.fail(refusal(BROWSER_NOTES.noTab(ref)))
            : Effect.succeed(named);
        }
        const tab = unnamedTab(botId);
        // A private tab is never a bot's, whichever way the call came to it.
        return tab === undefined || !forBots(tab)
          ? Effect.fail(refusal(BROWSER_NOTES.noCurrent))
          : Effect.succeed(tab);
      });

    /** The hold a person has on `tab` now, or null. */
    const personHold = (tab: Tab) =>
      Effect.map(tab.control.state, ({ holder }) => (holder?.kind === "person" ? holder : null));
    const personHolds = (tab: Tab) => Effect.map(personHold(tab), (hold) => hold !== null);
    /** Whether the person asked the bots to wait for them on `tab`. */
    const personAsked = (tab: Tab) =>
      Effect.map(personHold(tab), (hold) => hold?.anywhere === true);

    /** Whether `tab` is the bots' to use: the person holds it no more, and no help card waits on it. */
    const givenBack = (tab: Tab) =>
      Effect.map(personHolds(tab), (holds) => !holds && !helpWaiting.has(tab.ref));

    /** The session uses `tab` by itself, where nothing keeps it from doing so any more. */
    const goesOn = Effect.fnUntraced(function* (id: PageReader["id"], tab: Tab) {
      if (awayFrom.has(awayKey(id, tab.ref)) && (yield* givenBack(tab)))
        yield* repayTurn(id, tab.ref);
    });

    /** The refusal of a bot's work on a tab the person asked the bots to wait for them on. */
    const waitingRefusal = Effect.fnUntraced(function* (reader: PageReader, tab: Tab) {
      return new BrowserToolRefused({
        text: (yield* oweTurn(reader, tab))
          ? BROWSER_NOTES.waitingForUser
          : BROWSER_NOTES.waitingNoTurn,
        person: true,
      });
    });

    const actRefused = Effect.fnUntraced(function* (
      tab: Tab,
      reader: PageReader,
      refused: ActRefused,
      stopped: Effect.Effect<BrowserToolRefused, BrowserToolRefused>,
    ) {
      switch (refused.reason) {
        case "person":
          return new BrowserToolRefused({
            text: (yield* oweTurn(reader, tab))
              ? BROWSER_NOTES.personHolds
              : BROWSER_NOTES.personHoldsNoTurn,
            person: true,
          });
        case "waiting":
          return yield* waitingRefusal(reader, tab);
        case "stopped":
          yield* goesOn(reader.id, tab);
          return yield* stopped;
        case "bot":
          return refusal(
            BROWSER_NOTES.botHolds(
              refused.botId === undefined ? "Another bot" : yield* nameOf(refused.botId),
            ),
          );
        case "withdrawn":
          return refusal(BROWSER_NOTES.off);
        case "closed":
          return refusal(BROWSER_NOTES.closed);
      }
    });

    /**
     * Runs `run` as an action of `reader`'s bot on `tab`, under its lease. `stopped` gives its refusal when
     * the person used the tab while it waited, and has stopped.
     */
    const underLease = <A>(
      tab: Tab,
      reader: PageReader,
      run: Effect.Effect<A, BrowserHostError | BrowserToolRefused>,
      stopped: Effect.Effect<BrowserToolRefused, BrowserToolRefused> = Effect.succeed(
        PERSON_STOPPED,
      ),
    ): Effect.Effect<A, BrowserToolRefused> =>
      tab.control.act(reader.botId, run).pipe(
        Effect.catchTags({
          ActRefused: (refused) =>
            Effect.flatMap(actRefused(tab, reader, refused, stopped), Effect.fail),
          BrowserHostError: (error) => Effect.fail(hostFailed(error)),
        }),
      );

    /**
     * A call begins on the page of `tab`: what the page opened while the first step of a batch
     * waited its turn, as another bot acted, is none of the batch's.
     */
    const stepBegins = (tab: Tab) =>
      Effect.map(StepOfBatch, (batch) => {
        if (batch !== null) batch.openedBefore ??= tab.opened.length;
      });

    /** Reads `tab`'s page with `run` on its host, opening it again first if it must. */
    const reading = Effect.fnUntraced(function* <A extends object>(
      reader: PageReader,
      ref: BrowserTabRef | undefined,
      run: (host: Host, tab: Tab) => Effect.Effect<A, BrowserHostError | BrowserToolRefused>,
    ) {
      const { botId } = reader;
      const tab = yield* resolve(botId, ref);
      const closed = closedUnder.get(botId);
      const read = yield* answering(
        reader,
        tab,
        Effect.gen(function* () {
          yield* notWaitingForHelp(tab);
          const host = yield* liveHost(reader, tab);
          yield* stillOn(botId);
          yield* using(botId, tab);
          if (ref !== undefined) closedUnder.delete(botId);
          yield* stepBegins(tab);
          return yield* run(host, tab).pipe(
            Effect.catchTag("BrowserHostError", (error) => Effect.fail(hostFailed(error))),
          );
        }),
      );
      // The answer told it, with the page it is on now. One that closed meanwhile still stands.
      if (closedUnder.get(botId) === closed) closedUnder.delete(botId);
      return read;
    });

    /**
     * Who the host of `tab` knows `reader` as. The host counts a page as read once it answers, so
     * a session that missed an answer is another reader from then on, who has read nothing there:
     * else what changed in that answer would never be told.
     */
    const readerOf = ({ id }: PageReader, tab: Tab) => {
      const missed = tab.missed.get(id);
      return missed === undefined ? id : `${id}#${missed}`;
    };

    const missedReading = ({ id }: PageReader, tab: Tab) =>
      Effect.sync(() => {
        tab.missed.set(id, (tab.missed.get(id) ?? 0) + 1);
      });

    /** `read`, a reading of `tab`'s page on its host as the reader `readerOf` gives. */
    const readingAs = <A>(
      reader: PageReader,
      tab: Tab,
      read: (reader: string) => Effect.Effect<A, BrowserHostError>,
    ) =>
      Effect.gen(function* () {
        (yield* TabsRead)?.add(tab);
        return yield* read(readerOf(reader, tab));
      }).pipe(
        // The link to its host may have dropped with the answer on its way.
        Effect.tapError((error) =>
          error.reason === "closed" ? missedReading(reader, tab) : Effect.void,
        ),
      );

    /** `run`, a call that reads pages as `reader`: one cut off gives them none of what it read. */
    const answeringReader = <A, E>(reader: PageReader, run: Effect.Effect<A, E>) =>
      Effect.suspend(() => {
        const read = new Set<Tab>();
        return run.pipe(
          Effect.provideService(TabsRead, read),
          Effect.onInterrupt(() =>
            Effect.forEach(read, (tab) => missedReading(reader, tab), { discard: true }),
          ),
        );
      });

    /**
     * `tab`'s page once it is done with what was last done to it, as `reader` reads it: what
     * changed since they last read it, or its tree. Asked only of a host with `readers`.
     */
    const readAfter = (reader: PageReader, host: Host, tab: Tab) =>
      Effect.map(
        readingAs(reader, tab, (as) => host.host.changes({ tab: tab.ref, reader: as })),
        ({ change, waiting, ...page }): BrowserPageAfter => {
          learnPage(tab, page);
          const after = {
            ...page,
            ...(waiting === true ? { waiting: BROWSER_NOTES.stillWaiting } : {}),
          };
          if (change === undefined)
            return page.tree === undefined
              ? { ...after, unread: BROWSER_NOTES.dialogWaits }
              : after;
          return {
            ...after,
            change: changeText(change),
            ...(change.truncated ? { truncated: true } : {}),
          };
        },
      );

    /** The page `tab` was left on, or as the server knows it, with why it could not be read. */
    const pageLeft = (reader: PageReader, tab: Tab): Effect.Effect<BrowserPageAfter> => {
      const host = hostOf(tab);
      const unread = (text: string): BrowserPageAfter => ({ ...pageOf(tab), unread: text });
      if (host !== undefined && host.hello.capabilities.readers !== true)
        return Effect.succeed(unread(BROWSER_NOTES.cannotCompare));
      const read =
        host === undefined
          ? Effect.fail(new BrowserHostError({ reason: "closed" }))
          : readAfter(reader, host, tab);
      return Effect.catch(read, (error) => Effect.succeed(unread(error.message)));
    };

    /**
     * `done` with the page it left, the new tab's when it opened one. What was done stands
     * whether or not the page can be read.
     */
    const withPageAfter = Effect.fnUntraced(function* <A extends Opened>(
      reader: PageReader,
      acted: Tab,
      { opened, opening, ...done }: A,
    ): Effect.fn.Return<BrowserPageAfter & Omit<A, keyof Opened> & Opened> {
      const newTab = opened && tabs.get(opened.tab);
      if (opened !== undefined && newTab !== undefined) {
        const page = yield* pageLeft(reader, newTab);
        if (tabs.has(newTab.ref)) return { ...page, ...done, opened };
      }
      // None opened, or it closed, maybe as it was read: the bot is still on the page it acted on.
      const before = acted.opened.length;
      const page = yield* pageLeft(reader, acted);
      // The window it asked for may have come while the page was read: the notice tells of its tab.
      const awaited = opening === true && acted.opened.length === before;
      return { ...page, ...done, ...(awaited ? { opening } : {}) };
    });

    /**
     * The refusal of an action meant for the page before the person used `tab`, with the page they
     * left, which the bot reads as with a snapshot, so its next action can go on
     * from there. A batch reads the page itself.
     */
    const personStopped = Effect.fnUntraced(function* (
      reader: PageReader,
      tab: Tab,
      named: boolean,
    ) {
      const { botId } = reader;
      if ((yield* StepOfBatch) !== null) return PERSON_STOPPED;
      yield* using(botId, tab);
      if (named) closedUnder.delete(botId);
      const page = yield* pageLeft(reader, tab);
      // The refusal says that they used it.
      const seen = tab.seen.get(botId);
      if (seen !== undefined) tab.seen.set(botId, { ...seen, personUses: tab.personUses });
      return new BrowserToolRefused({ text: PERSON_STOPPED.text, person: true, page });
    });

    /**
     * Refuses an action the bot decided on before the person last used `tab`, `uses` times by then:
     * as they hold the tab, or, once they have stopped, with the page they left. Asked under the
     * lease, and again after anything the action waited for there: they may come meanwhile.
     */
    const notSincePerson = Effect.fnUntraced(function* (
      reader: PageReader,
      tab: Tab,
      named: boolean,
      uses: number | undefined = tab.seen.get(reader.botId)?.personUses,
    ) {
      const stopped = personStopped(reader, tab, named);
      const hold = yield* personHold(tab);
      if (hold !== null)
        return yield* yield* actRefused(
          tab,
          reader,
          new ActRefused({ reason: hold.anywhere === true ? "waiting" : "person" }),
          stopped,
        );
      if (uses !== undefined && tab.personUses > uses) return yield* yield* stopped;
    });

    /** Runs `run` as the bot's action on the tab, under its lease. `told` as `answering` takes it. */
    const acting = Effect.fnUntraced(function* <A extends object>(
      reader: PageReader,
      ref: BrowserTabRef | undefined,
      run: (host: Host, tab: Tab) => Effect.Effect<A, BrowserHostError | BrowserToolRefused>,
      told?: (value: A) => BrowserTabRef | undefined,
    ) {
      const { botId } = reader;
      const tab = yield* resolve(botId, ref);
      const leased = underLease(
        tab,
        reader,
        Effect.gen(function* () {
          const uses = tab.personUses;
          const host = yield* liveHost(reader, tab);
          yield* stillOn(botId);
          yield* notSincePerson(reader, tab, ref !== undefined);
          yield* tab.beforeActs;
          yield* using(botId, tab);
          yield* notSincePerson(reader, tab, ref !== undefined, uses);
          if (ref !== undefined) closedUnder.delete(botId);
          tab.actionCount++;
          tab.actions.push({ n: tab.actionCount, by: botId });
          if (tab.actions.length > ACTION_LOG) tab.actions.shift();
          yield* stepBegins(tab);
          return yield* run(host, tab);
        }),
        Effect.suspend(() => personStopped(reader, tab, ref !== undefined)),
      );
      return yield* answering(
        reader,
        tab,
        notElsewhere(botId, ref).pipe(
          Effect.andThen(notWaitingForHelp(tab)),
          Effect.andThen(leased),
        ),
        told,
      ).pipe((answer) => answeringReader(reader, answer));
    });

    /**
     * The tab the page of `tab` opened since it had opened `before` tabs, once its page has
     * loaded, or as it is after `OPENED_TAB_WAIT`: nothing when it closed meanwhile. `said`: its
     * host saw the page open a window, so the tab is on its way, as its own event. Neither its
     * address nor its title goes in a fixed sentence: both are the page's.
     */
    const openedBy = Effect.fnUntraced(function* (
      tab: Tab,
      before: number,
      said: boolean,
    ): Effect.fn.Return<Opened> {
      const came = () => tab.opened.length > before;
      const open = () =>
        tab.opened
          .slice(before)
          .map((ref) => tabs.get(ref))
          .find((each) => each !== undefined);
      if (!said && open() === undefined) return {};
      yield* SubscriptionRef.changes(version).pipe(
        Stream.filter(() => {
          const found = open();
          return found === undefined ? came() : found.url !== "" && !found.loading;
        }),
        Stream.runHead,
        Effect.timeoutOption(OPENED_TAB_WAIT),
      );
      const found = open();
      if (found !== undefined)
        return { opened: { tab: found.ref, url: found.url, title: found.title } };
      return came() ? {} : { opening: true };
    });

    /**
     * The files a bot names in its workspace, put on `host` for `tab`, as
     * paths that host reads. Each is read as an attachment is: inside the
     * workspace, a regular file, at most an attachment's size.
     */
    const uploadPaths = Effect.fnUntraced(function* (
      botId: BotId,
      host: Host,
      tab: Tab,
      given: ReadonlyArray<string>,
    ) {
      if (host.hello.capabilities.files !== true)
        return yield* refusal(BROWSER_NOTES.uploadUnsupported);
      const stored = yield* bots.find(botId);
      const root = Option.flatMap(stored, (found) => found.workspaceRoot);
      if (Option.isNone(root)) return yield* refusal(BROWSER_NOTES.workspaceNotReady);
      const paths: Array<string> = [];
      for (const file of given) {
        const read = yield* readWorkspaceFile(root.value, file, MAX_ATTACHMENT_SIZE);
        switch (read._tag) {
          case "missing":
          case "unreadable":
            return yield* refusal(BROWSER_NOTES.uploadMissing(file));
          case "outside":
            return yield* refusal(BROWSER_NOTES.uploadOutside(file));
          case "not-a-file":
            return yield* refusal(BROWSER_NOTES.uploadNotFile(file));
          case "too-large":
            return yield* refusal(
              BROWSER_NOTES.uploadTooLarge(file, MAX_ATTACHMENT_SIZE / 1024 / 1024),
            );
          case "read": {
            const put = yield* host.host
              .putFile({ tab: tab.ref, name: plainName(read.name), bytes: read.bytes })
              .pipe(Effect.mapError(hostFailed));
            paths.push(put.path);
          }
        }
      }
      return paths;
    });

    const toolTabOf = Effect.fnUntraced(function* (botId: BotId, tab: Tab, at: number) {
      const state = yield* tab.control.state;
      const computer =
        tab.where.kind === "desktop" ? yield* deviceName(tab.where.device) : Option.none();
      const holder = state.holder;
      const using =
        holder?.kind === "person"
          ? ("person" as const)
          : holder?.kind === "fill"
            ? ("server" as const)
            : state.acting !== null
              ? yield* botName(state.acting)
              : holder?.kind === "bot"
                ? yield* botName(holder.botId)
                : ("nobody" as const);
      return {
        tab: tab.ref,
        url: tab.url,
        title: tab.title,
        loading: tab.loading,
        where: tab.where.kind === "desktop" ? "app" : tab.where.kind,
        ...(Option.isSome(computer) ? { computer: computer.value } : {}),
        looking: lookingTab() === tab,
        current: current.get(botId) === tab.ref,
        openedBy:
          tab.openedBy.kind === "bot"
            ? yield* botName(tab.openedBy.botId)
            : tab.openedBy.kind === "person"
              ? ("person" as const)
              : ("page" as const),
        onIt: yield* Effect.forEach(onItOf(tab, at), botName),
        using,
        dialog: tab.dialog,
        passkey: tab.passkey,
      } satisfies BrowserToolTab;
    });

    /**
     * Opens a new tab on `target`, or where tabs open now when it is null,
     * registered first so it is listed while it loads, and forgotten and
     * closed on the host if the host cannot open it. `run` asks the host, as the opener may: a bot
     * under its lease.
     */
    const openTab = <E>(
      input: {
        readonly ref?: BrowserTabRef;
        readonly openedBy: BrowserTabOpener;
        readonly target: Host | null;
        readonly url: string | undefined;
        readonly background: boolean;
        readonly group?: BrowserTabGroupAsked | undefined;
        readonly readiness?: BrowserToolInput<"browser_open">["readiness"];
        readonly timeoutMs?: number | undefined;
      },
      run: (
        tab: Tab,
        open: Effect.Effect<BrowserPageState, BrowserHostError>,
      ) => Effect.Effect<BrowserPageState, E>,
    ): Effect.Effect<{ readonly tab: Tab; readonly page: BrowserPageState }, E | NoPlace> =>
      Effect.gen(function* () {
        const ref = input.ref ?? BrowserTabRef.make(yield* ids.make("tab"));
        const bot = input.openedBy.kind === "bot" ? input.openedBy.botId : null;
        const register = Effect.fnUntraced(function* (target: Host) {
          // Once placed: a browser that had to start first gave the tab no time to sit idle.
          const at = yield* now;
          const tab = yield* makeTab({
            ref,
            openedBy: input.openedBy,
            private: false,
            createdAt: at,
            usedAt: at,
            url: input.url ?? "",
            title: "",
            where: whereOfHello(target.hello),
            onIt: bot === null ? [] : [bot],
          });
          yield* persist(tab);
          yield* bump;
          return { tab, target };
        });
        const { tab, target } = yield* input.target === null
          ? withPlace(register)
          : register(input.target);
        if (input.url !== undefined) yield* target.signIns.prepare(input.url);
        const open = target.host.open({
          tab: ref,
          ...(input.url === undefined ? {} : { url: input.url }),
          background: input.background,
          private: false,
          automated: bot !== null,
          ...(input.group === undefined ? {} : { group: input.group }),
          ...(input.readiness === undefined ? {} : { readiness: input.readiness }),
          ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
        });
        // A host that took the tab and failed its page may still hold it:
        // forgotten first, so its word that the tab closed is no news.
        const page = yield* run(tab, open).pipe(
          Effect.tapError(() =>
            forget(tab).pipe(Effect.andThen(target.host.close(ref).pipe(Effect.ignore))),
          ),
        );
        learnPage(tab, page);
        yield* openedTold(tab, target, bot !== null);
        yield* persist(tab);
        yield* bump;
        return { tab, page };
      });

    /** `tab`'s tree, or the part of it `input` asks for, as `reader` reads it. */
    const readTree = Effect.fnUntraced(function* (
      reader: PageReader,
      host: Host,
      tab: Tab,
      input: Omit<BrowserToolInput<"browser_snapshot">, "tab">,
    ) {
      const { includeImage = false, boxes = false, within, find, from } = input;
      const { capabilities } = host.hello;
      const part = within ?? find ?? from;
      const { shifts } = tab;
      // A host that knows no parts would answer with the whole tree as if it were the part.
      if (part !== undefined && capabilities.readers !== true)
        return yield* refusal(BROWSER_NOTES.wholeOnly);
      const ask = (as?: string) =>
        host.host.snapshot({
          tab: tab.ref,
          includeImage,
          boxes,
          ...(as === undefined ? {} : { reader: as }),
          ...(within === undefined ? {} : { within }),
          ...(find === undefined ? {} : { find }),
          ...(from === undefined ? {} : { from }),
        });
      // The host counts a new reader's first part as a reading of the whole page. A session that is
      // one for what it missed asks for parts as nobody, so what it missed is still told.
      const page = yield* part !== undefined && tab.missed.has(reader.id)
        ? ask()
        : readingAs(reader, tab, ask);
      if (boxes || includeImage) tab.pointsFrom.set(reader.id, shifts);
      // A host without `snapshotBoxes` gives boxes always, and a frame's in its own viewport.
      return capabilities.snapshotBoxes === true
        ? page
        : { ...page, tree: boxes ? withoutFrameBoxes(page.tree) : withoutBoxes(page.tree) };
    });

    /** Refuses what an app from before would leave out of the action, or fail at. */
    const takesAction = (host: Host, action: BrowserAction) => {
      const { fullActions, fileRequests } = host.hello.capabilities;
      if (action.action === "upload" && action.locator === undefined && fileRequests !== true)
        return Effect.fail(refusal(BROWSER_NOTES.noFileRequests));
      const full =
        (action.action === "click" && (action.modifiers ?? []).length > 0) ||
        (action.action === "drag" && (action.x !== undefined || action.toX !== undefined)) ||
        (action.action === "scroll" && action.x !== undefined);
      return full && fullActions !== true
        ? Effect.fail(refusal(BROWSER_NOTES.oldApp))
        : Effect.void;
    };

    /** Does `action` on `tab`, and waits for the tab it made its page open. */
    const actOn = Effect.fnUntraced(function* (
      { id, botId }: PageReader,
      host: Host,
      tab: Tab,
      action: BrowserAction,
    ) {
      yield* takesAction(host, action);
      if (aimsByPoint(action) && (tab.pointsFrom.get(id) ?? tab.shifts) < tab.shifts)
        return yield* refusal(BROWSER_NOTES.pointsMoved);
      const fills = FILLS.has(action.action);
      // Noted first: an action that fails partway may have typed some of it.
      if (fills) tab.typedOn = { document: tab.document };
      const before = tab.opened.length;
      const {
        opened: said,
        document,
        ...outcome
      } = yield* host.host.act({
        tab: tab.ref,
        action:
          action.action === "upload"
            ? { ...action, paths: yield* uploadPaths(botId, host, tab, action.paths) }
            : action,
      });
      // It may have waited for another document, and typed there.
      if (fills && document !== undefined) tab.typedOn = { document };
      return { ...outcome, ...(yield* openedBy(tab, before, said === true)) };
    });

    /** Answers the dialog of `tab`, and waits for the tab its page then opened. */
    const answerDialog = Effect.fnUntraced(function* (
      host: Host,
      tab: Tab,
      input: Omit<BrowserToolInput<"browser_dialog">, "tab">,
    ) {
      const before = tab.opened.length;
      const { opened: said } = yield* host.host.dialog({
        tab: tab.ref,
        accept: input.accept,
        ...(input.promptText === undefined ? {} : { promptText: input.promptText }),
      });
      tab.dialog = null;
      return yield* openedBy(tab, before, said === true);
    });

    /** What a batch runs its steps with: an action and a dialog's answer read no page, since the batch does. */
    const batchTools: BatchTools = {
      navigate: (reader, input) => tools.navigate(reader, input),
      waitFor: (reader, input) => tools.waitFor(reader, input),
      act: (reader, ref, action) =>
        acting(reader, ref, (host, tab) => actOn(reader, host, tab, action)),
      dialog: (reader, { tab: ref, ...input }) =>
        acting(reader, ref, (host, tab) =>
          Effect.map(answerDialog(host, tab, input), (opened) => ({
            ...pageOf(tab),
            ...opened,
          })),
        ),
      read: (reader, ref) =>
        reading(reader, ref, (host, tab) => {
          const read: Effect.Effect<BrowserPageAfter, BrowserHostError | BrowserToolRefused> =
            host.hello.capabilities.readers === true
              ? readAfter(reader, host, tab)
              : readTree(reader, host, tab, {});
          // A slow page takes longer to read than the lease lasts, and the next step goes on it.
          return tab.control.readBetween(reader.botId, read);
        }),
    };

    const tools: BrowserTools = {
      tabs: Effect.fn("Browser.tools.tabs")(function* (botId: BotId) {
        const at = yield* now;
        const listed = [...tabs.values()].filter(forBots);
        return yield* Effect.forEach(listed, (tab) => toolTabOf(botId, tab, at));
      }),
      open: Effect.fn("Browser.tools.open")(function* (
        reader: PageReader,
        input: BrowserToolInput<"browser_open">,
      ) {
        const { botId } = reader;
        const { tab, page } = yield* openTab(
          {
            openedBy: { kind: "bot", botId },
            target: null,
            url: input.url,
            background: input.background ?? false,
            group: input.group === undefined ? undefined : yield* groupAsked(botId, input.group),
            readiness: input.readiness,
            timeoutMs: input.timeoutMs,
          },
          (tab, open) => underLease(tab, reader, Effect.andThen(stillOn(botId), open)),
        ).pipe(refusingNoPlace);
        yield* using(botId, tab);
        // The answer says where the bot is now.
        closedUnder.delete(botId);
        seesNow(botId, tab);
        return page;
      }),
      navigate: (reader, input) =>
        acting(reader, input.tab, (host, tab) =>
          (input.url === undefined ? Effect.void : host.signIns.prepare(input.url)).pipe(
            Effect.andThen(
              host.host.navigate({
                tab: tab.ref,
                to:
                  input.url !== undefined
                    ? { kind: "url", url: input.url }
                    : { kind: input.go ?? "reload" },
                ...(input.readiness === undefined ? {} : { readiness: input.readiness }),
                ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
              }),
            ),
            Effect.tap((page) => Effect.sync(() => learnPage(tab, page))),
          ),
        ),
      snapshot: (reader, { tab: ref, ...input }) =>
        answeringReader(
          reader,
          reading(reader, ref, (host, tab) => readTree(reader, host, tab, input)),
        ),
      act: (reader, ref, action) =>
        acting(
          reader,
          ref,
          (host, tab) =>
            Effect.flatMap(actOn(reader, host, tab, action), (done) =>
              withPageAfter(reader, tab, done),
            ),
          ({ opened }) => opened?.tab,
        ),
      batch: Effect.fn("Browser.tools.batch")(function* (
        reader: PageReader,
        ref: BrowserTabRef | undefined,
        steps: ReadonlyArray<BatchPlanStep>,
      ) {
        const { botId } = reader;
        const end = (yield* now) + Duration.toMillis(BATCH_STEPS_WITHIN);
        const tab = yield* resolve(botId, ref);
        const batch: RunningBatch = { openedBefore: null };
        const held = yield* personHolds(tab);
        const uses = tab.personUses;
        const run = runBatch(
          batchTools,
          reader,
          {
            ref: tab.ref,
            personCame: Effect.map(
              personHolds(tab),
              (holds) => held || holds || tab.personUses > uses,
            ),
            page: (ref) => Effect.sync(() => pageOf(tabs.get(ref) ?? tab)),
            opened: Effect.suspend(() =>
              Effect.map(
                openedBy(tab, batch.openedBefore ?? tab.opened.length, false),
                ({ opened }) => opened?.tab ?? null,
              ),
            ),
          },
          steps,
          end,
        );
        const { notice, ...done } = yield* answering(
          reader,
          tab,
          Effect.andThen(notElsewhere(botId, ref), Effect.provideService(run, StepOfBatch, batch)),
          ({ result }) => (result.page.tab === tab.ref ? undefined : result.page.tab),
        ).pipe((answer) => answeringReader(reader, answer));
        // Stopped by their hold, it goes on once they give the tab back, as one refused does.
        if (done.ran.stopped === "person" && (yield* personHolds(tab))) yield* oweTurn(reader, tab);
        if (notice === undefined) return done;
        const own = done.result.notice;
        return {
          ...done,
          result: { ...done.result, notice: own === undefined ? notice : `${own} ${notice}` },
        };
      }),
      evaluate: (reader, input) =>
        acting(reader, input.tab, (host, tab) => {
          // A script may measure the page, as a snapshot with boxes does.
          tab.pointsFrom.set(reader.id, tab.shifts);
          return host.host.evaluate({
            tab: tab.ref,
            expression: input.expression,
            awaitPromise: input.awaitPromise ?? true,
          });
        }),
      waitFor: (reader, { tab: ref, download, ...condition }) =>
        reading(reader, ref, (host, tab) => {
          if (download === true)
            return Effect.as(
              downloadEnds(
                reader.botId,
                host,
                tab,
                condition.timeoutMs ?? DEFAULT_BROWSER_TIMEOUT_MS,
              ),
              {},
            );
          if (condition.gone === true && host.hello.capabilities.fullActions !== true)
            return Effect.fail(refusal(BROWSER_NOTES.oldApp));
          return Effect.as(host.host.waitFor({ tab: tab.ref, condition }), {});
        }),
      dialog: (reader, input) =>
        acting(
          reader,
          input.tab,
          (host, tab) =>
            Effect.flatMap(answerDialog(host, tab, input), (done) =>
              withPageAfter(reader, tab, done),
            ),
          ({ opened }) => opened?.tab,
        ),
      close: Effect.fn("Browser.tools.close")(function* (
        reader: PageReader,
        input: BrowserToolInput<"browser_close">,
      ) {
        const { botId } = reader;
        const tab = yield* resolve(botId, input.tab);
        const leased = underLease(
          tab,
          reader,
          Effect.gen(function* () {
            yield* stillOn(botId);
            yield* notWaitingForHelp(tab);
            yield* notSincePerson(reader, tab, input.tab !== undefined);
            // The bot named no tab, so it may not know it is on this one. Read before it closes:
            // its host's word of that forgets the tab, and that the bot was yet to be told of it.
            const unknown = input.tab === undefined ? newTabs.untold(botId, tab.ref) : undefined;
            const host = hostOf(tab);
            if (host !== undefined) yield* host.host.close(tab.ref);
            return { unknown };
          }),
          Effect.suspend(() => personStopped(reader, tab, input.tab !== undefined)),
        );
        const { unknown, notice } = yield* answering(
          reader,
          tab,
          notElsewhere(botId, input.tab).pipe(
            Effect.andThen(notWaitingForHelp(tab)),
            Effect.andThen(leased),
            Effect.tap(() => forget(tab)),
            // The bot closed it itself.
            Effect.tap(() =>
              Effect.sync(() => {
                if (closedUnder.get(botId) === tab.ref) closedUnder.delete(botId);
              }),
            ),
          ),
        ).pipe((answer) => answeringReader(reader, answer));
        const lines = [
          ...(unknown !== undefined && current.get(botId) === unknown.from
            ? [BROWSER_NOTES.closedNewTab(unknown.from)]
            : []),
          ...(notice === undefined ? [] : [notice]),
        ];
        return lines.length === 0 ? {} : { notice: lines.join(" ") };
      }),
      extensions: Effect.fn("Browser.tools.extensions")(function* (
        reader: PageReader,
        ref: BrowserTabRef | undefined,
      ) {
        const { botId } = reader;
        const tab = yield* resolve(botId, ref);
        return yield* answering(
          reader,
          tab,
          Effect.gen(function* () {
            yield* notWaitingForHelp(tab);
            const host = yield* liveHost(reader, tab);
            yield* stillOn(botId);
            if (host.hello.capabilities.extensionSites !== true) {
              return yield* refusal(EXTENSION_NOTES.oldApp);
            }
            yield* using(botId, tab);
            const site = siteOf(tab.url);
            const extensions = yield* host.host
              .readExtensions({ site })
              .pipe(Effect.mapError(hostFailed));
            return { site, extensions };
          }),
        );
      }),
      extensionSite: (reader, input) =>
        acting(reader, input.tab, (host, tab) =>
          Effect.gen(function* () {
            if (host.hello.capabilities.extensionSites !== true) {
              return yield* refusal(EXTENSION_NOTES.oldApp);
            }
            const site = siteOf(tab.url);
            if (site === null) return yield* refusal(EXTENSION_NOTES.notSite);
            const running = (yield* host.host.readExtensions({ site })).find(
              (each) => each.id === input.extension,
            );
            if (running === undefined) {
              return yield* refusal(EXTENSION_NOTES.notRunning(input.extension));
            }
            if (running.site === null)
              return yield* refusal(EXTENSION_NOTES.noSwitch(running.name));
            yield* host.host.extensionSite({ extension: input.extension, site, on: input.on });
            // An open page takes the switch as it next loads.
            const page = yield* host.host.navigate({ tab: tab.ref, to: { kind: "reload" } });
            learnPage(tab, page);
            return { name: running.name, site };
          }),
        ),
    };

    // -----------------------------------------------------------------------
    // Clients

    /**
     * Where a tab runs, as clients read it. A desktop's tab whose app is gone waits for it: away.
     *
     * A parked tab opens by itself for the person who looks at it when it last ran in the server's
     * browser, or while a browser help card waits on it, which only they can answer. Any other
     * opens once they press for it: the computer it last ran on may have it still, with what they
     * typed there, and closes that copy when it comes back to find the tab open elsewhere. That
     * computer is named only while it is away: one connected says itself which tabs it holds.
     */
    const whereOf = (tab: Tab): BrowserTabWhere => {
      if (tab.where.kind === "desktop" && hostOf(tab) === undefined)
        return { ...tab.where, away: true };
      if (tab.where.kind !== "parked") return tab.where;
      const away =
        tab.ranIn !== null && tab.ranIn !== "server" && !hosts.has(desktopKey(tab.ranIn))
          ? tab.ranIn
          : null;
      const byItself = tab.problem === null && (tab.ranIn === "server" || helpWaiting.has(tab.ref));
      return {
        kind: "parked",
        opens: tab.reopening !== null ? "opening" : byItself ? "now" : "asked",
        ...(tab.problem === null ? {} : { problem: tab.problem }),
        ...(away === null ? {} : { device: away }),
      };
    };

    const sharedOf = Effect.fnUntraced(function* (tab: Tab, at: number) {
      const state = yield* tab.control.state;
      return {
        ref: tab.ref,
        url: tab.url,
        title: tab.title,
        loading: tab.loading,
        where: whereOf(tab),
        openedBy: tab.openedBy,
        onIt: onItOf(tab, at),
        acting: state.acting,
        heldBy: state.holder,
        dialog: tab.dialog,
        private: tab.private,
        ...(tab.icon === null ? {} : { icon: tab.icon }),
        ...(tab.group === null ? {} : { group: tab.group }),
      } satisfies SharedBrowserTab;
    });

    /** Equal frames go out once: the list changes for reasons a frame does not show. */
    const sameFrame = <A>(left: A, right: A) => JSON.stringify(left) === JSON.stringify(right);

    const all: Stream.Stream<SharedBrowserTabs> = SubscriptionRef.changes(version).pipe(
      Stream.mapEffect(() =>
        Effect.gen(function* () {
          const at = yield* now;
          return { tabs: yield* Effect.forEach([...tabs.values()], (tab) => sharedOf(tab, at)) };
        }),
      ),
      Stream.changesWith(sameFrame),
    );

    const ofBot = (botId: BotId, device: DeviceId): Stream.Stream<BrowserTabs, NotFound> =>
      Stream.unwrap(
        Effect.gen(function* () {
          if (Option.isNone(yield* bots.find(botId)))
            return yield* new NotFound({ resource: "bot" });
          return SubscriptionRef.changes(version).pipe(
            Stream.mapEffect(() =>
              Effect.gen(function* () {
                const at = yield* now;
                const mine = [...tabs.values()].filter(
                  (tab) =>
                    !tab.private &&
                    (onItOf(tab, at).includes(botId) ||
                      (tab.openedBy.kind === "bot" && tab.openedBy.botId === botId) ||
                      current.get(botId) === tab.ref),
                );
                const listed = yield* Effect.forEach(mine, (tab) =>
                  Effect.map(sharedOf(tab, at), (shared): BrowserTab => {
                    const holder = shared.heldBy;
                    return {
                      ref: tab.ref,
                      botId,
                      url: tab.url,
                      title: tab.title,
                      loading: tab.loading,
                      controller:
                        holder?.kind === "person"
                          ? holder.device === device
                            ? "you"
                            : "another-device"
                          : "bot",
                      front: current.get(botId) === tab.ref,
                      where: shared.where,
                      openedBy: shared.openedBy,
                      onIt: shared.onIt,
                      acting: shared.acting,
                      heldBy: shared.heldBy,
                      ...(shared.icon === undefined ? {} : { icon: shared.icon }),
                    };
                  }),
                );
                return { tabs: listed } satisfies BrowserTabs;
              }),
            ),
            Stream.changesWith(sameFrame),
          );
        }),
      );

    /** The person's tabs opening now, each by its ref, for a call again to wait for. */
    const personOpens = new Map<BrowserTabRef, Deferred.Deferred<void, Conflict>>();

    const openForPerson = Effect.fn("Browser.openForPerson")(function* (input: {
      readonly device: DeviceId;
      readonly ref: BrowserTabRef;
      readonly url?: string | undefined;
    }) {
      // Decided and noted in one step, so two calls for one ref never both open it.
      const opening = yield* Effect.suspend(() => {
        const already = personOpens.get(input.ref);
        if (already !== undefined) return Effect.succeed(already);
        if (tabs.has(input.ref)) return Effect.succeed(null);
        const done = Deferred.makeUnsafe<void, Conflict>();
        personOpens.set(input.ref, done);
        return openTab(
          {
            ref: input.ref,
            openedBy: { kind: "person", device: input.device },
            target: hosts.get(desktopKey(input.device)) ?? null,
            url: input.url,
            background: false,
          },
          (_tab, open) => open,
        ).pipe(
          Effect.mapError((error) => new Conflict({ reason: openProblem(error) })),
          Effect.onExit((exit) =>
            Effect.andThen(
              Effect.sync(() => {
                personOpens.delete(input.ref);
              }),
              Deferred.done(done, Exit.asVoid(exit)),
            ),
          ),
          Effect.forkIn(serviceScope),
          Effect.as(done),
        );
      });
      if (opening !== null) yield* Deferred.await(opening);
    });

    const closeTab = Effect.fn("Browser.close")(function* (ref: BrowserTabRef) {
      const tab = tabs.get(ref);
      if (tab === undefined) return yield* new NotFound({ resource: "browser-tab" });
      const host = hostOf(tab);
      if (host !== undefined) yield* host.host.close(ref).pipe(Effect.ignore);
      yield* forget(tab);
    });

    const watch = Effect.fn("Browser.watch")(function* (ref: BrowserTabRef) {
      const tab = tabs.get(ref);
      if (tab === undefined) return Option.none<WatchedTab>();
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          tab.viewers++;
        }),
        () =>
          Effect.gen(function* () {
            tab.viewers--;
            tab.watchedAt = yield* now;
            if (tab.viewers > 0) return;
            tab.beforeActs = Effect.void;
            yield* passOver(tab);
            if (tab.problem === null) return;
            tab.problem = null;
            yield* bump;
          }),
      );
      return Option.some({
        ref,
        host: SubscriptionRef.changes(tab.hostChanges),
        tab: SubscriptionRef.changes(version).pipe(
          Stream.takeWhile(() => tabs.get(ref) === tab),
          Stream.mapEffect(() => Effect.flatMap(now, (at) => sharedOf(tab, at))),
          Stream.changesWith(sameFrame),
        ),
        control: tab.control,
        open: openForViewer(tab),
        looked: (here) =>
          Effect.map(now, (at) => {
            tab.lookers += here ? 1 : -1;
            if (here) tab.lookedAt = at;
          }),
        shifted: Effect.sync(() => {
          tab.shifts++;
        }),
        beforeActs: (run) =>
          Effect.sync(() => {
            tab.beforeActs = run;
          }),
        emulates: (host) =>
          [...hosts.values()].some(
            (entry) => entry.host === host && entry.hello.capabilities.emulation === true,
          ),
        closed: SubscriptionRef.changes(version).pipe(
          Stream.filter(() => tabs.get(ref) !== tab),
          Stream.runHead,
          Effect.asVoid,
        ),
      } satisfies WatchedTab);
    });

    const hold = Effect.fn("Browser.hold")(function* (input: {
      readonly device: DeviceId;
      readonly ref: BrowserTabRef;
      readonly wait: boolean;
    }) {
      const tab = tabs.get(input.ref);
      if (tab === undefined) return yield* new NotFound({ resource: "browser-tab" });
      yield* input.wait ? tab.control.waitForMe(input.device) : tab.control.goOn(input.device);
    });

    const personUsed = Effect.fn("Browser.personUsed")(function* (
      ref: BrowserTabRef,
      device: DeviceId,
    ) {
      const tab = tabs.get(ref);
      if (tab === undefined) return false;
      if (!(yield* tab.control.personInput(device))) return false;
      const at = yield* now;
      tab.usedAt = at;
      tab.personUses++;
      const desktop = hosts.get(desktopKey(device));
      if (desktop !== undefined) desktop.activeAt = at;
      return true;
    });

    const typedIn = (ref: BrowserTabRef) =>
      Effect.sync(() => {
        const tab = tabs.get(ref);
        if (tab !== undefined) tab.typedOn = { document: tab.document };
      });

    const withdraw = Effect.fn("Browser.withdraw")(function* (botId: BotId) {
      for (const tab of tabs.values()) {
        yield* tab.control.withdraw(botId);
        tab.seen.delete(botId);
        tab.pending.delete(botId);
        tab.downloaded.delete(botId);
        if (tab.bots.delete(botId)) {
          yield* persist(tab);
          yield* tellAutomationAside(tab);
        }
      }
      current.delete(botId);
      newTabs.left(botId);
      closedUnder.delete(botId);
      for (const owed of awayFrom.values())
        if (owed.botId === botId) yield* repayTurn(owed.sessionId, owed.tab);
      yield* bump;
    });

    const turnedAway = Effect.suspend(() =>
      Effect.filter(
        [...awayFrom.values()].map(({ at, ...owed }) => ({
          ...owed,
          at: DateTime.makeUnsafe(at),
          closed: !tabs.has(owed.tab),
        })),
        ({ tab }) => {
          const held = tabs.get(tab);
          return held === undefined ? Effect.succeed(true) : givenBack(held);
        },
      ),
    );

    const settled = ({ sessionId, tab, at }: TurnedAway) =>
      Effect.suspend(() =>
        // Turned away again meanwhile, it waits for that one's end.
        awayFrom.get(awayKey(sessionId, tab))?.at === DateTime.toEpochMillis(at)
          ? repayTurn(sessionId, tab)
          : Effect.void,
      );

    const toolTab = (botId: BotId, ref: BrowserTabRef | undefined) =>
      resolve(botId, ref).pipe(
        Effect.flatMap((tab) => Effect.flatMap(now, (at) => sharedOf(tab, at))),
        Effect.option,
      );

    const handsOf = Effect.fnUntraced(function* (ref: BrowserTabRef) {
      const tab = tabs.get(ref);
      if (tab === undefined) return Option.none<TabHands>();
      const host = hostOf(tab);
      return Option.some<TabHands>({
        control: tab.control,
        host: Option.fromUndefinedOr(host?.host),
        page: pageOf(tab),
        desktop: host?.hello.host.kind === "desktop" ? host.hello.host.device : null,
        logins: host?.hello.capabilities.logins === true,
        forms: host?.hello.capabilities.forms === true,
        cards: host?.hello.capabilities.cards === true,
        siteSignIns: host?.hello.capabilities.siteSignIns === true,
        onIt: onItOf(tab, yield* now),
        helpWaits: helpWaiting.has(ref),
      });
    });

    const helpWaits = Effect.fn("Browser.helpWaits")(function* (
      waiting: ReadonlySet<BrowserTabRef>,
    ) {
      const before = helpWaiting;
      helpWaiting = waiting;
      const at = yield* now;
      // Each tab whose card opened or closed is told at once whether a bot is on it now.
      for (const tab of tabs.values()) {
        if (before.has(tab.ref) === waiting.has(tab.ref)) continue;
        // Unused from here on, not since before its card: the bot is about to go on there.
        tab.usedAt = at;
        yield* tellAutomationAside(tab);
      }
      // A parked tab opens for whoever looks at it while its card waits.
      yield* bump;
    });

    // -----------------------------------------------------------------------
    // Start: the stored tabs, all parked until a browser holds them.

    for (const stored of yield* store.load) {
      yield* makeTab({
        ref: stored.ref,
        openedBy: stored.openedBy,
        private: false,
        createdAt: stored.createdAt,
        usedAt: stored.usedAt,
        url: stored.url,
        title: stored.title,
        where: { kind: "parked" },
        onIt: stored.onIt,
        waitsFor: stored.waitsFor,
      });
    }

    // Parks server tabs nobody used for a while, closes tabs no person
    // opened that went unused for a day, and closes the server's browser
    // once it has had no tab for a sweep.
    const sweep = Effect.gen(function* () {
      const at = yield* now;
      for (const tab of tabs.values()) {
        // A tab whose bots left it a while ago no longer says it is under automation.
        if (!tab.private) yield* tellAutomationAside(tab);
        const state = yield* tab.control.state;
        if (state.acting !== null || state.holder !== null || tab.viewers > 0) continue;
        // The person has yet to do the step its browser help card asks of them there.
        if (helpWaiting.has(tab.ref)) continue;
        const host = hostOf(tab);
        if (
          tab.openedBy.kind !== "person" &&
          at - tab.usedAt >= Duration.toMillis(UNUSED_TAB_LIFE)
        ) {
          if (host !== undefined) yield* host.host.close(tab.ref).pipe(Effect.ignore);
          yield* forget(tab);
          continue;
        }
        const idle = tab.typedOn !== null ? TYPED_TAB_IDLE : SERVER_TAB_IDLE;
        if (tab.where.kind === "server" && at - idleSince(tab) >= Duration.toMillis(idle)) {
          // Parked first, so the host's word that the tab closed is not taken for a close.
          yield* park(tab);
          if (host !== undefined) yield* host.host.close(tab.ref).pipe(Effect.ignore);
        }
      }
      // Decided under the lock a start takes, so a placement that came
      // meanwhile is seen. Not while a tab is being placed on it, which it
      // does not list yet.
      yield* serverLock.withPermits(1)(
        Effect.gen(function* () {
          const idle =
            server !== null &&
            serverPending === 0 &&
            serverReads === 0 &&
            [...tabs.values()].every((tab) => tab.where.kind !== "server") &&
            (yield* now) - serverUsedAt >= Duration.toMillis(SWEEP_EVERY);
          if (idle) yield* closeServerBrowser;
        }),
      );
    });
    yield* sweep.pipe(
      Effect.catchCause((cause) => Effect.logWarning("The browser's sweep failed", cause)),
      Effect.andThen(Effect.sleep(SWEEP_EVERY)),
      Effect.forever,
      Effect.forkScoped,
    );
    yield* Effect.addFinalizer(() => serverLock.withPermits(1)(closeServerBrowser));

    const readPage = (url: string) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          serverReads++;
        }),
        () =>
          Effect.gen(function* () {
            const host = yield* serverHost;
            const reader = serverReader;
            if (reader === null) return yield* new ServerBrowserUnavailable({ reason: "failed" });
            yield* host.signIns.prepare(url);
            return yield* reader(url);
          }),
        () =>
          Effect.gen(function* () {
            serverReads--;
            // The idle time before it closes counts from the end of the read.
            serverUsedAt = yield* now;
          }),
      );

    return Browser.of({
      readPage,
      all,
      ofBot,
      openForPerson,
      close: closeTab,
      hold,
      watch,
      pointers: Stream.fromPubSub(pointers),
      personUsed,
      typedIn,
      withdraw,
      attachHost: attach,
      serverProblem: SubscriptionRef.changes(serverProblem),
      extensionsDecided,
      extensionsNotAdded: Stream.fromPubSub(notAddedHub),
      extensionCardOf,
      toolTab,
      handsOf,
      helpWaits,
      turnedAway,
      settled,
      tools,
    });
  }),
);

/** What the login fill and browser help need of the tabs (`TabAccess`), from the Browser service. */
export const tabAccessLayer = Layer.effect(
  TabAccess,
  Effect.gen(function* () {
    const browser = yield* Browser;

    const holdForFill = Effect.fn("TabAccess.holdForFill")(function* (ref: BrowserTabRef) {
      const found = yield* browser.handsOf(ref);
      if (Option.isNone(found) || Option.isNone(found.value.host))
        return yield* new FillHoldRefused({ reason: "no-tab" });
      // The person has a tab a browser help card waits on (decision 0185).
      if (found.value.helpWaits) return yield* new FillHoldRefused({ reason: "held" });
      const { control } = found.value;
      const held = yield* Deferred.make<void>();
      // The fill holds the tab until this scope closes, which interrupts it.
      const holding = yield* control
        .fill(() => Deferred.succeed(held, undefined).pipe(Effect.andThen(Effect.never)))
        .pipe(Effect.forkScoped);
      const refused = yield* Effect.raceFirst(
        Deferred.await(held).pipe(Effect.as(Option.none<FillHoldRefused>())),
        Fiber.join(holding).pipe(
          Effect.as(Option.some(new FillHoldRefused({ reason: "unavailable" }))),
          Effect.catchTag("FillRefused", (cause) =>
            Effect.succeedSome(
              new FillHoldRefused({ reason: cause.reason === "person" ? "held" : "no-tab" }),
            ),
          ),
        ),
      ).pipe(
        Effect.timeoutOption(QUEUE_WAIT),
        Effect.map(
          Option.getOrElse(() => Option.some(new FillHoldRefused({ reason: "unavailable" }))),
        ),
      );
      if (Option.isSome(refused)) {
        yield* Fiber.interrupt(holding);
        return yield* refused.value;
      }
      // The tab may have moved, or lost its host, while the fill waited its
      // turn, or closed and been opened again under its ref: a tab with
      // another control is not the one held.
      const sameTab = (hands: Option.Option<TabHands>) =>
        Option.filter(hands, (it) => it.control === control);
      const after = sameTab(yield* browser.handsOf(ref));
      if (Option.isNone(after) || Option.isNone(after.value.host)) {
        yield* Fiber.interrupt(holding);
        return yield* new FillHoldRefused({ reason: "unavailable" });
      }
      if (after.value.helpWaits) {
        yield* Fiber.interrupt(holding);
        return yield* new FillHoldRefused({ reason: "held" });
      }
      yield* browser.typedIn(ref);
      return {
        host: after.value.host.value,
        page: after.value.page,
        onIt: after.value.onIt,
        preempted: Effect.gen(function* () {
          const still = sameTab(yield* browser.handsOf(ref));
          if (Option.isNone(still) || still.value.helpWaits) return true;
          return (yield* control.state).holder?.kind !== "fill";
        }),
      };
    });

    const personTab = Effect.fn("TabAccess.personTab")(function* (
      ref: BrowserTabRef,
      device: DeviceId,
      needs: "logins" | "forms" | "cards" | "siteSignIns",
    ) {
      const found = yield* browser.handsOf(ref);
      if (Option.isNone(found)) return Option.none<PersonTab>();
      const { host, page, desktop, onIt } = found.value;
      if (Option.isNone(host) || desktop !== device || !found.value[needs])
        return Option.none<PersonTab>();
      return Option.some<PersonTab>({ host: host.value, page, onIt });
    });

    const fillsForms = (ref: BrowserTabRef, kind: FormKind) =>
      Effect.map(
        browser.handsOf(ref),
        (found) => Option.isSome(found) && found.value[kind === "card" ? "cards" : "forms"],
      );

    const endPersonHold = Effect.fn("TabAccess.endPersonHold")(function* (ref: BrowserTabRef) {
      const found = yield* browser.handsOf(ref);
      if (Option.isNone(found)) return;
      const state = yield* found.value.control.state;
      if (state.holder?.kind === "person")
        yield* found.value.control.release(state.holder.device, false);
    });

    return TabAccess.of({
      toolTab: browser.toolTab,
      holdForFill,
      personTab,
      fillsForms,
      personUses: browser.personUsed,
      present: browser.all.pipe(
        Stream.map(({ tabs }): ReadonlySet<BrowserTabRef> => new Set(tabs.map((tab) => tab.ref))),
      ),
      personHolds: browser.all.pipe(
        Stream.map(({ tabs }) =>
          tabs.flatMap((tab) =>
            tab.heldBy?.kind === "person" ? [{ tab: tab.ref, onIt: tab.onIt }] : [],
          ),
        ),
      ),
      endPersonHold,
      helpWaits: browser.helpWaits,
      turnedAway: browser.turnedAway,
      settled: browser.settled,
    });
  }),
);
