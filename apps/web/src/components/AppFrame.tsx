// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  CONNECTOR_APP_FRAME_SANDBOX,
  type ConnectorAppDisplay,
  type ConnectorAppDisplayMode,
  type ConnectorAppPlace,
  fromOwnFrame,
  type HostMessage,
  MAX_CONNECTOR_APP_PIP_HEIGHT,
} from "@j3-bots/client-runtime/presentation";
import { springs } from "@j3-bots/design-tokens";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useBotFaces, useI18n } from "../app/context";
import { useClock } from "../app/clock";
import { cn } from "../lib/cn";
import { play } from "../lib/motion";
import { usePreferences } from "../preferences/preferences";
import { useShownPalette } from "../themes/ThemeRuntime";
import { AppFramePage } from "./appFramePage";
import type { AppStageState, StageKey } from "./AppStage";
import { MessageText } from "./MessageText";
import { VisualTheme } from "./VisualCard";
import { Button } from "./ui/button";

// The frame an app is drawn in, a connector's (decision 0093) or a bot's
// (decision 0131): one that shares nothing with the client, in the reply's
// slot, full screen over the conversation or pinned to its top, and never
// loaded again as it moves between them; or filling a window of its own.
// What the app asks of the operator shows in the client's own lines under it.
// docs/architecture/clients.md.

/** What the app asked that waits on the operator: a sentence, and the two buttons that answer it. */
export interface FrameAsk {
  readonly id: number;
  readonly text: string;
  readonly yes: string;
  readonly no: string;
  readonly done: (yes: boolean) => void;
}

/** What drives a frame: the app's side of the protocol, as `connectorAppHost` and `botAppHost` make it. */
export interface FrameHost {
  readonly receive: (data: unknown) => void;
  readonly placeChanged: (place: ConnectorAppPlace) => void;
  readonly teardown: (reason: string) => Promise<void>;
}

/** What a frame gives the host it makes. */
export interface FrameWiring {
  readonly place: ConnectorAppPlace;
  readonly send: (message: HostMessage) => void;
  /** Asks the operator in a line under the frame; true for its Yes. */
  readonly ask: (text: string, yes: string, no: string) => Promise<boolean>;
  readonly setDisplayMode: (mode: ConnectorAppDisplayMode) => ConnectorAppDisplayMode;
  readonly onModes: (modes: ReadonlyArray<ConnectorAppDisplayMode>) => void;
  readonly onHeight: (height: number, mode: ConnectorAppDisplayMode) => void;
}

/** How far out of the conversation's view an app's frame starts running, and stops, in CSS pixels. */
const NEAR = "1200px 0px";
const FAR = "3600px 0px";

/** Whether an app is near enough the conversation's view to run: starts near it, stops far from it. */
export function useNearView(
  element: HTMLElement | null,
  scroller: HTMLElement | null,
  kept: boolean,
) {
  const [near, setNear] = useState(scroller === null);
  useEffect(() => {
    if (element === null || scroller === null) return;
    const comes = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting)) setNear(true);
      },
      { root: scroller, rootMargin: NEAR },
    );
    const goes = new IntersectionObserver(
      (records) => {
        if (records.every((record) => !record.isIntersecting)) setNear(false);
      },
      { root: scroller, rootMargin: FAR },
    );
    comes.observe(element);
    goes.observe(element);
    return () => {
      comes.disconnect();
      goes.disconnect();
    };
  }, [element, scroller]);
  // A full-screen or pinned app is in view wherever its place in the reply is.
  return near || kept || scroller === null;
}

/**
 * The frame while there is one, by generation: one going away stays until
 * the app answered its teardown, and one wanted again after is a new frame.
 */
export interface LiveFrame {
  readonly generation: number;
  readonly leaving: boolean;
}

/**
 * Keeps a frame while `wanted`: one starts once it is `ready`, and goes as it
 * is no longer wanted, ready or not; `left` ends one that went away.
 */
export function useLiveFrame(wanted: boolean, ready: boolean) {
  const [live, setLive] = useState<LiveFrame | null>(null);
  const generations = useRef(0);
  useEffect(() => {
    if (wanted && ready && live === null) {
      generations.current += 1;
      setLive({ generation: generations.current, leaving: false });
    } else if (!wanted && live !== null && !live.leaving) {
      setLive({ ...live, leaving: true });
    }
  }, [wanted, ready, live]);
  return { live, left: () => setLive(null) };
}

