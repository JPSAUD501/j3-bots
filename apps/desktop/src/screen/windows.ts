// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  speech,
  type SpeechArea,
  speechFrame,
  speechGrown,
  speechReading,
} from "@j3-bots/design-tokens";
import { IPC_CHANNELS, SCREEN_BAR_PATH, SCREEN_MARKS_PATH } from "@j3-bots/desktop-bridge";
import {
  ScreenBar,
  ScreenBarCue,
  ScreenBarSaid,
  type ScreenEarsCue,
  type ScreenBeside,
  ScreenLooked,
  ScreenMarks,
  ScreenNotes,
  type ScreenPart,
  ScreenSame,
  type ScreenSpot,
} from "@j3-bots/desktop-bridge/screen";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  desktopCapturer,
  type Display,
  ipcMain,
  type IpcMainEvent,
  screen,
  type WebContents,
} from "electron";
import { barAside, barBeside, barBounds, homeAnchor } from "./barPlace.ts";
import { contains, type Rectangle, type Size, union } from "./geometry.ts";

// The two windows of a bot on the screen (decision 0192): the bar, which the
// person reads and writes in, and the marks, which cover the whole screen and
// let every click through. Both are the web client's own pages. The bar's
// page also holds the screen's stream, so pictures of it are asked for here.

/** What the bar shows, but for the screen's source and where its window stands, which are found here. */
type BarView = Omit<ScreenBar, "source" | "beside">;

export type Looked = NonNullable<ScreenLooked["picture"]>;

/** What comes from the windows: what the person did on the bar, or that they are gone. */
export type FromWindows =
  | { readonly _tag: "said"; readonly said: ScreenBarSaid }
  | { readonly _tag: "gone" };

/** The bar's page as what sees the screen, through a stream of it that the page holds. */
interface PageEyes {
  /** Has the page hold the screen's stream; false when the system gives none. */
  readonly watch: Effect.Effect<boolean>;
  readonly look: (settled: boolean) => Effect.Effect<Looked | null>;
  readonly same: (at: ScreenSpot) => Effect.Effect<boolean>;
}

/** The windows of an open run. Spots are the screen's logical pixels, from its top left. */
export interface ScreenWindows {
  /** The screen they stand on, as they measure the desktop. */
  readonly screen: Effect.Effect<Rectangle>;
  /**
   * Moves the windows to the screen at `share` of the way across the whole
   * desktop and down it, from 0 to 1: how a screen is told between two that
   * measure the desktop apart.
   */
  readonly standOn: (share: ScreenSpot) => Effect.Effect<void>;
  readonly bar: (bar: BarView) => Effect.Effect<void>;
  /** Draws the marks and the bot's own pointer, and has the bar make room for the marks. */
  readonly marks: (drawn: Omit<ScreenMarks, "bar">) => Effect.Effect<void>;
  /** Whether anything can be drawn over the screen: `marks` does nothing where not. */
  readonly draws: boolean;
  /** Null where the system gives the pictures itself, to the hands (`gnome/`). */
  readonly eyes: PageEyes | null;
  /**
   * Moves the bar off `spots`, where it stays clear of them however it grows,
   * or back to its place with none; true when it moved.
   */
  readonly makeRoom: (spots: ReadonlyArray<ScreenSpot>) => Effect.Effect<boolean>;
  /** Puts the keys in the bar's field. */
  readonly focus: Effect.Effect<void>;
  /** Tells the bar's page of its microphone: to turn it off, or how its call goes. */
  readonly cue: (cue: ScreenEarsCue) => Effect.Effect<void>;
  /** Takes the windows out of sight at once, and ends once nothing hears the person any more: before their scope does. */
  readonly leave: Effect.Effect<void>;
  /** Gives the keys back to the window that had them before the bar. */
  readonly giveKeysBack: Effect.Effect<void>;
  /** What the bar covers of the desktop, and whether it has the keys. */
  readonly barNow: Effect.Effect<{ readonly area: Rectangle | null; readonly keys: boolean }>;
}

