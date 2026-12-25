// SPDX-License-Identifier: AGPL-3.0-or-later
import { TeamDrag } from "../components/teamDrag/TeamDrag";
import type {
  Avatar,
  BotAppId,
  BotId,
  BrowserTabRef,
  EntryId,
  EntryTarget,
  LittleOne,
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
  type BotDetailsPage,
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
import { BrowserEntry } from "../browser/BrowserEntry";
import { PagePresence } from "../browser/desktop/presence/onTabs";
import { openHelpInBrowser } from "../browser/desktop/browserHelp";
import { useDefaultBrowser } from "../browser/desktop/defaultBrowser";
import { type LinkOpener, LinkOpenerContext } from "../components/linkOpener";
import { type LittleOneOpener, LittleOneOpenerContext } from "../components/littleOneOpener";
import { LittleOneSheet } from "../components/LittleOneSheet";
import { useDesktopBrowserHere } from "../browser/desktop/state";
import { desktop } from "../live/desktop";
import { desktopDefaultBrowser } from "../live/desktopImport";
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
import type { AppsPlace, BotAppAccess } from "../components/apps/access";
import { AppsEntry } from "../components/apps/AppsEntry";
import { appsScreen } from "../components/apps/deferred";
import { PageStack } from "../components/PageStack";
import { LeaveBar, Part } from "../components/Part";
import { ConversationHeader } from "../components/ConversationHeader";
import { onceUncovered } from "../components/keptFocus";
import { type BotCardIntents, BotCardProvider } from "../components/BotCard";
import { BotDetails, botSettings, RoomDetails } from "../components/DetailsPanel";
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
import { openScreenWith } from "../components/ScreenOffer";
import { TelegramButton } from "../components/telegram/TelegramButton";
import { telegramDetails, telegramHistory } from "../components/telegram/deferred";
import { Timeline, type TimelineIntents } from "../components/Timeline";
import { TimelineScroller } from "../components/TimelineScroller";
import { EarlierEntries } from "../components/EarlierEntries";
import { scrollToEnd, ToLatest } from "../components/ToLatest";
import { tintOf } from "../lib/botTint";
import { onboarding } from "../onboarding/deferred";
import type { ShellData, ShellIntents } from "./data";
import { cn } from "../lib/cn";
import { coarsePointer } from "../lib/coarsePointer";
import { preloadWhenIdle } from "../lib/deferred";
import { noteDrawn } from "../lib/moments";
import { isCovered, useCovered } from "../lib/covered";
import { botModelName } from "@j3-bots/client-runtime/wording";
import { useConversationView } from "./conversationView";
import { useFirstMessage } from "./firstMessage";
import { useShellLayout } from "./layout";
import { onShellAction, type ShellAction } from "./commands";
import { rosterIntents } from "./rosterIntents";
import { shellShortcuts, slashIsTheComposers } from "./shortcuts";
import { setSidebarCollapsed, useSidebarChoice } from "./sidebar";

// Not part of the app's first load: the first run, and a bot's Telegram
// section in its details and its Telegram history, fetched ahead on a server
// that has Telegram. The details are, but for a bot's settings: the shell moves focus into them as they
// open, and as a sheet they take Escape at once.
const Onboarding = onboarding.Component;
const AppsScreen = appsScreen.Component;
const TelegramDetails = telegramDetails.Component;
const TelegramHistory = telegramHistory.Component;

interface ShellNavigation {
  readonly selected: RosterItemKey | null;
  readonly detailsOpen: boolean;
  /** The page of a bot's details shown (decision 0186): `main` for their first. */
  readonly detailsPage: BotDetailsPage;
  readonly select: (key: RosterItemKey | null) => void;
  /** Opens the details at their first page, or closes them. */
  readonly setDetailsOpen: (open: boolean) => void;
  /** Opens the details at `page`, a step Back goes through. */
  readonly showDetailsPage: (page: BotDetailsPage) => void;
  /** A bot's Telegram conversation's history shows, in the details' place. */
  readonly telegramOpen: boolean;
  /** Opens the history, closing the details or the browser, or closes it. */
  readonly setTelegramOpen: (open: boolean) => void;
  /** The tab of the bot's browser the viewer shows, or the bot's front tab; null with the viewer closed. */
  readonly browser: BrowserTabRef | "front" | null;
  /** Opens the viewer, closing the details, or closes it. */
  readonly setBrowser: (target: BrowserTabRef | "front" | null) => void;
  /**
   * Opens a bot's conversation with its browser at `tab`, or at the bot's front tab, from
   * anywhere: a room, a bot's card, the globe.
   */
  readonly openBrowserOf: (botId: BotId, tab: BrowserTabRef | "front") => void;
  /**
   * The tab the open browser shows now, kept in the address in place of the
   * one it opened on, so a reload shows it again. Not a step Back goes through.
   */
  readonly keepBrowser: (tab: BrowserTabRef) => void;
  /**
   * The message a search found that the conversation shown, or its Telegram
   * history, was opened at (decision 0153); null for none.
   */
  readonly at: EntryId | null;
  /** Opens a message a search found where it was said: a conversation, a room, or a Telegram history. */
  readonly openMessage: (target: EntryTarget, entryId: EntryId) => void;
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
  /**
   * The Apps screen shown in place of a conversation: the list of bot apps,
   * or one on its own. `selected` and `pair` are null while it shows.
   */
  readonly apps: AppsPlace | null;
  readonly showApps: (place: AppsPlace) => void;
  /** The element a way into the Apps screen renders as, as `rowLink`. */
  readonly appsLink: (place: AppsPlace) => ReactElement;
}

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
  const appsPlace = navigation.apps;
  const { t } = useI18n();
  const shortcuts = shellShortcuts();
  const { editProfile } = intents;
  const composerRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLButtonElement>(null);
  const pairTitleRef = useRef<HTMLHeadingElement>(null);
  const detailsHeadingRef = useRef<HTMLHeadingElement>(null);
  const detailsHeadingId = useId();
  const sidePageRef = useRef<HTMLDivElement>(null);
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
  const listed = data.roster !== null;
  const listedKept = useEffectEvent(() => data.rosterStale);
  useEffect(() => {
    if (!listed) return;
    const cold = !listedKept();
    noteDrawn((at) => ({ _tag: "roster", at, cold }));
  }, [listed]);
  // What the operator opens most once the app is up, fetched when the page is idle.
  useEffect(() => preloadWhenIdle(settingsPanel.preload, botSettings.preload), []);
  // The bot's browser for this width, so it opens at once from the header or a bot's card.
  const browserCode =
    layout === null ? null : layout === "wide" ? preloadBrowserViewer : preloadLiveView;
  useEffect(() => {
    if (browserCode !== null) preloadWhenIdle(browserCode);
  }, [browserCode]);
  const telegramSupported = data.telegram.supported;
  useEffect(() => {
    if (telegramSupported) preloadWhenIdle(telegramDetails.preload, telegramHistory.preload);
  }, [telegramSupported]);

  const rosterItems = data.roster ?? [];
  // The Pinned strip as the server orders it, with the apps it may show.
  const strip = data.pins === null ? null : { pins: data.pins, apps: data.apps };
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
  if (openingFirstBot && item !== null) setOpeningFirstBot(false);
  // In the desktop app, its own browser, which has a window of its own.
  const desktopBrowser = useDesktopBrowserHere(desktop?.browser ?? null);
  // A tab on this computer asked for by the address, as quick access or a notification opens
  // one, shows in that window, in front; the address lets it go.
  const asked = item?._tag === "bot" ? navigation.browser : null;
  const askedHere =
    asked !== null &&
    asked !== "front" &&
    desktopBrowser?.tabs.some((tab) => tab.ref === asked) === true
      ? asked
      : null;
  const showHere = useEffectEvent((tab: BrowserTabRef) => {
    desktop?.browser.command({ _tag: "show", tab });
    navigation.setBrowser(null);
  });
  useEffect(() => {
    if (askedHere !== null) showHere(askedHere);
  }, [askedHere]);
  // Until the desktop app has told its tabs, a tab asked for may be one of them: it waits, so
  // the server's viewer never opens on it for a moment.
  const askedBeforeHere =
    desktop !== null && desktopBrowser === null && asked !== null && asked !== "front";
  // Over the whole shell, a bot's browser on the server; beside the conversation, or over it,
  // the details.
  const browserTarget = askedHere === null && !askedBeforeHere ? asked : null;
  // What a little one of the conversation shown did, opened from it, shows where the details do,
  // over its Telegram history and its details, until it closes or another conversation is chosen.
  const itemKey = item === null ? null : rosterKeyText(rosterKeyOf(item));
  const [littleOnes, setLittleOnes] = useState<{
    readonly at: string;
    readonly avatar: Avatar;
    readonly stack: ReadonlyArray<LittleOne>;
  } | null>(null);
  if (littleOnes !== null && littleOnes.at !== itemKey) setLittleOnes(null);
  const shownLittleOnes = browserTarget === null && littleOnes?.at === itemKey ? littleOnes : null;
  const openLittleOne: LittleOneOpener = (one, avatar) => {
    if (itemKey !== null) setLittleOnes({ at: itemKey, avatar, stack: [one] });
  };
  // A bot's Telegram conversation, from a server that has Telegram, shows where the details do.
  const telegramOpen =
    navigation.telegramOpen &&
    browserTarget === null &&
    shownLittleOnes === null &&
    item?._tag === "bot" &&
    data.telegram.supported;
  const detailsOpen =
    navigation.detailsOpen && browserTarget === null && shownLittleOnes === null && !telegramOpen;
  const aside =
    browserTarget !== null
      ? "browser"
      : shownLittleOnes !== null
        ? "little-one"
        : telegramOpen
          ? "telegram"
          : detailsOpen
            ? "details"
            : null;
  // On a phone the details take the screen; the browser's viewer covers the shell at any width.
  const active: Region =
    item === null
      ? pair === null && appsPlace === null
        ? "roster"
        : "conversation"
      : detailsOpen || telegramOpen || shownLittleOnes !== null
        ? "details"
        : "conversation";
  // Below `wide` the details, and the browser's viewer at any width, are a modal dialog: it owns
  // focus and every key, Escape included, and the shell's shortcuts wait until it closes.
  const detailsModal = layout === "phone" || layout === "tablet" || aside === "browser";
  const detailsCover = item !== null && aside !== null && detailsModal;
  const viewerRef = useRef<BrowserViewerHandle>(null);
  // The viewer winds down its tab before it closes; until its code is here it holds none.
  const closeBrowser = (next: () => void = () => navigation.setBrowser(null)) => {
    if (viewerRef.current === null) next();
    else viewerRef.current.requestClose(next);
  };
  // Every bot, in the roster's order: the sidebar's globe tells of any on a tab.
  const rosterBots = rosterItems.flatMap((each) => (each._tag === "bot" ? [each.bot] : []));
  /**
   * Opens the tab a bot is on: in the desktop browser's window, in front, when it runs there;
   * otherwise in the viewer, over the bot's conversation. `"front"` opens the viewer at the bot's
   * front tab, or at any tab while the bot is on none.
   */
  const seeTab = (botId: BotId, tab: BrowserTabRef | "front") => {
    if (
      desktop !== null &&
      tab !== "front" &&
      desktopBrowser?.tabs.some((each) => each.ref === tab) === true
    ) {
      desktop.browser.command({ _tag: "show", tab });
      return;
    }
    if (item?._tag === "bot" && item.bot.id === botId) navigation.setBrowser(tab);
    else navigation.openBrowserOf(botId, tab);
  };
  // With the setting on, a link in a conversation opens in a tab of the person's own, in front
  // in the desktop browser's window, rather than in the system's browser.
  const defaultBrowser = useDefaultBrowser(desktopDefaultBrowser);
  const app = desktop;
  const openLink: LinkOpener | null =
    app !== null && item !== null && defaultBrowser?.state?.openLinks === true
      ? (href) => {
          if (!/^https?:\/\//i.test(href)) return false;
          app.browser.command({ _tag: "open", input: href });
          return true;
        }
      : null;
  // A bot's request for help opens its tab in front in the desktop browser's window when it runs
  // there; a sign-in for a tab elsewhere opens in a tab of the person's own there.
  const botApps: BotAppAccess = { ...intents.botApps, show: navigation.showApps };
  const timelineIntents: TimelineIntents = {
    ...intents,
    botApps,
    // A notice that names a setting of a bot opens its details at its settings.
    openBotSettings: (botId) => openBotDetails(botId, "settings"),
    openBrowserHelp: (card) => {
      if (desktop === null || !openHelpInBrowser(desktop.browser, card, desktopBrowser?.tabs ?? []))
        intents.openBrowserHelp(card);
    },
  };
  const closeAside = () => {
    if (aside === "browser") closeBrowser();
    else if (aside === "little-one") setLittleOnes(null);
    else if (aside === "telegram") navigation.setTelegramOpen(false);
    else navigation.setDetailsOpen(false);
  };
  const selectionKey =
    item !== null
      ? rosterKeyText(rosterKeyOf(item))
      : pair !== null
        ? pairKeyText(pair.botIds)
        : null;

  // What the conversation's place and the details' show now: what broke there is drawn afresh
  // once they show another. Home and every page of Apps have a place, but nothing selected.
  const placeKey =
    selectionKey ??
    (appsPlace === null
      ? "home"
      : appsPlace._tag === "list"
        ? "apps"
        : `app:${appsPlace.appId}:${appsPlace.versions}`);
  const asideKey = [
    selectionKey,
    aside,
    aside === "details" ? navigation.detailsPage : aside === "browser" ? browserTarget : null,
  ].join(" ");

  // The roster beside the conversation folds to a rail of faces as the person left it. A phone
  // shows the roster alone, whole.
  const sidebarChoice = useSidebarChoice();
  const railed = layout !== "phone" && sidebarChoice.collapsed;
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
    setSidebarCollapsed(!railed);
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
  // A bot's Telegram conversation is the one shown where its history covers the conversation.
  const [historyRegion, setHistoryRegion] = useState<HTMLDivElement | null>(null);
  const historyCovered = useCovered(historyRegion);
  const visibleHistory =
    historyRegion !== null && !historyCovered && item?._tag === "bot" ? item.bot.id : null;
  useEffect(() => {
    setShown(
      visibleBot !== null
        ? { _tag: "conversation", botId: visibleBot }
        : visibleRoom !== null
          ? { _tag: "room", roomId: visibleRoom }
          : visibleHistory !== null
            ? { _tag: "telegram", botId: visibleHistory }
            : null,
    );
  }, [setShown, visibleBot, visibleRoom, visibleHistory]);

  // Moving to another conversation with a mouse or keyboard puts the cursor in its
  // composer; opening or closing the details beside the conversation moves focus
  // with them, as the dialog does below `wide`. When the details close because the
  // conversation changed, the change wins: focus goes where any move would send it,
  // and the title takes it only when the details close on the same conversation.
  // Leaving a conversation for the roster, as Back does on a phone, puts focus on
  // the row of the conversation left, so the operator carries on from there. When
  // that row is gone, or a search hides it, the search takes focus, except on a
  // touch screen, where it would raise the keyboard: there the roster does. A row
  // that went as the operator deleted it leaves a question closing over the page,
  // and the roster may keep focus on its neighbour (useKeptFocus): the search
  // takes it after both, when nothing has it.
  // None of this happens on the first render, so loading a page never scrolls or
  // steals focus. Nor under a dialog, as the bot editor a notification click
  // leaves open over the conversation it opens: the dialog keeps focus, and the
  // keys typed there never reach what lies under it.
  const shown = useRef({ selectionKey, aside });
  useEffect(() => {
    const before = shown.current;
    shown.current = { selectionKey, aside };
    const moved = before.selectionKey !== selectionKey;
    const focus = (element: HTMLElement | null | undefined, options?: FocusOptions) => {
      if (element && !isCovered(element)) element.focus(options);
    };
    if (before.aside !== aside && (aside !== null || !moved)) {
      // A dialog moves focus as it opens and closes; what else it shows takes it here.
      const sides = [before.aside, aside];
      if (detailsModal && (sides.includes(null) || sides.includes("browser"))) return;
      if (aside === null) {
        focus(titleRef.current);
        return;
      }
      // Back from what was opened in the pane, what opened it takes it, marked as in any `PageStack`.
      const opener = sidePageRef.current?.querySelector<HTMLElement>(
        `[data-place="${before.aside}"]`,
      );
      // The title is not scrolled to: it is in view once the pane, still on its way, is there.
      if (opener) focus(opener);
      else focus(detailsHeadingRef.current, { preventScroll: true });
    } else if (moved && selectionKey !== null && !coarsePointer()) {
      // A teammate conversation has no composer: its title takes focus.
      focus(composerRef.current ?? pairTitleRef.current);
    } else if (moved && selectionKey === null && before.selectionKey !== null) {
      const row = rosterRef.current?.querySelector<HTMLElement>(
        `[data-roster-row="${CSS.escape(before.selectionKey)}"]`,
      );
      if (row) {
        focus(row);
        return;
      }
      onceUncovered(() => {
        if (shown.current.selectionKey !== null || document.activeElement !== document.body) return;
        const roster = rosterRef.current;
        const search = coarsePointer()
          ? null
          : roster?.querySelector<HTMLElement>("[data-roster-search]");
        focus(search ?? roster);
      });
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
          arrangeRoster(orderRoster(rosterItems), data.sections ?? [], strip),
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
        if (stop === "force") intents.forceStopBot(item.bot);
        else if (stop === "offered") intents.stopBot(item.bot);
        return true;
      }
    }
  });
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    // A key an input method composes with is the input method's.
    if (event.defaultPrevented || event.isComposing || detailsCover) return;
    // Keys pressed in a dialog the operator must answer, as the one a page in the browser waits
    // on, are its; a modal dialog covers the shell (`act`).
    if (event.target instanceof Element && event.target.closest("[role=alertdialog]")) return;
    // Escape closes what lies over something: a menu, a dialog, the details as a sheet below
    // `wide` or the browser's viewer, each by its own handling. The details beside the
    // conversation lie over nothing, and stay until closed from their button or the menu.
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
  const {
    rows,
    drawnRows,
    earlier,
    reveal,
    folds,
    arrived,
    end,
    waitingOn,
    waitingPlace,
    goToEntry,
  } = useConversationView({
    selectionKey,
    target: shownTarget,
    view: shownTarget === null ? null : data.conversation(shownTarget),
    bot: item?._tag === "bot" ? item.bot : null,
    timeline,
    markRead: intents.markRead,
    loadOlder: intents.loadOlder,
    revealEntry: intents.revealEntry,
  });
  // While it is out of view the pill stands over the end: the timeline keeps its last entry clear of it.
  const toCard = waitingPlace === "above" || waitingPlace === "below";
  // A new bot's first message: its conversation shows the bot writing it, and the composer waits.
  const firstMessage = useFirstMessage(
    item?._tag === "bot" ? item.bot : null,
    shownTarget === null ? null : data.conversation(shownTarget),
  );

  if (data.roster === null || data.noneYet || openingFirstBot) {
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
  const selectedApp = appsPlace?._tag === "app" ? appsPlace.appId : null;
  const appLink = (appId: BotAppId) => navigation.appsLink({ _tag: "app", appId, versions: false });
  const sidebarToggle = (collapsed: boolean) => (
    <SidebarToggle
      collapsed={collapsed}
      onToggle={() => toggleSidebar("button")}
      focused={sidebarFocus === "toggle"}
      onFocused={() => setSidebarFocus(null)}
    />
  );
  // Over the conversation from the rail, it keeps the roster unfolded.
  const collapse = layout === "phone" ? undefined : sidebarToggle(peeking);
  const expand = sidebarToggle(true);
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
      strip={strip}
      pinned={{
        appLink,
        selectedApp,
        unpinApp: (appId) => void botApps.update(appId, { pinned: false }),
        arrange: intents.arrangePins,
      }}
      folded={folded}
      searchMessages={data.searchMessages}
      onOpenMessage={navigation.openMessage}
      collapse={collapse}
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
      strip={strip}
      appLink={appLink}
      selectedApp={selectedApp}
      onSearch={() => {
        setPeek({ selectionKey });
        setSidebarFocus(null);
      }}
      searchFocused={sidebarFocus === "search"}
      onSearchFocused={() => setSidebarFocus(null)}
      onNewBot={intents.newBot}
      onNewFromTemplate={intents.newBotFromTemplate}
      onNewRoom={intents.newRoom}
      expand={expand}
      ref={rosterRef}
    />
  ) : null;

  let conversation: ReactElement = <NoSelection nextShortcut={shortcuts.nextBot.label} />;
  let details: ReactElement | null = null;
  if (item === null && pair === null && appsPlace !== null) {
    conversation = (
      <AppsScreen
        place={appsPlace}
        apps={data.apps}
        access={botApps}
        appLink={appLink}
        onBack={() => navigation.select(null)}
      />
    );
  }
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
    // The details and the Telegram history take the place of what a little one did.
    const toggleDetails = () => {
      if (aside === "browser") {
        closeBrowser(() => navigation.setDetailsOpen(true));
        return;
      }
      setLittleOnes(null);
      navigation.setDetailsOpen(!detailsOpen);
    };
    // Reply in app on a message of the bot's Telegram conversation. Over the conversation, the
    // history makes way for its composer, which shows the reply; beside it, the reply goes in as
    // Reply does, the cursor after it.
    const replyInAppConversation = (quote: MessageQuote) => {
      if (detailsModal) {
        if (intents.quoteInDraft(target, quote) === "added") navigation.setTelegramOpen(false);
        return;
      }
      quoteInComposer(composerRef.current, quote, draft.quotes, (at) =>
        intents.quoteInDraft(target, quote, at),
      );
    };
    const toggleTelegram = () => {
      if (aside === "browser") {
        closeBrowser(() => navigation.setTelegramOpen(true));
        return;
      }
      setLittleOnes(null);
      navigation.setTelegramOpen(!telegramOpen);
    };
    const telegramSummary =
      item._tag === "bot" && data.telegram.supported ? (item.telegram ?? null) : null;
    const browserBot = item._tag === "bot" ? item.bot : null;
    // What stands where the conversation's rows would, once it is known to have none.
    const nothingSaid = view.phase === "ready" && view.items.length === 0;
    const empty =
      view.phase === "not-found" ? (
        <ConversationGone onBack={() => navigation.select(null)} />
      ) : nothingSaid && item._tag === "bot" && !firstMessage.writing ? (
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
      ) : nothingSaid && item._tag === "room" && item.room.status === "active" ? (
        <QuietRoom room={item.room} />
      ) : null;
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
          actions={
            item._tag === "bot" && telegramSummary !== null ? (
              <TelegramButton
                name={item.bot.profile.name}
                summary={telegramSummary}
                open={telegramOpen}
                onToggle={toggleTelegram}
              />
            ) : undefined
          }
          onAnnounce={(text) =>
            setAnnouncement((previous) => ({
              selectionKey: rosterKeyText(key),
              id: (previous?.id ?? 0) + 1,
              text,
            }))
          }
        />
        <Part about={rosterKeyText(key)}>
          {/* One per conversation, so each opens at its own end rather than where the last one was
              left, and settles in as it opens. */}
          <div ref={setAppArea} className="relative flex min-h-0 flex-1 flex-col">
            <TimelineScroller
              key={`timeline:${rosterKeyText(key)}`}
              ref={setTimeline}
              read={view.phase !== "loading"}
              rows={rows.length}
              empty={empty}
              voices={item._tag}
              column="mx-auto max-w-(--layout-text-column) px-3 py-4 @tablet:px-6"
              className={cn(
                // The bot fills what the entries leave of the view, over them.
                item._tag === "bot" && view.phase === "ready" && earlier === null && "grow",
                toCard && "pb-14",
              )}
            >
              {/* Where the conversation begins, the bot it is with, as before anything was said. */}
              {item._tag === "bot" && view.phase === "ready" && earlier === null && (
                <ConversationStart bot={item.bot} lastEntry={item.lastEntry} />
              )}
              {earlier !== null && <EarlierEntries scroller={timeline} earlier={earlier} />}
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
                  rows={drawnRows}
                  room={item._tag === "room" ? item.room : null}
                  workSteps={data.workSteps}
                  submitting={data.submitting}
                  freeAnswers={data.freeAnswers}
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
                  quotes={{ reveal, drafting }}
                  recordScreen={writes ? recordScreenIn(intents.recordScreen, target) : null}
                  openScreen={writes ? openScreenWith(intents.openScreen) : null}
                  openAt={!telegramOpen && view.phase === "ready" ? navigation.at : null}
                />
              </AppStageProvider>
            </TimelineScroller>
            {empty === null && (
              <ToLatest
                end={end}
                onPress={() => scrollToEnd(timeline)}
                waiting={
                  waitingOn === null
                    ? null
                    : { place: waitingPlace, onPress: () => goToEntry(waitingOn) }
                }
              />
            )}
          </div>
        </Part>
        <div
          className={cn(
            "mx-auto w-full max-w-(--layout-text-column) px-3 pt-1 pb-[max(--spacing(3),env(safe-area-inset-bottom))] @tablet:px-6",
            tintOf(item._tag === "bot" ? item.bot.profile.avatar : null),
          )}
        >
          <Part about={rosterKeyText(key)} room="line">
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
                suggestion={offeredReply(item, view)}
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
          </Part>
        </div>
      </>
    );
    if (browserBot !== null && browserTarget !== null) {
      // Below the wide layout, the browser is the phone's live view; from it up, the viewer.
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
            wayBack={layout === "tablet"}
            onShown={navigation.keepBrowser}
            onClose={() => navigation.setBrowser(null)}
            send={intents.sendQuickMessage}
            onConversation={(botId) => navigation.select({ _tag: "bot", botId })}
            headingRef={detailsHeadingRef}
            headingId={detailsHeadingId}
            ref={viewerRef}
          />
        );
    } else if (shownLittleOnes !== null) {
      const { avatar, stack } = shownLittleOnes;
      details = (
        <LittleOneSheet
          stack={stack}
          avatar={avatar}
          history={data.littleOne}
          follow={{ open: intents.openLittleOne, close: intents.closeLittleOne }}
          onOpen={(one) => setLittleOnes({ ...shownLittleOnes, stack: [...stack, one] })}
          onBack={() => setLittleOnes({ ...shownLittleOnes, stack: stack.slice(0, -1) })}
          onClose={() => setLittleOnes(null)}
          onOpenImage={intents.openWorkImage}
          headingRef={detailsHeadingRef}
          headingId={detailsHeadingId}
        />
      );
    } else if (telegramOpen && item._tag === "bot") {
      const { bot } = item;
      const telegramView = data.conversation({ _tag: "telegram", botId: bot.id });
      details = (
        <TelegramHistory
          key={bot.id}
          bot={bot}
          summary={item.telegram}
          view={telegramView}
          openAt={telegramView.phase === "ready" ? navigation.at : null}
          workSteps={data.workSteps}
          submitting={data.submitting}
          intents={{
            ...timelineIntents,
            markRead: intents.markRead,
            loadOlder: intents.loadOlder,
            revealEntry: intents.revealEntry,
            telegram: intents.telegram,
          }}
          secrets={{ view: data.secrets, intents: intents.secrets }}
          onReplyInApp={data.quotes ? replyInAppConversation : null}
          onOpenPair={navigation.openPair}
          onOpenRoom={(roomId) => navigation.select({ _tag: "room", roomId })}
          onOpenBot={(botId) => navigation.select({ _tag: "bot", botId })}
          onClose={() => navigation.setTelegramOpen(false)}
          headingRef={detailsHeadingRef}
          headingId={detailsHeadingId}
          regionRef={setHistoryRegion}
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
            apps={(data.apps ?? []).filter((app) => app.madeBy === bot.id)}
            page={navigation.detailsPage}
            onPage={navigation.showDetailsPage}
            modelName={botModelName(data.engine, bot)}
            stopShortcut={shortcuts.stop}
            browserHost={data.engine?.browser ?? null}
            telegram={
              data.telegram.supported ? (
                <TelegramDetails
                  bot={bot}
                  status={data.telegram.status}
                  intents={intents.telegram}
                  onSetUp={() => {
                    intents.showSettingsPlace({ page: "telegram", sub: null });
                    intents.setSettingsOpen(true);
                  }}
                  onSee={() => navigation.setTelegramOpen(true)}
                />
              ) : undefined
            }
            telegramSummary={item.telegram}
            stale={data.rosterStale}
            onClose={close}
            headingRef={detailsHeadingRef}
            headingId={detailsHeadingId}
            intents={{
              stop: () => intents.stopBot(bot),
              forceStop: () => intents.forceStopBot(bot),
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
              openApp: (appId) => navigation.showApps({ _tag: "app", appId, versions: false }),
              ...(editProfile ? { editProfile: (at) => editProfile(bot.id, at) } : {}),
            }}
          />
        );
      } else {
        const { room } = item;
        details = (
          <RoomDetails
            key={room.id}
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

  const sidePane = details && (
    <Part
      about={asideKey}
      id={detailsHeadingId}
      over={
        <LeaveBar
          label={t(aside === "details" ? "details.close" : "browser.close")}
          onLeave={closeAside}
        />
      }
    >
      {details}
    </Part>
  );

  /** Opens a bot's conversation with its details, at their first page or at `page`. */
  const openBotDetails = (botId: BotId, page: BotDetailsPage = "main") => {
    navigation.select({ _tag: "bot", botId });
    navigation.showDetailsPage(page);
  };
  const cardIntents: BotCardIntents = {
    talk: (botId) => navigation.select({ _tag: "bot", botId }),
    startRoom: (botId) => intents.startRoomWith([botId]),
    openRoutines: (botId) => openBotDetails(botId, "routines"),
    openDetails: (botId) => openBotDetails(botId),
    send: intents.sendQuickMessage,
    routines: data.routines,
    showing: intents.setCardBot,
    openBrowser: (botId, tab) => seeTab(botId, tab),
  };

  return (
    <RosterProvider roster={rosterItems} engine={data.engine} apps={data.apps}>
      <NeedsYouTitle />
      <BrowserProvider source={browser}>
        <BotCardProvider intents={cardIntents}>
          {desktop !== null && <PagePresence bridge={desktop.browser} />}
          <AvatarConnection connected={data.connected}>
            <LinkOpenerContext value={openLink}>
              <LittleOneOpenerContext value={openLittleOne}>
                <TeamDrag items={data.roster} intents={intents.teams}>
                  <AppShell
                    roster={
                      <Part
                        key="roster"
                        over={
                          collapse && (
                            <div className="window-row flex h-14 shrink-0 items-center justify-end window-px-2">
                              {collapse}
                            </div>
                          )
                        }
                      >
                        {roster}
                      </Part>
                    }
                    rail={
                      rail && (
                        <Part
                          key="rail"
                          room="rail"
                          over={
                            <div className="window-row flex justify-center pt-[max(--spacing(3),var(--controls-height))]">
                              {expand}
                            </div>
                          }
                        >
                          {rail}
                        </Part>
                      )
                    }
                    peeking={peeking}
                    onPeekEnd={(returnFocus) => {
                      setPeek(null);
                      setSidebarFocus(returnFocus ? "search" : null);
                    }}
                    rosterFooter={
                      <SettingsButton
                        data={data}
                        intents={intents}
                        compact={railed && !peeking}
                        browser={
                          <>
                            {data.apps !== null && (
                              <AppsEntry
                                apps={data.apps}
                                selected={appsPlace?._tag === "list"}
                                compact={railed && !peeking}
                                render={navigation.appsLink({ _tag: "list" })}
                              />
                            )}
                            <BrowserEntry
                              bots={rosterBots}
                              selected={item?._tag === "bot" ? item.bot.id : null}
                              desktop={
                                desktop === null
                                  ? null
                                  : {
                                      bridge: desktop.browser,
                                      tabs: new Set(desktopBrowser?.tabs.map((tab) => tab.ref)),
                                    }
                              }
                              compact={railed && !peeking}
                              onSee={(botId, tab) => seeTab(botId, tab)}
                            />
                          </>
                        }
                      />
                    }
                    conversation={
                      <Part
                        about={placeKey}
                        over={
                          <LeaveBar
                            back
                            label={t("conversation.back")}
                            onLeave={() => navigation.select(null)}
                          />
                        }
                      >
                        {conversation}
                      </Part>
                    }
                    details={
                      sidePane !== null && aside !== null && aside !== "browser" ? (
                        <PageStack
                          // Another conversation's are its own, not a level away.
                          key={selectionKey}
                          path={sidePath[aside]}
                          pageRef={sidePageRef}
                          className="flex flex-col"
                        >
                          {sidePane}
                        </PageStack>
                      ) : (
                        sidePane
                      )
                    }
                    asideKind={aside === "browser" ? "browser" : "details"}
                    detailsHeadingId={detailsHeadingId}
                    detailsHeadingRef={detailsHeadingRef}
                    returnFocusRef={titleRef}
                    active={active}
                    layout={layout}
                    containerRef={containerRef}
                    conversationRef={setConversationRegion}
                    onCloseDetails={closeAside}
                  />
                </TeamDrag>
              </LittleOneOpenerContext>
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

/** What the side pane shows, each over what closing it goes back to. */
const sidePath = {
  details: ["details"],
  telegram: ["details", "telegram"],
  "little-one": ["details", "telegram", "little-one"],
} as const;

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
