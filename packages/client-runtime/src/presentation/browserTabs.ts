// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BROWSER_PERSON_HOLD_MS,
  type BotId,
  type BrowserController,
  type BrowserInput,
  type BrowserTab,
  type BrowserTabGroup,
  type BrowserTabHolder,
  type BrowserTabIcon,
  type BrowserTabRef,
  type BrowserTabWhere,
  type Device,
  type DeviceId,
  type SharedBrowserTab,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import type { IntentResult } from "../intents/Actions.ts";
import type { BrowserViewState } from "../stores/browserView.ts";
import type { Synced } from "../stores/synced.ts";

// A tab as the phone and the web show it (browser-ux-v2, section 4): the
// faces of the bots on it, the one quiet line that says who acts and who
// waits, the countdown before the bots go on, and the order the person
// swipes through. A server that shares its tabs says all of it; one from
// before says only who controls the tab, which is read the same way.

/** Who holds a tab, from this device's point of view. */
export type TabHolder =
  | { readonly _tag: "nobody" }
  /** A bot's lease: it acts in turn. */
  | { readonly _tag: "bot"; readonly botId: BotId }
  /**
   * The person on this device. `until` is when the hold ends, in epoch ms; null while they asked
   * the bots to wait, or the keyboard is up on the page.
   */
  | { readonly _tag: "you"; readonly until: number | null }
  /**
   * This device took the tab on a server from before shared tabs, which holds
   * it until it is given back: when the hold ends is this device's to say.
   */
  | { readonly _tag: "taken" }
  /**
   * The person on another device. `continues`: they asked the bots to wait for them there. That
   * ends from here too, and meanwhile the page is theirs to use from here as well.
   */
  | { readonly _tag: "elsewhere"; readonly continues: boolean }
  /** The server is typing a saved login. */
  | { readonly _tag: "fill" };

/** One tab, whichever server it came from. */
export interface ViewerTab {
  readonly ref: BrowserTabRef;
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  /** Where it runs; null from a server before shared tabs, whose tabs are all its own. */
  readonly where: BrowserTabWhere | null;
  /** The bots on it, the most recent first: its faces. */
  readonly onIt: ReadonlyArray<BotId>;
  /** The bot whose action runs on it now. */
  readonly acting: BotId | null;
  readonly holder: TabHolder;
  /** Only the person sees it: no face ever shows on it. */
  readonly private: boolean;
  /** Its site's icon, once the browser running it drew one. */
  readonly icon: BrowserTabIcon | null;
  /** The group its desktop's strip has it in, from a server and a desktop that share groups. */
  readonly group: BrowserTabGroup | null;
}

/** Whether nothing this device does to the page takes: it is used elsewhere, or a login is typed. */
export const outOfReach = (holder: TabHolder): boolean =>
  holder._tag === "fill" || (holder._tag === "elsewhere" && !holder.continues);

/** Whether the person holds the tab with no end of its own, as the server says. */
export const heldOpen = (holder: TabHolder): boolean =>
  (holder._tag === "you" && holder.until === null) ||
  (holder._tag === "elsewhere" && holder.continues);

const epochMs = (value: DateTime.Utc): number => DateTime.toEpochMillis(value);

/** The holder a server that shares its tabs names, from this device's point of view. */
const holderOf = (held: BrowserTabHolder | null, here: DeviceId | null): TabHolder => {
  if (held === null) return { _tag: "nobody" };
  switch (held.kind) {
    case "person":
      return held.device === here
        ? { _tag: "you", until: held.until === null ? null : epochMs(held.until) }
        : { _tag: "elsewhere", continues: held.anywhere === true };
    case "bot":
      return { _tag: "bot", botId: held.botId };
    case "fill":
      return { _tag: "fill" };
  }
};

/** The holder of a tab of a server before shared tabs, whose tabs have one bot each. */
const controlledBy = (controller: BrowserController, botId: BotId): TabHolder => {
  switch (controller) {
    case "bot":
      return { _tag: "bot", botId };
    // A server from before holds a tab until it is given back.
    case "you":
      return { _tag: "taken" };
    case "another-device":
      return { _tag: "elsewhere", continues: false };
    case "nobody":
      return { _tag: "nobody" };
  }
};

