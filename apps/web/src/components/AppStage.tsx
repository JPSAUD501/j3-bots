// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotAppId,
  type ConnectorAppViewId,
  type EntryOrder,
  type MessageEntry,
} from "@j3-bots/contracts";
import {
  botRepliesAfter,
  type ConnectorAppDisplayMode,
  readThrough,
  rowOrder,
  type TimelineItem,
} from "@j3-bots/client-runtime/presentation";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as Schema from "effect/Schema";

// Where a conversation shows an app other than in the bot's reply (decisions
// 0093, 0131): over the conversation (`fullscreen`), or pinned at its top
// while it scrolls (`pip`). One app at a time; another one asking goes back
// to the reply. An app in a window of its own has a stage of its own, which
// it fills. docs/architecture/clients.md, "Connector apps" and "Bot apps".

/** An app the stage shows: a connector's by its view, a bot's by its id. */
export type StageKey = ConnectorAppViewId | BotAppId;

const isBotApp = Schema.is(BotAppId);

/** An app shown other than in the reply. */
interface StagedApp {
  readonly key: StageKey;
  readonly mode: Exclude<ConnectorAppDisplayMode, "inline">;
}

/** An app shown other than in the reply, and the highest order the conversation had as it went. */
export interface StagedFrom extends StagedApp {
  readonly since: EntryOrder | null;
}

export interface AppStageState {
  /**
   * The conversation's area between its header and its composer, which a
   * full-screen app covers and a pinned one sits at the top of; null where
   * there is none, as in the gallery, where every app stays in the reply.
   */
  readonly area: HTMLElement | null;
  /** What scrolls the conversation: apps far out of it are not kept running. Null: all are. */
  readonly scroller: HTMLElement | null;
  /** The modes the conversation can show an app in. */
  readonly modes: ReadonlyArray<ConnectorAppDisplayMode>;
  readonly staged: StagedApp | null;
  /** Shows the app in `mode`, and returns the mode it is shown in now. */
  readonly show: (key: StageKey, mode: ConnectorAppDisplayMode) => ConnectorAppDisplayMode;
  /** What the bots said since an app went full screen, which shows over it. */
  readonly replies: ReadonlyArray<MessageEntry>;
  /**
   * Tells that a connector's app was shown in `mode`, for usage data: in the
   * reply once it opens, otherwise as it goes there. A bot's app is not counted.
   */
  readonly shown: (mode: ConnectorAppDisplayMode) => void;
}

const INLINE_ONLY: ReadonlyArray<ConnectorAppDisplayMode> = ["inline"];
const EVERY_MODE: ReadonlyArray<ConnectorAppDisplayMode> = ["inline", "fullscreen", "pip"];

const noStage: AppStageState = {
  area: null,
  scroller: null,
  modes: INLINE_ONLY,
  staged: null,
  show: () => "inline",
  replies: [],
  shown: () => {},
};

const AppStageContext = createContext<AppStageState>(noStage);

export const useAppStage = (): AppStageState => use(AppStageContext);

const FULL_SCREEN_ONLY: ReadonlyArray<ConnectorAppDisplayMode> = ["fullscreen"];

/** The stage of an app in a window of its own: the app fills it, and has no other mode. */
const ownWindowStage: AppStageState = {
  ...noStage,
  modes: FULL_SCREEN_ONLY,
  show: () => "fullscreen",
};

/** Where an app is drawn in a window of its own, as the desktop app opens one. */
export function OwnWindowStage({ children }: { readonly children: ReactNode }) {
  return <AppStageContext value={ownWindowStage}>{children}</AppStageContext>;
}

/**
 * The stage of one conversation's apps. A conversation mounts its own, so
 * an app shown full screen in one is not in the next. Esc takes a
 * full-screen app back to the reply.
 */
export function AppStageProvider({
  area,
  scroller,
  rows,
  initial = null,
  onShown,
  children,
}: {
  readonly area: HTMLElement | null;
  readonly scroller: HTMLElement | null;
  readonly rows: ReadonlyArray<TimelineItem>;
  /**
   * The app shown other than in the reply as it opens, and the row after
   * which what the bots say shows over it: the gallery's. A conversation opens with none.
   */
  readonly initial?: StagedFrom | null;
  /** Each app shown, and in what mode; the gallery tells no one. */
  readonly onShown?: (mode: ConnectorAppDisplayMode) => void;
  readonly children: ReactNode;
}) {
  const [staged, setStaged] = useState<StagedFrom | null>(initial);
  // The latest, so a new callback changes neither `show` nor what the stage gives.
  const tell = useRef(onShown);
  useLayoutEffect(() => {
    tell.current = onShown;
  }, [onShown]);
  const shown = useCallback((mode: ConnectorAppDisplayMode) => tell.current?.(mode), []);

  const fullscreen = staged?.mode === "fullscreen";
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setStaged(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  // What is in the conversation as an app goes full screen: only what comes after shows over it.
  const latest = useRef<EntryOrder | null>(null);
  useLayoutEffect(() => {
    latest.current = readThrough(rows.map(rowOrder));
  }, [rows]);

  // The same for as long as the conversation's area is, so an app's place in the reply keeps it.
  const show = useCallback(
    (key: StageKey, mode: ConnectorAppDisplayMode): ConnectorAppDisplayMode => {
      if (mode === "inline") {
        setStaged((current) => (current?.key === key ? null : current));
        return "inline";
      }
      if (area === null) return "inline";
      setStaged({ key, mode, since: latest.current });
      if (!isBotApp(key)) shown(mode);
      return mode;
    },
    [area, shown],
  );

  const value = useMemo<AppStageState>(() => {
    const replies = staged?.mode === "fullscreen" ? botRepliesAfter(rows, staged.since) : [];
    return {
      area,
      scroller,
      modes: area === null ? INLINE_ONLY : EVERY_MODE,
      staged: staged === null ? null : { key: staged.key, mode: staged.mode },
      show,
      replies,
      shown,
    };
  }, [area, scroller, rows, staged, show, shown]);

  return <AppStageContext value={value}>{children}</AppStageContext>;
}