export interface WindowsOptions {
  readonly appOrigin: string;
  readonly preload: string;
  /** Whether an IPC message comes from the top frame of one of the app's own pages. */
  readonly fromApp: (event: IpcMainEvent) => boolean;
  /** Whether a window can be see-through here. */
  readonly transparent: boolean;
  /** Whether one can cover the screen here and stay over the other windows, to draw on it. */
  readonly draws: boolean;
  /** What fills the bar's window where it cannot be see-through. */
  readonly solidBackground: () => string;
}

const decodeSaid = Schema.decodeUnknownOption(ScreenBarSaid);
const decodeLooked = Schema.decodeUnknownOption(ScreenLooked);
const decodeSame = Schema.decodeUnknownOption(ScreenSame);
const decodeNotes = Schema.decodeUnknownOption(ScreenNotes);
const encodeBar = Schema.encodeSync(ScreenBar);
const encodeCue = Schema.encodeSync(ScreenBarCue);
const encodeMarks = Schema.encodeSync(ScreenMarks);

/** The longest the page has to answer: past it, there is no picture. */
const ANSWER_WITHIN = Duration.seconds(4);
/** How long marks taken off the page take to fade, before their window goes too. */
const MARKS_LEAVE = Duration.millis(400);
/** How long the bar's page has to let go of what hears the person, before its window goes. */
const HUSHES_WITHIN = Duration.seconds(1);
/** How long the system has to move the keys to another window. */
const KEYS_WITHIN = Duration.millis(400);
/** The bar's window until its page says the room it needs. */
const FIRST_SIZE: Size = { width: 404, height: 64 };

const MAC = process.platform === "darwin";
const LINUX = process.platform === "linux";
const WINDOWS = process.platform === "win32";

/** Over every other window, those of full-screen apps too. */
const overAll = (window: BrowserWindow) => window.setAlwaysOnTop(true, "screen-saver");

/** The system's source for the stream of `display`; null when it gives none. */
const sourceOf = (display: Display) =>
  Effect.tryPromise({
    try: () =>
      desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } }),
    catch: () => "unavailable" as const,
  }).pipe(
    Effect.map((sources) => {
      const named = sources.find((source) => source.display_id === String(display.id));
      // A lone one is this screen: Wayland's portal, and some X servers, name no display.
      return (named ?? (sources.length === 1 ? sources[0] : undefined))?.id ?? null;
    }),
    Effect.orElseSucceed(() => null),
  );

const samePart = (one: ScreenPart, other: ScreenPart): boolean =>
  one.from.x === other.from.x &&
  one.from.y === other.from.y &&
  one.to.x === other.to.x &&
  one.to.y === other.to.y;

const areaOf = ({ from, to }: ScreenPart): SpeechArea => ({
  x: from.x,
  y: from.y,
  width: to.x - from.x,
  height: to.y - from.y,
});

/** The screen at `share` of the way across the desktop and down it. */
const displayAt = (share: ScreenSpot): Display | null => {
  const displays = screen.getAllDisplays();
  const box = displays.map(({ bounds }) => bounds).reduce(union);
  const at = { x: box.x + share.x * box.width, y: box.y + share.y * box.height };
  return displays.find(({ bounds }) => contains(bounds, at)) ?? null;
};

