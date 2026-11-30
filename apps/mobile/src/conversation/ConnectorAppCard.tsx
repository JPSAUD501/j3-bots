// SPDX-License-Identifier: AGPL-3.0-or-later
import { Cell, type Readable } from "@j3-bots/client-runtime";
import {
  type ConnectorAppDisplayMode,
  connectorAppStartHeight,
  MAX_CONNECTOR_APP_PIP_HEIGHT,
} from "@j3-bots/client-runtime/presentation";
import { useReadable } from "@j3-bots/client-runtime/react";
import type { ConnectorAppRef } from "@j3-bots/contracts";
import { springs } from "@j3-bots/design-tokens";
import { Maximize2, X } from "lucide-react-native";
import { use, useEffect, useMemo } from "react";
import { View } from "react-native";
import { ConnectorTile } from "../connectors/parts.tsx";
import { useI18n } from "../i18n.ts";
import { settleIn } from "../motion.ts";
import { Text } from "../text.tsx";
import { OVERLAY_ELEVATION } from "../theme.ts";
import { Button } from "../ui.tsx";
import { AnimatedView } from "./animated.ts";
import { AskLine as AskButtons, HeaderButton, PIN_WIDTH, ReplySheet } from "./appParts.tsx";
import { type AppAsk, type LiveApp, type LiveAppState, useAppStage } from "./AppStage.tsx";
import { NativeAppFrame } from "./appFrames.ts";
import { EntryWidths } from "./widths.ts";

// A connector's app on Android: the interface a connector's server gave the
// tool a bot called, part of the bot's reply where the call happened
// (decision 0093), in the app's own isolated frame (`appFrames.ts`, and
// `modules/connector-app-view`), inside `connectorAppShell`'s sandboxed
// page. It can go full screen over the conversation or pin to its top, in
// the same frame, which moves there without loading again.
// docs/architecture/security.md, "Connector apps", says what it can and
// cannot reach; docs/architecture/clients.md says how a client draws one.

/** The app of `app`, running while the caller is mounted, and a while after; null until it is. */
function useHeldApp(app: ConnectorAppRef): LiveApp | null {
  const { hold, lives } = useAppStage();
  const running = useReadable(lives);
  useEffect(() => hold(app), [hold, app]);
  return running.get(app.viewId) ?? null;
}

/** What `live` shows now: before it runs, an app that opens at the height it last had. */
function useLiveState(live: LiveApp | null, app: ConnectorAppRef): LiveAppState {
  const opening = useMemo<Readable<LiveAppState>>(
    () =>
      new Cell<LiveAppState>({
        page: null,
        failed: false,
        height: connectorAppStartHeight(app.viewId),
        pinnedHeight: null,
        modes: [],
        asks: [],
      }),
    [app.viewId],
  );
  return useReadable(live?.state ?? opening);
}

/**
 * One app in the bot's reply: a light header with its connector and its tool,
 * and its frame, which follows the app's height within bounds. Shown full
 * screen or pinned, its place in the reply keeps its height and says where
 * it is.
 */
export function ConnectorAppBlock({ app }: { readonly app: ConnectorAppRef }) {
  const { t } = useI18n();
  const { staged, show } = useAppStage();
  const widths = use(EntryWidths);
  const live = useHeldApp(app);
  const state = useLiveState(live, app);
  const mode: ConnectorAppDisplayMode =
    staged?._tag === "connector" && staged.app.viewId === app.viewId ? staged.mode : "inline";
  const canExpand = state.modes.includes("fullscreen") && mode !== "fullscreen";

  return (
    <View
      style={{ width: widths.card }}
      className="my-1 self-start overflow-hidden rounded-bubble border border-border bg-surface"
    >
      <AppHeader
        app={app}
        {...(canExpand ? { onExpand: () => void show(app.viewId, "fullscreen") } : {})}
      />
      {state.failed ? (
        <Text className="px-4 py-6 text-center text-sm text-muted-foreground">
          {t("connectorApp.failed")}
        </Text>
      ) : mode !== "inline" ? (
        <View style={{ height: state.height }} className="items-center justify-center gap-2 px-4">
          <Text className="text-center text-sm text-muted-foreground">
            {mode === "fullscreen" ? t("connectorApp.shownFull") : t("connectorApp.shownPinned")}
          </Text>
          <Button
            label={t("connectorApp.backToReply")}
            onPress={() => void show(app.viewId, "inline")}
          />
        </View>
      ) : live === null || state.page === null ? (
        <View style={{ height: state.height }} />
      ) : (
        <AppFrame
          live={live}
          page={state.page}
          mode="inline"
          height={state.height}
          asks={state.asks}
        />
      )}
    </View>
  );
}

/** A connector's app full screen over the conversation, with the bot's new reply over its lower part. */
export function FullScreenConnectorApp({ app }: { readonly app: ConnectorAppRef }) {
  const { t } = useI18n();
  const { show, replies } = useAppStage();
  const live = useHeldApp(app);
  const state = useLiveState(live, app);
  return (
    <AnimatedView
      entering={settleIn(springs.soft)}
      className="flex-1"
      accessibilityLabel={t("connectorApp.title", { tool: app.tool, connector: app.connector })}
    >
      <AppHeader app={app} onClose={() => void show(app.viewId, "inline")} />
      {live !== null && state.page !== null ? (
        <AppFrame live={live} page={state.page} mode="fullscreen" height={null} asks={state.asks} />
      ) : (
        <View className="flex-1" />
      )}
      <ReplySheet replies={replies} />
    </AnimatedView>
  );
}

