// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type ComputerSystem,
  SCREEN_LINK_PROTOCOL_VERSION,
  type ScreenClientFrame,
  type ScreenHearing,
  type ScreenServerFrame,
} from "@j3-bots/contracts";
import { IPC_CHANNELS } from "@j3-bots/desktop-bridge";
import {
  type ScreenBarSaid,
  ScreenHome,
  ScreenOpen,
  type ScreenReading,
  type ScreenSpot,
} from "@j3-bots/desktop-bridge/screen";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { app, BrowserWindow, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import type { ServerLink } from "../browser/link.ts";
import { DesktopSettings } from "../settings.ts";
import { whenAway } from "./away.ts";
import { areaOn, contains, pointOn, type Size } from "./geometry.ts";
import type { PersonInput } from "./hands/hands.ts";
import { carriesPictures, type LinkEnd, openLink } from "./link.ts";
import { type Pixels, pixelsOf, readingIn, sameScreen } from "./reading.ts";
import { type Asked, makeRun, type NoPicture, type ScreenRun, type Seen } from "./run.ts";
import type { Reach, ScreenSystem } from "./system.ts";
import { placedOf, type ThingsPort } from "./things.ts";
import { openingPhase, problemPhase, type RunView } from "./view.ts";
import type { FromWindows, ScreenWindows } from "./windows.ts";

// A bot on this computer's screen (decision 0192): opened from the app's
// pages or by the global shortcut, one at a time, until the person closes the
// bar. The first time, the person is asked before anything is seen. What a
// run works with (the screen, the mouse and keyboard, the link to the server)
// is opened together and goes together: when any of it is lost, the bar says
// so, and the next request opens it all again.

const decodeHome = Schema.decodeUnknownOption(ScreenHome);
const decodeOpen = Schema.decodeUnknownOption(ScreenOpen);

/** How long after the person did something on the bar any input may still be that. */
const BAR_ECHO_MS = 400;
/** How long a press on another window takes at most to take the keys out of the bar. */
const KEYS_LEAVE = Duration.millis(120);
/** How long a window takes at most to be minimized, where the system does that. */
const MINIMIZES_WITHIN = Duration.seconds(1);
/** What the bar's page says without the person doing anything. */
const OF_ITSELF: ReadonlySet<ScreenBarSaid["_tag"]> = new Set([
  "wanted",
  "size",
  "blind",
  "listen",
  "mute",
  "unlisten",
  "piece",
  "voiced",
  "phrase",
]);

/** How often macOS is asked whether the person gave a permission meanwhile. */
const ASK_AGAIN = Duration.seconds(1);

/** How long the server is not asked again to be ready for a run: it stays so for longer (`codexServers.ts`). */
const READY_AGAIN_MS = 20 * 60_000;
/** How long it gets to answer, which takes it up to 20 s right after a start. What it readies then goes on without the link. */
const READY_WITHIN = Duration.seconds(30);

const systemOf = (platform: NodeJS.Platform): ComputerSystem =>
  platform === "win32" ? "windows" : platform === "darwin" ? "macos" : "linux";

const OPENING: RunView = {
  phase: openingPhase(false),
  balloon: null,
  hears: null,
  account: null,
  marks: [],
  drawing: [],
  cursor: null,
};

/** Why a run could not begin, or ended by itself. */
class RunEnded extends Schema.TaggedError<RunEnded>()("ScreenRunEnded", {
  problem: Schema.Literals([
    "offline",
    "insecure",
    "no-account",
    "chosen-account",
    "capture",
    "control",
    "declined",
    "update",
    "bot",
  ]),
}) {}

const END_PROBLEMS: Readonly<Record<LinkEnd, RunEnded["problem"]>> = {
  revoked: "offline",
  version: "update",
  replaced: "offline",
  dropped: "offline",
};

/** How this computer lets a bot on its screen, and shows it there. */
export interface ScreenHere {
  readonly system: ScreenSystem;
  /** Opens a run's windows on the screen `near` is on. */
  readonly openWindows: (
    near: ScreenSpot | null,
    heard: (what: FromWindows) => void,
  ) => Effect.Effect<ScreenWindows, never, Scope.Scope>;
  /** Readies the next run's windows, so that it opens at once. */
  readonly prepare: Effect.Effect<void>;
}

export interface ScreenOptions {
  readonly fromApp: (event: IpcMainEvent | IpcMainInvokeEvent) => boolean;
  /** The server the app is signed in to, as the device it is there. */
  readonly serverLink: SubscriptionRef.SubscriptionRef<ServerLink | null>;
  readonly here: Effect.Effect<ScreenHere>;
  /** Whether `window` is one a run opened. */
  readonly ownsWindow: (window: BrowserWindow) => boolean;
  /** Whether `window` stays where it is during a run: a recording's own controls. */
  readonly staysInSight: (window: BrowserWindow) => boolean;
  /** J3 Browser's windows, which a bot may use like any other app's, but for the private ones. */
  readonly browserWindows: () => ReadonlyArray<{
    readonly window: BrowserWindow;
    readonly private: boolean;
  }>;
  /** Whether `window` comes and goes by itself: it is put away, never minimized. */
  readonly comesAndGoes: (window: BrowserWindow) => boolean;
  /** Puts those windows away, by their own way out: done once none is on the screen. */
  readonly putAway: Effect.Effect<void>;
  /** Shows the main window: what the shortcut does while there is no bot to open. */
  readonly showMain: () => void;
  /** Called once a bot has left the screen. */
  readonly left: () => void;
}

/** A request one of the app's pages handed over, which is told once whether the bot began on it. */
interface Handed {
  readonly asked: Asked;
  readonly answer: (taken: boolean) => void;
}

/** A bot the person put on the screen, from when they asked for it until they close its bar. */
interface Opened {
  readonly to: NonNullable<ScreenHome>;
  /** What a page handed over, until the bot begins on it or never will. */
  handed: Handed | null;
  /** Asks for what a page hands over, or with nothing puts the keys in the bar, once that is there. */
  again: (handed: Handed | null) => void;
}

/** Tells the page whose request `opened` still holds what became of it. */
const settle = (opened: Opened, taken: boolean) => {
  opened.handed?.answer(taken);
  opened.handed = null;
};

/** Whether both are the same bot of the same server. */
const isSame = (one: NonNullable<ScreenHome>, other: NonNullable<ScreenHome>) =>
  one.bot.id === other.bot.id && one.pairing === other.pairing;

const nothingRead = { placed: [], whole: false };

const inSight = (window: BrowserWindow) =>
  !window.isDestroyed() && window.isVisible() && !window.isMinimized();

export const serve = Effect.fn("desktop.screen")(function* (options: ScreenOptions) {
  const settings = yield* DesktopSettings;
  const context = yield* Effect.context<never>();
  const runFork = Effect.runForkWith(context);

  let home: ScreenHome = null;
  let open: Opened | null = null;
  /** Whether one has the screen, which it lets go of a moment after it was closed. */
  let holding = false;

  /** The app's own windows in sight, but for the run's and the browser's. */
  const ownInSight = () => {
    const browser = new Set(options.browserWindows().map(({ window }) => window));
    return BrowserWindow.getAllWindows().filter(
      (window) => inSight(window) && !options.ownsWindow(window) && !browser.has(window),
    );
  };

  /** The last time the windows that come and go were put away, over once they have gone. */
  let going: Fiber.Fiber<void> | null = null;
  const putAway = () => {
    going = runFork(options.putAway);
  };
  /** Waits for that, however it began: a request to the bot already here puts them away too. */
  const gone = Effect.suspend(() =>
    going === null ? Effect.void : Effect.asVoid(Fiber.await(going)),
  );

  /**
   * Minimizes the app's windows as a bot comes: they stay so, in the taskbar
   * or the dock, until the person or the bot opens them. One the system leaves in
   * sight, as macOS does in full screen, is hidden instead, and comes back after.
   * Those that come and go leave meanwhile (`gone`).
   */
  const outOfTheWay = Effect.gen(function* () {
    const hidden = new Set<BrowserWindow>();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const window of hidden) {
          if (!window.isDestroyed() && !window.isVisible()) window.showInactive();
        }
      }),
    );
    const minimize = (window: BrowserWindow) =>
      Effect.callback<void>((resume) => {
        const minimized = () => resume(Effect.void);
        window.once("minimize", minimized);
        window.minimize();
        return Effect.sync(() => window.off("minimize", minimized));
      }).pipe(
        Effect.timeoutOrElse({
          duration: MINIMIZES_WITHIN,
          orElse: () =>
            Effect.sync(() => {
              if (!inSight(window)) return;
              hidden.add(window);
              window.hide();
              // Shown again meanwhile, whether it is in sight is the person's doing.
              window.once("show", () => hidden.delete(window));
            }),
        }),
      );
    const scope = yield* Effect.scope;
    putAway();
    const windows = ownInSight().filter(
      (window) => !options.staysInSight(window) && !options.comesAndGoes(window),
    );
    yield* Effect.forEach(windows, (window) => Effect.forkIn(minimize(window), scope), {
      discard: true,
    });
  });

  /** The link to the person's server, as the bot there is to know this computer. */
  const linkTo = Effect.fn("screen.linkTo")(function* (link: {
    readonly to: NonNullable<ScreenHome>;
    readonly agreed: boolean;
    readonly acts: boolean;
    readonly draws: boolean;
    readonly heard: (frame: ScreenServerFrame) => void;
    readonly ended: (end: LinkEnd) => void;
  }) {
    const server = yield* SubscriptionRef.get(options.serverLink);
    if (server === null || server.device !== link.to.pairing) {
      return yield* new RunEnded({ problem: "offline" });
    }
    if (!carriesPictures(server.server)) return yield* new RunEnded({ problem: "insecure" });
    return yield* openLink({
      origin: server.server,
      token: server.token,
      hello: {
        type: "hello",
        protocol: SCREEN_LINK_PROTOCOL_VERSION,
        botId: link.to.bot.id,
        system: systemOf(process.platform),
        agreed: link.agreed,
        acts: link.acts,
        draws: link.draws,
      },
      heard: (frame) => Effect.sync(() => link.heard(frame)),
      ended: (end) => Effect.sync(() => link.ended(end)),
    }).pipe(Effect.mapError(() => new RunEnded({ problem: "offline" })));
  });

  /** One bot on the screen, from the bar's opening to its close. */
  const onScreen = Effect.fn("screen.onScreen")(function* (opened: Opened) {
    const { to } = opened;
    const { bot } = to;
    const { system, openWindows } = yield* options.here;
    yield* outOfTheWay;
    const events = yield* Queue.unbounded<FromWindows>();
    const windows = yield* openWindows(yield* system.pointer, (what) => {
      Queue.offerUnsafe(events, what);
    });
    yield* Effect.addFinalizer(() => windows.leave);

    /** What the bot can do here: what the system promises, until its hands are open. */
    let able = { acts: system.acts, escapeStops: system.escapeStops };
    let view = OPENING;
    /** The last picture, and how much there is to read on it once a note has asked. */
    let seen: {
      readonly picture: Seen["picture"];
      readonly pixels: Pixels;
      reading: ScreenReading | null;
    } | null = null;
    const readingNow = () => {
      if (seen === null) return null;
      seen.reading ??= readingIn(seen.pixels.bytes, seen.pixels);
      return seen.reading;
    };
    const showBar = () => {
      const { marks: _marks, drawing: _drawing, cursor: _cursor, ...bar } = view;
      runFork(windows.bar({ ...bar, bot, ...able }));
    };
    const show = (next: RunView) => {
      const drawn =
        next.marks !== view.marks || next.drawing !== view.drawing || next.cursor !== view.cursor;
      view = next;
      // The frames first: the bar goes beside the one it asks about.
      if (drawn && windows.draws) {
        const { marks, drawing, cursor } = next;
        runFork(
          windows.marks({
            bot,
            marks,
            drawing,
            cursor,
            reading: marks.length > 0 ? readingNow() : null,
          }),
        );
      }
      showBar();
    };

    let run: ScreenRun | null = null;
    /** Tells the server something on the link the run is on. */
    const nothingSaid = (_frame: ScreenClientFrame) => Effect.void;
    let say = nothingSaid;
    /** The last request, until it is finished or stopped, and whether it still waits for a run. */
    let wish: Asked | null = null;
    let waits = false;
    let typing = false;
    /** When the person last did something on the bar. */
    let onBarAt = Number.NEGATIVE_INFINITY;
    /** Ends the work there is because the screen went out of sight. */
    let blinded = () => {};

    const person = (input: PersonInput) => {
      // While the bot has the pointer, where it is says nothing of what the person used.
      if (input === "moved" || input === "escaped" || run?.pointing() === true) {
        run?.person(input);
        return;
      }
      runFork(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const at = yield* system.pointer;
          const { area, keys } = yield* windows.barNow;
          if (at !== null && area !== null && contains(area, at)) return;
          // The system does not say where it was: the key that sent a request, let go of.
          if (input === "stirred" && now - onBarAt < BAR_ECHO_MS) return;
          if (keys) {
            // A key pressed in the bar, or a press that is taking the keys to another window.
            yield* Effect.sleep(KEYS_LEAVE);
            if ((yield* windows.barNow).keys) return;
            // The bar gave them back itself, once what the person did there was done.
            if ((yield* Clock.currentTimeMillis) - onBarAt < BAR_ECHO_MS) return;
          }
          run?.person(input);
        }),
      );
    };

    /** A private window of J3 Browser shows. */
    const secret = () => options.browserWindows().some((one) => one.private && inSight(one.window));

    const look = Effect.fn("screen.look")(function* (reach: Reach, settled: boolean) {
      if (secret()) return "private" satisfies NoPicture;
      yield* gone;
      const looked = yield* reach.look(settled);
      // One may have come while the screen settled.
      if (secret()) return "private" satisfies NoPicture;
      if (looked === null) return "capture" satisfies NoPicture;
      const bounds = yield* windows.screen;
      const { area } = yield* windows.barNow;
      const bar = area === null || !system.ownInPictures ? null : areaOn(area, bounds, looked);
      const pixels = pixelsOf(looked.jpeg);
      if (pixels === null) return "capture" satisfies NoPicture;
      if (
        seen === null ||
        !Equal.equals(seen.picture.bar, bar) ||
        !sameScreen(seen.pixels, pixels, bar)
      ) {
        seen = { picture: { ...looked, bar }, pixels, reading: null };
      }
      // Kept by an act, where it is was the bot's choice, not the person's.
      const kept = reach.hands !== null && (yield* reach.hands.keeps);
      const at = kept ? null : yield* system.pointer;
      return {
        picture: seen.picture,
        pointer: at === null ? null : pointOn(at, bounds, looked),
      } satisfies Seen;
    });

    /** Whether what a run works with is there, or on its way. */
    let working = false;
    /** What a run works with, all of it, until any of it is lost. */
    const work = Effect.gen(function* () {
      const lost = yield* Deferred.make<never, RunEnded>();
      const loseBy = (problem: RunEnded["problem"]) =>
        Deferred.doneUnsafe(lost, Effect.fail(new RunEnded({ problem })));
      blinded = () => loseBy("capture");
      const frames = yield* Queue.unbounded<ScreenServerFrame>();
      const openAs = (acts: boolean) =>
        linkTo({
          to,
          agreed: true,
          acts,
          draws: windows.draws,
          heard: (frame) => {
            Queue.offerUnsafe(frames, frame);
            // There is no run behind such a link, and never will be.
            if (frame.type === "refused") loseBy(frame.reason);
          },
          ended: (end) => loseBy(END_PROBLEMS[end]),
        });
      const firstLink = yield* Scope.fork(yield* Effect.scope);
      const [reach, linked] = yield* Effect.all(
        [
          system.reach({
            windows,
            person,
            asks: () => show({ ...view, phase: openingPhase(waits, true) }),
            lost: loseBy,
          }),
          Scope.provide(openAs(system.acts), firstLink),
        ],
        { concurrency: 2 },
        // The person is not kept at GNOME's dialog for a run there will not be.
      ).pipe(Effect.raceFirst(Deferred.await(lost)));
      if (typeof reach === "string") return yield* new RunEnded({ problem: reach });
      able = { acts: reach.hands !== null, escapeStops: reach.hands?.hearsEscape ?? false };
      let link = linked;
      if (able.acts !== system.acts) {
        // The hands did not open: the bot was told they would.
        yield* Scope.close(firstLink, Exit.void);
        yield* Queue.clear(frames);
        link = yield* openAs(able.acts);
      }

      let bounds = yield* windows.screen;
      const reads = reach.hands?.reads;
      const things: ThingsPort | null =
        reads === undefined
          ? null
          : {
              on: Effect.fn("screen.things")(function* (picture: Size) {
                // Not read either, as no picture is taken of it.
                if (secret()) return nothingRead;
                const { things, whole } = yield* reads.things;
                if (secret()) return nothingRead;
                // The screen in the units the things are placed in.
                const from = reach.systemPoint({ x: 0, y: 0 }, bounds);
                const to = reach.systemPoint({ x: bounds.width, y: bounds.height }, bounds);
                const on = { ...from, width: to.x - from.x, height: to.y - from.y };
                const placed = placedOf(things, on, picture);
                return { placed, whole: whole && placed.length > 0 };
              }),
              namesAt: (at) => reads.namesAt(reach.systemPoint(at, bounds)),
            };
      const current = yield* makeRun({
        say: link.say,
        hands: reach.hands,
        screen: () => bounds,
        look: (settled) =>
          windows.screen.pipe(
            Effect.andThen((now) => {
              bounds = now;
              return look(reach, settled);
            }),
          ),
        same: reach.same,
        things,
        systemPoint: (at) => reach.systemPoint(at, bounds),
        barAt: Effect.fn("screen.barAt")(function* (spots: ReadonlyArray<ScreenSpot>) {
          const { area } = yield* windows.barNow;
          return (
            area !== null &&
            spots.some((spot) => contains(area, { x: spot.x + bounds.x, y: spot.y + bounds.y }))
          );
        }),
        barKeys: windows.barNow.pipe(Effect.map(({ keys }) => keys)),
        makeRoom: windows.makeRoom,
        giveKeysBack: windows.giveKeysBack,
        draws: windows.draws,
        ownInPictures: system.ownInPictures,
        show: (next) => {
          const { phase } = next;
          // Done with, or taken back: asking again is not to do it once more.
          const waitsForOne = phase._tag === "opening" && !phase.asked;
          if (phase._tag === "working") settle(opened, true);
          if (phase._tag === "ready" || phase._tag === "stopped" || waitsForOne) {
            wish = null;
            settle(opened, false);
          }
          show(next);
        },
        unfinished: (asked) => {
          wish = asked;
        },
        leave: () => {
          Queue.offerUnsafe(events, { _tag: "gone" });
        },
        unsaid: () => {
          runFork(windows.cue({ _tag: "unsaid" }));
        },
      });
      run = current;
      say = link.say;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          run = null;
          say = nothingSaid;
        }),
      );
      current.typing(typing);
      if (waits && wish !== null) current.ask(wish);
      waits = false;
      yield* Queue.take(frames).pipe(
        Effect.tap((frame) => {
          // The bar's page has the microphone: how it goes is told there too.
          switch (frame.type) {
            case "listening": {
              const { id, account, answer } = frame;
              return windows.cue({ _tag: "listening", id, account, answer });
            }
            case "deaf":
              return windows.cue({ _tag: "deaf", id: frame.id, reason: frame.reason });
            case "phrase":
              return frame.text === ""
                ? Effect.void
                : windows.cue({ _tag: "worded", id: frame.id });
            default:
              return Effect.void;
          }
        }),
        Effect.map(current.heard),
        Effect.forever,
        Effect.forkScoped,
      );
      yield* Deferred.await(lost).pipe(
        Effect.catch(({ problem }) =>
          Effect.sync(() => {
            // Said before all of it is closed: what the person asks for from now on opens it again.
            working = false;
            run = null;
            say = nothingSaid;
            current.fail(problem);
          }),
        ),
      );
    }).pipe(
      Effect.scoped,
      Effect.catch(({ problem }) =>
        Effect.sync(() => {
          working = false;
          waits = false;
          show({
            ...view,
            phase: problemPhase(problem),
            hears: null,
            marks: [],
            drawing: [],
            cursor: null,
          });
        }),
      ),
    );
    const worker = yield* FiberHandle.make<void>();
    /** Begins the work there is not: what was lost, or never was. */
    const begin = Effect.suspend(() => {
      if (working) return Effect.void;
      working = true;
      show({ ...view, phase: openingPhase(waits) });
      const before = Option.getOrNull(FiberHandle.getUnsafe(worker));
      // The work before may still be letting go of the screen.
      const closed = before === null ? Effect.void : Effect.uninterruptible(Fiber.await(before));
      return FiberHandle.run(worker, Effect.andThen(closed, work));
    });

    const ask = Effect.fnUntraced(function* (next: Asked) {
      if (opened.handed?.asked !== next) settle(opened, false);
      wish = next;
      if (run !== null) {
        run.ask(next);
        return;
      }
      waits = true;
      // They have yet to let it begin.
      if (view.phase._tag === "consent") return;
      if (!working) return yield* begin;
      show({
        ...view,
        phase: openingPhase(true, view.phase._tag === "opening" && view.phase.asks),
      });
    });
    opened.again = (handed) => {
      if (handed === null) {
        runFork(windows.focus);
        return;
      }
      settle(opened, false);
      opened.handed = handed;
      runFork(ask(handed.asked));
    };
    if (opened.handed !== null) {
      wish = opened.handed.asked;
      waits = true;
    }
    /** Stops the bot, or takes back what still waits for it. */
    const stop = () => {
      if (run !== null) return run.stop();
      if (!waits) return;
      waits = false;
      wish = null;
      settle(opened, false);
      if (view.phase._tag === "opening") {
        show({ ...view, phase: openingPhase(false, view.phase.asks) });
      }
    };

    // --- The first time: what the bot will see and use, and what macOS needs.
    const asking = yield* FiberHandle.make<void>();
    let needs = system.needs();
    let hears: ScreenHearing | null = null;
    const showConsent = (account = view.account) =>
      show({ ...view, account, phase: { _tag: "consent", needs, hears } });
    /** Asks who the pictures and the sound will go to, which only the server knows. */
    const nameAccount = Effect.gen(function* () {
      yield* linkTo({
        to,
        agreed: false,
        acts: system.acts,
        draws: windows.draws,
        heard: (frame) => {
          if (frame.type !== "ready") return;
          ({ hears } = frame);
          showConsent(frame.account);
        },
        ended: () => {},
      });
      return yield* Effect.never;
    }).pipe(Effect.scoped, Effect.ignore);
    const consent = Effect.gen(function* () {
      showConsent();
      // They read for longer than it takes.
      yield* system.prepare;
      yield* Effect.forkChild(nameAccount);
      while (true) {
        yield* Effect.sleep(ASK_AGAIN);
        const now = system.needs();
        if (now.length === needs.length) continue;
        needs = now;
        showConsent();
      }
    });
    const agreed = Effect.gen(function* () {
      if (system.needs().length > 0) return;
      yield* FiberHandle.clear(asking);
      yield* settings
        .update((current) => ({ ...current, screenAgreed: true }))
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning("Saving that a bot may use the screen failed", error),
          ),
        );
      yield* begin;
    });

    const said = (what: ScreenBarSaid) => {
      switch (what._tag) {
        case "agree":
          return agreed;
        case "allow":
          return Effect.sync(() => system.allow(what.permission));
        case "write":
          return ask({ text: what.text, offer: null });
        case "listen": {
          const { id, offer, language } = what;
          run?.spoken({ _tag: "begins", live: offer !== null });
          return offer === null ? Effect.void : say({ type: "listen", id, offer, language });
        }
        case "mute":
          return Effect.sync(() => run?.spoken({ _tag: "mutes" }));
        case "unlisten":
          run?.spoken({ _tag: "ends" });
          return say({ type: "unlisten" });
        case "piece":
        case "voiced":
          return Effect.sync(() => run?.spoken(what));
        case "phrase":
          run?.spoken({ _tag: "recorded", seconds: what.seconds, behind: what.behind });
          return say({ type: "phrase", id: what.id, wav: what.wav });
        case "again":
          return wish === null ? begin : ask(wish);
        case "answer":
          return Effect.sync(() => run?.answer(what.yes));
        case "did":
          return Effect.sync(() => run?.did());
        case "stop":
          return Effect.sync(stop);
        case "typing":
          return Effect.sync(() => {
            typing = what.on;
            run?.typing(what.on);
          });
        case "dismiss":
          return Effect.sync(() => {
            if (run === null) show({ ...view, balloon: null });
            else run.dismiss();
          });
        case "blind":
          return Effect.sync(() => blinded());
        // The windows' own.
        case "wanted":
        case "size":
        case "drag":
        case "close":
          return Effect.void;
      }
    };

    // The screen is out of the person's sight: the bot does nothing on it, and hears nothing.
    const away = () => {
      if (run === null) stop();
      else run.away();
    };
    yield* whenAway(() => {
      away();
      runFork(windows.cue({ _tag: "hush" }));
    });

    if ((yield* settings.get).screenAgreed && system.needs().length === 0) yield* begin;
    else yield* FiberHandle.run(asking, consent);
    while (true) {
      const event = yield* Queue.take(events);
      if (event._tag === "gone" || event.said._tag === "close") {
        // What is asked for from now on opens another.
        if (open === opened) open = null;
        // At once: all there is to let go of takes a moment.
        away();
        yield* windows.leave;
        return;
      }
      if (!OF_ITSELF.has(event.said._tag)) onBarAt = yield* Clock.currentTimeMillis;
      yield* said(event.said);
    }
  });

  // --- Ahead of a run: the server readies the AI it would run on, which takes seconds.
  const readying = yield* FiberHandle.make<void>();
  /** The last bot it was readied for, and when. */
  let readied: { readonly to: NonNullable<ScreenHome>; readonly at: number } | null = null;
  const readyServer = Effect.gen(function* () {
    const to = home;
    if (!(yield* settings.get).screenAgreed || to === null || open !== null || holding) return;
    const now = yield* Clock.currentTimeMillis;
    if (readied !== null && isSame(readied.to, to) && now - readied.at < READY_AGAIN_MS) return;
    // The page may tell of the bot before the app is linked to its server.
    yield* SubscriptionRef.changes(options.serverLink).pipe(
      Stream.filter((server) => server?.device === to.pairing),
      Stream.runHead,
    );
    const answered = yield* Deferred.make<void>();
    const answer = () => {
      Deferred.doneUnsafe(answered, Effect.void);
    };
    // Not agreed to: no run begins on it, and the model is told nothing.
    yield* linkTo({
      to,
      agreed: false,
      acts: false,
      draws: false,
      heard: ({ type }) => {
        // Only then: one that could not be asked is asked again at the next focus.
        if (type === "ready") readied = { to, at: now };
        if (type === "ready" || type === "refused") answer();
      },
      ended: answer,
    });
    yield* Deferred.await(answered);
    // A run finds out by itself what this did not get.
  }).pipe(Effect.scoped, Effect.timeoutOption(READY_WITHIN), Effect.ignore);
  const readyAhead = () => {
    runFork(FiberHandle.run(readying, readyServer, { onlyIfMissing: true }));
  };

  const running = yield* FiberHandle.make<void>();
  // One opening at a time: the one before has let go of everything first.
  const changing = yield* Semaphore.make(1);
  const openOn = (to: NonNullable<ScreenHome>, handed: Handed | null) => {
    if (open !== null && isSame(open.to, to)) {
      open.again(handed);
      return;
    }
    const opened: Opened = {
      to,
      handed,
      again: (next) => {
        if (next === null) return;
        settle(opened, false);
        opened.handed = next;
      },
    };
    open = opened;
    const run = Effect.suspend(() => {
      holding = true;
      return Effect.scoped(onScreen(opened));
    });
    runFork(
      changing.withPermits(1)(
        Effect.gen(function* () {
          yield* FiberHandle.clear(readying);
          yield* FiberHandle.clear(running);
          const fiber = yield* FiberHandle.run(running, run);
          // Not in the run itself, which may be closed before it began.
          fiber.addObserver(() => {
            holding = false;
            if (open === opened) open = null;
            settle(opened, false);
            options.left();
          });
        }),
      ),
    );
  };

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      ipcMain.on(IPC_CHANNELS.screenHome, (event, report: unknown) => {
        const decoded = decodeHome(report);
        if (!options.fromApp(event) || Option.isNone(decoded)) return;
        home = decoded.value;
        if (home === null) return;
        runFork(
          settings.get.pipe(
            Effect.andThen(({ screenAgreed }) =>
              // A run may open any time.
              screenAgreed && open === null
                ? Effect.andThen(options.here, ({ prepare }) => prepare)
                : Effect.void,
            ),
          ),
        );
        readyAhead();
      });
      app.on("browser-window-focus", readyAhead);
      ipcMain.handle(IPC_CHANNELS.openScreen, (event, request: unknown) => {
        const decoded = decodeOpen(request);
        if (!options.fromApp(event) || Option.isNone(decoded)) return false;
        // At once, so the page that asked goes out before the bar comes in.
        putAway();
        const { bot, pairing, asks } = decoded.value;
        if (asks === null) {
          openOn({ bot, pairing }, null);
          return false;
        }
        return new Promise<boolean>((answer) => {
          openOn({ bot, pairing }, { asked: asks, answer });
        });
      });
    }),
    () =>
      Effect.sync(() => {
        app.off("browser-window-focus", readyAhead);
        ipcMain.removeAllListeners(IPC_CHANNELS.screenHome);
        ipcMain.removeHandler(IPC_CHANNELS.openScreen);
      }),
  );

  return {
    /** What the global shortcut does: puts the primary bot on the screen, or the keys in its bar. */
    summon: () => {
      if (open !== null) open.again(null);
      else if (home === null) options.showMain();
      else openOn(home, null);
    },
    /** Whether a bot is on the screen, on its way there or still leaving it. */
    open: () => open !== null || holding,
    /** Takes the bot off the screen, once nothing of it is left. */
    close: changing.withPermits(1)(FiberHandle.clear(running)),
  };
});