/** A tab of every tab's list (`browser.subscribeAll`), as this device sees it. */
export const sharedViewerTab = (tab: SharedBrowserTab, here: DeviceId | null): ViewerTab => ({
  ref: tab.ref,
  url: tab.url,
  title: tab.title,
  loading: tab.loading,
  where: tab.where,
  onIt: tab.private ? [] : tab.onIt,
  acting: tab.private ? null : tab.acting,
  holder: holderOf(tab.heldBy, here),
  private: tab.private,
  icon: tab.icon ?? null,
  group: tab.group ?? null,
});

/**
 * A tab of one bot's list (`browser.subscribe`). From a server before
 * shared tabs, the bot is the tab's only one, and acts while it controls the
 * tab. A server that shares tabs says who acts, and a bot that holds the tab
 * between its actions is on it, not acting.
 */
export const botViewerTab = (tab: BrowserTab, here: DeviceId | null): ViewerTab => {
  const holder =
    tab.heldBy === undefined ? controlledBy(tab.controller, tab.botId) : holderOf(tab.heldBy, here);
  return {
    ref: tab.ref,
    url: tab.url,
    title: tab.title,
    loading: tab.loading,
    where: tab.where ?? null,
    onIt: tab.onIt ?? [tab.botId],
    acting: tab.acting === undefined ? (holder._tag === "bot" ? holder.botId : null) : tab.acting,
    holder,
    private: false,
    icon: tab.icon ?? null,
    group: null,
  };
};

/**
 * The tabs a live view lists: every tab, on a server that shares them, and
 * on one from before, the tabs of the bot the person came from. Null while
 * the list it reads loads.
 */
export const viewerTabsOf = (input: {
  readonly shared: boolean;
  readonly all: ReadonlyArray<SharedBrowserTab> | null;
  readonly own: ReadonlyArray<BrowserTab> | null;
  readonly here: DeviceId | null;
}): ReadonlyArray<ViewerTab> | null => {
  const { shared, all, own, here } = input;
  if (shared) return all === null ? null : all.map((tab) => sharedViewerTab(tab, here));
  return own === null ? null : own.map((tab) => botViewerTab(tab, here));
};

/** One card of the tabs' grid: a tab alone, or a group as one card of its tabs. */
export type TabGridCard =
  | { readonly kind: "tab"; readonly tab: ViewerTab }
  | {
      readonly kind: "group";
      readonly group: BrowserTabGroup;
      /** Its tabs, in the order the list has them. */
      readonly tabs: ReadonlyArray<ViewerTab>;
    };

/**
 * The tabs' grid, as Chrome's on a phone: each tab in a group goes in the
 * group's card, which takes the place of the group's first tab, and every
 * other tab is a card of its own (decision 0183).
 */
export const tabGridOf = (tabs: ReadonlyArray<ViewerTab>): ReadonlyArray<TabGridCard> => {
  const groups = new Map<string, ViewerTab[]>();
  const cards: Array<TabGridCard> = [];
  for (const tab of tabs) {
    if (tab.group === null) {
      cards.push({ kind: "tab", tab });
      continue;
    }
    const held = groups.get(tab.group.id);
    if (held !== undefined) {
      held.push(tab);
      continue;
    }
    const grouped = [tab];
    groups.set(tab.group.id, grouped);
    cards.push({ kind: "group", group: tab.group, tabs: grouped });
  }
  return cards;
};

/**
 * What this device did to the page, which the server learns a moment later:
 * its own input counts from the moment it is sent.
 */
export interface PageUse {
  /** When this device last gave the page input, in epoch ms; null before any, and after Now. */
  readonly lastInputAt: number | null;
  /** The person asked the bots to wait for them, until they say Continue. */
  readonly waiting: boolean;
  /** The phone's keyboard, up on a field of the page, holds the tab: typing slowly is not stopping. */
  readonly keyboard: boolean;
}