/** Keeps what the windows are made of while the scope lasts: each run opens its own two. */
export const serveWindows = Effect.fn("screen.windows")(function* (options: WindowsOptions) {
  const context = yield* Effect.context<never>();
  const runFork = Effect.runForkWith(context);

  /** A window with the app's page at `path`; `gone` is called when the page did not load, or crashed. */
  const make = (path: string, more: BrowserWindowConstructorOptions, gone: () => void) => {
    const window = new BrowserWindow({
      show: false,
      frame: false,
      transparent: options.transparent,
      backgroundColor: options.transparent ? "#00000000" : options.solidBackground(),
      hasShadow: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: "J3 Bots",
      webPreferences: {
        preload: options.preload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        // The screen's stream keeps its pace whatever covers the bar.
        backgroundThrottling: false,
      },
      ...more,
    });
    overAll(window);
    // macOS would take the whole app off the Dock for a window over full-screen
    // apps; a panel is let there without (**Assumed**).
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    // The app's pages share their zoom, and these are measured in the screen's own pixels.
    window.webContents.setZoomMode("disabled");
    // Left out of the pictures where the system can.
    window.setContentProtection(true);
    window.webContents.on("render-process-gone", gone);
    window.loadURL(`${options.appOrigin}${path}`).catch((error: unknown) => {
      if (window.isDestroyed()) return;
      runFork(Effect.logWarning("Loading a window of a bot on the screen failed", error));
      gone();
    });
    return window;
  };
  /** The bar's window, and whether its page is there to be told things. */
  const makeBar = () => {
    const window = make(
      SCREEN_BAR_PATH,
      {
        ...FIRST_SIZE,
        // A panel takes the keys without bringing the app in front of the
        // person's. A toolbar comes and goes at once: GNOME animates any other,
        // each time the keys go back.
        ...(MAC ? { type: "panel" } : LINUX ? { type: "toolbar" } : {}),
      },
      () => {
        if (window === live?.bar.window) live.gone();
        else if (window === ahead?.window) unprepare();
      },
    );
    return { window, wanted: false };
  };
  type Bar = ReturnType<typeof makeBar>;

  /** A bar made ahead, so the next run shows at once. */
  let ahead: Bar | null = null;
  const prepare = () => {
    if (ahead === null || ahead.window.isDestroyed()) ahead = makeBar();
  };
  const unprepare = () => {
    const dropped = ahead;
    ahead = null;
    if (dropped !== null && !dropped.window.isDestroyed()) dropped.window.destroy();
  };

  interface Live {
    readonly bar: Bar;
    readonly marks: BrowserWindow | null;
    readonly said: (said: ScreenBarSaid) => void;
    readonly looked: (looked: ScreenLooked) => void;
    readonly same: (same: ScreenSame) => void;
    readonly sendMarks: () => void;
    readonly noted: (notes: ScreenNotes) => void;
    readonly gone: () => void;
  }
  let live: Live | null = null;

  const from = (event: IpcMainEvent, window: BrowserWindow | null | undefined) =>
    options.fromApp(event) &&
    window !== null &&
    window !== undefined &&
    !window.isDestroyed() &&
    event.sender === window.webContents;

  const open = Effect.fn("screen.openWindows")(function* (
    near: ScreenSpot | null,
    heard: (what: FromWindows) => void,
  ) {
    /** Ends once nothing hears the person any more; null while nothing does. */
    let listens: Deferred.Deferred<void> | null = null;
    const hushed = () => {
      if (listens !== null) Deferred.doneUnsafe(listens, Effect.void);
      listens = null;
    };
    let display = near === null ? screen.getPrimaryDisplay() : screen.getDisplayNearestPoint(near);
    const { bar, marksWindow } = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const ready = ahead !== null && !ahead.window.isDestroyed() ? ahead : makeBar();
        ahead = null;
        return {
          bar: ready,
          marksWindow: options.draws
            ? make(SCREEN_MARKS_PATH, { ...display.bounds, focusable: false, movable: false }, () =>
                live?.gone(),
              )
            : null,
        };
      }),
      ({ bar: opened, marksWindow: drawn }) =>
        Effect.sync(() => {
          live = null;
          for (const window of [opened.window, drawn]) {
            if (window !== null && !window.isDestroyed()) window.destroy();
          }
          prepare();
        }),
    );
    const { window } = bar;
    marksWindow?.setIgnoreMouseEvents(true);

    /** What the bar shows, and what is drawn over the screen. */
    let shows: BarView | null = null;
    let drawn: Omit<ScreenMarks, "bar"> | null = null;
    /** Where the marks' page put the words of each box. */
    let notes: ScreenNotes = [];

    // --- The bar's place.
    let size = FIRST_SIZE;
    let shown = false;
    /** Where the person has it, and where it hangs now. */
    let home = homeAnchor(display.workArea);
    let anchor = home;
    let placed = barBounds(anchor, size, display.workArea);
    /** Where it stands instead, to ask about something on the screen. */
    let beside: ScreenBeside | null = null;
    /** Whether `size` is that of a question which stands beside what it is about. */
    let sizedBeside = false;
    /**
     * The place found for it, and for what: it stays under the pointer that
     * is on its way to answer, whatever else on the screen comes and goes.
     */
    let found: { readonly for: string; readonly place: ReturnType<typeof barBeside> } | null = null;
    /** There is no room for the question there is beside what it is about. */
    let cramped = false;
    /** What the bar is to leave free: the bot is at it. */
    let clear: ReadonlyArray<ScreenSpot> = [];
    const onDesktop = <Area extends ScreenSpot>(area: Area): Area => ({
      ...area,
      x: area.x + display.bounds.x,
      y: area.y + display.bounds.y,
    });
    /** The frames drawn around parts of the screen, but for one around `except`. */
    const frames = (except: ScreenPart | null = null) =>
      (drawn?.marks ?? []).flatMap((mark) =>
        !(except !== null && samePart(mark.part, except))
          ? [speechFrame(areaOf(mark.part), display.bounds)]
          : [],
      );
    /** The words beside the boxes that show, but for those of one around `except`. */
    const words = (except: ScreenPart | null = null) => {
      const of = new Set(
        (drawn?.marks ?? []).flatMap((mark) =>
          mark.text !== null && !(except !== null && samePart(mark.part, except)) ? [mark.id] : [],
        ),
      );
      return notes.flatMap(({ id, part }) => (of.has(id) ? [areaOf(part)] : []));
    };
    /** The part of the screen the bar asks about, or shows a step at. */
    const askedAbout = () => {
      const phase = shows?.phase;
      return phase?._tag === "asking" || phase?._tag === "yours" ? phase.about : null;
    };
    /** Where it is to stand now to ask about a part of the screen; null while it does not. */
    const dueBeside = () => {
      const about = askedAbout();
      if (about === null || !sizedBeside || cramped) return null;
      const { bounds, workArea } = display;
      const wanted = JSON.stringify([about, size, bounds, workArea]);
      if (found?.for !== wanted) {
        const reading = drawn?.reading ?? null;
        const place = barBeside(
          speechFrame(areaOf(about), bounds),
          size,
          { ...workArea, x: workArea.x - bounds.x, y: workArea.y - bounds.y },
          {
            blocked: [
              ...frames(about),
              ...words(about).map((note) => speechGrown(note, speech.apart)),
            ],
            read: reading === null ? () => 0 : speechReading(reading, bounds),
          },
        );
        found = { for: wanted, place };
      }
      const { place } = found;
      cramped = place === null;
      return place === null ? null : { ...place, bounds: onDesktop(place.bounds) };
    };
    /** The bounds it is to have now. */
    const due = () => {
      const spots = clear.map((spot) => onDesktop({ ...spot, width: 0, height: 0 }));
      const shown = [...frames(), ...words()].map(onDesktop);
      if (spots.length + shown.length === 0) anchor = home;
      else {
        // What the bot uses comes first where no place leaves all of it free.
        anchor =
          barAside(anchor, size, display.workArea, [...spots, ...shown]) ??
          barAside(anchor, size, display.workArea, spots) ??
          anchor;
      }
      return barBounds(anchor, size, display.workArea);
    };
    /** Puts the bar where it is to be, and has the marks know. */
    const place = () => {
      const roomy = !cramped;
      const asks = dueBeside();
      const next = asks?.bounds ?? due();
      const stands = asks?.beside ?? null;
      const turned = stands?.side !== beside?.side || stands?.beak !== beside?.beak;
      beside = stands;
      const { x, y, width, height } = placed;
      const moved = next.x !== x || next.y !== y || next.width !== width || next.height !== height;
      placed = next;
      if (moved && !window.isDestroyed()) window.setBounds(placed);
      if (turned || (roomy && cramped)) sendBar();
      sendMarks();
    };
    const about = (a: number, b: number) => Math.abs(a - b) <= 1;
    window.on("move", () => {
      const at = window.getBounds();
      if (!shown || (about(at.x, placed.x) && about(at.y, placed.y))) return;
      // Dragged by the person: it is where it hangs from now on.
      placed = at;
      if (beside !== null) return;
      home = { x: at.x + at.width / 2, y: at.y };
      anchor = home;
      sendMarks();
    });
    // Windows gives the keys only to the app the person's last key went to: this
    // one, until they press another. So the bar's window takes them before its
    // page has anything to show, and is see-through until then.
    if (WINDOWS && options.transparent) {
      window.setBounds(placed);
      window.show();
      window.focus();
    }
    const barArea = () => (window.isDestroyed() || !window.isVisible() ? null : window.getBounds());

    // --- The marks.
    /**
     * All of the screen, but for its last row on Linux: GNOME takes a window
     * of a screen's very size for a full-screen app, and hides its own panel.
     */
    const marksBounds = (): Rectangle => {
      const { bounds } = display;
      return LINUX ? { ...bounds, height: bounds.height - 1 } : bounds;
    };
    let leaving: Fiber.Fiber<void> | null = null;
    const sendMarks = () => {
      if (marksWindow === null || marksWindow.isDestroyed() || drawn === null) return;
      const area = barArea();
      const { x, y } = display.bounds;
      const covered =
        area === null
          ? null
          : {
              from: { x: area.x - x, y: area.y - y },
              to: { x: area.x - x + area.width, y: area.y - y + area.height },
            };
      marksWindow.webContents.send(
        IPC_CHANNELS.screenMarks,
        encodeMarks({ ...drawn, bar: covered }),
      );
    };

    // --- The bar's page.
    let source: string | null = null;
    const sendBar = () => {
      if (shows === null || !bar.wanted || window.isDestroyed()) return;
      const { phase } = shows;
      window.webContents.send(
        IPC_CHANNELS.screenBar,
        encodeBar({
          ...shows,
          phase: cramped && "about" in phase ? { ...phase, about: null } : phase,
          source,
          beside,
        }),
      );
    };
    const cue = (what: ScreenBarCue) => {
      if (!window.isDestroyed())
        window.webContents.send(IPC_CHANNELS.screenBarCue, encodeCue(what));
    };
    let asked = 0;
    const looks = new Map<number, Deferred.Deferred<Looked | null>>();
    const sames = new Map<number, Deferred.Deferred<boolean>>();
    /** Asks the page with a cue that names its answer, and waits for it. */
    const ask = <A>(
      waiting: Map<number, Deferred.Deferred<A>>,
      cueOf: (id: number) => ScreenBarCue,
      none: A,
    ) =>
      Effect.suspend(() => {
        asked += 1;
        const id = asked;
        const answer = Deferred.makeUnsafe<A>();
        waiting.set(id, answer);
        cue(cueOf(id));
        return Deferred.await(answer).pipe(
          Effect.timeoutOrElse({ duration: ANSWER_WITHIN, orElse: () => Effect.succeed(none) }),
          Effect.ensuring(Effect.sync(() => waiting.delete(id))),
        );
      });
    const answer = <A>(waiting: Map<number, Deferred.Deferred<A>>, id: number, value: A) => {
      const wait = waiting.get(id);
      if (wait !== undefined) Deferred.doneUnsafe(wait, Effect.succeed(value));
    };

    const gone = () => heard({ _tag: "gone" });
    const pageGone = () => {
      hushed();
      gone();
    };
    live = {
      bar,
      marks: marksWindow,
      sendMarks,
      gone: pageGone,
      noted: (placed) => {
        const were = new Set(notes.map(({ id }) => id));
        notes = placed;
        // Placed at the same time as the question, it was not known to be there.
        if (placed.some(({ id }) => !were.has(id))) found = null;
        place();
      },
      looked: ({ id, picture }) => answer(looks, id, picture),
      same: ({ id, same }) => answer(sames, id, same),
      said: (said) => {
        switch (said._tag) {
          case "wanted":
            bar.wanted = true;
            sendBar();
            return;
          case "size":
            size = { width: said.width, height: said.height };
            sizedBeside = said.beside;
            place();
            if (shown) return;
            shown = true;
            window.show();
            window.focus();
            cue({ _tag: "focus" });
            return;
          case "blind":
            source = null;
            sendBar();
            break;
          case "listen":
            listens ??= Deferred.makeUnsafe();
            break;
          case "unlisten":
            hushed();
            break;
        }
        heard({ _tag: "said", said });
      },
    };
    window.on("closed", pageGone);

    const displayChanged = () => {
      const now = screen.getAllDisplays().find(({ id }) => id === display.id);
      if (now === undefined) {
        gone();
        return;
      }
      display = now;
      home = homeAnchor(display.workArea);
      anchor = home;
      if (marksWindow !== null && !marksWindow.isDestroyed()) marksWindow.setBounds(marksBounds());
      place();
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        screen.on("display-metrics-changed", displayChanged);
        screen.on("display-removed", displayChanged);
      }),
      () =>
        Effect.sync(() => {
          screen.off("display-metrics-changed", displayChanged);
          screen.off("display-removed", displayChanged);
          window.off("closed", pageGone);
          if (leaving !== null) runFork(Fiber.interrupt(leaving));
        }),
    );

    return {
      screen: Effect.sync(() => display.bounds),
      bar: (view) =>
        Effect.sync(() => {
          const before = askedAbout();
          shows = view;
          const now = askedAbout();
          if (before !== null && now !== null && samePart(before, now)) {
            sendBar();
            return;
          }
          cramped = false;
          // It leaves for what it asks about once the page said how large the question is.
          sizedBeside = false;
          found = null;
          if (beside === null) sendBar();
          else place();
        }),
      marks: (next) =>
        Effect.sync(() => {
          if (marksWindow === null || marksWindow.isDestroyed()) return;
          drawn = next;
          place();
          if (next.marks.length > 0 || next.cursor !== null) {
            if (leaving !== null) runFork(Fiber.interrupt(leaving));
            leaving = null;
            if (marksWindow.isVisible()) return;
            marksWindow.showInactive();
            // Chromium keeps a new window off the panels; once it shows, it may cover them.
            if (LINUX) marksWindow.setBounds(marksBounds());
            // The bar stays over what is drawn.
            window.moveTop();
          } else if (marksWindow.isVisible() && leaving === null) {
            leaving = runFork(
              Effect.sleep(MARKS_LEAVE).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    leaving = null;
                    if (!marksWindow.isDestroyed()) marksWindow.hide();
                  }),
                ),
              ),
            );
          }
        }),
      standOn: (share) =>
        Effect.sync(() => {
          const chosen = displayAt(share);
          if (chosen === null || chosen.id === display.id) return;
          display = chosen;
          displayChanged();
        }),
      draws: options.draws,
      eyes: {
        watch: Effect.gen(function* () {
          if (source !== null) return true;
          source = yield* sourceOf(display);
          sendBar();
          return source !== null;
        }),
        look: (settled) =>
          source === null
            ? Effect.succeed(null)
            : ask(looks, (id) => ({ _tag: "look", id, settled }), null),
        same: (at) =>
          source === null
            ? Effect.succeed(false)
            : ask(sames, (id) => ({ _tag: "same", id, at }), false),
      },
      makeRoom: (spots) =>
        Effect.sync(() => {
          clear = spots;
          const { x, y } = placed;
          place();
          return x !== placed.x || y !== placed.y;
        }),
      focus: Effect.sync(() => {
        if (window.isDestroyed()) return;
        window.show();
        window.focus();
        cue({ _tag: "focus" });
      }),
      cue: (what) => Effect.sync(() => cue(what)),
      leave: Effect.suspend(() => {
        for (const each of [window, marksWindow]) {
          if (each !== null && !each.isDestroyed()) each.hide();
        }
        // The page has the microphone, maybe with nothing to hear it yet. Only it can end what
        // hears the person at the service, which goes on otherwise.
        cue({ _tag: "hush" });
        if (listens === null) return Effect.void;
        return Deferred.await(listens).pipe(
          Effect.timeoutOption(HUSHES_WITHIN),
          Effect.andThen(Effect.sync(hushed)),
        );
      }),
      giveKeysBack: Effect.gen(function* () {
        if (window.isDestroyed() || !window.isFocused()) return;
        // Electron's `blur` puts the window behind the others on X11, where
        // the window manager gives the keys to the one before when it goes.
        if (LINUX) {
          window.hide();
          window.showInactive();
        } else {
          // On Windows, `blur` gives them to the window right under this one,
          // which among those kept over the others may be the taskbar. Under
          // those, it is the one the person was in.
          if (!MAC) window.setAlwaysOnTop(false);
          window.blur();
          if (!MAC) overAll(window);
        }
        yield* Effect.sleep(Duration.millis(10)).pipe(
          Effect.repeat({ while: () => !window.isDestroyed() && window.isFocused() }),
          Effect.timeoutOption(KEYS_WITHIN),
        );
      }),
      barNow: Effect.sync(() => ({
        area: barArea(),
        keys: !window.isDestroyed() && window.isFocused(),
      })),
    } satisfies ScreenWindows;
  });

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      ipcMain.on(IPC_CHANNELS.screenBarSaid, (event, said: unknown) => {
        const decoded = decodeSaid(said);
        if (Option.isNone(decoded)) return;
        if (from(event, live?.bar.window)) live?.said(decoded.value);
        else if (ahead !== null && from(event, ahead.window) && decoded.value._tag === "wanted")
          ahead.wanted = true;
      });
      ipcMain.on(IPC_CHANNELS.screenLooked, (event, looked: unknown) => {
        const decoded = decodeLooked(looked);
        if (from(event, live?.bar.window) && Option.isSome(decoded)) live?.looked(decoded.value);
      });
      ipcMain.on(IPC_CHANNELS.screenSame, (event, same: unknown) => {
        const decoded = decodeSame(same);
        if (from(event, live?.bar.window) && Option.isSome(decoded)) live?.same(decoded.value);
      });
      ipcMain.on(IPC_CHANNELS.screenNotes, (event, placed: unknown) => {
        const decoded = decodeNotes(placed);
        if (from(event, live?.marks) && Option.isSome(decoded)) live?.noted(decoded.value);
      });
      ipcMain.on(IPC_CHANNELS.screenMarksWanted, (event) => {
        if (from(event, live?.marks)) live?.sendMarks();
      });
    }),
    () =>
      Effect.sync(() => {
        ipcMain.removeAllListeners(IPC_CHANNELS.screenBarSaid);
        ipcMain.removeAllListeners(IPC_CHANNELS.screenLooked);
        ipcMain.removeAllListeners(IPC_CHANNELS.screenSame);
        ipcMain.removeAllListeners(IPC_CHANNELS.screenNotes);
        ipcMain.removeAllListeners(IPC_CHANNELS.screenMarksWanted);
        unprepare();
      }),
  );

  return {
    open,
    /** Makes the next run's bar ahead of it. */
    prepare: Effect.sync(prepare),
    /** Drops a bar made ahead: its page holds the app's storage open. */
    unprepare: Effect.sync(unprepare),
    /** Whether `contents` may have the screens: only the bar of an open run. */
    capturesScreens: (contents: WebContents) =>
      live !== null && !live.bar.window.isDestroyed() && contents === live.bar.window.webContents,
    /** Whether `window` is one of these. */
    owns: (window: BrowserWindow) =>
      window === live?.bar.window || window === live?.marks || window === ahead?.window,
  };
});
