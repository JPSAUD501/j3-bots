// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppDataHandle } from "@j3-bots/client-runtime";
import {
  appStartHeight,
  type BotAppHost,
  type BotAppPeople,
  type BotAppStatus,
  botAppDocument,
  botAppHost,
  type ConnectorAppDisplayMode,
} from "@j3-bots/client-runtime/presentation";
import type { BotAppId, BotAppRef, BotAppSummary, BotAppView } from "@j3-bots/contracts";
import { resolveAvatar } from "@j3-bots/design-tokens";
import {
  AppWindowIcon,
  Maximize2Icon,
  PinIcon,
  PinOffIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useApps, useBotFaces, useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { AppFrame, type FrameWiring, useLiveFrame, useNearView } from "../AppFrame";
import { type AppStageState, useAppStage } from "../AppStage";
import { FaceOf } from "../avatar/FaceOf";
import { Button } from "../ui/button";
import type { BotAppHostAccess } from "./access";
import { AppTile, useMakerName } from "./parts";
import { Icon } from "../ui/icon";

// A bot's app (decision 0131), drawn in the frame a connector's app is
// drawn in, with J3 Bots' own header over it: its icon in its maker's color,
// its name, and pin, its own window on the desktop app, and full screen. The
// app is the person's: who made it shows in its versions, not over it. The app never reloads under the person: a new version is told in a
// line over it, with Reload; an app out of view takes the new version as it
// comes back.
// docs/architecture/clients.md, "Bot apps".

type Loaded =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly view: BotAppView; readonly document: string }
  | { readonly _tag: "gone" }
  | { readonly _tag: "failed" };

/**
 * The app as the header names it: from the library once it has loaded, from
 * the entry that showed it before.
 */
type Shown = Pick<BotAppSummary, "id" | "name" | "icon" | "madeBy">;

/**
 * Where an app is drawn: in a bot's reply, on its own screen of the Apps
 * page, or filling a window of its own (`OwnWindowStage`).
 */
type BotAppPlace = "reply" | "screen" | "window";

/**
 * An app in a bot's reply, on its own screen, or in its own window. In a
 * reply it runs only near the conversation's view and keeps its last height
 * while it does not; full screen or pinned at the conversation's top, its
 * place in the reply says where it is. In its own window it fills the window.
 */