export const NO_PAGE_USE: PageUse = { lastInputAt: null, waiting: false, keyboard: false };

/** How many seconds before the bots go on the line counts down. */
export const COUNTDOWN_SECONDS = 3;

/**
 * Who has a tab now, as the live view's bar names it and the viewer's
 * toolbar offers Wait for me, Now or Continue: never what a bot is doing.
 */
export type TabLine =
  /** No bot on the tab: the line is empty. */
  | { readonly _tag: "empty" }
  /** Bots on the tab, and nothing holds it for the person. */
  | { readonly _tag: "on-it"; readonly bots: ReadonlyArray<BotId> }
  /** The person here uses the page: the bots wait. */
  | { readonly _tag: "waits-for-you"; readonly bots: ReadonlyArray<BotId> }
  /** The person here stopped: the bots go on in `seconds`, which Now skips. */
  | { readonly _tag: "back-in"; readonly bots: ReadonlyArray<BotId>; readonly seconds: number }
  /** The person asked the bots to wait for them, here or on another device: they wait until Continue. */
  | { readonly _tag: "waits-until-continue"; readonly bots: ReadonlyArray<BotId> }
  /** The person uses the page on another device. */
  | { readonly _tag: "elsewhere"; readonly bots: ReadonlyArray<BotId> }
  /** The server types a saved login. */
  | { readonly _tag: "signing-in"; readonly bots: ReadonlyArray<BotId> };

/**
 * When the person here stops holding the tab, in epoch ms, null while they
 * hold it with no end, or `"none"` when they do not hold it. Their own input
 * counts from the moment it is sent, before the server says so.
 */
export const holdEnd = (tab: ViewerTab, use: PageUse, now: number): number | null | "none" => {
  if (outOfReach(tab.holder)) return "none";
  if (tab.holder._tag === "elsewhere") return null;
  if (use.waiting || use.keyboard) return null;
  const local = use.lastInputAt === null ? null : use.lastInputAt + BROWSER_PERSON_HOLD_MS;
  if (tab.holder._tag === "you") {
    // The server holds it open while nobody here said so: another of this device's views did.
    if (tab.holder.until === null) return null;
    const end = local === null ? tab.holder.until : Math.max(local, tab.holder.until);
    return end > now ? end : "none";
  }
  // A tab taken on a server from before, or nobody's: held while this device's own input is recent.
  return local !== null && local > now ? local : "none";
};

/** The tab's line now. */
export const tabLine = (tab: ViewerTab, use: PageUse, now: number): TabLine => {
  const bots = tab.onIt;
  // Their Wait for me outlasts the bots' time on the tab, and is theirs to end. A keyboard up on
  // the page, or just put away, holds the tab open too, and asked nothing of the bots.
  const asked = !use.keyboard && (use.waiting || use.lastInputAt === null);
  if (
    (tab.holder._tag === "elsewhere" && tab.holder.continues) ||
    (tab.holder._tag === "you" && tab.holder.until === null && bots.length === 0 && asked)
  )
    return { _tag: "waits-until-continue", bots };
  if (tab.holder._tag === "elsewhere") return { _tag: "elsewhere", bots };
  if (tab.holder._tag === "fill") return { _tag: "signing-in", bots };
  const end = holdEnd(tab, use, now);
  if (end !== "none" && bots.length > 0) {
    if (end === null) {
      return use.keyboard
        ? { _tag: "waits-for-you", bots }
        : { _tag: "waits-until-continue", bots };
    }
    const seconds = Math.ceil((end - now) / 1000);
    return seconds <= COUNTDOWN_SECONDS
      ? { _tag: "back-in", bots, seconds }
      : { _tag: "waits-for-you", bots };
  }
  return bots.length === 0 ? { _tag: "empty" } : { _tag: "on-it", bots };
};

/**
 * When the line next changes by itself, in epoch ms: a second of the
 * countdown, its start, or the hold's end. Null when only the server's
 * next word changes it.
 */
