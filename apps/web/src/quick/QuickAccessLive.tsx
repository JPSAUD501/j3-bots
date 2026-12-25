// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type ConnectionState,
  type IntentResult,
  loadedList,
  targetKey,
} from "@j3-bots/client-runtime";
import type { BotItem } from "@j3-bots/client-runtime/presentation";
import {
  useConnection,
  useConnectors,
  useConversation,
  useEngineStatus,
  useJ3Client,
  useReadable,
  useRoutines,
  useSettings,
} from "@j3-bots/client-runtime/react";
import type { AppTarget, Bot, BotId, EntryTarget, RosterItem } from "@j3-bots/contracts";
import type { BrowserAsk, Destination, QuickAccessCue } from "@j3-bots/desktop-bridge";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useState } from "react";
import { OperatorTimeZone } from "../app/clock";
import { useI18n } from "../app/context";
import { useReportSaving } from "../live/appUpdate";
import { useAttachments } from "../live/attachments";
import { useCardIntents, useCardSubmitting } from "../live/cardIntents";
import { server, StartedClientProvider } from "../live/client";
import { useComposerSource } from "../live/composer";
import type { Desktop } from "../live/desktop";
import { desktopScreen, screenOpener } from "../live/desktopScreen";
import { useInView } from "../live/inView";
import { useNotice } from "../live/notices";
import { useSavesUnderWay } from "../live/savesUnderWay";
import { sayFailure, secretsIntents } from "../live/sayFailure";
import type { takeAsk } from "../live/takeAsk";
import { takeToScreen } from "../live/takeToScreen";
import { themesIntents, useThemesView } from "../live/themes";
import { useWorkFolds } from "../live/workFolds";
import type { BotCardIntents } from "../components/BotCard";
import { connectionText } from "../components/connectionText";
import type { ConversationView } from "../shell/data";
import { ThemeRuntime } from "../themes/ThemeRuntime";
import { inHeldOrder, listedBots } from "./bots";
import { useLastBot } from "./lastBot";
import { QuickAccess, type QuickAccessData, type QuickAccessIntents } from "./QuickAccess";
import { useWindowContext } from "./windowContext";
import { openHelpInBrowser } from "../browser/desktop/browserHelp";
import { useDesktopBrowserHere } from "../browser/desktop/state";

/**
 * Marks the page as quick access's for as long as it is one: its background
 * is the window's see-through part, or the card's color where the window is
 * not see-through, and what the page opens over the card shows only while
 * the card does (quick.css).
 */
function useQuickPage(solid: boolean, shown: boolean) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset["quick"] = solid ? "solid" : "clear";
    return () => {
      delete root.dataset["quick"];
    };
  }, [solid]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (shown) delete root.dataset["quickOut"];
    else root.dataset["quickOut"] = "";
    return () => {
      delete root.dataset["quickOut"];
    };
  }, [shown]);
}

/** Tells the app that quick access has nothing to show, for as long as this is on the page. */
function Unavailable({ app, solid }: { app: Desktop; solid: boolean }) {
  useQuickPage(solid, false);
  useEffect(() => app.quickAccess.report(false), [app]);
  return null;
}

/**
 * The page of the desktop app's quick access window, on the server the app
 * is on. It keeps its own connection, as another tab does, so the window
 * opens on a conversation that is already there; and it tells the app
 * whether it has one to show: a bot, of the server this device is paired with,
 * which the device also keeps for when that is out of reach. Until then it
 * draws nothing, and the app's shortcut shows the main window.
 */
export function QuickAccessLive({ app, solid }: { app: Desktop; solid: boolean }) {
  // No server named yet, or the bots moved away from this computer: nothing connects.
  if (server === null || app.moved !== null) return <Unavailable app={app} solid={solid} />;
  return (
    <StartedClientProvider origin={server} starting={null}>
      <Connected app={app} origin={server} solid={solid} />
    </StartedClientProvider>
  );
}

const loadingView: ConversationView = {
  phase: "loading",
  answered: false,
  stale: true,
  items: [],
  hasOlder: false,
  loadingOlder: false,
};

/**
 * How long the card has to go out before the window is hidden anyway, in ms:
 * its way out is drawn frame by frame, and a page that draws no frame, as one
 * the system has covered, would never say it has left.
 */
const LEAVE_WITHIN = 600;

/**
 * Whether the server is out of reach for a reason only the main window says
 * what to do about: until then, quick access would hold messages that cannot go.
 */
