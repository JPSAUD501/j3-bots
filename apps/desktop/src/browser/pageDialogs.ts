// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LeavingCheck } from "@j3-bots/browser";
import type { DesktopPageDialog } from "@j3-bots/desktop-bridge";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { Session, WebContents } from "electron";

// What a tab's page has the person answer before it goes on: its alert() and
// confirm(), and its `beforeunload`, the check before leaving a page with
// work not saved. The window draws each over the page, naming the site, and a
// bot on the tab may answer it through its tools.
//
// Electron 44 draws the first two itself, in a system dialog over the whole
// window with no site on it, whichever tab asks, and leaves it up when a bot
// answers through the debugger. Its handler is a listener of the page's
// `-run-dialog`, an event its documentation leaves out: ours takes its place.
// `prompt()` it replaces in every page with a function that throws, before
// any of this hears of it, so a tab has none.
//
// A `beforeunload` that objects is told as `will-prevent-unload`, which must
// be answered within the event: the page stays, the person is asked, and,
// once they say so, what was to happen is asked for again with the page's
// objection passed over. What that was, the page's debugger said just before
// (verified on Linux, Electron 44): `Page.frameRequestedNavigation` for a
// navigation of the page's own, `Page.frameStartedNavigating` for one the
// browser began, back and forward included, and nothing for a page closing
// itself. Some go on unasked or stay, as they cannot be asked for again as
// they were: a form sent with POST, whose body no one tells, is sent; a frame
// of another site taking the whole tab elsewhere, or one the browser takes
// back or forward by itself, leaves the page where it is.
//
// Chromium waits without end on a page that hangs, as every tab has a
// debugger, and on one its own alert holds. So where the person or a bot has
// the page go, its alerts come to nothing from then on, and a script that
// keeps it from answering is stopped.

/**
 * Where a tab is sent to ask its page whether it may close: an address the
 * browser answers with 204 No Content, which takes no page anywhere, so the
 * page's own check runs and the page stays as it was, whatever the answer.
 */
const LEAVING_SCHEME = "j3-leaving";
const LEAVING_URL = `${LEAVING_SCHEME}://ask/`;

/** Whether `url` is the one a tab asks its page at whether it may close, no navigation of the person's or the page's. */
export const asksToLeave = (url: string) => url.startsWith(`${LEAVING_SCHEME}:`);

/** Has `session` answer the address its tabs ask their pages at. */
export const serveLeaving = (session: Session) => {
  if (session.protocol.isProtocolHandled(LEAVING_SCHEME)) return;
  session.protocol.handle(LEAVING_SCHEME, () => new Response(null, { status: 204 }));
};

/** How long a page may take to say whether it may be left, closed or gone from. */
const PAGE_ANSWER_MS = 2_000;
/** How long a page then has to run anything at all, before the script that holds it is stopped. */
const PAGE_ALIVE_MS = 500;

/** How many alerts a page on its way out may show unseen before its script is stopped: more is a loop, which holds it. */
const MOST_UNSEEN = 10;

/** One thing the page is made to do to go somewhere. */
interface Step {
  readonly start: () => void;
  /** Told where the page goes elsewhere, or closes, before this began. */
  readonly dropped: () => void;
}
/** Somewhere the page is made to go: what was asked for while it was held begins together, in order. */
interface Go {
  /** The address to show meanwhile, or `null` where the page's own stays. */
  to: string | null;
  readonly steps: Array<Step>;
}

/** No one waits to hear that a navigation never began. */
const unheard = () => undefined;

/** The longest message of a page's shown. */
const MAX_MESSAGE = 5_000;

/** What the browser began to load in a frame, told before the page's check. */
const decodeStarted = Schema.decodeUnknownOption(
  Schema.Struct({ frameId: Schema.String, url: Schema.String, navigationType: Schema.String }),
);
/** What a page's own link, script or form asked to load in a frame, told before the page's check. */
const decodeRequested = Schema.decodeUnknownOption(
  Schema.Struct({
    frameId: Schema.String,
    url: Schema.String,
    reason: Schema.String,
    disposition: Schema.String,
  }),
);
const decodeFrame = Schema.decodeUnknownOption(Schema.Struct({ frameId: Schema.String }));
const decodeOpening = Schema.decodeUnknownOption(Schema.Struct({ type: Schema.String }));
const decodeDetached = Schema.decodeUnknownOption(Schema.Struct({ sessionId: Schema.String }));
const decodeWorld = Schema.decodeUnknownOption(
  Schema.Struct({ executionContextId: Schema.Finite }),
);