export const nextLineChange = (tab: ViewerTab, use: PageUse, now: number): number | null => {
  const end = holdEnd(tab, use, now);
  if (end === "none" || end === null) return null;
  const countdownAt = end - COUNTDOWN_SECONDS * 1000;
  if (now < countdownAt) return countdownAt;
  const left = end - now;
  return now + (left % 1000 === 0 ? 1000 : left % 1000);
};

/** How a face on a tab is lit. */
export type FaceLight =
  /** Acting on the page now: the antenna's light is on. */
  | "acting"
  /** Waiting for the person: amber. */
  | "waiting"
  | "still";

/**
 * The faces on a tab, the most recent first, with how each is lit: the
 * acting bot's light on, amber for a bot that waits for the person.
 */
export const tabFaces = (
  tab: ViewerTab,
  waitsForPerson: ReadonlySet<BotId>,
): ReadonlyArray<LitFace> =>
  tab.onIt.map((botId) => ({
    botId,
    light: tab.acting === botId ? "acting" : waitsForPerson.has(botId) ? "waiting" : "still",
  }));

/** A face on a tab, or on its group's chip, and how it is lit. */
export interface LitFace {
  readonly botId: BotId;
  readonly light: FaceLight;
}

/** How many faces a group's chip shows: past them, the badges on its tabs say who else is there. */
export const GROUP_CHIP_FACES = 2;

/** The order a group's chip puts its faces in: the one waiting for the person first. */
const urgency: Record<FaceLight, number> = { waiting: 0, acting: 1, still: 2 };

/**
 * The faces on a group's chip, from the faces on each of its tabs, in the
 * tabs' order: every bot on one of its tabs now, once, lit as it is on the
 * tab that needs the most of the person (waiting, then acting, then still),
 * the most urgent first, at most `GROUP_CHIP_FACES`. A group no bot is on
 * shows none: the chip says who is on its tabs, never whose the group is.
 */
export const groupFaces = (tabs: ReadonlyArray<ReadonlyArray<LitFace>>): ReadonlyArray<LitFace> => {
  const byBot = new Map<BotId, LitFace>();
  for (const faces of tabs) {
    for (const face of faces) {
      const had = byBot.get(face.botId);
      if (had === undefined || urgency[face.light] < urgency[had.light]) {
        byBot.set(face.botId, { botId: face.botId, light: face.light });
      }
    }
  }
  // A stable sort of a copy: bots as urgent as each other keep the order their tabs come in.
  return [...byBot.values()]
    .sort((a, b) => urgency[a.light] - urgency[b.light])
    .slice(0, GROUP_CHIP_FACES);
};

/**
 * The bot whose work the live view keeps in sight: the one acting, else the
 * one that worked on the tab last, so the view stays with the work between
 * one action and the next; null while no bot is on the tab.
 */
export const followedBot = (tab: ViewerTab): BotId | null => tab.acting ?? tab.onIt[0] ?? null;

/**
 * Whether the pictures of a tab running `where` show its bots' pointers
 * already, so a view draws none over them: a desktop app whose pages draw
 * them while they are watched says so (`pointers`). An older app's, and a
 * server's tab's, are of the page alone.
 */
export const pointersInPicture = (where: BrowserTabWhere | null): boolean =>
  where?.kind === "desktop" && where.pointers === true;

/**
 * The tab a bot's live card and the conversation's "Browsing" line show:
 * the one it acts on, else the most recent it is on, else none.
 */
export const botsTab = (tabs: ReadonlyArray<ViewerTab>, botId: BotId): ViewerTab | null =>
  tabs.find((tab) => tab.acting === botId) ??
  tabs.find((tab) => tab.onIt[0] === botId) ??
  tabs.find((tab) => tab.onIt.includes(botId)) ??
  null;

/** The tabs a viewer lists and swipes through: private tabs never, and those closing for Undo not. */
export const listedTabs = (
  tabs: ReadonlyArray<ViewerTab>,
  closing: ReadonlySet<BrowserTabRef>,
): ReadonlyArray<ViewerTab> => tabs.filter((tab) => !tab.private && !closing.has(tab.ref));

