// SPDX-License-Identifier: AGPL-3.0-or-later
import { createMiniAppClient, type MiniAppClient } from "@j3-bots/client-runtime";
import { useReadable } from "@j3-bots/client-runtime/react";
import {
  type BotAppId,
  type BotId,
  MINI_APP_FRAME_PATH,
  type MiniAppPanel as Panel,
  type MiniAppPlace,
  type RosterItem,
  type RoutineId,
} from "@j3-bots/contracts";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Socket from "effect/socket/Socket";
import { type ReactNode, use, useEffect, useMemo, useState } from "react";
import { RosterProvider, useI18n } from "../app/context";
import { AppFramePage } from "../components/appFramePage";
import { OwnWindowStage } from "../components/AppStage";
import type { BotAppHostAccess } from "../components/apps/access";
import { botAppBlock } from "../components/apps/deferred";
import { useNotice } from "../live/notices";
import { giveAppearance } from "../preferences/preferences";
import { launchOf, onTelegramEvent, openLink, postEvent } from "./bridge";
import { MiniAppNotice, MiniAppPanel } from "./MiniAppPanel";

// A Mini App's page (decision 0136): what Telegram opens in a bot's Telegram
// conversation, from its menu button or under an app's card. It acts for that
// bot alone, over a socket of its own, proving itself with what Telegram
// opened it with: a bot's panel, and the apps it made.

const BotAppBlock = botAppBlock.Component;

/** What Telegram opened the page with, read once: the page never changes its address. */
const launch = launchOf(window.location.hash);

const platform = Layer.mergeAll(
  FetchHttpClient.layer,
  Socket.layerWebSocketConstructorGlobal,
  SecureRandom.layerWebCrypto,
);

let started: Promise<MiniAppClient> | null = null;

/** The page's one client, made on first use, of the server that serves it. */
const clientOf = (botId: BotId, initData: string) =>
  (started ??= createMiniAppClient({
    origin: new URL(window.location.origin),
    open: { botId, initData },
    platform,
  }));

/** What the page shows: the bot's panel, or one of the apps it made. */
type Showing = { readonly _tag: "panel" } | { readonly _tag: "app"; readonly appId: BotAppId };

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
  const [showing, setShowing] = useState<Showing>(
    place._tag === "app" ? { _tag: "app", appId: place.appId } : { _tag: "panel" },
  );

  // Telegram's Back takes an app back to the panel.
  const inApp = showing._tag === "app";
  useEffect(() => {
    postEvent({ eventType: "web_app_setup_back_button", eventData: { is_visible: inApp } });
    if (!inApp) return;
    return onTelegramEvent((event) => {
      if (event._tag === "back") setShowing({ _tag: "panel" });
    });
  }, [inApp]);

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
    <Shown panel={panel.value}>
      {showing._tag === "panel" ? (
        <MiniAppPanel panel={panel.value} stale={stale} intents={intents} />
      ) : (
        <AppShown appId={showing.appId} panel={panel.value} access={access} />
      )}
      {toast}
    </Shown>
  );
}

/** What the page's parts read of the bot: it, and the apps it made. */
function Shown({ panel, children }: { readonly panel: Panel; readonly children: ReactNode }) {
  const roster = useMemo(
    (): ReadonlyArray<RosterItem> => [
      { _tag: "bot", bot: panel.bot, lastEntry: null, lastActivityAt: null, unread: false },
    ],
    [panel.bot],
  );
  return (
    <RosterProvider roster={roster} engine={null} apps={panel.apps}>
      {children}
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
