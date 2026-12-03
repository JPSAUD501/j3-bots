// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BotId,
  type ConnectorAppAnswer,
  type ConnectorAppContext,
  type ConnectorAppContextOutcome,
  type ConnectorAppRef,
  type ConnectorAppView,
  type ConnectorAppViewId,
} from "@j3-bots/contracts";
import {
  type ConnectorAppAsk,
  type ConnectorAppDisplayMode,
  type ConnectorAppDownload,
  type ConnectorAppHost,
  connectorAppDocument,
  connectorAppHost,
  connectorAppStartHeight,
} from "@j3-bots/client-runtime/presentation";
import type * as Schema from "effect/Schema";
import { Maximize2Icon, XIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../app/context";
import { AppFrame, type FrameWiring, useLiveFrame, useNearView } from "./AppFrame";
import { type AppStageState, useAppStage } from "./AppStage";
import { ConnectorTile } from "./connectors/parts";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

// A connector's app: the interface a connector's server gave the tool a bot
// called, part of the bot's reply where the call happened (decision 0093),
// in a frame that shares nothing with the client. It can go full screen over
// the conversation or pin to its top, in the same frame, which is never
// loaded again for it. docs/architecture/security.md, "Connector apps", says
// how the frame is shut and what the app can still reach;
// docs/architecture/clients.md says how a client draws one.

/** What a timeline does for the apps its bots' replies show. */
export interface ConnectorAppAccess {
  /** The J3 Bots server the client speaks to, which no app may reach. */
  readonly server: URL;
  /** Where the client runs, as an app is told: a browser, or the desktop app. */
  readonly platform: "web" | "desktop";
  /** The app, ready to draw; null when it is gone or the server could not be reached. */
  readonly open: (viewId: ConnectorAppViewId) => Promise<ConnectorAppView | null>;
  readonly callTool: (
    viewId: ConnectorAppViewId,
    name: string,
    args: Schema.JsonObject,
    allowed: boolean,
  ) => Promise<ConnectorAppAnswer | null>;
  readonly readResource: (
    viewId: ConnectorAppViewId,
    uri: string,
  ) => Promise<ConnectorAppAnswer | null>;
  readonly setContext: (
    viewId: ConnectorAppViewId,
    context: ConnectorAppContext,
  ) => Promise<ConnectorAppContextOutcome | null>;
  /** Sends `text` to the bot as the operator's own message; true once it went. */
  readonly sendMessage: (botId: BotId, text: string) => Promise<boolean>;
  /** Opens `url` in the operator's browser, outside the client. */
  readonly openLink: (url: URL) => void;
  /** Saves the files an app offered, through the browser's download. */
  readonly save: (files: ReadonlyArray<Extract<ConnectorAppDownload, { _tag: "file" }>>) => void;
}

type Loaded =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly view: ConnectorAppView; readonly document: string }
  | { readonly _tag: "failed" };

/**
 * One app in the bot's reply: a light header with its connector and its tool,
 * and its frame, which follows the app's height within bounds. The frame
 * runs only near the conversation's view and keeps its last height while it
 * does not. Shown full screen or pinned, its place in the reply keeps its
 * height and says where it is.
 */