/** The tab next to `ref` toward `step` (-1 before, 1 after), or null at an end. */
export const neighborTab = (
  tabs: ReadonlyArray<ViewerTab>,
  ref: BrowserTabRef,
  step: -1 | 1,
): ViewerTab | null => {
  const at = tabs.findIndex((tab) => tab.ref === ref);
  if (at === -1) return null;
  return tabs[at + step] ?? null;
};

/**
 * The tab to show once `ref` is gone from the list: the one that took its
 * place, else the one before it, else none. `before` is the list as it was.
 */
export const tabAfterClose = (
  before: ReadonlyArray<ViewerTab>,
  after: ReadonlyArray<ViewerTab>,
  ref: BrowserTabRef,
): ViewerTab | null => {
  const at = before.findIndex((tab) => tab.ref === ref);
  const stillThere = (tab: ViewerTab | undefined) =>
    tab !== undefined && after.some((each) => each.ref === tab.ref) ? tab : null;
  return (
    stillThere(before.slice(at + 1).find((tab) => stillThere(tab) !== null)) ??
    stillThere(
      before
        .slice(0, Math.max(at, 0))
        .reverse()
        .find((tab) => stillThere(tab) !== null),
    ) ??
    after[0] ??
    null
  );
};

/**
 * The tab a live view shows, as the list changes. `fresh` is a tab the
 * person just opened, which the list may not hold yet: it is waited for.
 */
export interface ShownTab {
  readonly ref: BrowserTabRef | null;
  readonly fresh: boolean;
}

/**
 * The tab to show once the list is `after`, having shown `shown` while it
 * was `before`: the same tab while it is listed; once it is gone, the one
 * that took its place; otherwise, as the view opens, the tab of the bot the
 * person came from, else the first.
 */
export const shownTab = (input: {
  readonly shown: ShownTab;
  readonly before: ReadonlyArray<ViewerTab> | null;
  readonly after: ReadonlyArray<ViewerTab> | null;
  readonly from: BotId | null;
}): ShownTab => {
  const { shown, before, after, from } = input;
  if (after === null) return shown;
  const { ref } = shown;
  if (ref !== null && after.some((tab) => tab.ref === ref)) return { ref, fresh: false };
  if (ref !== null && shown.fresh) return shown;
  const wasListed = ref !== null && before !== null && before.some((tab) => tab.ref === ref);
  const next = wasListed
    ? tabAfterClose(before, after, ref)
    : ((from === null ? null : botsTab(after, from)) ?? after[0] ?? null);
  return { ref: next?.ref ?? null, fresh: false };
};

/** Whether a bot waiting for the person is on a tab other than `shown`: the tabs button's amber dot. */
export const needsYouElsewhere = (
  tabs: ReadonlyArray<ViewerTab>,
  shown: BrowserTabRef | null,
  waitsForPerson: ReadonlySet<BotId>,
): boolean =>
  tabs.some((tab) => tab.ref !== shown && tab.onIt.some((botId) => waitsForPerson.has(botId)));

type ParkedTab = Extract<BrowserTabWhere, { readonly kind: "parked" }>;

/**
 * Why the live view's picture is frozen, if it is: the computer the tab
 * runs on went away, no browser has the tab open, or this device lost its
 * network. The bots go on by themselves each time.
 */
export type Frozen =
  | { readonly _tag: "live" }
  /** This device is offline: the bots go on on the computer. */
  | { readonly _tag: "you-offline" }
  /**
   * No browser has the tab open now, and it stays so until the person asks
   * for it (`asks`), or the next bot uses it. A server from before `opens`
   * leaves it to the bots. `problem`: why it did not open for the person, or
   * stopped as they watched it.
   */
  | {
      readonly _tag: "parked";
      readonly asks: boolean;
      readonly problem: NonNullable<ParkedTab["problem"]> | null;
      /** The computer it last ran on, away now, which closes its own copy if it opens elsewhere. */
      readonly device: DeviceId | null;
    }
  /** A browser is opening the parked tab, or is about to for this view. */
  | { readonly _tag: "opening" }
  /**
   * The computer that runs the tab (`tabComputer`) disconnected a moment
   * ago: the page stops on its last picture and takes no input. Back within
   * the server's grace, it goes on; else the tab is parked.
   */
  | { readonly _tag: "away" }
  /** The view lost its socket and is opening another. */
  | { readonly _tag: "reconnecting" };