export function BotAppBlock({
  app,
  madeBy,
  access,
  place = "reply",
}: {
  readonly app: Pick<BotAppRef, "appId" | "name" | "icon">;
  readonly madeBy: BotAppSummary["madeBy"];
  readonly access: BotAppHostAccess;
  readonly place?: BotAppPlace;
}) {
  const { t } = useI18n();
  const stage = useAppStage();
  const library = useApps();
  const summary = library?.get(app.appId) ?? null;
  // Deleted: the library, once loaded, no longer has it.
  const deleted = library !== null && summary === null;
  const shown: Shown = summary ?? { id: app.appId, name: app.name, icon: app.icon, madeBy };
  const inWindow = place === "window";
  const mode: ConnectorAppDisplayMode = inWindow
    ? "fullscreen"
    : stage.staged?.key === app.appId
      ? stage.staged.mode
      : "inline";
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const wanted = useNearView(slot, stage.scroller, mode !== "inline") && !deleted;
  const [loaded, setLoaded] = useState<Loaded>({ _tag: "loading" });
  const [height, setHeight] = useState(() => appStartHeight(app.appId));
  const [modes, setModes] = useState<ReadonlyArray<ConnectorAppDisplayMode>>([]);
  const [pinnedHeight, setPinnedHeight] = useState<number | null>(null);
  const [status, setStatus] = useState<BotAppStatus>("live");
  const showing = loaded._tag === "ready" ? loaded.view.version : null;
  const newer = summary !== null && showing !== null && summary.version > showing;
  // A frame starts only with the app's newest version: one out of view takes it as it comes
  // back, since nobody is using it, and one in view keeps what it shows until Reload.
  const { live, left } = useLiveFrame(wanted, loaded._tag === "ready" && !newer);
  const drawn: Loaded = newer && live === null ? { _tag: "loading" } : loaded;
  const host = useRef<BotAppHost | null>(null);

  useEffect(() => {
    if (!wanted || drawn._tag !== "loading") return;
    let mounted = true;
    void access.open(app.appId).then((result) => {
      if (!mounted) return;
      if (result._tag !== "opened") {
        setLoaded({ _tag: result._tag });
        return;
      }
      const document = botAppDocument(result.view);
      setLoaded(
        document === null ? { _tag: "failed" } : { _tag: "ready", view: result.view, document },
      );
    });
    return () => {
      mounted = false;
    };
  }, [access, app.appId, wanted, drawn._tag]);

  // Whether the version shown still writes, now that another is the app's: it does not once
  // the new one changed the data's shape, and says so.
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!newer || showing === null) return;
    let current = true;
    void access.open(app.appId, showing).then((result) => {
      if (!current || result._tag !== "opened" || result.view.writable) return;
      setStale(true);
      host.current?.readOnly("stale");
    });
    return () => {
      current = false;
    };
  }, [access, app.appId, newer, showing]);

  const archived = summary?.archived === true;
  // An app archived while it runs stops writing; a frame started since is told as it starts.
  useEffect(() => {
    if (archived) host.current?.readOnly("archived");
  }, [archived]);

  const reload = () => {
    setStale(false);
    setStatus("live");
    setLoaded({ _tag: "loading" });
  };

  // Taken out of the archive, it starts again once the server takes its writes: a frame told
  // that it only reads stays so. Until then it can still be read.
  const reopens = !archived && !newer && loaded._tag === "ready" && status === "read-only";
  const reopened = useEffectEvent(reload);
  useEffect(() => {
    if (!reopens) return;
    let current = true;
    void access.open(app.appId).then((result) => {
      if (current && result._tag === "opened" && result.view.writable) reopened();
    });
    return () => {
      current = false;
    };
  }, [access, app.appId, reopens]);

  const expand =
    place === "reply" && modes.includes("fullscreen") && mode !== "fullscreen"
      ? () => void stage.show(app.appId, "fullscreen")
      : undefined;
  const { openWindow, update } = access;
  const header = (
    <AppHeader
      app={shown}
      summary={summary}
      access={access}
      status={loaded._tag === "ready" ? status : null}
      ownWindow={inWindow}
      {...(expand === undefined ? {} : { onExpand: expand })}
      {...(openWindow === null || inWindow || deleted
        ? {}
        : { onOpenWindow: () => openWindow(app.appId) })}
    />
  );
  const bar =
    newer && summary !== null ? (
      <NewVersionBar summary={summary} stale={stale || status === "read-only"} onReload={reload} />
    ) : archived && update !== null ? (
      <ArchivedBar onUnarchive={() => void update(app.appId, { archived: false })} />
    ) : null;

  return (
    <figure
      className={cn(
        "flex flex-col overflow-hidden bg-surface",
        place === "reply"
          ? "my-1 w-(--layout-card-width) max-w-full rounded-bubble border border-border"
          : place === "screen"
            ? "min-h-0 w-full"
            : "min-h-0 w-full flex-1",
      )}
    >
      {header}
      {bar}
      <div
        ref={setSlot}
        className={cn("relative", inWindow && "flex min-h-0 flex-1 flex-col")}
        style={
          inWindow ||
          deleted ||
          loaded._tag === "failed" ||
          loaded._tag === "gone" ||
          (live !== null && mode === "inline")
            ? undefined
            : { height }
        }
      >
        {mode !== "inline" && !inWindow && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-muted/40 px-4 text-center text-sm text-muted-foreground">
            <p>
              {mode === "fullscreen" ? t("connectorApp.shownFull") : t("connectorApp.shownPinned")}
            </p>
            <Button variant="ghost" size="sm" onClick={() => void stage.show(app.appId, "inline")}>
              {t("connectorApp.backToReply")}
            </Button>
          </div>
        )}
        {deleted || loaded._tag === "gone" ? (
          <p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground">
            {t("botApp.deleted")}
          </p>
        ) : loaded._tag === "failed" ? (
          <p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground">
            {t("botApp.failed")}
          </p>
        ) : loaded._tag === "loading" || live === null ? (
          (mode === "inline" || inWindow) && (
            <span aria-hidden className="skeleton absolute inset-3" />
          )
        ) : (
          <BotAppFrame
            // A new version is a new frame: what the app kept goes with the old one.
            key={`${live.generation}:${loaded.view.version}`}
            shown={shown}
            view={loaded.view}
            document={loaded.document}
            access={access}
            stage={stage}
            mode={mode}
            fills={inWindow}
            modes={modes}
            height={height}
            pinnedHeight={pinnedHeight}
            leaving={live.leaving}
            archived={archived}
            hostRef={host}
            onHeight={(reported, shownIn) => {
              if (shownIn === "inline") setHeight(reported);
              else if (shownIn === "pip") setPinnedHeight(reported);
            }}
            onModes={setModes}
            onStatus={setStatus}
            onLeft={left}
          />
        )}
      </div>
    </figure>
  );
}