/** What was to happen to the page as it objected. */
type Going =
  /** The tab asks whether it may close. */
  | { readonly _tag: "close" }
  | { readonly _tag: "load"; readonly url: string }
  | { readonly _tag: "reload"; readonly skipCache: boolean }
  /** Back or forward, to the page at `url`: the history's entry `at`, where that is known. */
  | { readonly _tag: "history"; readonly url: string; readonly at?: number }
  /** A frame of the page goes by the page's own doing: `session` is the debugger's for the frame, "" for the page's. */
  | {
      readonly _tag: "frame";
      readonly session: string;
      readonly frame: string;
      readonly url: string;
      readonly reload: boolean;
    }
  /** The page sends a form with a body, which no one could send again. */
  | { readonly _tag: "sent" }
  /** The page closes its own tab. */
  | { readonly _tag: "closesItself" };

/**
 * Who asks a page to go somewhere from outside of it: the person in the app, `typed` where it is to
 * an address they gave with no scheme, or a bot.
 */
export type Asker = "person" | "typed" | "bot";

/** Where the page goes, and who asked, or `null` where a page did: its own, or another's. */
interface Way {
  readonly to: Going;
  readonly asked: Asker | null;
}

/** The kinds of navigation that leave the page where it is, and never check with it. */
const WITHIN = new Set(["sameDocument", "historySameDocument"]);

const startedAs = (url: string, type: string): Going => {
  if (asksToLeave(url)) return { _tag: "close" };
  if (type === "reload" || type === "reloadBypassingCache")
    return { _tag: "reload", skipCache: type === "reloadBypassingCache" };
  return type.startsWith("history") ? { _tag: "history", url } : { _tag: "load", url };
};

/**
 * What `-run-dialog` hands its listener: the page's words, and the site of
 * the frame that speaks, which may be another one's within the page. A
 * sandboxed frame has no site to name (its origin is "null"), and is no less
 * another's for it.
 */
const saidIn = (info: unknown, page: Electron.WebFrameMain) => {
  if (typeof info !== "object" || info === null) return null;
  const kind = "dialogType" in info ? info.dialogType : undefined;
  const message = "messageText" in info ? info.messageText : undefined;
  if ((kind !== "alert" && kind !== "confirm") || typeof message !== "string") return null;
  const frame = "frame" in info ? info.frame : undefined;
  const speaker = typeof frame === "object" && frame !== null ? frame : {};
  const origin = "origin" in speaker && typeof speaker.origin === "string" ? speaker.origin : "";
  const site = URL.parse(origin)?.host ?? "";
  const embedded =
    "parent" in speaker && speaker.parent !== null && (site === "" || origin !== page.origin);
  return { kind, message: message.slice(0, MAX_MESSAGE), site, embedded } as const;
};

/** What this needs of the tab whose page it is. */
export interface PageDialogsOptions {
  /** What the page asks changed. */
  readonly changed: () => void;
  /** Whether a link to `url` opens another app, and so leaves the page where it is. */
  readonly opensApp: (url: string) => boolean;
  /** The person in the app, or a bot, is about to have the page go somewhere, again. */
  readonly askNavigation: (by: Asker) => void;
  /** Who asked for the navigation that starts next, until it is taken; `null` for no one. */
  readonly navigationAsked: () => Asker | null;
  /** Who asked for the navigation the page objected to; forgets it. */
  readonly takeNavigationAsked: () => Asker | null;
  readonly mintId: () => string;
}

