// SPDX-License-Identifier: AGPL-3.0-or-later
import { Cell } from "@j3-bots/client-runtime";
import {
  type BotAppStatus,
  type ConnectorAppDisplayMode,
  MAX_CONNECTOR_APP_PIP_HEIGHT,
} from "@j3-bots/client-runtime/presentation";
import { useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import type { BotAppRef, BotAppSummary, BotId } from "@j3-bots/contracts";
import { springs } from "@j3-bots/design-tokens";
import { Maximize2, Pin, PinOff, X } from "lucide-react-native";
import { use, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { AppTile, useMakerName } from "../apps/parts.tsx";
import { useBotAppIntents } from "../apps/intents.ts";
import { BotAvatar } from "../components/avatar/BotAvatar.tsx";
import { useI18n } from "../i18n.ts";
import { settleIn } from "../motion.ts";
import { useApps, useBots } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { OVERLAY_ELEVATION } from "../theme.ts";
import { Button } from "../ui.tsx";
import { AnimatedView } from "./animated.ts";
import { AskLine, HeaderButton, PIN_WIDTH, ReplySheet } from "./appParts.tsx";
import { usePlaceBase, useAppStage } from "./AppStage.tsx";
import { NativeAppFrame } from "./appFrames.ts";
import {
  type BotAppAsk,
  type BotAppShown,
  botAppLives,
  type LiveBotApp,
  type LiveBotAppState,
  openingState,
} from "./botAppLives.ts";
import { EntryWidths } from "./widths.ts";

// A bot's app on Android (decision 0131), drawn in the frame a connector's
// app is drawn in, with J3 Bots' own header over it: its icon in its
// maker's color, its name, who made it, and pin and full screen. A new
// version is told in a line over it, with Reload; an archived app only
// reads, with Unarchive. docs/architecture/clients.md, "Bot apps".

/** The app as the header names it: from the library once it has loaded, from the entry before that. */
function useShown(
  app: Pick<BotAppRef, "appId" | "name" | "icon">,
  madeBy: BotId,
): {
  readonly shown: BotAppShown;
  /** The app in the library; null until it loads, and once it is deleted. */
  readonly summary: BotAppSummary | null;
  /** The library, loaded, no longer has it. */
  readonly deleted: boolean;
} {
  const library = useApps();
  const summary = library?.get(app.appId) ?? null;
  const name = summary?.name ?? app.name;
  const icon = summary?.icon ?? app.icon;
  const maker = summary?.madeBy ?? madeBy;
  const shown = useMemo<BotAppShown>(
    () => ({ id: app.appId, name, icon, madeBy: maker }),
    [app.appId, name, icon, maker],
  );
  return { shown, summary, deleted: library !== null && summary === null };
}

/** The app of `shown` running while the caller is mounted and `wanted`, and a while after; null until it is. */
function useHeldBotApp(shown: BotAppShown, wanted: boolean): LiveBotApp | null {
  const { holdBot, botLives } = useAppStage();
  const running = useReadable(botLives);
  // Held by its id: a renamed app is the same app.
  const [first, setFirst] = useState(shown);
  if (first.id !== shown.id) setFirst(shown);
  useEffect(() => (wanted ? holdBot(first) : undefined), [holdBot, first, wanted]);
  return running.get(shown.id) ?? null;
}

/** What `live` shows now: before it runs, an app that opens at the height it last had. */
function useLiveState(live: LiveBotApp | null, shown: BotAppShown): LiveBotAppState {
  const opening = useMemo(() => new Cell(openingState(shown.id)), [shown.id]);
  return useReadable(live?.state ?? opening);
}

/**
 * A bot's app in its reply: its header, a line over it when a newer version
 * is out or it is archived, and its frame, which follows the app's height
 * within bounds. Shown full screen or pinned, its place in the reply keeps
 * its height and says where it is. A card whose app was deleted says so.
 */
export function BotAppBlock({
  app,
  madeBy,
}: {
  readonly app: Pick<BotAppRef, "appId" | "name" | "icon">;
  readonly madeBy: BotId;
}) {
  const { t } = useI18n();
  const { staged, show } = useAppStage();
  const widths = use(EntryWidths);
  const intents = useBotAppIntents();
  const { shown, summary, deleted } = useShown(app, madeBy);
  const live = useHeldBotApp(shown, !deleted);
  const state = useLiveState(live, shown);
  const mode: ConnectorAppDisplayMode =
    staged?._tag === "bot" && staged.app.id === shown.id ? staged.mode : "inline";
  const canExpand = state.modes.includes("fullscreen") && mode !== "fullscreen";
  const gone = deleted || state.ended === "gone";

  return (
    <View
      style={{ width: widths.card }}
      className="my-1 self-start overflow-hidden rounded-bubble border border-border bg-surface"
    >
      <AppHeader
        app={shown}
        summary={summary}
        status={state.frame === null ? null : state.status}
        onPin={(pinned) => void intents.update(shown.id, { pinned })}
        {...(canExpand ? { onExpand: () => void show(shown.id, "fullscreen") } : {})}
      />
      {!gone && live !== null && (
        <AppBar
          summary={summary}
          state={state}
          onReload={live.reload}
          onUnarchive={() => void intents.update(shown.id, { archived: false })}
        />
      )}
      {gone ? (
        <Text
          accessibilityLiveRegion="polite"
          className="px-4 py-6 text-center text-sm text-muted-foreground"
        >
          {t("botApp.deleted")}
        </Text>
      ) : state.ended === "failed" ? (
        <Text className="px-4 py-6 text-center text-sm text-muted-foreground">
          {t("botApp.failed")}
        </Text>
      ) : mode !== "inline" ? (
        <View style={{ height: state.height }} className="items-center justify-center gap-2 px-4">
          <Text className="text-center text-sm text-muted-foreground">
            {mode === "fullscreen" ? t("connectorApp.shownFull") : t("connectorApp.shownPinned")}
          </Text>
          <Button
            label={t("connectorApp.backToReply")}
            onPress={() => void show(shown.id, "inline")}
          />
        </View>
      ) : live === null || state.frame === null ? (
        <View style={{ height: state.height }} />
      ) : (
        <BotAppFrame
          live={live}
          state={state}
          mode="inline"
          height={state.height}
          madeBy={shown.madeBy}
        />
      )}
    </View>
  );
}

/** A bot's app full screen over the conversation, with the bot's new reply over its lower part. */
export function FullScreenBotApp({ app }: { readonly app: BotAppShown }) {
  const { t } = useI18n();
  const { show, replies } = useAppStage();
  const maker = useMakerName(app.madeBy);
  const live = useHeldBotApp(app, true);
  const state = useLiveState(live, app);
  return (
    <AnimatedView
      entering={settleIn(springs.soft)}
      className="flex-1"
      accessibilityLabel={t("botApp.title", { name: app.name, bot: maker })}
    >
      <StagedHeader app={app} onClose={() => void show(app.id, "inline")} />
      {live !== null && state.frame !== null ? (
        <BotAppFrame
          live={live}
          state={state}
          mode="fullscreen"
          height={null}
          madeBy={app.madeBy}
        />
      ) : (
        <View className="flex-1" />
      )}
      <ReplySheet replies={replies} />
    </AnimatedView>
  );
}

/** A bot's app pinned at the conversation's top while it scrolls under it. */
export function PinnedBotApp({ app }: { readonly app: BotAppShown }) {
  const { show } = useAppStage();
  const live = useHeldBotApp(app, true);
  const state = useLiveState(live, app);
  const height = Math.min(state.pinnedHeight ?? state.height, MAX_CONNECTOR_APP_PIP_HEIGHT);
  return (
    <AnimatedView
      entering={settleIn(springs.soft)}
      style={{ width: "100%", maxWidth: PIN_WIDTH, elevation: OVERLAY_ELEVATION }}
      className="overflow-hidden rounded-bubble border border-border bg-surface"
    >
      <StagedHeader
        app={app}
        {...(state.modes.includes("fullscreen")
          ? { onExpand: () => void show(app.id, "fullscreen") }
          : {})}
        onClose={() => void show(app.id, "inline")}
      />
      {live !== null && state.frame !== null ? (
        <BotAppFrame live={live} state={state} mode="pip" height={height} madeBy={app.madeBy} />
      ) : (
        <View style={{ height }} />
      )}
    </AnimatedView>
  );
}

/** Only full screen, the one mode an app's own screen has. */
const OWN_SCREEN: ReadonlyArray<ConnectorAppDisplayMode> = ["fullscreen"];

/**
 * An app on its own screen, filling it, under who made it and, as its card
 * in a reply says, whether it is offline or read-only, a newer version, or
 * that it is archived. It runs while the screen is open.
 */
export function OwnBotApp({ app }: { readonly app: BotAppSummary }) {
  const { t } = useI18n();
  const client = useJ3Client();
  const i18n = useI18n();
  const bots = useBots();
  const intents = useBotAppIntents();
  const base = usePlaceBase(OWN_SCREEN);
  const [lives] = useState(() => {
    const made = botAppLives({ client, base, i18n, bots, show: () => "fullscreen" }, () => {});
    made.stage({ appId: app.id, mode: "fullscreen" });
    return made;
  });
  useLayoutEffect(() => {
    lives.surround({ client, base, i18n, bots, show: () => "fullscreen" });
  }, [lives, client, base, i18n, bots]);
  const { id, name, icon, madeBy } = app;
  const shown = useMemo<BotAppShown>(() => ({ id, name, icon, madeBy }), [id, name, icon, madeBy]);
  const [first, setFirst] = useState(shown);
  if (first.id !== shown.id) setFirst(shown);
  useEffect(() => lives.hold(first), [lives, first]);
  useEffect(() => lives.endAll, [lives]);
  const live = useReadable(lives.lives).get(app.id) ?? null;
  const state = useLiveState(live, shown);
  const maker = useMakerName(madeBy);
  const status = state.frame === null ? null : state.status;
  const by = t("botApp.by", { bot: maker });
  return (
    <View className="flex-1">
      <View className="flex-row items-center gap-2 border-b border-border px-4 py-2">
        <AppTile app={app} size={20} />
        <Text numberOfLines={1} className="min-w-0 flex-1 text-xs text-muted-foreground">
          {status === "offline"
            ? `${by} · ${t("botApp.offline")}`
            : status === "read-only"
              ? `${by} · ${t("botApp.readOnly")}`
              : by}
        </Text>
      </View>
      {live !== null && (
        <AppBar
          summary={app}
          state={state}
          onReload={live.reload}
          onUnarchive={() => void intents.update(app.id, { archived: false })}
        />
      )}
      {state.ended !== null ? (
        <Text className="px-4 py-10 text-center text-sm text-muted-foreground">
          {state.ended === "gone" ? t("apps.notFound") : t("botApp.failed")}
        </Text>
      ) : live !== null && state.frame !== null ? (
        <BotAppFrame live={live} state={state} mode="fullscreen" height={null} madeBy={madeBy} />
      ) : (
        <View className="flex-1" />
      )}
    </View>
  );
}

/** Whose app it is and what the person can do with it, outside the frame, where the app cannot reach. */
function AppHeader({
  app,
  summary,
  status,
  onPin,
  onExpand,
}: {
  readonly app: BotAppShown;
  readonly summary: BotAppSummary | null;
  /** Where its data stands, once it is drawn. */
  readonly status: BotAppStatus | null;
  readonly onPin: (pinned: boolean) => void;
  readonly onExpand?: () => void;
}) {
  const { t } = useI18n();
  const maker = useMakerName(app.madeBy);
  const pinnable = summary !== null && !summary.archived;
  const state =
    status === "offline"
      ? t("botApp.offline")
      : status === "read-only"
        ? t("botApp.readOnly")
        : null;
  return (
    <View className="min-h-11 flex-row items-center gap-2.5 border-b border-border pl-2.5">
      <AppTile app={app} size={28} ground="surface" />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-sm font-medium text-foreground">
          {app.name}
        </Text>
        <Text numberOfLines={1} className="text-2xs text-muted-foreground">
          {state === null
            ? t("botApp.by", { bot: maker })
            : `${t("botApp.by", { bot: maker })} · ${state}`}
        </Text>
      </View>
      {pinnable && (
        <HeaderButton
          icon={summary.pinned ? PinOff : Pin}
          label={
            summary.pinned
              ? t("botApp.unpin", { name: app.name })
              : t("botApp.pin", { name: app.name })
          }
          onPress={() => onPin(!summary.pinned)}
        />
      )}
      {onExpand !== undefined && (
        <HeaderButton
          icon={Maximize2}
          label={t("botApp.expand", { name: app.name })}
          onPress={onExpand}
        />
      )}
    </View>
  );
}

/** The header over an app full screen or pinned: its name and maker, and the way back to the reply. */
function StagedHeader({
  app,
  onExpand,
  onClose,
}: {
  readonly app: BotAppShown;
  readonly onExpand?: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  const maker = useMakerName(app.madeBy);
  return (
    <View className="min-h-11 flex-row items-center gap-2.5 border-b border-border bg-surface pl-2.5">
      <AppTile app={app} size={28} ground="surface" />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-sm font-medium text-foreground">
          {app.name}
        </Text>
        <Text numberOfLines={1} className="text-2xs text-muted-foreground">
          {t("botApp.by", { bot: maker })}
        </Text>
      </View>
      {onExpand !== undefined && (
        <HeaderButton
          icon={Maximize2}
          label={t("botApp.expand", { name: app.name })}
          onPress={onExpand}
        />
      )}
      <HeaderButton icon={X} label={t("botApp.close", { name: app.name })} onPress={onClose} />
    </View>
  );
}

/**
 * The line over an app when there is something to know: a newer version is
 * out, with who published it, its note and Reload, and, once the new one
 * changed the data's shape, that this one only reads until then; or the app
 * is archived, with Unarchive.
 */
function AppBar({
  summary,
  state,
  onReload,
  onUnarchive,
}: {
  readonly summary: BotAppSummary | null;
  readonly state: LiveBotAppState;
  readonly onReload: () => void;
  readonly onUnarchive: () => void;
}) {
  const { t } = useI18n();
  if (summary === null) return null;
  const newer = state.version !== null && summary.version > state.version;
  if (newer) {
    return (
      <NewVersionBar
        summary={summary}
        stale={state.stale || state.status === "read-only"}
        onReload={onReload}
      />
    );
  }
  if (!summary.archived) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      className="flex-row items-center gap-2.5 border-b border-border bg-muted px-3 py-1"
    >
      <Text className="min-w-0 flex-1 text-xs text-muted-foreground">{t("botApp.archived")}</Text>
      <Button label={t("apps.unarchive")} variant="plain" onPress={onUnarchive} />
    </View>
  );
}

function NewVersionBar({
  summary,
  stale,
  onReload,
}: {
  readonly summary: BotAppSummary;
  readonly stale: boolean;
  readonly onReload: () => void;
}) {
  const { t } = useI18n();
  const maker = useMakerName(summary.madeBy);
  const bot = useBots().get(summary.madeBy);
  return (
    <View
      accessibilityLiveRegion="polite"
      className="flex-row items-center gap-2.5 border-b border-border bg-muted px-3 py-2"
    >
      {bot !== undefined && (
        <BotAvatar avatar={bot.profile.avatar} seed={bot.id} state="idle" size={20} still />
      )}
      <Text className="min-w-0 flex-1 text-xs text-foreground">
        <Text className="text-xs font-medium">
          {t("botApp.newVersion", { bot: maker, version: summary.version })}
        </Text>
        {summary.note !== null && ` ${summary.note}`}
        {stale && (
          <Text className="text-xs text-muted-foreground">{` ${t("botApp.reloadToEdit")}`}</Text>
        )}
      </Text>
      <Button label={t("botApp.reload")} variant="primary" onPress={onReload} />
    </View>
  );
}

/**
 * The app's frame and what it asked of the person. Wherever it is drawn,
 * the frame is the app's one (`NativeAppFrame` with its key), which moves
 * here without loading again; the app is told the size it has here.
 */
function BotAppFrame({
  live,
  state,
  mode,
  height,
  madeBy,
}: {
  readonly live: LiveBotApp;
  readonly state: LiveBotAppState;
  readonly mode: ConnectorAppDisplayMode;
  /** Null: it fills what it is in. */
  readonly height: number | null;
  readonly madeBy: BotId;
}) {
  const { t } = useI18n();
  const maker = useMakerName(madeBy);
  if (NativeAppFrame === null || state.frame === null) return null;
  return (
    <>
      <View
        style={height === null ? { flex: 1 } : { height }}
        onLayout={({ nativeEvent: { layout } }) =>
          live.placed(mode, { width: layout.width, height: layout.height })
        }
        accessibilityLabel={t("botApp.title", { name: live.app.name, bot: maker })}
      >
        <NativeAppFrame appKey={state.frame.key} document={state.frame.page} style={{ flex: 1 }} />
      </View>
      {state.asks.map((ask) => (
        <BotAppAskLine key={ask.id} ask={ask} maker={maker} />
      ))}
    </>
  );
}

function BotAppAskLine({ ask, maker }: { readonly ask: BotAppAsk; readonly maker: string }) {
  const { t } = useI18n();
  switch (ask._tag) {
    case "message":
      return (
        <AskLine
          text={t("botApp.askMessage", { bot: maker, text: ask.text })}
          yes={t("connectorApp.send")}
          no={t("connectorApp.dismiss")}
          onAnswer={ask.done}
        />
      );
    case "link":
      return (
        <AskLine
          text={t("connectorApp.askLink", { url: ask.url.href })}
          yes={t("connectorApp.open")}
          no={t("connectorApp.dismiss")}
          onAnswer={ask.done}
        />
      );
  }
}
