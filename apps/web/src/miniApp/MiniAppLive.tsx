// SPDX-License-Identifier: AGPL-3.0-or-later
import { createMiniAppClient, type MiniAppClient, Network } from "@j3-bots/client-runtime";
import { useReadable } from "@j3-bots/client-runtime/react/readable";
import {
  type BotAppId,
  type BotId,
  type BrowserHelpEntry,
  type EntryId,
  MINI_APP_FRAME_PATH,
  type MiniAppPanel as Panel,
  type MiniAppPlace,
  type RoutineId,
} from "@j3-bots/contracts";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Socket from "effect/socket/Socket";
import { type ReactNode, use, useEffect, useMemo, useState } from "react";
import { BotFaces, RosterProvider, useI18n } from "../app/context";
import { AppFramePage } from "../components/appFramePage";
import { OwnWindowStage } from "../components/AppStage";
import type { BotAppHostAccess } from "../components/apps/access";
import { botAppBlock } from "../components/apps/deferred";
import { browserNetwork } from "../live/network";
import { deferred } from "../lib/deferred";
import { useNotice } from "../live/notices";
import { giveAppearance } from "../preferences/preferences";
import { launchOf, onTelegramEvent, openLink, postEvent } from "./bridge";
import { MiniAppNotice, MiniAppPanel } from "./MiniAppPanel";
import type { MiniAppCardIntents } from "./WaitingCard";

// A Mini App's page (decision 0136): what Telegram opens in a bot's Telegram
// conversation, from its menu button or under a message. It acts for that
// bot alone, over a socket of its own, proving itself with what Telegram
// opened it with: a bot's panel, with the cards it waits on in its own
// conversation, the apps it made, and what its Telegram messages show.

const BotAppBlock = botAppBlock.Component;

// Not part of the page's first load: most openings show the panel.
const Shown = deferred(() => import("./pages").then((m) => m.MiniAppShown)).Component;
const BrowserShown = deferred(() => import("./pages").then((m) => m.MiniAppBrowser)).Component;

/** What Telegram opened the page with, read once: the page never changes its address. */
const launch = launchOf(window.location.hash);

const platform = Layer.mergeAll(
  FetchHttpClient.layer,
  Socket.layerWebSocketConstructorGlobal,
  SecureRandom.layerWebCrypto,
  Layer.succeed(Network, browserNetwork),
);

let started: Promise<MiniAppClient> | null = null;

/** The page's one client, made on first use, of the server that serves it. */
const clientOf = (botId: BotId, initData: string) =>
  (started ??= createMiniAppClient({
    origin: new URL(window.location.origin),
    open: { botId, initData },
    platform,
  }));

/**
 * What the page shows: the bot's panel, one of the apps it made, the tab of a
 * step it waits on, or what a message of its Telegram conversation opens.
 */
type Showing =
  | { readonly _tag: "panel" }
  | { readonly _tag: "app"; readonly appId: BotAppId }
  | { readonly _tag: "browser"; readonly entry: BrowserHelpEntry }
  | { readonly _tag: "entry"; readonly entryId: EntryId };

const showingOf = (place: MiniAppPlace): Showing => {
  switch (place._tag) {
    case "panel":
      return { _tag: "panel" };
    case "app":
      return { _tag: "app", appId: place.appId };
    case "entry":
      return { _tag: "entry", entryId: place.entryId };
  }
};

export function MiniAppLive({ place }: { readonly place: MiniAppPlace }) {
  const { t } = useI18n();
  useEffect(() => {
    giveAppearance(launch.appearance);
    const stop = onTelegramEvent((event) => {
      if (event._tag === "appearance") giveAppearance(event.appearance);
    });
    // The page is drawn: Telegram takes its placeholder away, and gives it the whole height.
    postEvent({ eventType: "web_app_ready" });
    postEvent({ eventType: "web_app_expand" });
    return stop;
  }, []);
  if (launch.initData === null) return <MiniAppNotice text={t("miniApp.fromTelegram")} />;
  return <Connected client={use(clientOf(place.botId, launch.initData))} place={place} />;
}