export function ConnectorAppBlock({
  app,
  access,
}: {
  readonly app: ConnectorAppRef;
  readonly access: ConnectorAppAccess;
}) {
  const { t } = useI18n();
  const stage = useAppStage();
  const { shown } = stage;
  const mode: ConnectorAppDisplayMode =
    stage.staged?.key === app.viewId ? stage.staged.mode : "inline";
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const wanted = useNearView(slot, stage.scroller, mode !== "inline");
  const [loaded, setLoaded] = useState<Loaded>({ _tag: "loading" });
  const [height, setHeight] = useState(() => connectorAppStartHeight(app.viewId));
  // The modes the app can be shown in here, once it said: the header offers full screen from them.
  const [modes, setModes] = useState<ReadonlyArray<ConnectorAppDisplayMode>>([]);
  // The height it reported pinned, laid out at the pinned width; its height in the reply stays.
  const [pinnedHeight, setPinnedHeight] = useState<number | null>(null);
  const { live, left } = useLiveFrame(wanted, loaded._tag === "ready");

  // Opened once, when first near the view: drawn again from what was opened.
  useEffect(() => {
    if (!wanted || loaded._tag !== "loading") return;
    let current = true;
    void access.open(app.viewId).then((view) => {
      if (!current) return;
      const document = view === null ? null : connectorAppDocument(view, access.server);
      if (view === null || document === null) {
        setLoaded({ _tag: "failed" });
        return;
      }
      setLoaded({ _tag: "ready", view, document });
      shown("inline");
    });
    return () => {
      current = false;
    };
  }, [access, app.viewId, wanted, loaded._tag, shown]);

  const { show } = stage;

  const canExpand = modes.includes("fullscreen") && mode !== "fullscreen";
  const placeholder =
    mode === "fullscreen" ? t("connectorApp.shownFull") : t("connectorApp.shownPinned");

  return (
    <figure className="my-1 flex w-(--layout-card-width) max-w-full flex-col overflow-hidden rounded-bubble border border-border bg-surface">
      <AppHeader
        app={app}
        {...(canExpand ? { onExpand: () => void show(app.viewId, "fullscreen") } : {})}
      />
      <div
        ref={setSlot}
        className="relative"
        // Drawn in the reply, the frame and its questions give the slot its height; otherwise it
        // keeps the app's last height, so the reply does not move.
        style={
          loaded._tag === "failed" || (live !== null && mode === "inline") ? undefined : { height }
        }
      >
        {mode !== "inline" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-muted/40 px-4 text-center text-sm text-muted-foreground">
            <p>{placeholder}</p>
            <Button variant="ghost" size="sm" onClick={() => void show(app.viewId, "inline")}>
              {t("connectorApp.backToReply")}
            </Button>
          </div>
        )}
        {loaded._tag === "failed" ? (
          <p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground">
            {t("connectorApp.failed")}
          </p>
        ) : loaded._tag === "loading" || live === null ? (
          mode === "inline" && <span aria-hidden className="skeleton absolute inset-3" />
        ) : (
          <ConnectorFrame
            key={live.generation}
            app={app}
            view={loaded.view}
            document={loaded.document}
            access={access}
            stage={stage}
            mode={mode}
            modes={modes}
            height={height}
            pinnedHeight={pinnedHeight}
            leaving={live.leaving}
            onHeight={(reported, shownIn) => {
              // Full screen, it fills the room it has: what it reports there says nothing of the reply.
              if (shownIn === "inline") setHeight(reported);
              else if (shownIn === "pip") setPinnedHeight(reported);
            }}
            onModes={setModes}
            onLeft={left}
          />
        )}
      </div>
    </figure>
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
    <figcaption className="flex min-h-10 items-center gap-2 border-b border-border px-2.5 text-xs text-muted-foreground">
      <ConnectorTile name={app.connector} glyph={app.glyph} size="sm" />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium text-foreground">{app.connector}</span>
        {" · "}
        {app.tool}
      </span>
      {onExpand !== undefined && (
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={t("connectorApp.expand", { tool: app.tool })}
          onClick={onExpand}
        >
          <Icon icon={Maximize2Icon} />
        </Button>
      )}
      {onClose !== undefined && (
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={t("connectorApp.close", { tool: app.tool })}
          onClick={onClose}
        >
          <Icon icon={XIcon} />
        </Button>
      )}
    </figcaption>
  );
}