/**
 * Which app it is and what the person can do with it, outside the frame,
 * where the app cannot reach. In the app's own window it is the window's top
 * row, which the window's controls share.
 */
function AppHeader({
  app,
  summary,
  access,
  status,
  ownWindow,
  onExpand,
  onOpenWindow,
  onClose,
}: {
  readonly app: Shown;
  /** The app in the library; null until it loads. */
  readonly summary: BotAppSummary | null;
  readonly access: BotAppHostAccess;
  /** Where its data stands, once it is drawn. */
  readonly status: BotAppStatus | null;
  readonly ownWindow: boolean;
  readonly onExpand?: () => void;
  readonly onOpenWindow?: () => void;
  readonly onClose?: () => void;
}) {
  const { t } = useI18n();
  const { update } = access;
  const pinnable = summary !== null && !summary.archived && update !== null;
  const standing =
    status === "offline"
      ? t("botApp.offline")
      : status === "read-only"
        ? t("botApp.readOnly")
        : null;
  return (
    <figcaption
      className={cn(
        "flex shrink-0 items-center gap-2.5 border-b border-border",
        // In its own window, as far in from the window's edges as the main window's rows.
        ownWindow ? "window-row h-11 window-px-3" : "min-h-11 px-2.5",
      )}
    >
      <AppTile app={app} size={28} />
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate text-sm font-medium text-foreground">{app.name}</span>
        {standing !== null && (
          <span className="truncate text-2xs text-muted-foreground">{standing}</span>
        )}
      </span>
      {pinnable && (
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-pressed={summary.pinned}
          aria-label={
            summary.pinned
              ? t("botApp.unpin", { name: app.name })
              : t("botApp.pin", { name: app.name })
          }
          onClick={() => void update(app.id, { pinned: !summary.pinned })}
        >
          {summary.pinned ? <Icon icon={PinOffIcon} /> : <Icon icon={PinIcon} />}
        </Button>
      )}
      {onOpenWindow !== undefined && (
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={t("botApp.openWindow", { name: app.name })}
          onClick={onOpenWindow}
        >
          <Icon icon={AppWindowIcon} />
        </Button>
      )}
      {onExpand !== undefined && (
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={t("botApp.expand", { name: app.name })}
          onClick={onExpand}
        >
          <Icon icon={Maximize2Icon} />
        </Button>
      )}
      {onClose !== undefined && (
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={t("botApp.close", { name: app.name })}
          onClick={onClose}
        >
          <Icon icon={XIcon} />
        </Button>
      )}
    </figcaption>
  );
}

/**
 * A new version is out while this one shows: who published it, what they
 * wrote about it, and Reload. The version shown keeps working until then,
 * unless the new one changed the data's shape: then it only reads, and the
 * bar says so.
 */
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
  return (
    <div
      role="status"
      className="flex items-center gap-2.5 border-b border-border bg-muted/50 px-3 py-2 text-xs"
    >
      <FaceOf botId={summary.madeBy} size={20} />
      <p className="min-w-0 flex-1">
        <span className="font-medium">
          {t("botApp.newVersion", { bot: maker, version: summary.version })}
        </span>
        {summary.note !== null && <> {summary.note}</>}
        {stale && <span className="text-muted-foreground"> {t("botApp.reloadToEdit")}</span>}
      </p>
      <Button size="sm" onClick={onReload}>
        <Icon icon={RotateCwIcon} size="sm" />
        {t("botApp.reload")}
      </Button>
    </div>
  );
}

/** An archived app only reads: the bar says so, and brings it back. */
function ArchivedBar({ onUnarchive }: { readonly onUnarchive: () => void }) {
  const { t } = useI18n();
  return (
    <div
      role="status"
      className="flex items-center gap-2.5 border-b border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground"
    >
      <p className="min-w-0 flex-1">{t("botApp.archived")}</p>
      <Button variant="ghost" size="sm" onClick={onUnarchive}>
        {t("apps.unarchive")}
      </Button>
    </div>
  );
}