function Connected({
  client,
  place,
}: {
  readonly client: MiniAppClient;
  readonly place: MiniAppPlace;
}) {
  const { t } = useI18n();
  const state = useReadable(client.state);
  const panel = useReadable(client.panel);
  const { say, toast } = useNotice();
  const [showing, setShowing] = useState<Showing>(() => showingOf(place));
  // The cards an answer is on its way to.
  const [answering, setAnswering] = useState<ReadonlySet<EntryId>>(new Set());

  // Telegram's Back takes anything but the panel back to it.
  const away = showing._tag !== "panel";
  useEffect(() => {
    postEvent({ eventType: "web_app_setup_back_button", eventData: { is_visible: away } });
    if (!away) return;
    return onTelegramEvent((event) => {
      if (event._tag === "back") setShowing({ _tag: "panel" });
    });
  }, [away]);

  // Online again: the page tries again at once.
  useEffect(() => {
    const online = () => client.reconnectNow();
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [client]);

  const intents = useMemo(() => {
    const told = (taken: Promise<boolean>) =>
      void taken.then((done) => {
        if (!done) say(t("miniApp.failed"));
      });
    return {
      stop: () => told(client.stop()),
      setRoutine: (routineId: RoutineId, enabled: boolean) =>
        told(client.setRoutine(routineId, enabled)),
      setBrowser: (on: boolean) => told(client.setBrowser(on)),
      openApp: (appId: BotAppId) => setShowing({ _tag: "app", appId }),
    };
  }, [client, say, t]);

  const cards = useMemo<Omit<MiniAppCardIntents, "submitting">>(() => {
    /** Marks the card as answered until the server took it or refused. */
    const answer = (entryId: EntryId, taken: () => Promise<boolean>) => {
      setAnswering((now) => new Set(now).add(entryId));
      void taken().then((done) => {
        setAnswering((now) => {
          const next = new Set(now);
          next.delete(entryId);
          return next;
        });
        if (!done) say(t("miniApp.failed"));
      });
    };
    return {
      provideSecret: (entryId, values) =>
        answer(entryId, () => client.provideSecret(entryId, values)),
      declineSecret: (entryId) =>
        answer(entryId, () => client.provideSecret(entryId, { _tag: "decline" })),
      secrets: {
        // The page does not follow the secrets' state: a save that cannot happen says why.
        view: null,
        add: (secret, request) => client.saveSecret(request, secret.draft),
        addFromAsk: (asked) =>
          client.saveSecretValues(
            asked.request,
            asked.values.map(({ field, value }) => ({ field, value })),
          ),
        sharing: false,
      },
      declineSecretAsk: (entryId) => answer(entryId, () => client.declineSecretAsk(entryId)),
      openBrowserHelp: (entry) => setShowing({ _tag: "browser", entry }),
      answerBrowserHelp: (entryId, outcome) =>
        answer(entryId, () => client.answerBrowserHelp(entryId, outcome)),
    };
  }, [client, say, t]);
  const submitting = (entryId: EntryId) => answering.has(entryId);

  const access = useMemo<BotAppHostAccess>(
    () => ({
      platform: "web",
      open: (appId) => client.openApp(appId),
      data: (appId) => client.appData(appId),
      // The server does not tell a Mini App what the bots call the person.
      operatorName: () => null,
      openLink,
      openWindow: null,
      update: null,
      sendMessage: null,
    }),
    [client],
  );

  if (state._tag === "ended") return <MiniAppNotice text={t("miniApp.ended")} />;
  if (panel._tag === "loading") return <MiniAppNotice text={t("miniApp.connecting")} />;
  const stale = panel.stale || state._tag !== "connected";
  return (
    <Faces panel={panel.value}>
      {showing._tag === "panel" ? (
        <MiniAppPanel
          panel={panel.value}
          stale={stale}
          intents={intents}
          cards={{ ...cards, submitting }}
        />
      ) : showing._tag === "app" ? (
        <AppShown appId={showing.appId} panel={panel.value} access={access} />
      ) : showing._tag === "browser" ? (
        <BrowserShown
          client={client}
          entry={showing.entry}
          onAnswer={(outcome) => {
            cards.answerBrowserHelp(showing.entry.id, outcome);
            setShowing({ _tag: "panel" });
          }}
          submitting={submitting(showing.entry.id)}
        />
      ) : (
        <Shown client={client} entryId={showing.entryId} />
      )}
      {toast}
    </Faces>
  );
}

/** What the page's parts read: the bot's face and name, and the apps it made; no roster. */
function Faces({ panel, children }: { readonly panel: Panel; readonly children: ReactNode }) {
  const faces = useMemo(() => [panel.bot], [panel.bot]);
  return (
    <RosterProvider roster={[]} engine={null} apps={panel.apps}>
      <BotFaces faces={faces}>{children}</BotFaces>
    </RosterProvider>
  );
}

/** One of the bot's apps, filling the page: one gone from the panel says so. */
function AppShown({
  appId,
  panel,
  access,
}: {
  readonly appId: BotAppId;
  readonly panel: Panel;
  readonly access: BotAppHostAccess;
}) {
  const { t } = useI18n();
  const app = panel.apps.find((each) => each.id === appId) ?? null;
  if (app === null) return <MiniAppNotice text={t("botApp.deleted")} />;
  return (
    <AppFramePage value={MINI_APP_FRAME_PATH}>
      <OwnWindowStage>
        <main className="flex h-dvh w-dvw flex-col bg-surface">
          <BotAppBlock
            app={{ appId, name: app.name, icon: app.icon }}
            madeBy={app.madeBy}
            access={access}
            place="window"
          />
        </main>
      </OwnWindowStage>
    </AppFramePage>
  );
}