/**
 * Whether closing a tab failed. A tab the server no longer knows was closed
 * already, by a bot or another device, while Undo waited: that is done.
 */
export const closeFailed = (result: IntentResult): boolean =>
  result._tag === "failed" &&
  !(result.failure._tag === "refused" && result.failure.error._tag === "NotFound");

/**
 * The name of the computer whose J3 Bots app runs the tab, or ran a parked
 * one last; null when none does, and while this device does not know its name.
 */
export const tabComputerName = (
  tab: ViewerTab | null,
  devices: Synced<ReadonlyArray<Device>>,
): string | null => {
  const where = tab?.where;
  if (where === undefined || where === null || where.kind === "server") return null;
  if (where.device === undefined || devices._tag !== "ready") return null;
  return devices.value.find((device) => device.id === where.device)?.name ?? null;
};

/** A view's status, as whether its page is frozen reads it: null is no view yet. */
export type ViewLiveness = "connecting" | "live" | "reconnecting" | "paused" | "ended";

export const viewLiveness = (state: BrowserViewState | null): ViewLiveness => {
  switch (state?.status._tag) {
    case undefined:
    case "connecting":
      return "connecting";
    case "live":
    case "reconnecting":
    case "paused":
      return state.status._tag;
    case "gone":
    case "setup-needed":
    case "replaced":
    case "failed":
      return "ended";
  }
};

/** Whether a view of a tab at `where` opens it again by itself, as its page shows. */
export const opensByItself = (where: BrowserTabWhere | null): boolean =>
  where?.kind === "parked" && where.opens === "now";

export const frozenOf = (input: {
  /** Where the tab runs; null with no tab, and from a server that does not say. */
  readonly where: BrowserTabWhere | null;
  readonly online: boolean;
  readonly status: ViewLiveness;
}): Frozen => {
  if (!input.online) return { _tag: "you-offline" };
  const { where } = input;
  // A view that ended has something of its own to say, and nothing to open the page with.
  if (where?.kind === "parked" && input.status !== "ended") {
    if (where.opens === "now" || where.opens === "opening") return { _tag: "opening" };
    return {
      _tag: "parked",
      asks: where.opens !== undefined,
      problem: where.problem ?? null,
      device: where.device ?? null,
    };
  }
  if (where?.kind === "desktop" && where.away === true) return { _tag: "away" };
  if (input.status === "reconnecting") return { _tag: "reconnecting" };
  return { _tag: "live" };
};

/**
 * Whether what the tab's line offers can be done now: all of it on a live page. Continue asks
 * nothing of the page, so it stands on one that is paused, or whose computer went away, too.
 */
export const lineWorks = (line: TabLine, frozen: Frozen): boolean =>
  frozen._tag === "live" ||
  (line._tag === "waits-until-continue" &&
    (frozen._tag === "parked" || frozen._tag === "opening" || frozen._tag === "away"));

/** What a live view does with a tab, and whether a server from before shared tabs gave it the tab. */
export interface PageUseState {
  readonly use: PageUse;
  /** A server from before holds a tab until it is given back: whether this view took it. */
  readonly took: boolean;
  /** The phone's keyboard is up on a field of the page, whether or not it still holds the tab. */
  readonly keyboardUp: boolean;
}

export const NO_PAGE_USE_STATE: PageUseState = {
  use: NO_PAGE_USE,
  took: false,
  keyboardUp: false,
};