/** What one tab's page asks, and whether the page may be left. */
export interface PageDialogs {
  /** What the page waits on now. */
  readonly shown: () => DesktopPageDialog | null;
  /** Answers `id`, when it still waits: OK, or leaving the page, when `accept`. */
  readonly answer: (id: string, accept: boolean) => void;
  /** The check before leaving the page, as the driver tells it to a bot and to a viewer elsewhere. */
  readonly leaving: LeavingCheck;
  /**
   * Someone used the page: only then is its check heard, as in Chrome. The
   * driver's reading of a page looks like use to Chromium, so its own rule
   * does not hold here.
   */
  readonly used: () => void;
  /** Whether closing the tab must ask its page first: someone used it since it last said it may close. */
  readonly asksFirst: () => boolean;
  /**
   * Whether the tab may close: the page has nothing to say against it, or
   * the person closes it all the same, or it does not answer in time.
   * `objected` is told while the person is asked, for them to see the tab.
   */
  readonly mayClose: (objected: () => void) => Effect.Effect<boolean>;
  /** Whether the person is asked now whether the tab may close. */
  readonly askedToClose: () => boolean;
  /**
   * The tab stays open after all, though the person is still asked or its
   * page could close: it is asked again the next time, and goes on to where
   * it was going when asked.
   */
  readonly stays: () => void;
  /**
   * Whether the page would object to its tab closing now, waits on an answer
   * already, was just let go by one, or is sending a form: asked of the page
   * alone, with no one there to tell. One that does not answer in time counts
   * as holding work.
   */
  readonly holdsWork: Effect.Effect<boolean>;
  /**
   * Has the page go somewhere by `start`: as the person asked in the app, or a bot. The person
   * who takes it elsewhere keeps its tab open. Begins once the page answers, a moment later at
   * most, and what holds it is stopped. Asked again meanwhile, each begins in its turn, as two
   * presses of back do.
   */
  readonly go: (by: Asker, to: string | null, start: () => void, dropped?: () => void) => void;
  /** Where the page is made to go, from when it is asked for until it starts or the page objects. */
  readonly heading: () => { readonly to: string | null } | null;
  /** Stops the page's load, and what it was made to go to, begun or not. */
  readonly stop: () => void;
  /** Loads the page again whatever it says. */
  readonly reload: () => void;
  /**
   * What has the page on its way: the person or a bot who asked; the page itself, by a link or a
   * script, which is had to go elsewhere from there as well; a form it sent; or another page, an
   * extension or the page's own history, none of which could be had to do it again. `null` while
   * it goes nowhere.
   */
  readonly led: () => Asker | "page" | "form" | "other" | null;
  /**
   * Has the page go on to `url` in place of where it is on its way to, a turn later, the same way:
   * by the page's own doing where that is what takes it, so the site hears who asked. What it has
   * to say against being left was heard already. One no one asked for stays so: its address
   * shows only once it comes.
   */
  readonly goOn: (url: string) => void;
  /** Whether an alert or a confirm of the page's now is answered no at once, shown to no one. */
  readonly speaksUnseen: () => boolean;
  /**
   * Which frame the debugger names the page's own by, once the tab can be shown: an alert before
   * that would hold a page no one sees, and its opener with it.
   */
  readonly mainFrame: (id: string) => void;
}

/** The page is asked whether its tab may close, and the answer is awaited. */
interface Closing {
  readonly answer: Deferred.Deferred<boolean>;
  /** Told while the person is asked; `null` where no one is, and an objection is the answer. */
  readonly objected: (() => void) | null;
}