const needsMain = ({ _tag }: ConnectionState) =>
  _tag === "unpaired" || _tag === "incompatible" || _tag === "storage-failed";

const isBot =
  (botId: BotId | null) =>
  (item: RosterItem): item is BotItem =>
    item._tag === "bot" && item.bot.id === botId;

function Connected({ app, origin, solid }: { app: Desktop; origin: URL; solid: boolean }) {
  const j3 = useJ3Client();
  const i18n = useI18n();
  const connection = useConnection();
  const pairing = useReadable(j3.pairing);
  const recordsScreens = useReadable(j3.screenRecordings);
  const screenRuns = useReadable(j3.screenRuns);
  const listed = useReadable(j3.roster);
  const freeAnswers = useReadable(j3.freeAnswers);
  const roster = listed._tag === "ready" ? listed.value : null;
  const sections = useReadable(j3.sections);
  const pins = useReadable(j3.pins);
  const { lastBot, remember } = useLastBot(pairing);
  // The app shows the window and asks the page to go out; the page says when
  // it has, naming the showing it went out of (`asked`, the latest one's number).
  const [shown, setShown] = useState(false);
  const [asked, setAsked] = useState(0);
  // What a showing holds still from when it opened until it has left: the bot it talks to,
  // until the person chooses another, and the order of the strip.
  const [showing, setShowing] = useState<{
    readonly botId: BotId | null;
    readonly order: ReadonlyArray<BotId>;
  }>({ botId: null, order: [] });
  // What the person asks about a page of the browser, for the showing it came with and no other.
  const [ask, setAsk] = useState<{ readonly opening: number; readonly page: BrowserAsk } | null>(
    null,
  );
  const listedNow = listedBots(roster ?? [], sections, pins);
  // Hidden since, the last one is no longer among those it opens on.
  const opensOn =
    listedNow.find(isBot(lastBot)) ??
    listedNow.find(({ bot }) => bot.primary) ??
    listedNow[0] ??
    null;
  // The bot it talks to is gone: the one in its place is held as that one was.
  const gone = showing.botId !== null && roster !== null && !roster.some(isBot(showing.botId));
  if (gone && opensOn !== null) setShowing({ ...showing, botId: opensOn.bot.id });
  const chosen = roster?.find(isBot(showing.botId)) ?? opensOn;
  const inOrder = inHeldOrder(showing.order, listedNow);
  // A hidden bot is in no list, and in sight while it is the one talked to.
  const bots =
    chosen === null || inOrder.some(isBot(chosen.bot.id)) ? inOrder : [...inOrder, chosen];
  const botId = chosen?.bot.id ?? null;
  const conversation = useConversation(botId === null ? null : { _tag: "conversation", botId });
  const engine = useEngineStatus();
  const settings = useSettings();
  const connectors = useConnectors();
  const secrets = useReadable(j3.secrets.view);
  const desktopBrowser = useDesktopBrowserHere(app.browser);
  const themes = useThemesView(j3);
  const themeIntents = useMemo(() => themesIntents(j3), [j3]);
  const folds = useWorkFolds();
  const { say, toast } = useNotice();
  const attachments = useAttachments(j3, say);
  // A connector's sign-in comes back to the desktop app, never to the server itself.
  const cards = useCardIntents(j3, say, origin, false);
  const submitting = useCardSubmitting();
  const composer = useComposerSource(j3, say);
  const windowContext = useWindowContext(app);
  // A restart into an update waits for what this page still saves, as for the main window's.
  useReportSaving(useSavesUnderWay(j3));

  // With no bot to draw, as once the last one is deleted or this device's
  // pairing ends, nothing of it may stay up: the window would be an unseen
  // thing over the operator's other apps.
  const drawable = chosen !== null && pairing !== null;
  if (shown && !drawable) setShown(false);
  useEffect(() => {
    if (!drawable) app.quickAccess.hide(asked);
  }, [app, drawable, asked]);
  useQuickPage(solid, shown);
  // What was open over the card, as an image, goes with it: asked for again, it is the conversation.
  const putAway = useEffectEvent(attachments.close);
  useEffect(() => {
    if (!shown) putAway();
  }, [shown]);
  const onCue = useEffectEvent((cue: QuickAccessCue) => {
    if (cue._tag === "seen") return;
    setShown(cue._tag === "open");
    if (cue._tag !== "open") return;
    setAsked(cue.opening);
    const order = showing.botId === null ? listedNow.map(({ bot }) => bot.id) : showing.order;
    // Asked about a page, it is on the bot the page's menu named, in place when it shows already.
    if (cue.ask !== undefined) {
      setAsk({ opening: cue.opening, page: cue.ask });
      const named = roster?.find(isBot(cue.ask.bot)) ?? opensOn;
      setShowing({ botId: named?.bot.id ?? null, order });
      if (named !== null) remember(named.bot.id);
      return;
    }
    // Brought back to hand while it shows, or before it has left, it stays as it is.
    if (showing.botId !== null) return;
    setShowing({ botId: opensOn?.bot.id ?? null, order });
  });
  useEffect(() => app.quickAccess.onCue((cue) => onCue(cue)), [app]);

  // The page goes in that bot's composer. Few showings ask about one, so its code comes with the ask.
  const asking = shown && ask?.opening === asked ? ask.page : null;
  const addPage = useEffectEvent((page: BrowserAsk, add: typeof takeAsk) => {
    if (botId !== null && add(j3, botId, page) === "full") say(i18n.t("page.full"));
  });
  useEffect(() => {
    if (asking === null) return;
    let over = false;
    void import("../live/takeAsk").then(({ takeAsk }) => {
      if (!over) addPage(asking, takeAsk);
    });
    return () => {
      over = true;
    };
  }, [asking]);

  const left = (opening: number) => {
    setShowing({ botId: null, order: [] });
    app.quickAccess.hide(opening);
  };
  const leftAnyway = useEffectEvent(left);
  useEffect(() => {
    if (shown) return;
    const timer = window.setTimeout(() => leftAnyway(asked), LEAVE_WITHIN);
    return () => window.clearTimeout(timer);
  }, [shown, asked]);

  const available = drawable && !needsMain(connection);
  useEffect(() => {
    app.quickAccess.report(available);
  }, [app, available]);
  useEffect(() => () => app.quickAccess.report(false), [app]);

  // The conversation is on screen here only while the card shows it with
  // nothing over it (which the card tells), in a window the operator is
  // looking at: the server keeps its notifications quiet for it then, as for
  // the main window's.
  const inView = useInView();
  const viewKey = botId === null ? null : targetKey({ _tag: "conversation", botId });
  const [onScreen, setOnScreen] = useState<EntryTarget | null>(null);
  useEffect(() => {
    j3.setView(inView ? onScreen : null);
  }, [j3, inView, onScreen]);

  // The bot whose card shows: its routines are read while it does.
  const [cardBotId, setCardBot] = useState<BotId | null>(null);
  const cardRoutines = loadedList(useRoutines(cardBotId));

  if (chosen === null || pairing === null) return null;

  /** The main window, at `target`: where everything quick access does not hold opens. */
  const openInMain = (target: Destination) => app.quickAccess.openInMain(target, pairing);
  /** Talks to another bot, in place. */
  const choose = (next: BotId) => {
    setShowing({ ...showing, botId: next });
    remember(next);
  };
  const openScreen =
    desktopScreen === null || !screenRuns
      ? null
      : screenOpener(
          desktopScreen,
          bots.map(({ bot }) => bot),
          pairing,
        );
  // A bot's card here: a room with it and its details open in the main window.
  const card: BotCardIntents = {
    talk: choose,
    startRoom: (botId) => openInMain({ _tag: "new-room", members: [botId] }),
    openRoutines: (botId) => openInMain({ _tag: "details", botId, at: "routines" }),
    openDetails: (botId) => openInMain({ _tag: "details", botId }),
    send: (input) => j3.send(input),
    routines: (botId) => (botId === cardBotId ? cardRoutines : null),
    showing: setCardBot,
  };
  const view: ConversationView =
    conversation.state === null
      ? loadingView
      : {
          phase: conversation.state.phase,
          answered: conversation.state.answered,
          stale: conversation.state.stale,
          items: conversation.state.items,
          hasOlder: conversation.state.hasOlder,
          loadingOlder: conversation.state.loadingOlder,
        };
  const lineText = connectionText(connection, true, i18n.t);
  const seenWindow = windowContext.viewFor(
    targetKey({ _tag: "conversation", botId: chosen.bot.id }),
  );
  const data: QuickAccessData = {
    ...composer.data,
    freeAnswers,
    roster,
    conversation: (asked) =>
      viewKey !== null && targetKey(asked) === viewKey ? view : loadingView,
    connectors: connectors._tag === "ready" ? connectors.value : null,
    submitting,
    workSteps: folds.steps,
    secrets,
    engine: engine._tag === "ready" ? engine.value : null,
    connected: connection._tag === "connected",
    connectionLine: needsMain(connection)
      ? { text: i18n.t("quickAccess.unreachable"), inMain: true }
      : lineText === null
        ? null
        : { text: lineText, inMain: false },
  };
  const stopped = (bot: Bot, result: Promise<IntentResult>) =>
    sayFailure(j3, say)(result, i18n.t("details.stopFailed", { name: bot.profile.name }));
  const intents: QuickAccessIntents = {
    ...cards,
    // The Apps page and an app's own screen need the whole window.
    botApps: {
      ...cards.botApps,
      show: (place) =>
        place._tag === "app"
          ? openInMain({ _tag: "app", appId: place.appId, versions: place.versions })
          : openInMain({ _tag: "apps" }),
    },
    ...composer.intents,
    // The window the operator was in goes with what they send from here.
    sendDraft: (asked, addressing) => {
      if (asked._tag === "conversation") remember(asked.botId);
      const going = windowContext.send(targetKey(asked));
      void composer
        .send(asked, addressing, going.context)
        .then((result) => going.done(result === "sent"));
    },
    openWorkFold: folds.open,
    closeWorkFold: folds.close,
    openAttachment: attachments.open,
    openWorkImage: attachments.openWorkImage,
    // A bot's browser, a routine's runs and a connector's sign-in need the
    // whole window, which opens on each.
    // The bot's tab here, or a sign-in's tab of the person's own, opens in the browser's
    // window, which comes forward with it: the main window has nothing to show for it.
    openBrowserHelp: (card) => {
      if (openHelpInBrowser(app.browser, card, desktopBrowser?.tabs ?? [])) return;
      openInMain({ _tag: "browser", botId: card.author.botId, tab: card.tab });
    },
    openRoutine: (routineId) => openInMain({ _tag: "routine", botId: chosen.bot.id, routineId }),
    openConversation: choose,
    openBotSettings: (botId) => openInMain({ _tag: "details", botId, at: "settings" }),
    signInConnector: (entry) => openInMain({ _tag: "connector", connectorId: entry.connectorId }),
    // The sheet before a recording opens in the main window, which hides as it starts.
    ...(recordsScreens
      ? { recordScreen: (asked: AppTarget) => app.recording.openInMain(asked, pairing) }
      : {}),
    // The app puts the card away for it, so the bot sees what was under it.
    ...(openScreen === null ? {} : { openScreen, takeToScreen: takeToScreen(j3, openScreen) }),
    setShown: setOnScreen,
    loadOlder: (asked) => {
      if (viewKey !== null && targetKey(asked) === viewKey) conversation.loadOlder();
    },
    revealEntry: (asked, entryId) =>
      viewKey !== null && targetKey(asked) === viewKey
        ? conversation.reveal(entryId)
        : Promise.resolve("unreachable"),
    markRead: (asked, through) => {
      if (viewKey !== null && targetKey(asked) === viewKey) conversation.markRead(through);
    },
    stopBot: (bot) => stopped(bot, j3.stopBot(bot.id)),
    forceStopBot: (bot) => stopped(bot, j3.forceStopBot(bot.id)),
    secrets: secretsIntents(j3, say, i18n, app.copySecret),
  };
  return (
    // Every time in the operator's time zone, and the theme, as the main window shows them.
    <ThemeRuntime themes={themes} intents={themeIntents}>
      <OperatorTimeZone timeZone={settings._tag === "ready" ? settings.value.timeZone : null}>
        {attachments.host(
          <QuickAccess
            bots={bots}
            chosen={chosen}
            onChoose={choose}
            onCommand={app.onCommand}
            data={data}
            intents={intents}
            card={card}
            solid={solid}
            shown={shown}
            asked={asked}
            onOpenConversation={() => openInMain({ _tag: "conversation", botId: chosen.bot.id })}
            onOpenPair={(botIds, at) => openInMain({ _tag: "pair", botIds, at })}
            onOpenRoom={(roomId) => openInMain({ _tag: "room", roomId })}
            onClose={() => setShown(false)}
            onLeft={() => left(asked)}
            overlay={toast}
            window={
              seenWindow === null ? null : { view: seenWindow, intents: windowContext.intents }
            }
          />,
        )}
        {folds.readers}
      </OperatorTimeZone>
    </ThemeRuntime>
  );
}
