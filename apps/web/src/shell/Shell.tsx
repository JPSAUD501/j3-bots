// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  Bot,
  BotId,
  BrowserTabRef,
  EntryId,
  MessageQuote,
  PairBotIds,
  RosterItem,
  RosterItemKey,
} from "@j3-bots/contracts";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  arrangedOrder,
  arrangeRoster,
  botStop,
  offeredReply,
  openingHeld,
  orderRoster,
  pairKeyText,
  rosterKeyOf,
  rosterKeyText,
  rosterTarget,
  teammatesOf,
  unarchivable,
} from "@j3-bots/client-runtime/presentation";
import { RosterProvider, useI18n } from "../app/context";
import { BrowserIndicator } from "../browser/BrowserIndicator";
import { BrowserToggle } from "../browser/desktop/BrowserToggle";
import type { BrowserPlace } from "@j3-bots/desktop-bridge";
import { PagePresence } from "../browser/desktop/presence/onTabs";
import { openSignInTab } from "../browser/desktop/signIn";
import { useDefaultBrowser } from "../browser/desktop/defaultBrowser";
import { type LinkOpener, LinkOpenerContext } from "../components/linkOpener";
import { useDesktopBrowserHere } from "../browser/desktop/state";
import { desktop } from "../live/desktop";
import { desktopDefaultBrowser } from "../live/desktopImport";
import { BrowsingBar } from "../browser/BrowsingBar";
import type { BrowserViewerHandle } from "../browser/BrowserViewer";
import { BrowserProvider } from "../browser/context";
import {
  BrowserViewer,
  LiveView,
  preloadBrowserViewer,
  preloadLiveView,
} from "../browser/live/slots";
import { NeedsYouTitle } from "../browser/live/NeedsYouTitle";
import type { BrowserSource } from "../browser/source";
import { AvatarConnection } from "../components/avatar/mood";
import { AppShell, type Region } from "../components/AppShell";
import { addressingOf, mentionChoicesOf } from "../components/mentionChoices";
import { quoteInComposer } from "../components/Composer";
import { BotAccountNotice } from "../components/BotAccountNotice";
import { DraftComposer } from "../components/DraftComposer";
import { AppStageProvider } from "../components/AppStage";
import { ConversationHeader } from "../components/ConversationHeader";
import { type BotCardIntents, BotCardProvider } from "../components/BotCard";
import { BotDetails, RoomDetails } from "../components/DetailsPanel";
import { connectPlaceOf } from "../components/AiConnect";
import {
  Connecting,
  ConversationStart,
  ConversationGone,
  NoSelection,
  QuietConversation,
  QuietRoom,
} from "../components/EmptyStates";
import { PairConversation } from "../components/PairConversation";
import { ReadOnlyMark } from "../components/ReadOnlyMark";
import type { PairIntents } from "../components/PairHeader";
import { Roster } from "../components/Roster";
import { RosterRail } from "../components/RosterRail";
import { SidebarToggle } from "../components/SidebarToggle";
import { useFoldedSections } from "../components/RosterGroups";
import { StopUsingComputer } from "../components/LocalMode";
import { ChangeServer } from "../components/ServerAddress";
import { openSettings, SettingsButton, settingsPanel } from "../components/SettingsButton";
import { WhatsNewAfterUpdate } from "../components/WhatsNew";
import { SignOutDevice } from "../components/SignOutDevice";
import { Button } from "../components/ui/button";
import { recordScreenIn } from "../components/RecordOffer";
import { Timeline } from "../components/Timeline";
import { scrollToEnd, ToLatest } from "../components/ToLatest";
import { tintOf } from "../lib/botTint";
import { onboarding } from "../onboarding/deferred";
import type { ShellData, ShellIntents } from "./data";
import { cn } from "../lib/cn";
import { deferred, preloadWhenIdle } from "../lib/deferred";
import { isCovered, useCovered } from "../lib/covered";
import { botModelName } from "@j3-bots/client-runtime/wording";
import { useConversationView } from "./conversationView";
import { useFirstMessage } from "./firstMessage";
import { useShellLayout } from "./layout";
import { onShellAction, type ShellAction } from "./commands";
import { rosterIntents } from "./rosterIntents";
import { shellShortcuts, slashIsTheComposers } from "./shortcuts";
import {
  type BesideChoice,
  setSidebarCollapsed,
  sidebarCollapsed,
  useSidebarChoice,
} from "./sidebar";

/**
 * The desktop app's own browser beside the conversation: only the desktop app
 * loads it, once it is up, so the panel's first frame already holds it.
 */
const desktopBrowserPanel = deferred(() =>
  import("../browser/desktop/DesktopBrowserPanel").then((panel) => panel.DesktopBrowserPanel),
);
const DesktopBrowserPanel = desktopBrowserPanel.Component;

// Not part of the app's first load: the first run. The details and the
// browser beside a conversation are: the shell moves focus into them as they
// open, and as a sheet they take Escape at once.
const Onboarding = onboarding.Component;

interface ShellNavigation {
  readonly selected: RosterItemKey | null;
  readonly detailsOpen: boolean;
  readonly select: (key: RosterItemKey | null) => void;
  readonly setDetailsOpen: (open: boolean) => void;
  /** The tab of the bot's browser the viewer shows, or the bot's front tab; null with the viewer closed. */
  readonly browser: BrowserTabRef | "front" | null;
  /** Opens the viewer, closing the details, or closes it. */
  readonly setBrowser: (target: BrowserTabRef | "front" | null) => void;
  /** Opens a bot's conversation with its browser at `tab`, from anywhere: a room, a bot's card. */
  readonly openBrowserOf: (botId: BotId, tab: BrowserTabRef) => void;
  /**
   * The tab the open browser shows now, kept in the address in place of the
   * one it opened on, so a reload shows it again. Not a step Back goes through.
   */
  readonly keepBrowser: (tab: BrowserTabRef) => void;
  /** The element a roster row renders as: a router link in the app, a button in a preview. */
  readonly rowLink: (item: RosterItem) => ReactElement;
  /**
   * The teammate conversation shown, and the card of one of its bots'
   * conversations it was opened at; null when none is. Shown in place of a
   * conversation: `selected` is then null.
   */
  readonly pair: { readonly botIds: PairBotIds; readonly at: EntryId | null } | null;
  /** Shows a teammate conversation, at a card's message when `at` names one. */
  readonly openPair: (botIds: PairBotIds, at: EntryId | null) => void;
  /** The element a pair's roster row renders as, as `rowLink`. */
  readonly pairLink: (botIds: PairBotIds) => ReactElement;
}