/** Answers for `contents`' page, from before it loads, for as long as the scope lives. */
export const watchPageDialogs = (
  contents: WebContents,
  options: PageDialogsOptions,
): Effect.Effect<PageDialogs, never, Scope.Scope> =>
  Effect.gen(function* () {
    const watching = yield* FiberHandle.make<void>();
    const freeing = yield* FiberHandle.make<boolean>();
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    /** An alert or a confirm that waits: the page runs nothing until `close`. */
    let script: {
      readonly shown: DesktopPageDialog;
      readonly close: (accept: boolean) => void;
    } | null = null;
    /** The person is asked about leaving the page, for `way`. */
    let question: { readonly shown: DesktopPageDialog; readonly way: Way } | null = null;
    let closing: Closing | null = null;

    // What is to happen to the page, as the debugger tells it, until its check is over.
    let mainFrame: string | null = null;
    /**
     * The browser takes the page somewhere, or did until it was stopped: "close" where nothing
     * waits any more for the check the page may still run.
     */
    let began: Going | null = null;
    /** The page takes one of its frames somewhere, its own or one within it, and checks at once. */
    let requested: { readonly frame: string; readonly to: Going } | null = null;
    /** Where the page last took itself: once past its check, the debugger tells it as the browser's doing. */
    let own: { readonly url: string; readonly to: Going } | null = null;
    /** The browser takes a frame within the page somewhere. */
    let innerBegan = false;
    /** Where the page is on its way to, past its check and not there yet. */
    let underWay: Way | null = null;
    /** The same, cut short to ask the page whether its tab may close. */
    let cut: Way | null = null;

    /**
     * The page is made to go: once it answers ("held"), or asked to, its check running, or on
     * its way. What it says meanwhile comes to nothing.
     */
    let ending: "held" | "asked" | "started" | null = null;
    /** How it was last made to. */
    let lastGo: Go | null = null;
    /** The pages the tab has shown, counted. */
    let documents = 0;
    /** The alerts the page showed unseen since it was made to go, or asked whether it may close. */
    let unseen = 0;
    /** The next objection to what the browser does, or to what the page itself does, is passed over. */
    let passing: "browser" | "page" | null = null;
    /** The debugger's sessions of the frames of other sites in the page. */
    const sessions = new Set<string>();
    /** The debugger's dialogs open now that are the page's check, not its alert or confirm. */
    let checking = 0;
    let used = false;
    /** The page said the tab may close, or the person did, and no one used it since. */
    let mayGo = false;
    const checks = new Set<() => void>();
    const changed = () => {
      options.changed();
      for (const listener of checks) listener();
    };
    const answerScript = (accept: boolean) => {
      const open = script;
      if (open === null) return;
      script = null;
      open.close(accept);
      changed();
    };

    // -----------------------------------------------------------------------
    // Leaving the page

    const ofMain = (session: string, frame: string) =>
      session === "" && (mainFrame === null || frame === mainFrame);

    const debug = async (method: string, params: Record<string, unknown>, session: string) => {
      if (contents.isDestroyed()) return;
      await contents.debugger.sendCommand(method, params, session === "" ? undefined : session);
    };
    /** Whether the page, or a frame of it, runs anything `within` a time; the script that holds it is stopped. */
    const free = Effect.fn("PageDialogs.free")(function* (session: string, within: number) {
      const page = documents;
      const before = unseen;
      const alive = yield* Effect.promise(() =>
        debug("Runtime.evaluate", { expression: "0" }, session).catch(() => undefined),
      ).pipe(Effect.timeoutOption(within));
      if (Option.isSome(alive)) return true;
      // Once the next page is ready to show, the debugger's commands wait for it, and would stop
      // its script: only alerts without end tell that this one still runs.
      if (page !== documents || (ending === "started" && unseen - before <= MOST_UNSEEN))
        return false;
      // Not awaited: one held by something else may never answer.
      debug("Runtime.terminateExecution", {}, session).catch(() => undefined);
      return false;
    });
    /** Stops what holds the page, or any of its frames, and answers whether nothing did. */
    const freeAll = (within: number) =>
      Effect.suspend(() =>
        Effect.forEach(["", ...sessions], (session) => free(session, within), {
          concurrency: "unbounded",
        }),
      ).pipe(Effect.map((alive) => alive.every(Boolean)));
    /**
     * Whether a navigation of the page's is on its way, its check included where the browser
     * began it: no longer once it ends as a download or with no content, which a page that never
     * finishes loading is told in no other way (verified on Linux, Electron 44).
     */
    const waiting = () => !contents.isDestroyed() && contents.isWaitingForResponse();
    /** Keeps the page free to answer its check, and speaking to no one, until it goes or stays. */
    const hurry = Effect.gen(function* () {
      while (ending === "asked" || ending === "started") {
        const seen = ending;
        yield* Effect.sleep(seen === "asked" ? PAGE_ANSWER_MS : PAGE_ALIVE_MS);
        if (ending !== seen || (seen === "started" && waiting())) continue;
        // It answers, and nothing is on its way: it goes nowhere, as back does with no page to go
        // back to, or what it went to was a download.
        if ((yield* freeAll(PAGE_ALIVE_MS)) && ending === seen && !waiting()) {
          began = null;
          underWay = null;
          passing = null;
          ending = null;
          changed();
        }
      }
    });
    const begin = ({ steps }: Go) => {
      began = null;
      own = null;
      passing = null;
      ending = "asked";
      for (const { start } of steps) start();
      changed();
    };
    /**
     * Has the page go by `going` once it answers, or the script that keeps it from answering is
     * stopped: the next page, once ready, waits for this one's script, which nothing stops from
     * then on.
     */
    const hold = (going: Go) => {
      let begun = false;
      lastGo = going;
      passing = null;
      ending = "held";
      // The debugger's commands wait for the page it was on its way to.
      if (underWay !== null) contents.stop();
      runFork(
        FiberHandle.run(
          watching,
          (contents.isCrashed() ? Effect.void : freeAll(PAGE_ANSWER_MS)).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (contents.isDestroyed()) return;
                begun = true;
                begin(going);
              }),
            ),
            Effect.andThen(hurry),
            Effect.ensuring(
              Effect.sync(() => {
                if (!begun) for (const { dropped } of going.steps) dropped();
              }),
            ),
          ),
        ),
      );
      changed();
    };
    const goes = (to: string | null, step: Step) => {
      unseen = 0;
      answerScript(false);
      if (ending === "held" && lastGo !== null) {
        lastGo.to = to;
        lastGo.steps.push(step);
        return changed();
      }
      const going = { to, steps: [step] };
      if (!waiting()) return hold(going);
      // One takes the place of another as in Chrome, which counts back and forward from where the
      // first was going. No command reaches the page meanwhile: there is nothing to wait for.
      lastGo = going;
      begin(going);
      runFork(FiberHandle.run(watching, hurry, { onlyIfMissing: true }));
    };

    /** Has a frame go where its page was taking it, from the page itself, as a link of its own does. */
    const goAgain = async ({ session, frame, url, reload }: Extract<Going, { _tag: "frame" }>) => {
      const on = session === "" ? undefined : session;
      const world: unknown = await contents.debugger.sendCommand(
        "Page.createIsolatedWorld",
        { frameId: frame, worldName: "j3-leaving" },
        on,
      );
      const made = decodeWorld(world);
      if (Option.isNone(made)) return;
      // The page's check, if it has one, runs before this answers.
      await contents.debugger.sendCommand(
        "Runtime.evaluate",
        {
          contextId: made.value.executionContextId,
          expression: reload ? "location.reload()" : `location.assign(${JSON.stringify(url)})`,
        },
        on,
      );
    };

    /** Asks again for what the page objected to, or was cut short, which now goes on. */
    const leave = ({ to, asked }: Way) => {
      if (contents.isDestroyed()) return;
      const { navigationHistory } = contents;
      const go = (address: string | null, start: () => void) =>
        goes(asked === null ? null : address, {
          start: () => {
            passing = "browser";
            if (asked !== null) options.askNavigation(asked);
            start();
          },
          dropped: unheard,
        });
      switch (to._tag) {
        case "load":
          return go(to.url, () => void contents.loadURL(to.url).catch(() => undefined));
        case "reload":
          return go(null, () => {
            if (to.skipCache) contents.reloadIgnoringCache();
            else contents.reload();
          });
        case "history": {
          const { at } = to;
          if (at !== undefined) return go(to.url, () => navigationHistory.goToIndex(at));
          // The entry at that address nearest the page's own.
          const now = navigationHistory.getActiveIndex();
          const [nearest] = navigationHistory
            .getAllEntries()
            .flatMap((entry, index) => (entry.url === to.url && index !== now ? [index] : []))
            .toSorted((a, b) => Math.abs(a - now) - Math.abs(b - now));
          if (nearest !== undefined) go(to.url, () => navigationHistory.goToIndex(nearest));
          return;
        }
        case "frame":
          return goes(null, {
            start: () => {
              passing = "page";
              // Its frame, or the page, may be gone by now.
              goAgain(to)
                .catch(() => undefined)
                .finally(() => {
                  passing = null;
                  // A frame within the page leaves it there, to speak again.
                  if (ofMain(to.session, to.frame)) return;
                  ending = null;
                  changed();
                });
            },
            dropped: unheard,
          });
        case "closesItself":
          return contents.close();
        case "close":
        case "sent":
          return;
      }
    };
    /**
     * Has the page go on to where it was going when it was asked whether its
     * tab may close. A turn later: within the event that ends one navigation,
     * Chromium drops the next.
     */
    const resume = () => {
      const way = cut;
      cut = null;
      if (way !== null) setImmediate(() => leave(way));
    };
    const goOn = (url: string) => {
      const way = underWay;
      const { navigationHistory } = contents;
      /** The history's entry it is on its way to, there still after it stops. */
      const at = navigationHistory.getActiveIndex();
      const kept =
        way?.to._tag === "history" && navigationHistory.getAllEntries()[at]?.url === url
          ? ({ _tag: "history", url, at } as const)
          : null;
      const to: Going =
        kept ??
        (way?.to._tag === "frame" ? { ...way.to, url, reload: false } : { _tag: "load", url });
      setImmediate(() => {
        // The debugger, by which the page is told to go, waits for the one it is on its way to.
        if (to._tag === "frame" && !contents.isDestroyed()) contents.stop();
        leave({ to, asked: way?.asked ?? null });
      });
    };
    /** Whether the tab may close is settled. */
    const closes = (accept: boolean) => {
      const asked = closing;
      if (asked === null) return;
      closing = null;
      question = null;
      mayGo = accept && asked.objected !== null;
      if (!mayGo) resume();
      Deferred.doneUnsafe(asked.answer, Effect.succeed(accept));
      changed();
    };

    const settle = (accept: boolean) => {
      if (closing !== null) return closes(accept);
      const asked = question;
      if (asked === null) return;
      question = null;
      if (accept) leave(asked.way);
      changed();
    };

    /** Asks the person about `way`, in place of what they were asked about before. */
    const ask = (way: Way) => {
      const going = way.to;
      const reload = going._tag === "reload" || (going._tag === "frame" && going.reload);
      question = {
        shown: {
          id: options.mintId(),
          kind: reload ? "reload" : "leave",
          site: "",
          embedded: false,
          message: "",
        },
        way,
      };
      changed();
    };

    const onPreventUnload = (event: Electron.Event) => {
      // Left all the same: Electron takes the event prevented as the page's objection overruled.
      const goOn = () => event.preventDefault();
      // It goes on, still asked for: its address shows as it starts.
      if (!used) return goOn();
      const byPage = requested?.to ?? null;
      requested = null;
      // What the page tries while the person has it go elsewhere comes to nothing. Tried as that
      // was about to begin, it takes it down with it: that begins again.
      if (lastGo !== null && ending !== null && byPage !== null && passing !== "page") {
        if (ending === "asked" && began !== null) hold(lastGo);
        return;
      }
      if (passing !== null) {
        passing = null;
        return goOn();
      }
      const byBrowser = began;
      const inner = innerBegan;
      began = null;
      innerBegan = false;
      const asked = byBrowser === null ? null : options.takeNavigationAsked();
      if (asked !== null) ending = null;
      if (closing !== null) {
        // Whatever it objects to while its tab is to close, it would object to that too.
        if (question !== null) return;
        if (closing.objected === null) return closes(false);
        ask({ to: { _tag: "close" }, asked: null });
        return closing.objected();
      }
      // The page's own doing changes nothing of what the person is asked about.
      if (question !== null && asked === null) return;
      // What the person or a bot asked for comes before what the page tries at the same time.
      const to = asked !== null ? byBrowser : (byPage ?? byBrowser);
      if (to === null) {
        // A frame's, which no one could take there again, or something the page was made to go
        // to; else the page closes itself.
        if (!inner && ending === null) ask({ to: { _tag: "closesItself" }, asked: null });
        return;
      }
      switch (to._tag) {
        case "sent":
          return goOn();
        // The time it had is over, or it was stopped: nothing waits for its answer.
        case "close":
          return;
        case "frame":
          return options.opensApp(to.url) ? goOn() : ask({ to, asked: null });
        case "load":
          return asked !== null ? ask({ to, asked }) : undefined;
        default:
          return ask({ to, asked });
      }
    };

    const onMessage = (
      _event: Electron.Event,
      method: string,
      params: unknown,
      session: string,
    ) => {
      if (session !== "" && method.startsWith("Page.")) sessions.add(session);
      switch (method) {
        case "Page.frameStartedNavigating": {
          const started = decodeStarted(params);
          if (Option.isNone(started)) return;
          const { frameId, url, navigationType } = started.value;
          if (WITHIN.has(navigationType)) return;
          if (ofMain(session, frameId)) began = startedAs(url, navigationType);
          else innerBegan = true;
          return;
        }
        case "Page.frameRequestedNavigation": {
          const decoded = decodeRequested(params);
          if (Option.isNone(decoded) || decoded.value.disposition !== "currentTab") return;
          const { frameId: frame, url, reason } = decoded.value;
          const to: Going =
            reason === "formSubmissionPost"
              ? { _tag: "sent" }
              : { _tag: "frame", session, frame, url, reload: reason === "reload" };
          requested = { frame, to };
          if (ofMain(session, frame)) own = { url, to };
          return;
        }
        case "Page.frameClearedScheduledNavigation": {
          const cleared = decodeFrame(params);
          if (Option.isSome(cleared) && cleared.value.frameId === requested?.frame)
            requested = null;
          return;
        }
        case "Target.detachedFromTarget": {
          const detached = decodeDetached(params);
          if (Option.isSome(detached)) sessions.delete(detached.value.sessionId);
          return;
        }
        case "Page.javascriptDialogOpening": {
          const opening = decodeOpening(params);
          if (Option.isSome(opening) && opening.value.type === "beforeunload") checking += 1;
          return;
        }
        case "Page.javascriptDialogClosed":
          if (checking > 0) {
            checking -= 1;
            return;
          }
          // Answered through the debugger, by a bot or a viewer elsewhere, which Electron does not tell.
          if (script === null) return;
          script = null;
          changed();
          return;
        default:
          return;
      }
    };

    /**
     * The page's check is over as a navigation starts: the next is heard. Not one within the
     * page, which its check itself may make (`history.replaceState`).
     */
    const onStart = (details: {
      readonly url: string;
      readonly isMainFrame: boolean;
      readonly isSameDocument: boolean;
      readonly initiator?: unknown;
    }) => {
      if (details.isSameDocument) return;
      if (!details.isMainFrame) {
        innerBegan = false;
        return;
      }
      const { url } = details;
      const way: Way =
        own?.url === url
          ? { to: own.to, asked: null }
          : {
              to: began ?? { _tag: "load", url },
              // Another page may start one just before what was asked for.
              asked: details.initiator == null ? options.navigationAsked() : null,
            };
      passing = null;
      began = null;
      requested = null;
      own = null;
      if (asksToLeave(url)) {
        // It has nothing to say against its tab closing.
        if (question === null) closes(true);
        return;
      }
      underWay = way;
      if (ending === "asked") ending = "started";
    };
    /**
     * The page is where it is to be, or stays where it was, unless something is still on its way:
     * a page that changes its own address within its check is told to have stopped loading too.
     * The check of one stopped may still object, so what it was for is kept.
     */
    const onStop = () => {
      if (waiting() || passing !== null) return;
      underWay = null;
      if (ending !== "held") ending = null;
    };
    /** Where the page was made to go is within it: it is there. */
    const onInPage = (_event: Electron.Event, _url: string, isMainFrame: boolean) => {
      if (!isMainFrame || ending !== "asked" || began !== null || passing === "page") return;
      passing = null;
      ending = null;
      options.takeNavigationAsked();
    };

    /** The page is gone, for another or with its tab: nothing it asked waits any more. */
    const gone = () => {
      const waited = script !== null || question !== null;
      documents += 1;
      began = null;
      requested = null;
      own = null;
      innerBegan = false;
      underWay = null;
      if (ending !== "held") ending = null;
      cut = null;
      checking = 0;
      script = null;
      question = null;
      passing = null;
      used = false;
      closes(true);
      mayGo = false;
      if (waited) changed();
    };

    // -----------------------------------------------------------------------
    // alert() and confirm()

    // A page on its way out, or asked whether it may close, runs nothing while its dialog is up,
    // that check included; and no one sees one the tab is not there to show.
    const speaksUnseen = () =>
      mainFrame === null || ending !== null || (closing !== null && question === null);
    const onRunDialog = (info: unknown, done: unknown) => {
      if (typeof done !== "function") return;
      const close = (accept: boolean) => {
        Reflect.apply(done, undefined, [accept, ""]);
      };
      const said = saidIn(info, contents.mainFrame);
      if (said === null || speaksUnseen()) {
        unseen += 1;
        if (unseen > MOST_UNSEEN)
          runFork(FiberHandle.run(freeing, freeAll(PAGE_ALIVE_MS), { onlyIfMissing: true }));
        return close(false);
      }
      // One of another frame's gives way to the latest, as in Chrome.
      script?.close(false);
      script = { shown: { id: options.mintId(), ...said }, close };
      changed();
    };
    const onCancelDialogs = () => {
      if (script === null) return;
      script = null;
      changed();
    };

    // Electron's typings leave these events out: its emitter takes any name.
    const events: NodeJS.EventEmitter = contents;
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        events.removeAllListeners("-run-dialog");
        events.on("-run-dialog", onRunDialog);
        events.on("-cancel-dialogs", onCancelDialogs);
        contents.on("will-prevent-unload", onPreventUnload);
        contents.on("did-start-navigation", onStart);
        contents.on("did-navigate", gone);
        contents.on("did-navigate-in-page", onInPage);
        contents.on("did-stop-loading", onStop);
        contents.once("destroyed", gone);
        contents.debugger.on("message", onMessage);
      }),
      () =>
        Effect.sync(() => {
          answerScript(false);
          gone();
          // Electron's own handler is not put back: the tab closes with this, and what its page
          // still says comes to nothing.
          ending = "started";
          if (contents.isDestroyed()) return;
          events.off("-cancel-dialogs", onCancelDialogs);
          contents.off("will-prevent-unload", onPreventUnload);
          contents.off("did-start-navigation", onStart);
          contents.off("did-navigate", gone);
          contents.off("did-navigate-in-page", onInPage);
          contents.off("did-stop-loading", onStop);
          contents.off("destroyed", gone);
          contents.debugger.off("message", onMessage);
        }),
    );

    const mayLeave = () => !used || mayGo || contents.isDestroyed();
    /** A form is on its way, which asking the page anything would cut short, and no one could send again. */
    const sending = () => underWay?.to._tag === "sent" && waiting();
    const led = () => {
      if (underWay === null) return null;
      if (underWay.asked !== null) return underWay.asked;
      const { _tag } = underWay.to;
      return _tag === "frame" ? "page" : _tag === "sent" ? "form" : "other";
    };
    /** Asks the page whether its tab may close, and whoever `objected` tells when it objects. */
    const check = Effect.fn("PageDialogs.check")(function* (objected: Closing["objected"]) {
      const mine: Closing = { answer: Deferred.makeUnsafe<boolean>(), objected };
      closing = mine;
      question = null;
      if (objected !== null && sending()) {
        ask({ to: { _tag: "close" }, asked: null });
        objected();
        return yield* Deferred.await(mine.answer);
      }
      passing = null;
      ending = null;
      unseen = 0;
      cut = waiting() ? underWay : null;
      underWay = null;
      // A page held by its own dialog runs nothing, its check included.
      answerScript(false);
      changed();
      yield* FiberHandle.clear(watching);
      contents.loadURL(LEAVING_URL).catch(() => undefined);
      const answered = yield* Effect.timeoutOption(Deferred.await(mine.answer), PAGE_ANSWER_MS);
      // The person may take longer: only the page is held to its time.
      if (Option.isNone(answered) && closing === mine && question === null) {
        if (!contents.isDestroyed()) contents.stop();
        closes(objected !== null);
      }
      return yield* Deferred.await(mine.answer);
    });
    const stays = () => {
      closes(false);
      mayGo = false;
      resume();
    };

    return {
      // Whether it may be left comes first, whatever else the page says meanwhile: an alert under
      // it holds the page, and shows if it stays.
      shown: () => question?.shown ?? script?.shown ?? null,
      answer: (id, accept) => {
        if (question?.shown.id === id) settle(accept);
        else if (script?.shown.id === id) answerScript(accept);
      },
      leaving: {
        // Whether the person's tab closes is theirs to say, here.
        waits: () => question !== null && closing === null,
        answer: (accept) => {
          if (closing === null) settle(accept);
        },
        subscribe: (listener) => {
          checks.add(listener);
          return () => {
            checks.delete(listener);
          };
        },
      },
      used: () => {
        used = true;
        mayGo = false;
      },
      asksFirst: () => !mayLeave(),
      mayClose: Effect.fn("PageDialogs.mayClose")(function* (objected: () => void) {
        // Asked with no one to tell a moment ago: its answer was not for the person.
        if (closing?.objected === null) yield* Deferred.await(closing.answer);
        if (mayLeave()) return true;
        // Asked already: the one answer is for both, and the person sees the tab again.
        if (closing !== null) {
          if (question !== null) objected();
          return yield* Deferred.await(closing.answer);
        }
        return yield* check(objected);
      }),
      askedToClose: () => closing !== null && question !== null,
      stays,
      holdsWork: Effect.suspend(() => {
        // The person let it go with what it holds, as its window closes: that may yet be called
        // off, and it stays then as it is.
        if (mayGo) return Effect.succeed(true);
        if (mayLeave()) return Effect.succeed(false);
        if (closing !== null || question !== null || script !== null || sending())
          return Effect.succeed(true);
        // Not there to say yet, and asking would lose where it is made to go.
        if (ending === "held" || ending === "asked") return Effect.succeed(true);
        return Effect.map(check(null), (may) => !may);
      }),
      go: (by, to, start, dropped = unheard) => {
        cut = null;
        if (by !== "bot") closes(false);
        goes(to, {
          start: () => {
            options.askNavigation(by);
            start();
          },
          dropped,
        });
      },
      led,
      goOn,
      heading: () => (ending === "held" || ending === "asked" ? lastGo : null),
      stop: () => {
        if (ending === "held") runFork(FiberHandle.clear(watching));
        if (began !== null) began = { _tag: "close" };
        options.takeNavigationAsked();
        passing = null;
        ending = null;
        contents.stop();
        changed();
      },
      reload: () => {
        goes(null, {
          start: () => {
            passing = "browser";
            contents.reload();
          },
          dropped: unheard,
        });
      },
      speaksUnseen,
      mainFrame: (id) => {
        mainFrame = id;
      },
    };
  });