/** A connector's app in its frame, with its host: the calls it makes go through the bot. */
function ConnectorFrame({
  app,
  view,
  document,
  access,
  stage,
  mode,
  modes,
  height,
  pinnedHeight,
  leaving,
  onHeight,
  onModes,
  onLeft,
}: {
  readonly app: ConnectorAppRef;
  readonly view: ConnectorAppView;
  readonly document: string;
  readonly access: ConnectorAppAccess;
  readonly stage: AppStageState;
  readonly mode: ConnectorAppDisplayMode;
  /** The modes both the conversation and the app have: the pinned header offers full screen from them. */
  readonly modes: ReadonlyArray<ConnectorAppDisplayMode>;
  readonly height: number;
  readonly pinnedHeight: number | null;
  readonly leaving: boolean;
  readonly onHeight: (height: number, mode: ConnectorAppDisplayMode) => void;
  readonly onModes: (modes: ReadonlyArray<ConnectorAppDisplayMode>) => void;
  readonly onLeft: () => void;
}) {
  const { t } = useI18n();
  // The language of the moment an app asks: a new one does not make the app another host.
  const words = useRef(t);
  useLayoutEffect(() => {
    words.current = t;
  }, [t]);
  const makeHost = useCallback(
    (wiring: FrameWiring): ConnectorAppHost => {
      const t: typeof words.current = (...args) => words.current(...args);
      return connectorAppHost({
        view,
        place: wiring.place,
        send: wiring.send,
        callTool: (name, args, allowed) => access.callTool(view.viewId, name, args, allowed),
        readResource: (uri) => access.readResource(view.viewId, uri),
        setContext: (context) => access.setContext(view.viewId, context),
        confirmCall: (tool) =>
          wiring
            .ask(
              t("connectorApp.askCall", { tool, connector: app.connector }),
              t("connectorApp.allow"),
              t("connectorApp.deny"),
            )
            .then((yes): ConnectorAppAsk => (yes ? "allowed" : "declined")),
        // Sent only when the operator presses Send, as their own message to the bot.
        proposeMessage: (text) =>
          wiring
            .ask(
              t("connectorApp.askMessage", { text }),
              t("connectorApp.send"),
              t("connectorApp.dismiss"),
            )
            .then((send) => (send ? access.sendMessage(view.botId, text) : false)),
        openLink: (url) =>
          wiring
            .ask(
              t("connectorApp.askLink", { url: url.href }),
              t("connectorApp.open"),
              t("connectorApp.dismiss"),
            )
            .then((open) => {
              if (open) access.openLink(url);
              return open;
            }),
        // Saved, or opened in the browser, only when the operator presses Save.
        download: (files) =>
          wiring
            .ask(
              t("connectorApp.askDownload", {
                // A file by the name it is saved under; an address as itself, which is where it goes.
                names: files
                  .map((file) => (file._tag === "file" ? file.name : file.url.href))
                  .join(", "),
              }),
              t("connectorApp.save"),
              t("connectorApp.dismiss"),
            )
            .then((save) => {
              if (!save) return false;
              access.save(files.flatMap((file) => (file._tag === "file" ? [file] : [])));
              for (const file of files) if (file._tag === "link") access.openLink(file.url);
              return true;
            }),
        setDisplayMode: wiring.setDisplayMode,
        onModes: wiring.onModes,
        onHeight: wiring.onHeight,
      });
    },
    [access, view, app.connector],
  );
  return (
    <AppFrame
      stageKey={view.viewId}
      title={t("connectorApp.title", { tool: app.tool, connector: app.connector })}
      header={
        <AppHeader
          app={app}
          {...(mode === "pip" && modes.includes("fullscreen")
            ? { onExpand: () => void stage.show(view.viewId, "fullscreen") }
            : {})}
          onClose={() => void stage.show(view.viewId, "inline")}
        />
      }
      document={document}
      platform={access.platform}
      stage={stage}
      mode={mode}
      height={height}
      pinnedHeight={pinnedHeight}
      leaving={leaving}
      makeHost={makeHost}
      onHeight={onHeight}
      onModes={onModes}
      onLeft={onLeft}
    />
  );
}