/** Something the person did in a live view, or the hold of a server from before running out. */
export type PageUseEvent =
  | { readonly _tag: "input"; readonly input: BrowserInput }
  /** Now, during the countdown, and Continue, after Wait for me: the bots go on at once. */
  | { readonly _tag: "give-back" }
  | { readonly _tag: "wait-for-me" }
  | { readonly _tag: "keyboard"; readonly up: boolean }
  /** The person left the live view. */
  | { readonly _tag: "leave" }
  /** The hold ended here, which a server from before does not know by itself. */
  | { readonly _tag: "hold-ended" }
  /**
   * Nothing of the tab is held here any more: another device, or a saved
   * login being typed, holds it, so what this device asked of it did not
   * take, or a hold with no end was ended from another device.
   */
  | { readonly _tag: "hold-lost" };

/** Whether `input` uses the page, which holds the tab, rather than only reading it, pointing or asking. */
export const usesPage = (input: BrowserInput): boolean => {
  switch (input.type) {
    case "pointer":
      return input.action !== "move";
    case "wheel":
    case "probe":
    case "take":
    case "release":
    case "open":
      return false;
    case "key":
    case "text":
    case "navigate":
    case "back":
    case "forward":
    case "reload":
    case "dialog":
      return true;
  }
};

/**
 * What one event does: the next state, and the frames to send for it, in
 * order. On a server that shares its tabs (`shared`), using the page is
 * taking it and the server ends the hold; on one from before, the view takes
 * the tab before its first input and gives it back once the hold ends here,
 * so the person sees the same either way.
 */
export const pageUseStep = (
  state: PageUseState,
  event: PageUseEvent,
  shared: boolean,
  at: number,
): { readonly state: PageUseState; readonly send: ReadonlyArray<BrowserInput> } => {
  const { use, took, keyboardUp } = state;
  const nothingHeld: PageUseState = { ...NO_PAGE_USE_STATE, keyboardUp };
  switch (event._tag) {
    case "input": {
      // A server from before applies no input, a scroll included, of a view that did not take the tab.
      const uses = usesPage(event.input) || (!shared && event.input.type === "wheel");
      if (!uses) return { state, send: [event.input] };
      // A keyboard still up holds the tab again once they go on with the page.
      const typesOn = keyboardUp && !use.keyboard;
      const take: ReadonlyArray<BrowserInput> = typesOn
        ? [{ type: "take", typing: true }]
        : shared || took
          ? []
          : [{ type: "take" }];
      return {
        state: {
          use: { ...use, keyboard: keyboardUp, lastInputAt: at },
          took: took || take.length > 0,
          keyboardUp,
        },
        send: [...take, event.input],
      };
    }
    case "give-back":
      return { state: nothingHeld, send: [{ type: "release", continue: true }] };
    case "wait-for-me":
      return {
        state: { use: { ...use, waiting: true }, took: true, keyboardUp },
        send: [{ type: "take" }],
      };
    case "keyboard": {
      if (keyboardUp === event.up) return { state, send: [] };
      if (event.up) {
        // Typing slowly is not stopping: the tab stays held while the keyboard is up.
        return {
          state: { use: { ...use, keyboard: true }, took: true, keyboardUp: true },
          send: use.waiting ? [] : [{ type: "take", typing: true }],
        };
      }
      if (!use.keyboard) return { state: { ...state, keyboardUp: false }, send: [] };
      // Going down starts the usual hold, unless the person asked the bots to wait.
      return {
        state: { use: { ...use, keyboard: false, lastInputAt: at }, took, keyboardUp: false },
        send: use.waiting || !shared ? [] : [{ type: "release", idle: true, typing: true }],
      };
    }
    case "leave": {
      const held = took || use.lastInputAt !== null || use.waiting || use.keyboard;
      return { state: NO_PAGE_USE_STATE, send: held ? [{ type: "release" }] : [] };
    }
    // The hook says so once for a tab it took, or one the server still says this device took.
    case "hold-ended":
      return { state: { ...state, took: false }, send: shared ? [] : [{ type: "release" }] };
    case "hold-lost":
      return { state: nothingHeld, send: [] };
  }
};