/** A touch screen, where a focused composer would raise the keyboard over the conversation. */
const coarsePointer = () => window.matchMedia("(pointer: coarse)").matches;

interface ShellProps {
  readonly data: ShellData;
  readonly intents: ShellIntents;
  /** The bots' browsers. */
  readonly browser: BrowserSource;
  readonly navigation: ShellNavigation;
  /** Window-wide shortcuts. Off where several shells share a page. */
  readonly keyboard?: boolean;
}

/** The whole interface: roster, conversation and details, from data and intents. */
export function Shell({ data, intents, browser, navigation, keyboard = true }: ShellProps) {
  const { selected, pair } = navigation;
  const { t } = useI18n();
  const shortcuts = shellShortcuts();
  const { editProfile } = intents;
  const composerRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLButtonElement>(null);
  const pairTitleRef = useRef<HTMLHeadingElement>(null);
  const detailsHeadingRef = useRef<HTMLHeadingElement>(null);
  const detailsHeadingId = useId();
  // State, not a ref: each conversation mounts its own timeline, and what watches it follows.
  const [timeline, setTimeline] = useState<HTMLDivElement | null>(null);
  // Between the header and the composer: a connector's app full screen covers it.
  const [appArea, setAppArea] = useState<HTMLDivElement | null>(null);
  const rosterRef = useRef<HTMLElement>(null);
  const [layoutRef, layout] = useShellLayout();
  // The shell's own element: a modal over all of it, as Settings is, leaves the shortcuts nothing.
  const shellRef = useRef<HTMLElement | null>(null);
  const containerRef = useCallback(
    (element: HTMLDivElement | null) => {
      shellRef.current = element;
      const stop = layoutRef(element);
      return () => {
        shellRef.current = null;
        if (typeof stop === "function") stop();
      };
    },
    [layoutRef],
  );
  // What the operator opens most once the app is up, fetched when the page is idle: in the
  // desktop app, its browser too.
  useEffect(
    () =>
      desktop === null
        ? preloadWhenIdle(settingsPanel.preload)
        : preloadWhenIdle(settingsPanel.preload, desktopBrowserPanel.preload),
    [],
  );

  const rosterItems = data.roster ?? [];
  const pairs = data.pairs ?? [];
  const folded = useFoldedSections(data.sections);
  const item =
    selected === null
      ? null
      : (rosterItems.find((i) =>
          i._tag === "bot"
            ? selected._tag === "bot" && i.bot.id === selected.botId
            : selected._tag === "room" && i.room.id === selected.roomId,
        ) ?? null);
  // The first bot's conversation opens straight from the first run: the first run stays from the
  // press of Create, through the bot's arrival, until the new bot is in the roster and open, so
  // the home never shows in between.
  const [openingFirstBot, setOpeningFirstBot] = useState(false);
  // The bot whose card asked for its routines, until its details have brought them into view.
  const [routinesFor, setRoutinesFor] = useState<BotId | null>(null);
  if (openingFirstBot && item !== null) setOpeningFirstBot(false);
  // Beside the conversation, or over it: a bot's browser, or else the details.
  // A bot's browser beside its conversation; on the desktop, the app's own browser, which is
  // the person's, beside any conversation, a room's included.
  const browserTarget =
    item?._tag === "bot" || (item !== null && desktop !== null) ? navigation.browser : null;
  const detailsOpen = navigation.detailsOpen && browserTarget === null;
  // Each time the person opens the browser is one of its own: opened again while it still
  // slides away, it arrives afresh rather than staying the one that was closing. Counted from
  // the person's own opening, not from what shows, which a conversation still loading hides.
  const browserOpen = navigation.browser !== null;
  const [browserOpening, setBrowserOpening] = useState({ open: browserOpen, count: 0 });
  // The browser opened at its tabs, from the browsing bar's icons, until it closes.
  const [browserOpensOn, setBrowserOpensOn] = useState<"tabs" | null>(null);
  if (browserOpening.open !== browserOpen) {
    if (!browserOpen) setBrowserOpensOn(null);
    setBrowserOpening({
      open: browserOpen,
      count: browserOpening.count + (browserOpen ? 1 : 0),
    });
  }
  const aside = browserTarget !== null ? "browser" : detailsOpen ? "details" : null;
  // On a phone the details take the screen; the browser rises over the conversation as a sheet.
  const active: Region =
    item === null
      ? pair === null
        ? "roster"
        : "conversation"
      : detailsOpen
        ? "details"
        : "conversation";
  // Below `wide` the details and the browser are a modal dialog: it owns focus and every key,
  // Escape included, and the shell's shortcuts wait until it closes.
  const detailsModal = layout === "phone" || layout === "tablet";
  const detailsCover = item !== null && aside !== null && detailsModal;
  const viewerRef = useRef<BrowserViewerHandle>(null);
  // The viewer winds down its tab before it closes; until its code is here it holds none.
  const closeBrowser = (next: () => void = () => navigation.setBrowser(null)) => {
    if (viewerRef.current === null) next();
    else viewerRef.current.requestClose(next);
  };
  // In the desktop app, its own browser: a tab on this computer opens there, beside the conversation.
  const desktopBrowser = useDesktopBrowserHere(desktop?.browser ?? null);
  const [resizingBrowser, setResizingBrowser] = useState(false);
  const inDesktopBrowser =
    desktop !== null &&
    browserTarget !== null &&
    (browserTarget === "front" ||
      desktopBrowser?.tabs.some((tab) => tab.ref === browserTarget) === true);
  // The bots of the conversation shown, whose tabs its browsing bar and its header's globe tell
  // of: a room's, those answering in it now.
  const conversationBots: ReadonlyArray<Bot> =
    item === null
      ? []
      : item._tag === "bot"
        ? [item.bot]
        : item.room.status === "active"
          ? item.room.answering.flatMap((botId) => {
              const member = rosterItems.find(
                (each) => each._tag === "bot" && each.bot.id === botId,
              );
              return member?._tag === "bot" ? [member.bot] : [];
            })
          : [];
  // What the person sees of the browser already, which the browsing bar leaves out: the tab
  // beside the conversation, and the one in front in the browser's own window while it is the
  // window in use. The bot's own browser beside its conversation at its front follows the bot.
  const besideFront =
    browserTarget === "front" && !inDesktopBrowser && item?._tag === "bot" ? item.bot.id : null;
  const tabsInView = (botId: BotId, tab: BrowserTabRef) =>
    botId === besideFront ||
    (inDesktopBrowser
      ? desktopBrowser?.front.panel === tab
      : browserTarget !== null && browserTarget === tab) ||
    (desktopBrowser?.windowFocused === true && desktopBrowser.front.window === tab);
  /** Opens the tab a bot is on, beside the conversation shown where it can show there. */
  const seeTab = (botId: BotId, tab: BrowserTabRef, opensOn: "tabs" | null) => {
    const onThisComputer = desktopBrowser?.tabs.some((each) => each.ref === tab) === true;
    // The desktop's own browser has its tab strip in sight: it opens at the tab.
    setBrowserOpensOn(onThisComputer ? null : opensOn);
    const here =
      item === null ? false : item._tag === "bot" ? item.bot.id === botId : onThisComputer;
    if (here) navigation.setBrowser(tab);
    else navigation.openBrowserOf(botId, tab);
  };
  // A tab the person sends here from the browser's window shows beside the open
  // conversation, in place of what that side showed. With none open it waits in the
  // panel, which any conversation opens.
  const sentBeside = useEffectEvent((tab: BrowserTabRef) => {
    if (item !== null && !inDesktopBrowser) navigation.setBrowser(tab);
  });
  // Its last tab gone, closed or sent to the browser's window, the panel closes, as a
  // browser's window would.
  const emptiedBeside = useEffectEvent(() => {
    if (inDesktopBrowser) navigation.setBrowser(null);
  });
  useEffect(() => {
    const bridge = desktop?.browser;
    if (bridge === undefined) return;
    let places = new Map<BrowserTabRef, BrowserPlace>();
    return bridge.onChange((state) => {
      const was = places;
      places = new Map(state.tabs.map((tab) => [tab.ref, tab.place]));
      // Closing the window brings every tab back too; only a tab sent while it stays open is shown.
      const sent = state.tabs.find((tab) => tab.place === "panel" && was.get(tab.ref) === "window");
      if (state.windowOpen && sent !== undefined) sentBeside(sent.ref);
      else if (
        [...was.values()].includes("panel") &&
        !state.tabs.some((tab) => tab.place === "panel")
      )
        emptiedBeside();
    });
  }, []);
  // With the setting on, a link in a conversation opens in a tab of the person's own, in front
  // beside it, rather than in the system's browser.
  const defaultBrowser = useDefaultBrowser(desktopDefaultBrowser);
  const app = desktop;
  const openLink: LinkOpener | null =
    app !== null && item !== null && defaultBrowser?.state?.openLinks === true
      ? (href) => {
          if (!/^https?:\/\//i.test(href)) return false;
          app.browser.command({ _tag: "open", input: href, private: false, place: "panel" });
          navigation.setBrowser("front");
          return true;
        }
      : null;
  // A sign-in a bot asks for opens in a tab of the person's own, in front beside the conversation.
  const timelineIntents: ShellIntents = {
    ...intents,
    openBrowserHelp: (card) => {
      if (desktop !== null && openSignInTab(desktop.browser, card, desktopBrowser?.tabs ?? []))
        navigation.setBrowser("front");
      else intents.openBrowserHelp(card);
    },
  };
  const closeAside = () => {
    if (aside === "browser") closeBrowser();
    else navigation.setDetailsOpen(false);
  };
  const selectionKey =
    item !== null
      ? rosterKeyText(rosterKeyOf(item))
      : pair !== null
        ? pairKeyText(pair.botIds)
        : null;

  // The roster beside the conversation folds to a rail of faces as the person left it, and while
  // a browser is open beside the conversation, unless they unfold it then or turned that off. A
  // phone shows the roster alone, whole.
  const sidebarChoice = useSidebarChoice();
  const [besideChoice, setBesideChoice] = useState<BesideChoice | null>(null);
  const beside =
    aside === "browser" && layout === "wide" ? { opening: browserOpening.count } : null;
  const railed = layout !== "phone" && sidebarCollapsed(sidebarChoice, beside, besideChoice);
  // The whole roster over the rail, from its search, while the same conversation shows.
  // Choosing a conversation puts it away for good, as does the roster unfolding: coming back to
  // the conversation, or to the rail, reopens nothing.
  const [peek, setPeek] = useState<{ readonly selectionKey: string | null } | null>(null);
  if (peek !== null && (peek.selectionKey !== selectionKey || !railed)) setPeek(null);
  const peeking = railed && peek !== null;
  // What takes focus as the rail or the roster comes in its place: the button the person pressed
  // went with what it was in.
  const [sidebarFocus, setSidebarFocus] = useState<"toggle" | "search" | null>(null);
  const toggleSidebar = (from: "button" | "key") => {
    if (beside !== null && sidebarChoice.autoCollapse) {
      setBesideChoice({ opening: beside.opening, collapsed: !railed });
    } else setSidebarCollapsed(!railed);
    setPeek(null);
    // Focus on what goes with the roster as it folds or unfolds stays in it, on the toggle.
    const kept = rosterRef.current?.contains(document.activeElement) === true;
    setSidebarFocus(from === "button" || kept ? "toggle" : null);
  };

  // The conversation the operator can see: the one shown, with no sheet or
  // dialog over it, as read tracking also tells. Any other, and what is
  // covered, notifies when something arrives there.
  const [conversationRegion, setConversationRegion] = useState<HTMLElement | null>(null);
  const covered = useCovered(conversationRegion);
  // What the conversation's header announces, spoken by a region outside the
  // conversation: a modal hides from assistive technology everything but live
  // regions and what holds them, so one inside would keep the conversation
  // uncovered under any dialog. Each announcement belongs to the conversation
  // that made it and ends when another is chosen, so coming back never speaks
  // an old one again. A new one replaces the last, so it is spoken even when
  // the words repeat.
  const [announcement, setAnnouncement] = useState<{
    readonly selectionKey: string;
    readonly id: number;
    readonly text: string;
  } | null>(null);
  if (announcement !== null && announcement.selectionKey !== selectionKey) setAnnouncement(null);
  const { setShown } = intents;
  const visibleBot = !covered && item?._tag === "bot" ? item.bot.id : null;
  const visibleRoom = !covered && item?._tag === "room" ? item.room.id : null;
  useEffect(() => {
    setShown(
      visibleBot !== null
        ? { _tag: "conversation", botId: visibleBot }
        : visibleRoom !== null
          ? { _tag: "room", roomId: visibleRoom }
          : null,
    );
  }, [setShown, visibleBot, visibleRoom]);

  // Moving to another conversation with a mouse or keyboard puts the cursor in its
  // composer; opening or closing the details beside the conversation moves focus
  // with them, as the dialog does below `wide`. When the details close because the
  // conversation changed, the change wins: focus goes where any move would send it,
  // and the title takes it only when the details close on the same conversation.
  // Leaving a conversation for the roster, as Back does on a phone, puts focus on
  // the row of the conversation left, so the operator carries on from there. When
  // that row is gone, or a search hides it, the search takes focus, except on a
  // touch screen, where it would raise the keyboard: there the roster does.
  // None of this happens on the first render, so loading a page never scrolls or
  // steals focus. Nor under a dialog, as the bot editor a notification click
  // leaves open over the conversation it opens: the dialog keeps focus, and the
  // keys typed there never reach what lies under it.
  const shown = useRef({ selectionKey, aside });
  useEffect(() => {
    const before = shown.current;
    shown.current = { selectionKey, aside };
    const moved = before.selectionKey !== selectionKey;
    const focus = (element: HTMLElement | null | undefined) => {
      if (element && !isCovered(element)) element.focus();
    };
    if (before.aside !== aside && (aside !== null || !moved)) {
      if (detailsModal) return;
      focus(aside !== null ? detailsHeadingRef.current : titleRef.current);
    } else if (moved && selectionKey !== null && !coarsePointer()) {
      // A teammate conversation has no composer: its title takes focus.
      focus(composerRef.current ?? pairTitleRef.current);
    } else if (moved && selectionKey === null && before.selectionKey !== null) {
      const roster = rosterRef.current;
      const row = roster?.querySelector<HTMLElement>(
        `[data-roster-row="${CSS.escape(before.selectionKey)}"]`,
      );
      const search = coarsePointer()
        ? null
        : roster?.querySelector<HTMLElement>("[data-roster-search]");
      focus(row ?? search ?? roster);
    }
  }, [selectionKey, aside, detailsModal]);

  /**
   * Does `action`; whether it did anything, so a key that did nothing is left to the page. A
   * modal over the whole shell, as Settings, a confirmation or the new bot's dialog is, covers
   * everything an action acts on: none acts until it closes.
   */
  const act = useEffectEvent((action: ShellAction): boolean => {
    if (shellRef.current === null || isCovered(shellRef.current)) return false;
    switch (action) {
      case "closeDetails":
        if (aside === null) return false;
        closeAside();
        return true;
      case "settings":
        if (data.settingsOpen) return false;
        openSettings(intents);
        return true;
      case "sidebar":
        // A phone shows the roster alone, with no rail.
        if (layout === null || layout === "phone") return false;
        toggleSidebar("key");
        return true;
      case "next":
      case "previous": {
        // In the order the roster draws them, so the keys walk what the operator sees.
        const rows = arrangedOrder(
          arrangeRoster(orderRoster(rosterItems), data.sections ?? []),
          folded.has,
        );
        const forward = action === "next";
        const index = item === null ? -1 : rows.indexOf(item);
        // With nothing selected, down starts at the top and up at the bottom.
        const nextIndex =
          index === -1
            ? forward
              ? 0
              : rows.length - 1
            : (index + (forward ? 1 : -1) + rows.length) % rows.length;
        const next = rows[nextIndex];
        if (next === undefined) return false;
        navigation.select(rosterKeyOf(next));
        return true;
      }
      case "composer":
        if (composerRef.current === null) return false;
        composerRef.current.focus();
        return true;
      case "focus": {
        // The open conversation's composer, or the roster's search, or the roster.
        const roster = rosterRef.current;
        const target =
          composerRef.current ??
          roster?.querySelector<HTMLElement>("[data-roster-search]") ??
          roster;
        if (target === null || target === undefined || isCovered(target)) return false;
        target.focus();
        return true;
      }
      case "stop": {
        if (item?._tag !== "bot") return false;
        const stop = botStop(item.bot);
        if (stop === "hidden") return false;
        if (stop === "force") intents.forceStopBot(item.bot.id);
        else intents.stopBot(item.bot.id);
        return true;
      }
    }
  });
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    // A key an input method composes with is the input method's.
    if (event.defaultPrevented || event.isComposing || detailsCover) return;
    // Keys pressed in a dialog the operator must answer, as the one a page in the browser waits
    // on beside the conversation, are its; a modal dialog covers the shell (`act`).
    if (event.target instanceof Element && event.target.closest("[role=alertdialog]")) return;
    // Escape closes what lies over something: a menu, a dialog, the details or the browser as a
    // sheet below `wide`, each by its own handling. A panel beside the conversation lies over
    // nothing, and stays until closed from its button or the menu: a second Escape after a menu
    // closed would lose it.
    const action: ShellAction | null = shortcuts.nextBot.matches(event)
      ? "next"
      : shortcuts.previousBot.matches(event)
        ? "previous"
        : shortcuts.focusComposer.matches(event) && slashIsTheComposers(event.target)
          ? "composer"
          : shortcuts.stop.matches(event)
            ? "stop"
            : shortcuts.settings.matches(event)
              ? "settings"
              : shortcuts.sidebar.matches(event)
                ? "sidebar"
                : null;
    if (action !== null && act(action)) event.preventDefault();
  });
  // The same actions asked for from outside, as the desktop app's menus do, wait for the
  // details' dialog as their keys do, and for any modal over the shell (`act`); the details'
  // dialog closes as Escape closes it.
  const onAction = useEffectEvent((action: ShellAction) => {
    // While the operator types into the bot's page, its keys are the page's, the menus' included.
    if (document.activeElement?.closest("[data-browser-page]")) return;
    if (detailsCover && action !== "closeDetails") return;
    act(action);
  });
  useEffect(() => {
    if (!keyboard) return;
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    const stop = onShellAction((action) => onAction(action));
    return () => {
      window.removeEventListener("keydown", listener);
      stop();
    };
  }, [keyboard]);

  // The open conversation's timeline: what the operator can see of it, they have read; what
  // arrives at its end settles in, and is counted while they read above it.
  const shownTarget = item === null ? null : rosterTarget(rosterKeyOf(item));
  const { rows, folds, arrived, end, waitingOn, waitingPlace } = useConversationView({
    selectionKey,
    target: shownTarget,
    view: shownTarget === null ? null : data.conversation(shownTarget),
    bot: item?._tag === "bot" ? item.bot : null,
    timeline,
    markRead: intents.markRead,
  });
  // While it is out of view the pill stands over the end: the timeline keeps its last entry clear of it.
  const toCard = waitingPlace === "above" || waitingPlace === "below";
  // A new bot's first message: its conversation shows the bot writing it, and the composer waits.
  const firstMessage = useFirstMessage(
    item?._tag === "bot" ? item.bot : null,
    shownTarget === null ? null : data.conversation(shownTarget),
  );

  if (data.roster === null || data.roster.length === 0 || openingFirstBot) {
    // Settings live in the roster's footer; before there is a roster, these are the way out: in
    // the desktop app, to another server too, as when the one it names has moved, and while the
    // bots live on this computer, to a server instead, which is its way of signing out.
    const ways = (
      <div className="flex flex-wrap items-start justify-center gap-2">
        {intents.local !== undefined ? (
          <StopUsingComputer onStop={intents.local.stopUsing} quiet />
        ) : (
          <>
            {intents.server !== undefined && (
              <ChangeServer
                address={intents.server.address}
                onChange={intents.server.forget}
                paired
                className="items-center"
              />
            )}
            <SignOutDevice onSignOut={intents.signOut} quiet />
          </>
        )}
      </div>
    );
    return (
      <div className="flex h-full flex-col pt-[max(var(--inset-top),var(--controls-height))] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
        {data.roster === null ? (
          <>
            <Connecting />
            <WayOut>{ways}</WayOut>
          </>
        ) : (
          <Onboarding
            engine={data.engine}
            footer={ways}
            serverUpdate={intents.serverUpdate?.view}
            providerSetup={
              intents.providerSetup === undefined
                ? undefined
                : { ...intents.providerSetup, signIns: data.signIns }
            }
            onCreate={({ name, avatar }) => {
              setOpeningFirstBot(true);
              // The first bot is the primary one: there is no other to choose.
              return intents
                .createBot({ name, title: t("bot.primaryTitle"), primary: true, avatar })
                .then((result) => {
                  if (result._tag === "failed") setOpeningFirstBot(false);
                  return result;
                });
            }}
            onArrived={(botId) => navigation.select({ _tag: "bot", botId })}
            providerActions={intents.providerActions}
          />
        )}
      </div>
    );
  }

  const pairIntents: PairIntents = {
    talkTo: intents.openConversation,
    startRoom: intents.startRoomWith,
  };
  const roster = (
    <Roster
      items={data.roster}
      selected={selected}
      rowLink={navigation.rowLink}
      pairs={pairs}
      selectedPair={pair?.botIds ?? null}
      pairLink={navigation.pairLink}
      pairIntents={pairIntents}
      onNewBot={intents.newBot}
      onNewFromTemplate={intents.newBotFromTemplate}
      onNewRoom={intents.newRoom}
      sections={data.sections}
      intents={rosterIntents(intents, navigation)}
      folded={folded}
      collapse={
        layout === "phone" ? undefined : (
          // Over the conversation from the rail, it keeps the roster unfolded.
          <SidebarToggle
            collapsed={peeking}
            onToggle={() => toggleSidebar("button")}
            focused={sidebarFocus === "toggle"}
            onFocused={() => setSidebarFocus(null)}
          />
        )
      }
      searchFirst={peeking}
      ref={rosterRef}
    />
  );
  const rail = railed ? (
    <RosterRail
      items={data.roster}
      sections={data.sections}
      selected={selected}
      rowLink={navigation.rowLink}
      folded={folded}
      onSearch={() => {
        setPeek({ selectionKey });
        setSidebarFocus(null);
      }}
      searchFocused={sidebarFocus === "search"}
      onSearchFocused={() => setSidebarFocus(null)}
      onNewBot={intents.newBot}
      onNewFromTemplate={intents.newBotFromTemplate}
      onNewRoom={intents.newRoom}
      expand={
        <SidebarToggle
          collapsed
          onToggle={() => toggleSidebar("button")}
          focused={sidebarFocus === "toggle"}
          onFocused={() => setSidebarFocus(null)}
        />
      }
      ref={rosterRef}
    />
  ) : null;

  let conversation: ReactElement = <NoSelection nextShortcut={shortcuts.nextBot.label} />;
  let details: ReactElement | null = null;
  if (item === null && pair !== null) {
    const { botIds } = pair;
    conversation = (
      <PairConversation
        // One per pair: another opens afresh, at its own end.
        key={pairKeyText(botIds)}
        botIds={botIds}
        view={data.pair(botIds)}
        at={pair.at}
        intents={pairIntents}
        onLoadOlder={() => intents.loadOlderPair(botIds)}
        onReveal={(entryId) => intents.revealInPair(botIds, entryId)}
        onBack={() => navigation.select(null)}
        titleRef={pairTitleRef}
      />
    );
  }
  if (item !== null) {
    const key = rosterKeyOf(item);
    const target = rosterTarget(key);
    const view = data.conversation(target);
    const draft = data.draft(target);
    const recipient = item._tag === "bot" ? item.bot.profile.name : item.room.name;
    // An archived room takes no messages: no composer, and a way to unarchive it.
    const archivedRoom = item._tag === "room" && item.room.status === "archived" ? item.room : null;
    // A room of bots only takes nothing of the operator's: they read it (decision 0103).
    const botsOnly = item._tag === "room" && item.room.botsOnly === true;
    const writes = archivedRoom === null && !botsOnly;
    const mentionable = mentionChoicesOf(target, rosterItems, data.conversationMentions);
    const addressing = addressingOf(target, draft, rosterItems, mentionable);
    // Reply and Quote add to the draft, where the server takes quotes and the composer shows.
    const drafting =
      data.quotes && writes
        ? {
            drafted: draft.quotes,
            quote: (quote: MessageQuote) =>
              quoteInComposer(composerRef.current, quote, draft.quotes, (at) =>
                intents.quoteInDraft(target, quote, at),
              ),
            comments: data.quoteComments,
          }
        : null;
    const toggleDetails = () =>
      aside === "browser"
        ? closeBrowser(() => navigation.setDetailsOpen(true))
        : navigation.setDetailsOpen(!detailsOpen);
    const browserBot = item._tag === "bot" ? item.bot : null;
    const goToEntry = (entryId: EntryId) => {
      const card = timeline?.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(entryId)}"]`);
      card?.scrollIntoView({ block: "center" });
      card?.focus({ preventScroll: true });
    };
    conversation = (
      <>
        <ConversationHeader
          // One header per conversation: moving to another announces nothing.
          key={rosterKeyText(key)}
          subject={
            item._tag === "bot" ? { _tag: "bot", bot: item.bot } : { _tag: "room", room: item.room }
          }
          detailsOpen={detailsOpen}
          onToggleDetails={toggleDetails}
          onBack={() => navigation.select(null)}
          folds={folds}
          titleRef={titleRef}
          onAnnounce={(text) =>
            setAnnouncement((previous) => ({
              selectionKey: rosterKeyText(key),
              id: (previous?.id ?? 0) + 1,
              text,
            }))
          }
          {...(desktop !== null
            ? {
                actions: (
                  <BrowserToggle
                    bots={conversationBots}
                    open={browserTarget !== null}
                    bridge={desktop.browser}
                    state={desktopBrowser}
                    onToggle={() =>
                      browserTarget === null ? navigation.setBrowser("front") : closeAside()
                    }
                  />
                ),
              }
            : browserBot === null
              ? {}
              : {
                  actions: (
                    <BrowserIndicator
                      bot={browserBot}
                      open={browserTarget !== null}
                      onOpen={() =>
                        browserTarget === null ? navigation.setBrowser("front") : closeAside()
                      }
                    />
                  ),
                })}
        />
        {view.phase === "not-found" ? (
          <ConversationGone onBack={() => navigation.select(null)} />
        ) : view.phase === "ready" &&
          view.items.length === 0 &&
          item._tag === "bot" &&
          !firstMessage.writing ? (
          <QuietConversation
            bot={item.bot}
            engine={data.engine}
            actions={intents.providerActions}
            connect={connectPlaceOf(
              intents.providerSetup === undefined
                ? undefined
                : { ...intents.providerSetup, signIns: data.signIns },
              intents.serverUpdate?.view,
            )}
          />
        ) : view.phase === "ready" &&
          view.items.length === 0 &&
          item._tag === "room" &&
          item.room.status === "active" ? (
          <QuietRoom room={item.room} />
        ) : (
          // Reversed, so the view stays pinned to the newest entry as entries arrive. One per
          // conversation, so each opens at its own end rather than where the last one was left,
          // and settles in as it opens.
          <div ref={setAppArea} className="relative flex min-h-0 flex-1 flex-col">
            <div
              key={`timeline:${rosterKeyText(key)}`}
              ref={setTimeline}
              className="conversation-open flex min-h-0 flex-1 flex-col-reverse overflow-y-auto [overflow-anchor:auto]"
            >
              <div
                className={cn(
                  "mx-auto flex w-full max-w-(--layout-text-column) flex-col px-3 py-4 @tablet:px-6",
                  // The bot fills what the entries leave of the view, over them.
                  item._tag === "bot" && !view.hasOlder && "grow",
                  toCard && "pb-14",
                )}
              >
                {/* Where the conversation begins, the bot it is with, as before anything was said. */}
                {item._tag === "bot" && view.phase === "ready" && !view.hasOlder && (
                  <ConversationStart bot={item.bot} lastEntry={item.lastEntry} />
                )}
                {view.hasOlder && (
                  <div className="flex justify-center pb-2">
                    <Button
                      variant="ghost-muted"
                      size="sm"
                      aria-disabled={view.loadingOlder}
                      onClick={() => {
                        if (!view.loadingOlder) intents.loadOlder(target);
                      }}
                    >
                      {view.loadingOlder ? t("timeline.loadingOlder") : t("timeline.loadOlder")}
                    </Button>
                  </div>
                )}
                <AppStageProvider
                  key={rosterKeyText(key)}
                  area={appArea}
                  scroller={timeline}
                  rows={rows}
                  onShown={(displayMode) =>
                    intents.usageData.record({
                      event: "connector-app.shown",
                      properties: { displayMode },
                    })
                  }
                >
                  <Timeline
                    rows={rows}
                    room={item._tag === "room" ? item.room : null}
                    workSteps={data.workSteps}
                    submitting={data.submitting}
                    openingHold={item._tag === "bot" ? openingHeld(item.bot, data.engine) : null}
                    intents={timelineIntents}
                    secrets={{ view: data.secrets, intents: intents.secrets }}
                    arrived={arrived}
                    flyFrom={composerRef}
                    turnBot={
                      item._tag === "bot" ? { bot: item.bot, lastEntry: item.lastEntry } : null
                    }
                    onOpenPair={navigation.openPair}
                    onOpenRoom={(roomId) => navigation.select({ _tag: "room", roomId })}
                    onOpenBot={(botId) => navigation.select({ _tag: "bot", botId })}
                    quotes={{
                      reveal: (entryId) => intents.revealEntry(target, entryId),
                      drafting,
                    }}
                    recordScreen={writes ? recordScreenIn(intents.recordScreen, target) : null}
                  />
                </AppStageProvider>
              </div>
            </div>
            <ToLatest
              end={end}
              onPress={() => scrollToEnd(timeline)}
              waiting={
                waitingOn === null
                  ? null
                  : { place: waitingPlace, onPress: () => goToEntry(waitingOn) }
              }
            />
          </div>
        )}
        <div
          className={cn(
            "mx-auto w-full max-w-(--layout-text-column) px-3 pt-1 pb-[max(--spacing(3),env(safe-area-inset-bottom))] @tablet:px-6",
            tintOf(item._tag === "bot" ? item.bot.profile.avatar : null),
          )}
        >
          <BrowsingBar
            bots={conversationBots}
            inView={tabsInView}
            short={layout === "phone"}
            onSee={(botId, tab) => seeTab(botId, tab, null)}
            // The viewer beside the conversation shows one tab, with no list of them to open at.
            onTabs={layout === "wide" ? null : (botId, tab) => seeTab(botId, tab, "tabs")}
            preload={layout === "wide" ? preloadBrowserViewer : preloadLiveView}
          />
          {item._tag === "bot" && (
            <BotAccountNotice
              bot={item.bot}
              engine={data.engine}
              onChoose={
                editProfile === undefined ? undefined : () => editProfile(item.bot.id, "model")
              }
            />
          )}
          {archivedRoom === null && botsOnly ? (
            <ReadOnlyMark label={t("room.readOnly")} />
          ) : archivedRoom === null ? (
            <DraftComposer
              target={target}
              recipient={recipient}
              data={data}
              intents={intents}
              addressing={addressing}
              mentionable={mentionable}
              suggestion={
                item._tag === "bot" ? offeredReply(item.bot.suggestedReply, view.items) : null
              }
              paused={firstMessage.paused}
              inputRef={composerRef}
            />
          ) : (
            <div className="flex flex-wrap items-center justify-center gap-x-2 py-2 text-center text-xs text-muted-foreground">
              <p>{t("room.composerArchived", { name: archivedRoom.name })}</p>
              {unarchivable(archivedRoom) ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void intents.unarchiveRoom(archivedRoom.id)}
                >
                  {t("room.unarchive", { name: archivedRoom.name })}
                </Button>
              ) : (
                <p>{t("room.staysArchived")}</p>
              )}
            </div>
          )}
        </div>
      </>
    );
    // Beside a room, only the app's own browser: a bot's server tab has no place there.
    if (desktop !== null && browserTarget !== null && (inDesktopBrowser || browserBot === null)) {
      details = (
        <DesktopBrowserPanel
          key={browserOpening.count}
          bridge={desktop.browser}
          target={browserTarget}
          over={detailsModal}
          onClose={() => navigation.setBrowser(null)}
          onSignIns={() => openSettings(intents)}
          headingRef={detailsHeadingRef}
          headingId={detailsHeadingId}
          held={resizingBrowser}
          secrets={{ view: data.secrets, intents: intents.secrets }}
          ref={viewerRef}
        />
      );
    } else if (browserBot !== null && browserTarget !== null) {
      // Below the wide layout, the browser is the phone's live view; beside the conversation, the viewer.
      details =
        layout === "wide" ? (
          <BrowserViewer
            // One viewer per bot: another bot's browser opens afresh.
            key={browserBot.id}
            bot={browserBot}
            target={browserTarget}
            onShown={navigation.keepBrowser}
            onClose={() => navigation.setBrowser(null)}
            headingRef={detailsHeadingRef}
            headingId={detailsHeadingId}
            ref={viewerRef}
          />
        ) : (
          <LiveView
            key={browserBot.id}
            bot={browserBot}
            target={browserTarget}
            opensOn={browserOpensOn}
            onOpened={() => setBrowserOpensOn(null)}
            beside={layout === "tablet"}
            onShown={navigation.keepBrowser}
            onClose={() => navigation.setBrowser(null)}
            send={intents.sendQuickMessage}
            onConversation={(botId) => navigation.select({ _tag: "bot", botId })}
            headingRef={detailsHeadingRef}
            headingId={detailsHeadingId}
            ref={viewerRef}
          />
        );
    } else if (detailsOpen) {
      const close = () => navigation.setDetailsOpen(false);
      if (item._tag === "bot") {
        const { bot } = item;
        details = (
          <BotDetails
            bot={bot}
            routines={data.routines(bot.id)}
            memory={data.memory(bot.id)}
            files={data.files(bot.id)}
            connectors={data.connectors}
            teammates={teammatesOf(bot.id, pairs)}
            atRoutines={routinesFor === bot.id}
            onAtRoutines={() => setRoutinesFor(null)}
            modelName={botModelName(data.engine, bot)}
            stopShortcut={shortcuts.stop}
            browserHost={data.engine?.browser ?? null}
            onClose={close}
            headingRef={detailsHeadingRef}
            headingId={detailsHeadingId}
            intents={{
              stop: () => intents.stopBot(bot.id),
              forceStop: () => intents.forceStopBot(bot.id),
              show: () => intents.placeBot(bot.id, { hidden: false }),
              setRoutineEnabled: intents.setRoutineEnabled,
              openRoutine: intents.openRoutine,
              openAttachment: intents.openAttachment,
              openMemoryFile: (path) => intents.openMemoryFile(bot.id, path),
              setBrowser: (enabled) => intents.setBrowser(bot, enabled),
              freshStart: () => intents.freshStart(bot.id, bot.profile.name),
              deleteBot: () => intents.deleteBot(bot.id),
              shareTemplate: () => intents.shareBotTemplate(bot.id),
              openConnectors: (connectorId) =>
                intents.openConnectors(
                  connectorId === null
                    ? { _tag: "home" }
                    : { _tag: "connector", connectorId, signIn: false },
                ),
              openPair: (botIds) => navigation.openPair(botIds, null),
              ...(editProfile ? { editProfile: () => editProfile(bot.id) } : {}),
            }}
          />
        );
      } else {
        const { room } = item;
        details = (
          <RoomDetails
            room={item.room}
            intents={{
              editRoom: () => intents.editRoom(room.id),
              stop: () => intents.stopRoom(room.id),
              forceStop: () => intents.forceStopRoom(room.id),
              show: () => intents.placeRoom(room.id, { hidden: false }),
              archiveRoom: () => intents.archiveRoom(room.id),
              unarchiveRoom: () => intents.unarchiveRoom(room.id),
              deleteRoom: () => intents.deleteRoom(room.id),
            }}
            onClose={close}
            headingRef={detailsHeadingRef}
            headingId={detailsHeadingId}
          />
        );
      }
    }
  }

  const openBotDetails = (botId: BotId) => {
    navigation.select({ _tag: "bot", botId });
    navigation.setDetailsOpen(true);
    setRoutinesFor(null);
  };
  const cardIntents: BotCardIntents = {
    talk: (botId) => navigation.select({ _tag: "bot", botId }),
    startRoom: (botId) => intents.startRoomWith([botId]),
    openRoutines: (botId) => {
      openBotDetails(botId);
      setRoutinesFor(botId);
    },
    openDetails: openBotDetails,
    send: intents.sendQuickMessage,
    routines: data.routines,
    showing: intents.setCardBot,
    openBrowser: (botId, tab) => seeTab(botId, tab, null),
  };

  return (
    <RosterProvider roster={rosterItems} engine={data.engine}>
      <NeedsYouTitle />
      <BrowserProvider source={browser}>
        <BotCardProvider intents={cardIntents}>
          {desktop !== null && <PagePresence bridge={desktop.browser} />}
          <AvatarConnection connected={data.connected}>
            <LinkOpenerContext value={openLink}>
              <AppShell
                roster={roster}
                rail={rail}
                peeking={peeking}
                onPeekEnd={(returnFocus) => {
                  setPeek(null);
                  setSidebarFocus(returnFocus ? "search" : null);
                }}
                rosterFooter={
                  <SettingsButton data={data} intents={intents} compact={railed && !peeking} />
                }
                conversation={conversation}
                details={details}
                asideKind={aside === "browser" ? "browser" : "details"}
                detailsHeadingId={detailsHeadingId}
                detailsHeadingRef={detailsHeadingRef}
                returnFocusRef={titleRef}
                active={active}
                layout={layout}
                containerRef={containerRef}
                conversationRef={setConversationRegion}
                onCloseDetails={closeAside}
                onBrowserResizing={setResizingBrowser}
              />
            </LinkOpenerContext>
          </AvatarConnection>
        </BotCardProvider>
      </BrowserProvider>
      {/* Here, past the first run, which returns before: the page never opens over it. */}
      <WhatsNewAfterUpdate
        whatsNew={intents.whatsNew}
        waiting={intents.updatePrompt?.open === true}
      />
      <span className="sr-only" aria-live="polite">
        {announcement !== null && <span key={announcement.id}>{announcement.text}</span>}
      </span>
    </RosterProvider>
  );
}

/** How long the screen waits on the server before it offers a way out. */
const WAY_OUT_AFTER = 8000;

/**
 * The way out while the server has yet to answer: signing out, and in the
 * desktop app another server. It shows only once the wait has gone on a while,
 * so a load that is merely slow does not invite signing out.
 */
function WayOut({ children }: { children: ReactNode }) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), WAY_OUT_AFTER);
    return () => window.clearTimeout(timer);
  }, []);
  // Its room is kept from the start, hidden, so the wait above it does not move when it shows.
  return (
    <div className={cn("shrink-0 px-4 pb-3", waited ? "arrive" : "invisible")}>{children}</div>
  );
}