/** A connector's app pinned at the conversation's top while it scrolls under it. */
export function PinnedConnectorApp({ app }: { readonly app: ConnectorAppRef }) {
  const { show } = useAppStage();
  const live = useHeldApp(app);
  const state = useLiveState(live, app);
  return (
    <AnimatedView
      entering={settleIn(springs.soft)}
      style={{ width: "100%", maxWidth: PIN_WIDTH, elevation: OVERLAY_ELEVATION }}
      className="overflow-hidden rounded-bubble border border-border bg-surface"
    >
      <AppHeader
        app={app}
        {...(state.modes.includes("fullscreen")
          ? { onExpand: () => void show(app.viewId, "fullscreen") }
          : {})}
        onClose={() => void show(app.viewId, "inline")}
      />
      {live !== null && state.page !== null ? (
        <AppFrame
          live={live}
          page={state.page}
          mode="pip"
          height={Math.min(state.pinnedHeight ?? state.height, MAX_CONNECTOR_APP_PIP_HEIGHT)}
          asks={state.asks}
        />
      ) : (
        <View
          style={{
            height: Math.min(state.pinnedHeight ?? state.height, MAX_CONNECTOR_APP_PIP_HEIGHT),
          }}
        />
      )}
    </AnimatedView>
  );
}

/** Whose app it is: its connector's mark and name, the tool, and what the operator can do with it. */
function AppHeader({
  app,
  onExpand,
  onClose,
}: {
  readonly app: ConnectorAppRef;
  readonly onExpand?: () => void;
  readonly onClose?: () => void;
}) {
  const { t } = useI18n();
  return (
    <View className="min-h-11 flex-row items-center gap-2 border-b border-border pl-2.5">
      <ConnectorTile name={app.connector} glyph={app.glyph} size="sm" />
      <Text numberOfLines={1} className="flex-1 text-xs text-muted-foreground">
        <Text className="text-xs font-medium text-foreground">{app.connector}</Text>
        {` · ${app.tool}`}
      </Text>
      {onExpand !== undefined && (
        <HeaderButton
          icon={Maximize2}
          label={t("connectorApp.expand", { tool: app.tool })}
          onPress={onExpand}
        />
      )}
      {onClose !== undefined && (
        <HeaderButton
          icon={X}
          label={t("connectorApp.close", { tool: app.tool })}
          onPress={onClose}
        />
      )}
    </View>
  );
}

/**
 * The app's frame and what it asked of the operator. Wherever it is drawn,
 * the frame is the app's one (`NativeAppFrame` with its key), which moves
 * here without loading again; the app is told the size it has here.
 */
function AppFrame({
  live,
  page,
  mode,
  height,
  asks,
}: {
  readonly live: LiveApp;
  readonly page: string;
  readonly mode: ConnectorAppDisplayMode;
  /** Null: it fills what it is in. */
  readonly height: number | null;
  readonly asks: ReadonlyArray<AppAsk>;
}) {
  const { t } = useI18n();
  const { app } = live;
  if (NativeAppFrame === null) return null;
  return (
    <>
      <View
        style={height === null ? { flex: 1 } : { height }}
        onLayout={({ nativeEvent: { layout } }) =>
          live.placed(mode, { width: layout.width, height: layout.height })
        }
        accessibilityLabel={t("connectorApp.title", { tool: app.tool, connector: app.connector })}
      >
        <NativeAppFrame appKey={live.key} document={page} style={{ flex: 1 }} />
      </View>
      {asks.map((ask) => (
        <AskLine key={ask.id} ask={ask} connector={app.connector} />
      ))}
    </>
  );
}

/** What the app asked of the operator, and the buttons that answer it. The app cannot reach this line. */
function AskLine({ ask, connector }: { readonly ask: AppAsk; readonly connector: string }) {
  const { t } = useI18n();
  const line = (text: string, yes: string, no: string, answer: (yes: boolean) => void) => (
    <AskButtons text={text} yes={yes} no={no} onAnswer={answer} />
  );
  switch (ask._tag) {
    case "call":
      return line(
        t("connectorApp.askCall", { tool: ask.tool, connector }),
        t("connectorApp.allow"),
        t("connectorApp.deny"),
        (yes) => ask.done(yes ? "allowed" : "declined"),
      );
    case "message":
      return line(
        t("connectorApp.askMessage", { text: ask.text }),
        t("connectorApp.send"),
        t("connectorApp.dismiss"),
        (yes) => ask.done(yes),
      );
    case "link":
      return line(
        t("connectorApp.askLink", { url: ask.url.href }),
        t("connectorApp.open"),
        t("connectorApp.dismiss"),
        (yes) => ask.done(yes),
      );
    case "download":
      return line(
        t("connectorApp.askDownload", { names: ask.names.join(", ") }),
        t("connectorApp.save"),
        t("connectorApp.dismiss"),
        (yes) => ask.done(yes),
      );
  }
}