/** A bot's app in its frame, with its host: its records come and go through the person's device. */
function BotAppFrame({
  shown,
  view,
  document,
  access,
  stage,
  mode,
  fills,
  modes,
  height,
  pinnedHeight,
  leaving,
  archived,
  hostRef,
  onHeight,
  onModes,
  onStatus,
  onLeft,
}: {
  readonly shown: Shown;
  readonly view: BotAppView;
  readonly document: string;
  readonly access: BotAppHostAccess;
  readonly stage: AppStageState;
  readonly mode: ConnectorAppDisplayMode;
  /** It fills its own window. */
  readonly fills: boolean;
  readonly modes: ReadonlyArray<ConnectorAppDisplayMode>;
  readonly height: number;
  readonly pinnedHeight: number | null;
  readonly leaving: boolean;
  /** The app is archived: a host made now starts read-only. */
  readonly archived: boolean;
  readonly hostRef: RefObject<BotAppHost | null>;
  readonly onHeight: (height: number, mode: ConnectorAppDisplayMode) => void;
  readonly onModes: (modes: ReadonlyArray<ConnectorAppDisplayMode>) => void;
  readonly onStatus: (status: BotAppStatus) => void;
  readonly onLeft: () => void;
}) {
  const { t } = useI18n();
  const bots = useBotFaces();
  const maker = useMakerName(view.app.madeBy);
  // What the app reads of the moment: the language and the people as they are when it asks,
  // without making it another host.
  const now = useRef({ t, bots, maker, archived, onStatus });
  useLayoutEffect(() => {
    now.current = { t, bots, maker, archived, onStatus };
  }, [t, bots, maker, archived, onStatus]);
  const makeHost = useCallback(
    (wiring: FrameWiring): BotAppHost => {
      const handle: BotAppDataHandle = access.data(view.app.id);
      const people = (): BotAppPeople => ({
        operator: access.operatorName() ?? now.current.t("botApp.you"),
        bot: (botId) => {
          const bot = now.current.bots.get(botId);
          return bot === undefined
            ? null
            : { name: bot.profile.name, color: resolveAvatar(bot.profile.avatar).color };
        },
        deletedBot: now.current.t("bot.unknown"),
      });
      const made = botAppHost({
        view,
        place: wiring.place,
        send: wiring.send,
        data: handle,
        people,
        // Sent only when the person presses Send, as their own message to the bot that made it.
        proposeMessage: (text) => {
          const { sendMessage } = access;
          return sendMessage !== null && now.current.bots.has(view.app.madeBy)
            ? wiring
                .ask(
                  now.current.t("botApp.askMessage", { bot: now.current.maker, text }),
                  now.current.t("connectorApp.send"),
                  now.current.t("connectorApp.dismiss"),
                )
                .then((send) => (send ? sendMessage(view.app.madeBy, text) : false))
            : Promise.resolve(false);
        },
        openLink: (url) =>
          wiring
            .ask(
              now.current.t("connectorApp.askLink", { url: url.href }),
              now.current.t("connectorApp.open"),
              now.current.t("connectorApp.dismiss"),
            )
            .then((open) => {
              if (open) access.openLink(url);
              return open;
            }),
        setDisplayMode: wiring.setDisplayMode,
        onModes: wiring.onModes,
        onHeight: wiring.onHeight,
        onStatus: (status) => now.current.onStatus(status),
      });
      if (now.current.archived) made.readOnly("archived");
      return {
        ...made,
        // The records stay held while the app can still write; they go with its frame.
        teardown: (reason) => made.teardown(reason).finally(handle.release),
      };
    },
    [access, view],
  );
  return (
    <AppFrame
      stageKey={view.app.id}
      title={shown.name}
      header={
        <StagedHeader shown={shown} appId={view.app.id} stage={stage} mode={mode} modes={modes} />
      }
      document={document}
      platform={access.platform}
      stage={stage}
      mode={mode}
      fills={fills}
      height={height}
      pinnedHeight={pinnedHeight}
      leaving={leaving}
      makeHost={makeHost}
      hostRef={hostRef}
      onHeight={onHeight}
      onModes={onModes}
      onLeft={onLeft}
    />
  );
}

/** The header over an app full screen or pinned: its name, and the way back to the reply. */
function StagedHeader({
  shown,
  appId,
  stage,
  mode,
  modes,
}: {
  readonly shown: Shown;
  readonly appId: BotAppId;
  readonly stage: AppStageState;
  readonly mode: ConnectorAppDisplayMode;
  readonly modes: ReadonlyArray<ConnectorAppDisplayMode>;
}) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-11 items-center gap-2.5 border-b border-border px-2.5">
      <AppTile app={shown} size={28} />
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
        {shown.name}
      </span>
      {mode === "pip" && modes.includes("fullscreen") && (
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={t("botApp.expand", { name: shown.name })}
          onClick={() => void stage.show(appId, "fullscreen")}
        >
          <Icon icon={Maximize2Icon} />
        </Button>
      )}
      <Button
        variant="ghost-muted"
        size="icon-sm"
        aria-label={t("botApp.close", { name: shown.name })}
        onClick={() => void stage.show(appId, "inline")}
      >
        <Icon icon={XIcon} />
      </Button>
    </div>
  );
}