/** Where a staged frame is drawn, in the coordinates `position: fixed` takes here. */
interface StageBox {
  /** The mode it was measured for: a box from the mode before is not this one's. */
  readonly mode: ConnectorAppDisplayMode;
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number | null;
}

/** How far a pinned app sits from the edges of the conversation, and how wide it gets, in CSS pixels. */
const PIN_MARGIN = 8;
const PIN_WIDTH = 560;

/**
 * Where a full-screen or pinned app's box goes: over the conversation's area,
 * or pinned at its top. `position: fixed` places it from its containing
 * block, which an ancestor's container query or transform can move off the
 * window's corner, so `probe`, a fixed point at 0, 0, says where that is.
 */
function useStageBox(
  mode: ConnectorAppDisplayMode,
  area: HTMLElement | null,
  probe: HTMLElement | null,
): StageBox | null {
  const [box, setBox] = useState<StageBox | null>(null);
  useLayoutEffect(() => {
    if (mode === "inline" || area === null || probe === null) return;
    const measure = () => {
      const room = area.getBoundingClientRect();
      const origin = probe.getBoundingClientRect();
      if (mode === "fullscreen") {
        setBox({
          mode,
          top: room.top - origin.top,
          left: room.left - origin.left,
          width: room.width,
          height: room.height,
        });
        return;
      }
      const width = Math.min(PIN_WIDTH, room.width - 2 * PIN_MARGIN);
      setBox({
        mode,
        top: room.top - origin.top + PIN_MARGIN,
        left: room.left - origin.left + (room.width - width) / 2,
        width,
        height: null,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    window.addEventListener("resize", measure);
    // A row settling in moves what `fixed` is placed from, only while it plays.
    document.addEventListener("animationend", measure, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      document.removeEventListener("animationend", measure, true);
    };
  }, [mode, area, probe]);
  return mode === "inline" || area === null || probe === null || box?.mode !== mode ? null : box;
}

/** The frame's size as the page laid it out, and the mode it was laid out in. */
interface FrameSize {
  readonly mode: ConnectorAppDisplayMode;
  readonly width: number;
  readonly height: number;
}

/**
 * The frame's size, measured as soon as it is laid out in `shownIn`, before
 * the page is painted, and each time it changes. While `shownIn` is null, a
 * staged frame not placed yet, it keeps the size and mode it last had.
 */
function useFrameSize(element: HTMLElement | null, shownIn: ConnectorAppDisplayMode | null) {
  const [size, setSize] = useState<FrameSize>({ mode: "inline", width: 0, height: 0 });
  useLayoutEffect(() => {
    if (element === null || shownIn === null) return;
    const measure = () =>
      setSize({ mode: shownIn, width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, shownIn]);
  return size;
}

/** Where the app is drawn, as it was last laid out: its mode and its room always come together. */
const displayOf = (size: FrameSize): ConnectorAppDisplay =>
  size.mode === "fullscreen"
    ? { mode: size.mode, width: size.width, height: size.height }
    : { mode: size.mode, width: size.width };

/**
 * The app's frame and what it asked of the operator, in one box that stays
 * in the reply's slot in every mode: in the reply it flows there; full
 * screen or pinned it is placed over the conversation. The frame is never
 * moved in the page, which would load it again. With `fills`, it is full
 * screen where it is, filling the box it is in, as in an app's own window:
 * nothing is staged over a conversation. `makeHost` is called once per
 * frame, and again only when it changes.
 */
export function AppFrame<H extends FrameHost>({
  stageKey,
  title,
  header,
  document: appDocument,
  platform,
  stage,
  mode,
  fills = false,
  height,
  pinnedHeight,
  leaving,
  makeHost,
  hostRef,
  onHeight,
  onModes,
  onLeft,
}: {
  readonly stageKey: StageKey;
  /** The frame's accessible name, and the full-screen dialog's. */
  readonly title: string;
  /** The app's header, drawn over it when it is full screen or pinned. */
  readonly header: ReactNode;
  readonly document: string;
  readonly platform: "web" | "desktop";
  readonly stage: AppStageState;
  readonly mode: ConnectorAppDisplayMode;
  /** It fills the box it is in, full screen, rather than moving over the conversation. */
  readonly fills?: boolean;
  /** Its height in the reply. */
  readonly height: number;
  /** The height it reported pinned; null until it did. */
  readonly pinnedHeight: number | null;
  readonly leaving: boolean;
  readonly makeHost: (wiring: FrameWiring) => H;
  /** Holds the host while the frame has one. */
  readonly hostRef?: RefObject<H | null>;
  readonly onHeight: (height: number, mode: ConnectorAppDisplayMode) => void;
  /** The modes both the conversation and the app have. */
  readonly onModes: (modes: ReadonlyArray<ConnectorAppDisplayMode>) => void;
  readonly onLeft: () => void;
}) {
  const { locale } = useI18n();
  const { theme: appTheme } = usePreferences();
  // As a visual takes it: the gallery shows each theme side by side.
  const theme = useContext(VisualTheme) ?? appTheme;
  const { timeZone } = useClock();
  const framePage = useContext(AppFramePage);
  const frame = useRef<HTMLIFrameElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const host = useRef<H | null>(null);
  const [box, setBoxElement] = useState<HTMLDivElement | null>(null);
  const [probe, setProbe] = useState<HTMLSpanElement | null>(null);
  const [asks, setAsks] = useState<ReadonlyArray<FrameAsk>>([]);
  // Writing the document loads the frame again, which is not another start.
  const posted = useRef(false);
  // Placed over the conversation only when it moves there: one that fills its box is laid out in it.
  const moves = mode !== "inline" && !fills;
  const stageBox = useStageBox(moves ? mode : "inline", stage.area, probe);
  // The app is told of a new mode only once its frame is laid out in it, with the room it has there.
  const size = useFrameSize(box, !moves || stageBox !== null ? mode : null);

  const palette = useShownPalette(theme);
  const place = useMemo<ConnectorAppPlace>(
    () => ({
      appearance: theme,
      ...(palette === undefined ? {} : { palette }),
      locale,
      timeZone,
      platform,
      touch: window.matchMedia("(pointer: coarse)").matches,
      hover: window.matchMedia("(hover: hover)").matches,
      display: displayOf(size),
      modes: stage.modes,
    }),
    [theme, palette, locale, timeZone, platform, size, stage.modes],
  );
  const placeNow = useEffectEvent(() => place);
  const setMode = useEffectEvent((next: ConnectorAppDisplayMode) => stage.show(stageKey, next));
  const heightChanged = useEffectEvent(onHeight);
  const modesChanged = useEffectEvent(onModes);

  useEffect(() => {
    let next = 0;
    const made = makeHost({
      place: placeNow(),
      send: (message) => frame.current?.contentWindow?.postMessage(message, "*"),
      ask: (text, yes, no) =>
        new Promise<boolean>((resolve) => {
          const ask: FrameAsk = {
            id: (next += 1),
            text,
            yes,
            no,
            done: (answer) => {
              setAsks((pending) => pending.filter((other) => other !== ask));
              resolve(answer);
            },
          };
          setAsks((pending) => [...pending, ask]);
        }),
      setDisplayMode: (mode) => setMode(mode),
      onModes: (modes) => modesChanged(modes),
      onHeight: (reported, shownIn) => heightChanged(reported, shownIn),
    });
    host.current = made;
    if (hostRef !== undefined) hostRef.current = made;
    const onMessage = (event: MessageEvent) => {
      if (fromOwnFrame(event, frame.current?.contentWindow)) made.receive(event.data);
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      // Gone with its conversation: the frame goes now, told but not waited for.
      void made.teardown("The app is no longer shown.");
      host.current = null;
      if (hostRef !== undefined) hostRef.current = null;
      // A question the app left open goes with it.
      setAsks([]);
    };
  }, [makeHost, hostRef]);

  // Out of the conversation's view: the app is told, and its frame goes once it answered.
  const left = useEffectEvent(onLeft);
  useEffect(() => {
    if (!leaving) return;
    let current = true;
    void (host.current?.teardown("The app scrolled out of view.") ?? Promise.resolve()).then(() => {
      if (current) left();
    });
    return () => {
      current = false;
    };
  }, [leaving]);

  // A new theme, language, size or mode reaches the app as a change of where it is drawn.
  useEffect(() => {
    host.current?.placeChanged(place);
  }, [place]);

  // Going full screen or pinned, and back to the reply, it settles into its new place.
  const shown = useRef(mode);
  useLayoutEffect(() => {
    const element = shell.current;
    if (element === null || shown.current === mode) return;
    shown.current = mode;
    play(
      element,
      [
        { opacity: 0, transform: "scale(0.98)" },
        { opacity: 1, transform: "none" },
      ],
      springs.soft,
    );
  }, [mode]);

  const staged = moves && stageBox !== null;
  const style: CSSProperties | undefined = staged
    ? {
        position: "fixed",
        top: stageBox.top,
        left: stageBox.left,
        width: stageBox.width,
        ...(stageBox.height === null ? {} : { height: stageBox.height }),
      }
    : undefined;
  const frameHeight =
    mode === "inline"
      ? height
      : mode === "pip"
        ? Math.min(pinnedHeight ?? height, MAX_CONNECTOR_APP_PIP_HEIGHT)
        : null;

  return (
    <>
      {moves && (
        <span
          ref={setProbe}
          aria-hidden
          className="pointer-events-none fixed top-0 left-0 size-0"
        />
      )}
      <div
        ref={shell}
        style={style}
        className={cn(
          "flex flex-col",
          fills && "min-h-0 flex-1",
          staged && "z-30 overflow-hidden bg-surface",
          mode === "pip" && "rounded-bubble border border-border shadow-overlay",
          // Until it is placed, a staged app is not drawn, and takes no room in the reply.
          moves && !staged && "invisible absolute inset-x-0 top-0",
        )}
        {...(moves && mode === "fullscreen" ? { role: "dialog", "aria-label": title } : {})}
      >
        {moves && header}
        <div
          ref={setBoxElement}
          className={cn("relative min-h-0", mode === "fullscreen" && "flex-1")}
          style={frameHeight === null ? undefined : { height: frameHeight }}
        >
          <iframe
            ref={frame}
            src={framePage}
            sandbox={CONNECTOR_APP_FRAME_SANDBOX}
            allow=""
            title={title}
            referrerPolicy="no-referrer"
            className="block size-full border-0"
            onLoad={(event) => {
              // The first load is the empty app page, ready for its document.
              if (posted.current) return;
              posted.current = true;
              event.currentTarget.contentWindow?.postMessage(appDocument, "*");
            }}
          />
          {moves && mode === "fullscreen" && <ReplySheet stage={stage} />}
        </div>
        {asks.map((ask) => (
          <AskLine key={ask.id} ask={ask} />
        ))}
      </div>
    </>
  );
}

/**
 * What the bots said since the app went full screen, over its lower part,
 * so the operator reads it without closing the app. Hidden until the next.
 */
function ReplySheet({ stage }: { readonly stage: AppStageState }) {
  const { t } = useI18n();
  const bots = useBotFaces();
  const latest = stage.replies.at(-1) ?? null;
  const [hidden, setHidden] = useState<string | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const shownId = latest === null || hidden === latest.id ? null : latest.id;
  useLayoutEffect(() => {
    const element = sheet.current;
    if (element === null || shownId === null) return;
    play(
      element,
      [
        { opacity: 0, transform: "translateY(16px)" },
        { opacity: 1, transform: "none" },
      ],
      springs.slide,
    );
  }, [shownId]);
  if (latest === null || shownId === null) return null;
  const name =
    latest.author._tag === "bot"
      ? (bots.get(latest.author.botId)?.profile.name ?? t("bot.unknown"))
      : null;
  return (
    <div
      ref={sheet}
      role="status"
      className="absolute inset-x-3 bottom-3 flex max-h-[45%] flex-col gap-1 overflow-y-auto rounded-bubble border border-border bg-surface p-3 text-sm text-foreground shadow-overlay"
    >
      <div className="flex items-center gap-2">
        {name !== null && <p className="min-w-0 flex-1 truncate text-xs font-medium">{name}</p>}
        <Button variant="ghost-muted" size="sm" onClick={() => setHidden(latest.id)}>
          {t("connectorApp.hideReply")}
        </Button>
      </div>
      <MessageText text={latest.text} />
    </div>
  );
}

/** What the app asked of the operator, and the buttons that answer it. The app cannot reach this line. */
function AskLine({ ask }: { readonly ask: FrameAsk }) {
  return (
    <div className="flex flex-col gap-2 border-t border-border bg-surface px-3 py-2.5 text-sm">
      <p className="wrap-break-word">{ask.text}</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => ask.done(false)}>
          {ask.no}
        </Button>
        <Button size="sm" onClick={() => ask.done(true)}>
          {ask.yes}
        </Button>
      </div>
    </div>
  );
}
