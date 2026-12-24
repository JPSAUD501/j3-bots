// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from T3 Code v0.1.13, apps/server/src/preview/ServerBrowserPage.ts (MIT License,
// Copyright (c) 2026 T3 Tools Inc.; see this package's NOTICE): the snapshot and its refs
// per page generation, the actions, `evaluate`, `waitFor` and the net error codes.
import {
  type BrowserAction,
  type BrowserActDid,
  type BrowserAimVerb,
  type BrowserActOutcome,
  type BrowserActTarget,
  type BrowserDialog,
  type BrowserDialogOutcome,
  type BrowserEvaluation,
  type BrowserFillResult,
  type BrowserFormFillResult,
  BrowserHostError,
  type BrowserImage,
  type BrowserLoadError,
  type BrowserNavigation,
  type BrowserPageChanges,
  type BrowserPageInput,
  type BrowserPageSnapshot,
  type BrowserPageState,
  type BrowserPointerAim,
  type BrowserReadiness,
  type BrowserScreencastFrame,
  type BrowserTabRef,
  type BrowserViewArea,
  type BrowserWaitCondition,
  DEFAULT_BROWSER_TIMEOUT_MS,
  MAX_BROWSER_EVALUATE_RESULT_BYTES,
  MAX_BROWSER_SNAPSHOT_LENGTH,
} from "@j3-bots/contracts";
import type * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type { CDPSession, Dialog, Frame, Page, Request } from "playwright-core";
import { addressOf } from "./address.ts";
import {
  documentState,
  editableAt,
  focusTextTarget,
  frameOrigin,
  pageHasText,
  scrollPage,
  viewportSize,
} from "./pageScripts.ts";
import { hostErrorOf } from "./errors.ts";
import { pointerArrival } from "./pointerPace.ts";
import { handleTarget, locatorTarget, type Target } from "./target.ts";
import { actTarget, stepName, type TreeTarget, treeTargets } from "./targetName.ts";
import { frameRefs, placeFrames, withoutBoxes } from "./frameBoxes.ts";
import { makeFrameDocuments, prefixOf } from "./frameDocuments.ts";
import { FramesChanged, openReaders, type FrameReader } from "./frames.ts";
import { type FillRequest, makeFill } from "./fill.ts";
import { type FormFillRequest, makeFormFill } from "./formFill.ts";
import { makeEmulation, type OwnViewport } from "./emulation.ts";
import {
  dottedPattern,
  maskText,
  maskTree,
  withoutDataPayload,
  withoutTreeDataPayloads,
} from "./redact.ts";
import { imageSize, jsonBytes } from "./bytes.ts";
import { makeSettling } from "./settle.ts";
import { treeChange } from "./treeChange.ts";
import { cutLines, cutTree, treeFind, treeFrom, treeWithin } from "./treePart.ts";
import type { PageReach } from "./pageReach.ts";
import { type PasskeyMode, watchPasskeys } from "./passkeys.ts";

/** What a host does with where a bot's action points. */
export interface PointerReporter {
  /**
   * Tells where the action points while it runs, so whoever watches can draw
   * the acting bot's pointer, and, where it points at an element, what it is
   * to do there (`aim`).
   */
  readonly point: (
    point: { readonly x: number; readonly y: number },
    action: "move" | "click",
    aim?: BrowserPointerAim,
  ) => Effect.Effect<void>;
  /**
   * Who draws the bot's pointer for someone now, the tab on the person's
   * screen or watched: none when no one sees it. A click, a hover or typing
   * into a field then waits for the drawn pointer to get there, so the page
   * answers where it is.
   */
  readonly drawn: Effect.Effect<PointerDrawing | null>;
}

/**
 * Where the bot's pointer is drawn, which says when the drawing starts it over,
 * the pointer then coming in afresh: in the page itself (`page`), with each new
 * document; over pictures of the page (`pictures`), with each new address.
 */
export type PointerDrawing = "page" | "pictures";

const noPointer: PointerReporter = { point: () => Effect.void, drawn: Effect.succeed(null) };

/**
 * One tab's page, driven by J3 Bots: the same on the desktop's browser and
 * on the server's. It knows only Playwright's `Page` and the page's CDP
 * session, and nothing of which host runs it.
 */
export interface DriverPage {
  readonly tab: BrowserTabRef;
  readonly page: Page;
  /** The page now. */
  readonly state: Effect.Effect<BrowserPageState>;
  /**
   * The page after each navigation, load, failed load, dialog opened or
   * closed, and passkey request opened or ended, until the page closes. A title the page changes by itself shows
   * with the next of these.
   */
  readonly changes: Stream.Stream<BrowserPageState>;
  /** How many documents the page has had: an address its script changes by itself is no new one. */
  readonly documents: Effect.Effect<number>;
  /**
   * The page as a bot reads it, with refs that hold until the document
   * changes. Hidden values are masked. With `boxes`, each element carries
   * its box in the viewport's CSS pixels, what a frame holds included.
   * `within`, `find` or `from` gives a part of the tree instead (`treePart.ts`).
   * `reader` names who reads it, for `readChanges` to say what changed since.
   */
  readonly snapshot: (options: {
    readonly includeImage: boolean;
    readonly boxes?: boolean | undefined;
    readonly reader?: string | undefined;
    readonly within?: string | undefined;
    readonly find?: string | undefined;
    readonly from?: string | undefined;
  }) => Effect.Effect<BrowserPageSnapshot, BrowserHostError>;
  /**
   * The page once it is done with the last action's work (`settle.ts`), and
   * what of its tree changed since `reader` last read it. The tree itself
   * when that is a document they have not read, or most of it changed; the
   * page alone while it waits on a dialog. `waiting` when that work was not
   * all done by the time it was read.
   */
  readonly readChanges: (reader: string) => Effect.Effect<BrowserPageChanges, BrowserHostError>;
  readonly act: (
    action: BrowserAction,
    pointer?: PointerReporter,
  ) => Effect.Effect<BrowserActOutcome, BrowserHostError>;
  readonly evaluate: (input: {
    readonly expression: string;
    readonly awaitPromise: boolean;
    readonly timeoutMs?: number | undefined;
  }) => Effect.Effect<BrowserEvaluation, BrowserHostError>;
  readonly waitFor: (condition: BrowserWaitCondition) => Effect.Effect<void, BrowserHostError>;
  readonly navigate: (
    to: BrowserNavigation,
    options: {
      readonly readiness?: BrowserReadiness | undefined;
      readonly timeoutMs?: number | undefined;
    },
  ) => Effect.Effect<BrowserPageState, BrowserHostError>;
  /** Answers the page's dialog, and says whether the page opened a window as it went on. */
  readonly answerDialog: (
    accept: boolean,
    promptText?: string,
  ) => Effect.Effect<BrowserDialogOutcome, BrowserHostError>;
  /**
   * Ends the passkey requests the page waits on (`passkey` in its state), as
   * the person's cancel in Chrome's own dialog does: the page is told no.
   */
  readonly endPasskey: Effect.Effect<void>;
  readonly screenshot: (options: {
    readonly format: "png" | "jpeg";
    readonly quality?: number | undefined;
  }) => Effect.Effect<BrowserImage, BrowserHostError>;
  /** A person's input, from a viewer: it goes to the page as the browser's own input. */
  readonly input: (input: BrowserPageInput) => Effect.Effect<void, BrowserHostError>;
  /** Whether a tap at the point lands in a field that takes text. */
  readonly probe: (x: number, y: number) => Effect.Effect<boolean, BrowserHostError>;
  /** Lays the page out at a viewer's area, or at its own size again with null (`emulation.ts`). */
  readonly emulate: (view: BrowserViewArea | null) => Effect.Effect<void, BrowserHostError>;
  /**
   * Types a saved login's value into the focused field, once the page is
   * at `url`, loaded, and the field in its top frame fits (see `fill.ts`).
   */
  readonly fill: (request: FillRequest) => Effect.Effect<BrowserFillResult, BrowserHostError>;
  /**
   * Fills the focused field's form with a saved address, once the page is at
   * `url`, loaded, and the field in its top frame takes part of one (see `formFill.ts`).
   */
  readonly fillForm: (
    request: FormFillRequest,
  ) => Effect.Effect<BrowserFormFillResult, BrowserHostError>;
  /**
   * The page's pictures while the stream runs. The next comes only after
   * `screencastAck` of the last, and only the newest waits meanwhile. One
   * stream at a time: a second takes the place of the first, which ends, as
   * the one asked for last is the one watched (the first may be one its
   * watcher has let go of, which this page has not heard of yet).
   */
  readonly screencast: (options: {
    readonly maxWidth: number;
    readonly maxHeight: number;
    readonly quality: number;
  }) => Stream.Stream<BrowserScreencastFrame, BrowserHostError>;
  readonly screencastAck: (frame: number) => Effect.Effect<void>;
}

const SNAPSHOT_TIMEOUT_MS = 10_000;
const FRAME_ANSWER_MS = 1_000;
/**
 * How long the tree may take on a page with a frame that has no document yet: Playwright waits
 * for one all the time it has.
 */
const SILENT_FRAME_TREE_MS = 1_500;

/** A picture of the page, as the DevTools protocol sends it (`Page.screencastFrame`). */
interface ScreencastFrameEvent {
  readonly data: string;
  readonly sessionId: number;
  readonly metadata: { readonly deviceWidth: number; readonly deviceHeight: number };
}
const TARGET_COUNT_MS = 250;
const WAIT_POLL_MS = 100;
/** How long a ref's element may take to be found: it was on the page at the snapshot. */
const REF_LOOKUP_MS = 1_000;
/** Beyond an action's own time, for the steps Playwright gives no timeout of their own. */
const ACTION_GRACE_MS = 1_000;
const UNRESPONSIVE_SCRIPT_MS = 1_000;
/** The most readers a page remembers the tree of. */
const MAX_READERS = 16;
const MAX_SCREENSHOT_WIDTH = 1280;
const MAX_TARGET_CHARS = 200;
/** How long reading whether a box is checked may take, before a click and once it is done. */
const CHECKED_READ_MS = 250;
/** The roles whose state a left click changes, which its step says. */
const CHECKABLE = new Set(["checkbox", "menuitemcheckbox", "switch", "radio", "menuitemradio"]);

/**
 * What a left click on an element of `role` is to do, as the pointer says it
 * while it goes there: a box checked now is unchecked, a switch on is turned
 * off, a radio is chosen. A box whose state cannot be read is clicked.
 */
const toggleVerb = (role: string, checked: boolean | undefined): BrowserAimVerb => {
  if (role === "radio" || role === "menuitemradio") return "choose";
  if (checked === undefined) return "click";
  if (role === "switch") return checked ? "switchOff" : "switchOn";
  return checked ? "uncheck" : "check";
};

/** Where an action points, and the box of the element there, when it has one. */
interface Spot {
  readonly x: number;
  readonly y: number;
  readonly box: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null;
}
/** A ref named alone, as `aria-ref=<ref>`. */
const REF_ALONE = /^\s*aria-ref\s*=\s*(\S+)\s*$/;
/** A ref where only one can stand, given as an action's is or by itself. */
const bareRef = (given: string) => REF_ALONE.exec(given)?.[1] ?? given;

/** What an action did, each part where it is known. */
interface DidParts {
  readonly target?: BrowserActTarget | undefined;
  readonly option?: string | undefined;
  readonly to?: BrowserActTarget | undefined;
  readonly key?: string | undefined;
}

/** An outcome that says what the action did, where anything of it is known. */
const outcome = (
  { target, option, to, key }: DidParts,
  selected?: Array<string>,
): BrowserActOutcome => {
  const did: BrowserActDid = {
    ...(target === undefined ? {} : { target }),
    ...(option === undefined ? {} : { option }),
    ...(to === undefined ? {} : { to }),
    ...(key === undefined ? {} : { key }),
  };
  const known =
    target !== undefined || option !== undefined || to !== undefined || key !== undefined;
  return { ...(selected === undefined ? {} : { selected }), ...(known ? { did } : {}) };
};

/**
 * The key a `press` sent, as its step keeps it: a named key, such as
 * `Enter`, or a shortcut with Control, Alt or Meta. A character alone, with
 * Shift or none, is typing, which a step never keeps.
 */
const keptKey = (key: string, modifiers: ReadonlyArray<string>): string | undefined => {
  const shortcut = modifiers.some((modifier) => modifier !== "Shift");
  if ([...key].length === 1 && !shortcut) return undefined;
  const pressed = [...modifiers, key].join("+");
  return pressed.length > 64 ? undefined : pressed;
};
const TYPE_PIECE = 64;

const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, BrowserHostError> =>
  Effect.tryPromise({ try: run, catch: hostErrorOf });

/** A failed read that the snapshot answers by starting again. */
class SnapshotPageChanged extends Schema.TaggedError<SnapshotPageChanged>()(
  "SnapshotPageChanged",
  {},
) {}

const pageChanged = () =>
  new BrowserHostError({
    reason: "page",
    detail: "The page changed while it was read. Take the snapshot again.",
  });

const NET_ERROR_CODES: Readonly<Record<string, number>> = {
  ERR_FAILED: -2,
  ERR_TIMED_OUT: -7,
  ERR_CONNECTION_CLOSED: -100,
  ERR_CONNECTION_RESET: -101,
  ERR_CONNECTION_REFUSED: -102,
  ERR_NAME_NOT_RESOLVED: -105,
  ERR_INTERNET_DISCONNECTED: -106,
  ERR_ADDRESS_UNREACHABLE: -109,
  ERR_CERT_AUTHORITY_INVALID: -202,
  ERR_EMPTY_RESPONSE: -324,
};

/** Chromium's net error in a failure's text, with its code. */
const parseNetError = (errorText: string) => {
  // Names can hold digits, as in ERR_HTTP2_PROTOCOL_ERROR.
  const description = /ERR_[A-Z\d_]+/.exec(errorText)?.[0] ?? errorText;
  return { description, code: NET_ERROR_CODES[description] ?? -2 };
};

/** A ref as Playwright gave it, and, for one in a frame, the frame and which of its documents. */
interface GivenRef {
  readonly native: string;
  readonly within?: { readonly frame: Frame; readonly document: number };
}

/** Which document of a frame a tree was read in: no frame when that is not sure, and its refs are given out dead. */
interface FrameHeld {
  readonly document: number;
  readonly frame: Frame | undefined;
}

const NATIVE_REF = /\[ref=((?:f\d+)?e\d+)\]/g;

const isDocumentState = Schema.is(Schema.Struct({ title: Schema.String, loading: Schema.Boolean }));
/** The viewport assumed where the page does not say: the server's browser's own. */
const DEFAULT_VIEWPORT = { width: 1280, height: 800, ratio: 1 };

const isViewport = Schema.is(
  Schema.Struct({ width: Schema.Finite, height: Schema.Finite, ratio: Schema.Finite }),
);
const isPoint = Schema.is(Schema.Struct({ x: Schema.Finite, y: Schema.Finite }));
const isOptions = Schema.is(
  Schema.NullOr(Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String }))),
);
const decodeJson = Schema.decodeUnknownEffect(Schema.Json);

const isFramesChanged = Schema.is(FramesChanged);

const isTimeoutError = (error: BrowserHostError) => error.reason === "timeout";

/**
 * The page's check before it is left (`beforeunload`), where the host asks
 * the person itself: Chromium's dialog for it opens and closes at once
 * there, and the host's question waits in its place.
 */
export interface LeavingCheck {
  /** Whether a page that objected to being left waits for an answer now. */
  readonly waits: () => boolean;
  /** Leaves the page when `accept`, else stays on it. */
  readonly answer: (accept: boolean) => void;
  /** Tells `listener` as a question opens or ends, until what it answers runs. */
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * Drives `page`, as the tab `tab`, for as long as the scope lives. `cdp`
 * is a CDP session of the page that the driver may use alone; the host
 * opens it, since only the host knows how. `viewport` is the size the page
 * has of its own, which it takes again after a viewer's: the view's it is
 * drawn in, when left out. `passkeys` is what becomes of the page's
 * passkey requests (`passkeys.ts`): they wait for the person at the browser,
 * or are refused at once where no one could answer them; its `reach` is how
 * the host's CDP reaches the page and the frames of other sites in it.
 * `leaving` is the host's own asking before the page is left; left out, the
 * page's dialog for it waits for an answer as its others do.
 */
export const makeDriverPage = (options: {
  readonly tab: BrowserTabRef;
  readonly page: Page;
  readonly cdp: CDPSession;
  readonly viewport?: OwnViewport;
  readonly passkeys: { readonly mode: PasskeyMode; readonly reach: PageReach };
  readonly leaving?: LeavingCheck;
}): Effect.Effect<DriverPage, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { tab, page, cdp, leaving } = options;

    // Refs carry a namespace of this driver and a count of the documents it has shown, so a
    // ref from another tab, an earlier document or before a restart never names an element
    // here. Within one document the browser keeps an element's number while its role and its
    // name stay, so a ref holds across snapshots. A frame's numbers start again with each
    // document of its own, so a ref in a frame carries a count of that frame's too.
    const namespace = (yield* Random.nextIntBetween(0, 0x7fffffff)).toString(36);
    let sequence = 0;
    let generation = "";
    const refs = new Map<string, GivenRef>();
    /** The element each ref names, as the snapshot that gave it out named it, for an action's step. */
    const named = new Map<string, TreeTarget>();
    /** The tree each reader last read of this document, whole, the latest reader last. */
    const lastRead = new Map<string, string>();
    /** How many trees were read, for the last to say which refs go on. */
    let treesRead = 0;
    /** Held while the browser numbers elements, and while a ref's element is looked up. */
    const refLock = yield* Semaphore.make(1);
    const forget = () => {
      generation = `${namespace}-${(++sequence).toString(36)}`;
      refs.clear();
      named.clear();
      lastRead.clear();
    };
    forget();

    const passkeys = yield* watchPasskeys(options.passkeys);
    let dialog: Dialog | undefined;
    let loadError: BrowserLoadError | null = null;
    const frameSessions = new Map<Frame, Promise<CDPSession>>();

    /** The documents so far: a page's own drawing of the pointer starts over with each. */
    let documents = 0;
    const onDocument = (event: { readonly frame: { readonly parentId?: string } }) => {
      // The main frame's, and only on a new document: one within it is `navigatedWithinDocument`.
      if (event.frame.parentId !== undefined) return;
      forget();
      documents += 1;
      passkeys.navigated();
    };
    /** Where the bot's pointer was last sent: in which document, at which address, and whether anyone saw it. */
    let pointed: {
      readonly x: number;
      readonly y: number;
      readonly document: number;
      readonly address: string;
      readonly seen: boolean;
    } | null = null;
    const onFrameNavigated = (frame: Frame) => {
      // A new document has no dialog: one left open went with the page.
      if (frame === page.mainFrame()) dialog = undefined;
    };
    const frameDocuments = yield* makeFrameDocuments({
      page,
      gone: (frame) => {
        for (const [ref, given] of refs) {
          if (given.within?.frame !== frame) continue;
          refs.delete(ref);
          named.delete(ref);
        }
      },
    });
    const onFrameDetached = (frame: Frame) => {
      const session = frameSessions.get(frame);
      frameSessions.delete(frame);
      void session?.then((opened) => opened.detach()).catch(() => undefined);
    };
    /** Whether `opened` is the host's to ask, by its own question. */
    const hostAsks = (opened: Dialog) => leaving !== undefined && opened.type() === "beforeunload";
    const onDialog = (opened: Dialog) => {
      if (!hostAsks(opened)) dialog = opened;
    };
    // Answered by anyone: the bot, or the person in the desktop's own view.
    const onDialogClosed = () => {
      dialog = undefined;
    };
    /** How many windows the page opened, by a link, a form or its script: each is a tab of its own. */
    let windowsOpened = 0;
    const onWindowOpen = () => {
      windowsOpened++;
    };
    const onRequest = (request: Request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) loadError = null;
    };
    const onRequestFailed = (request: Request) => {
      if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return;
      const failure = request.failure()?.errorText ?? "";
      // A navigation the page or a new one replaced is no error of the page.
      if (failure.includes("ERR_ABORTED")) return;
      loadError = { url: withoutDataPayload(request.url()), ...parseNetError(failure) };
    };
    page.on("framenavigated", onFrameNavigated);
    page.on("framedetached", onFrameDetached);
    page.on("dialog", onDialog);
    page.on("request", onRequest);
    page.on("requestfailed", onRequestFailed);
    cdp.on("Page.javascriptDialogClosed", onDialogClosed);
    cdp.on("Page.frameNavigated", onDocument);
    cdp.on("Page.windowOpen", onWindowOpen);
    // The page's events reach this session only once it asks for them.
    yield* attempt(() => cdp.send("Page.enable")).pipe(Effect.ignore);
    const settling = yield* makeSettling({
      page,
      cdp,
      leaving,
      stuck: () => openDialog() !== null,
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        cdp.off("Page.javascriptDialogClosed", onDialogClosed);
        cdp.off("Page.frameNavigated", onDocument);
        cdp.off("Page.windowOpen", onWindowOpen);
        for (const session of frameSessions.values())
          void session.then((opened) => opened.detach()).catch(() => undefined);
        frameSessions.clear();
        page.off("framenavigated", onFrameNavigated);
        page.off("framedetached", onFrameDetached);
        page.off("dialog", onDialog);
        page.off("request", onRequest);
        page.off("requestfailed", onRequestFailed);
      }),
    );

    const openDialog = (): BrowserDialog | null => {
      // Before the page's own, which waits under it.
      if (leaving?.waits() === true) return { kind: "beforeunload", message: "", defaultValue: "" };
      if (dialog === undefined) return null;
      const type = dialog.type();
      const kind =
        type === "confirm" || type === "prompt" || type === "beforeunload" ? type : "alert";
      return { kind, message: dialog.message(), defaultValue: dialog.defaultValue() };
    };

    const state: Effect.Effect<BrowserPageState> = Effect.gen(function* () {
      const url = page.url();
      // A page that waits on a dialog runs no script: read nothing from it.
      const document =
        dialog === undefined
          ? yield* attempt(() => page.evaluate(documentState)).pipe(
              Effect.timeoutOption(1_000),
              Effect.map(Option.filter(isDocumentState)),
              Effect.orElseSucceed(Option.none),
            )
          : Option.none();
      return {
        tab,
        // Chromium's error page stands at an address of its own; the tab is still at the one that failed.
        url:
          url === "about:blank"
            ? ""
            : url.startsWith("chrome-error://")
              ? (loadError?.url ?? "")
              : withoutDataPayload(url),
        title: Option.match(document, { onNone: () => "", onSome: (read) => read.title }),
        loading: Option.match(document, { onNone: () => true, onSome: (read) => read.loading }),
        loadError,
        dialog: openDialog(),
        passkey: passkeys.current(),
      };
    });

    const changes = Stream.callback<void>((queue) =>
      Effect.gen(function* () {
        const changed = () => {
          Queue.offerUnsafe(queue, undefined);
        };
        const onNavigated = (frame: Frame) => {
          if (frame === page.mainFrame()) changed();
        };
        const onClose = () => {
          Queue.endUnsafe(queue);
        };
        page.on("framenavigated", onNavigated);
        page.on("domcontentloaded", changed);
        page.on("load", changed);
        page.on("dialog", changed);
        page.on("requestfailed", changed);
        page.on("close", onClose);
        cdp.on("Page.javascriptDialogClosed", changed);
        const unsubscribe = passkeys.subscribe(changed);
        const unsubscribeLeaving = leaving?.subscribe(changed);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            unsubscribe();
            unsubscribeLeaving?.();
            page.off("framenavigated", onNavigated);
            page.off("domcontentloaded", changed);
            page.off("load", changed);
            page.off("dialog", changed);
            page.off("requestfailed", changed);
            page.off("close", onClose);
            cdp.off("Page.javascriptDialogClosed", changed);
          }),
        );
      }),
    ).pipe(Stream.mapEffect(() => state));

    // ---------------------------------------------------------------------
    // Locating

    const deadlineIn = (timeoutMs: number | undefined) =>
      Effect.map(Clock.currentTimeMillis, (now) => now + (timeoutMs ?? DEFAULT_BROWSER_TIMEOUT_MS));
    const remaining = (deadline: number) =>
      Effect.map(Clock.currentTimeMillis, (now) => Math.max(1, deadline - now));

    /**
     * The element a ref names, found once, under the lock the snapshot takes
     * while it numbers elements: the browser's own numbers start again in
     * each document, so a ref looked up again later could name another
     * element. Refused as stale when the ref is not one this document gave
     * out, or the element is gone.
     */
    const elementOf = (ref: string) =>
      Effect.acquireRelease(
        refLock.withPermits(1)(
          Effect.gen(function* () {
            const given = refs.get(ref);
            const taken = generation;
            if (given === undefined) return yield* new BrowserHostError({ reason: "stale-ref" });
            const { native, within } = given;
            const handle = yield* attempt(() =>
              page.locator(`aria-ref=${native}`).elementHandle({ timeout: REF_LOOKUP_MS }),
            ).pipe(
              Effect.catchIf(
                (error) => error.reason === "timeout" || error.reason === "page",
                () => Effect.fail(new BrowserHostError({ reason: "stale-ref" })),
              ),
            );
            // Asked once it is found: the frame may have gone to another document until then.
            const held =
              within === undefined || (yield* frameDocuments.of(within.frame)) === within.document;
            if (generation !== taken || !held) {
              void handle.dispose().catch(() => undefined);
              return yield* new BrowserHostError({ reason: "stale-ref" });
            }
            return handle;
          }),
        ),
        (handle) => Effect.sync(() => void handle.dispose().catch(() => undefined)),
      );

    /**
     * What a target names. A ref goes alone, as `aria-ref=<ref>`; any other
     * mention of `aria-ref` is refused, so a ref never reaches the browser
     * except through `elementOf`.
     */
    const locate = (name: string): Effect.Effect<Target, BrowserHostError, Scope.Scope> => {
      if (!/aria-ref/i.test(name)) return Effect.succeed(locatorTarget(name, page.locator(name)));
      const ref = REF_ALONE.exec(name)?.[1];
      if (ref === undefined)
        return Effect.fail(
          new BrowserHostError({
            reason: "invalid-target",
            detail: "A ref goes alone, as aria-ref=<ref>, with a ref the page was read with.",
          }),
        );
      return Effect.map(elementOf(ref), (handle) => handleTarget(name, handle));
    };

    const viewport = Effect.gen(function* () {
      const read: unknown = yield* attempt(() => page.evaluate(viewportSize));
      return isViewport(read) ? read : DEFAULT_VIEWPORT;
    });

    /** Where an action on `target` points, its middle, with its box; or the point `at`, with none. */
    const targetPoint = Effect.fn("targetPoint")(function* (
      target: Target | undefined,
      at: { readonly x?: number | undefined; readonly y?: number | undefined },
    ) {
      if (target === undefined) return { x: at.x ?? 0, y: at.y ?? 0, box: null };
      // A page that replaces the node mid-scroll fails it; the action after it says so.
      yield* attempt(() => target.scrollIntoView(2_000)).pipe(Effect.ignore);
      const box = yield* attempt(() => target.box(2_000)).pipe(Effect.orElseSucceed(() => null));
      if (box !== null) return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
      const size = yield* viewport;
      return { x: size.width / 2, y: size.height / 2, box: null };
    });

    /**
     * What a pointer at `spot` is to do there, for its drawing: none where it
     * points at no element's box. The element's name is its snapshot's, as its
     * step names it, so only an element the bot named by a ref has one.
     */
    const aimAt = (
      verb: BrowserAimVerb,
      spot: Spot,
      shown: TreeTarget | undefined,
      reason: string | undefined,
    ): BrowserPointerAim | undefined => {
      const box = spot.box;
      if (box === null || !(box.width > 0 && box.height > 0)) return undefined;
      const name = shown === undefined ? undefined : stepName(shown.name);
      return {
        verb,
        box: { x: box.x, y: box.y, width: box.width, height: box.height },
        ...(name === undefined ? {} : { name }),
        ...(reason === undefined ? {} : { reason }),
      };
    };

    /**
     * Tells `pointer` where the action points; returns who draws it, and where
     * that drawing showed it last, if it still does: none where it starts the
     * pointer over, or no one saw it there.
     */
    const sendPoint = Effect.fn("sendPoint")(function* (
      point: { readonly x: number; readonly y: number },
      action: "move" | "click",
      pointer: PointerReporter,
      aim?: BrowserPointerAim,
    ) {
      const before = pointed;
      yield* pointer.point({ x: point.x, y: point.y }, action, aim);
      const drawing = yield* pointer.drawn;
      const address = page.url();
      pointed = { ...point, document: documents, address, seen: drawing !== null };
      const kept =
        before !== null &&
        before.seen &&
        (drawing === "page" ? before.document === documents : before.address === address);
      return { drawing, from: kept ? before : null };
    });

    /** Whether the action waits for its pointer: a dialog the page opens meanwhile means it did nothing. */
    let waitingForPointer = false;

    /**
     * Tells `pointer` where the action points, and when its pointer is drawn
     * for someone, waits for it to arrive there, at most half the action's
     * time left: what the page does then is seen where the pointer is. With
     * no one to draw it for, nothing waits. The wait is the drawing's own
     * tempo, never an answer from a viewer, so a slow viewer holds nothing up.
     */
    const pointTo = Effect.fn("pointTo")(function* (
      point: { readonly x: number; readonly y: number },
      action: "move" | "click",
      deadline: number,
      pointer: PointerReporter,
      aim?: BrowserPointerAim,
    ) {
      const { drawing, from } = yield* sendPoint(point, action, pointer, aim);
      if (drawing === null) return;
      const size =
        from === null
          ? DEFAULT_VIEWPORT
          : yield* viewport.pipe(Effect.orElseSucceed(() => DEFAULT_VIEWPORT));
      const arrives = pointerArrival(from, point, size) * 1000;
      const left = deadline - (yield* Clock.currentTimeMillis);
      const wait = Math.min(arrives, left / 2);
      if (wait <= 0) return;
      waitingForPointer = true;
      yield* Effect.sleep(Duration.millis(wait)).pipe(
        Effect.ensuring(Effect.sync(() => (waitingForPointer = false))),
      );
    });

    /** Before typing into `target`, a pointer drawn for someone goes to it, unless focus is there already, as after a click. */
    const pointToField = Effect.fn("pointToField")(function* (
      target: Target,
      deadline: number,
      pointer: PointerReporter,
      shown: TreeTarget | undefined,
      reason: string | undefined,
    ) {
      if ((yield* pointer.drawn) === null) return;
      // A selector that matches nothing fails as the typing does, with no pointer sent anywhere.
      if ((yield* attempt(() => target.count()).pipe(Effect.orElseSucceed(() => 0))) === 0) return;
      if (yield* attempt(() => target.focused()).pipe(Effect.orElseSucceed(() => false))) return;
      const spot = yield* targetPoint(target, {});
      yield* pointTo(spot, "move", deadline, pointer, aimAt("type", spot, shown, reason));
    });

    /** The page's dialog opening: an action that opens one ends there, for the bot to answer it. */
    const dialogOpens = Effect.callback<void>((resume) => {
      const opened = (shown: Dialog) => {
        if (!hostAsks(shown)) resume(Effect.void);
      };
      page.on("dialog", opened);
      const unsubscribe = leaving?.subscribe(() => {
        if (leaving.waits()) resume(Effect.void);
      });
      return Effect.sync(() => {
        page.off("dialog", opened);
        unsubscribe?.();
      });
    });

    const dialogWaits = () =>
      new BrowserHostError({
        reason: "refused",
        detail: "A dialog on the page waits for an answer. Answer it first.",
      });
    /** A page that waits on a dialog runs no script: page work waits until it is answered. */
    const noDialog = Effect.suspend(() =>
      openDialog() === null ? Effect.void : Effect.fail(dialogWaits()),
    );

    /**
     * Playwright's timeout names neither the target nor why it waited. The
     * click may still have happened, so the bot is told to look first.
     */
    const namedTimeout = (target: Target) => (error: BrowserHostError) =>
      Effect.gen(function* () {
        if (!isTimeoutError(error)) return yield* error;
        const quoted = `"${target.name}"`;
        const shown =
          quoted.length > MAX_TARGET_CHARS ? `${quoted.slice(0, MAX_TARGET_CHARS)}...` : quoted;
        const matches = yield* attempt(() => target.count()).pipe(
          Effect.timeoutOption(TARGET_COUNT_MS),
          Effect.orElseSucceed(Option.none),
        );
        const detail = Option.match(matches, {
          onNone: () => `Whether ${shown} still matches an element is unknown.`,
          onSome: (count) =>
            count === 0
              ? `No element matches ${shown} now; it may have done its work and gone. Take a fresh snapshot.`
              : `${shown} still matches an element.`,
        });
        return yield* new BrowserHostError({
          reason: "timeout",
          detail: `${detail}${error.detail === undefined ? "" : ` ${error.detail}`}`,
        });
      });

    // ---------------------------------------------------------------------
    // Actions

    const typeKeys = Effect.fn("typeKeys")(function* (text: string, deadline: number) {
      let typed = 0;
      // Keys reach pages that build their value from keydown; line breaks stay text,
      // since Enter would submit the form.
      for (const [index, part] of text.split(/([\r\n]+)/u).entries()) {
        const pieces =
          index % 2 === 1 ? [part] : (part.match(new RegExp(`[^]{1,${TYPE_PIECE}}`, "gu")) ?? []);
        for (const piece of pieces) {
          const now = yield* Clock.currentTimeMillis;
          if (now >= deadline)
            return yield* new BrowserHostError({
              reason: "timeout",
              detail: `Typing stopped after ${typed} of ${text.length} characters, which the field now holds. Type the rest in another call.`,
            });
          yield* attempt(() =>
            index % 2 === 1 ? page.keyboard.insertText(piece) : page.keyboard.type(piece),
          );
          typed += piece.length;
        }
      }
    });

    /**
     * The element `name` points at, as its step names it: a ref's, as the
     * snapshot that gave the ref out named it, its hidden values masked. A
     * selector's is not named: reading the page's tree again would replace
     * the snapshot Playwright finds refs in, and every ref the bot holds
     * would go stale.
     */
    const describe = (name: string): TreeTarget | undefined => {
      const ref = REF_ALONE.exec(name)?.[1];
      return ref === undefined ? undefined : named.get(ref);
    };

    /** Whether a box, a switch or a radio is checked now: none when it cannot be read. */
    const checkedNow = (target: Target): Effect.Effect<boolean | undefined> =>
      attempt(() => target.checked()).pipe(
        Effect.timeoutOption(Duration.millis(CHECKED_READ_MS)),
        Effect.map((read) =>
          Option.isSome(read) && typeof read.value === "boolean" ? read.value : undefined,
        ),
        Effect.orElseSucceed(() => undefined),
      );

    /** Whether a click changes what its element holds checked: a left click, once, on a box, a switch or a radio. */
    const toggles = (shown: TreeTarget, action: Extract<BrowserAction, { action: "click" }>) =>
      CHECKABLE.has(shown.role) &&
      (action.button ?? "left") === "left" &&
      (action.clickCount ?? 1) === 1;

    const notTextField = () =>
      new BrowserHostError({
        reason: "not-editable",
        detail: "The target is not an enabled text field, so nothing was typed.",
      });

    const runAction = (
      action: BrowserAction,
      deadline: number,
      pointer: PointerReporter,
    ): Effect.Effect<BrowserActOutcome, BrowserHostError, Scope.Scope> =>
      Effect.gen(function* () {
        switch (action.action) {
          case "click": {
            const target = action.locator === undefined ? undefined : yield* locate(action.locator);
            const shown = action.locator === undefined ? undefined : describe(action.locator);
            const point = yield* targetPoint(target, action);
            const verb =
              target === undefined || shown === undefined || !toggles(shown, action)
                ? "click"
                : toggleVerb(shown.role, yield* checkedNow(target));
            yield* pointTo(
              point,
              "click",
              deadline,
              pointer,
              aimAt(verb, point, shown, action.reason),
            );
            const options = { button: action.button ?? "left", clickCount: action.clickCount ?? 1 };
            const timeout = yield* remaining(deadline);
            const clicked = attempt(() =>
              target === undefined
                ? page.mouse.click(point.x, point.y, options)
                : target.click({ ...options, timeout }),
            );
            yield* target === undefined
              ? clicked
              : clicked.pipe(Effect.catch(namedTimeout(target)));
            if (target === undefined || shown === undefined) return {};
            const checked = toggles(shown, action) ? yield* checkedNow(target) : undefined;
            return outcome({ target: actTarget(shown, checked) });
          }
          case "hover": {
            const target = action.locator === undefined ? undefined : yield* locate(action.locator);
            const shown = action.locator === undefined ? undefined : describe(action.locator);
            const point = yield* targetPoint(target, action);
            yield* pointTo(
              point,
              "move",
              deadline,
              pointer,
              aimAt("hover", point, shown, action.reason),
            );
            const timeout = yield* remaining(deadline);
            yield* attempt(() =>
              target === undefined ? page.mouse.move(point.x, point.y) : target.hover(timeout),
            );
            return outcome({ target: shown === undefined ? undefined : actTarget(shown) });
          }
          case "type": {
            const target = action.locator === undefined ? undefined : yield* locate(action.locator);
            // The field by its name alone: what is typed is never kept.
            const shown = action.locator === undefined ? undefined : describe(action.locator);
            const typed = outcome({ target: shown === undefined ? undefined : actTarget(shown) });
            if (target !== undefined) {
              yield* pointToField(target, deadline, pointer, shown, action.reason);
            }
            if (target !== undefined && action.clear === true) {
              const timeout = yield* remaining(deadline);
              if (yield* attempt(() => target.valueOnly())) {
                yield* attempt(() => target.fill(action.text, timeout));
                return typed;
              }
              // fill follows a label to its control and leaves it focused for the keys.
              yield* attempt(() => target.fill("", timeout));
              yield* typeKeys(action.text, deadline);
              return typed;
            }
            const focused = yield* attempt(() =>
              target === undefined ? page.evaluate(focusTextTarget, null) : target.focusText(),
            );
            if (!focused) return yield* notTextField();
            if (action.clear === true) {
              yield* attempt(() => page.keyboard.press("ControlOrMeta+A"));
              yield* attempt(() => page.keyboard.press("Delete"));
            }
            yield* typeKeys(action.text, deadline);
            return typed;
          }
          case "select": {
            const target = yield* locate(action.locator);
            const shown = describe(action.locator);
            const read: unknown = yield* attempt(() => target.options());
            const options = isOptions(read) ? read : null;
            if (options === null)
              return yield* new BrowserHostError({
                reason: "not-editable",
                detail:
                  "This element is not a <select>. Click a custom dropdown open, then click its option.",
              });
            const values = action.values.map(
              (entry) =>
                (
                  options.find((option) => option.value === entry) ??
                  options.find((option) => option.label === entry.trim())
                )?.value ?? entry,
            );
            const timeout = yield* remaining(deadline);
            const selected = yield* attempt(() => target.selectOption(values, timeout));
            // One option chosen is named by its label; several, or none, by the list alone.
            const [only, ...more] = selected;
            const label =
              only === undefined || more.length > 0
                ? undefined
                : options.find((option) => option.value === only)?.label;
            return outcome(
              {
                target: shown === undefined ? undefined : actTarget(shown),
                option: label === undefined ? undefined : stepName(label),
              },
              selected,
            );
          }
          case "drag": {
            const source = yield* locate(action.source);
            const target = yield* locate(action.target);
            const from = describe(action.source);
            const to = describe(action.target);
            const start = yield* targetPoint(source, {});
            yield* pointTo(
              start,
              "move",
              deadline,
              pointer,
              aimAt("drag", start, from, action.reason),
            );
            const timeout = yield* remaining(deadline);
            yield* attempt(() => source.hover(timeout));
            yield* attempt(() => page.mouse.down());
            const end = yield* targetPoint(target, {});
            yield* attempt(() => page.mouse.move(end.x, end.y, { steps: 5 }));
            yield* attempt(() => page.mouse.up());
            yield* sendPoint(end, "move", pointer);
            return outcome({
              target: from === undefined ? undefined : actTarget(from),
              to: to === undefined ? undefined : actTarget(to),
            });
          }
          case "upload": {
            const target = yield* locate(action.locator);
            const shown = describe(action.locator);
            const timeout = yield* remaining(deadline);
            yield* attempt(() => target.setInputFiles(action.paths, timeout));
            return outcome({ target: shown === undefined ? undefined : actTarget(shown) });
          }
          case "press": {
            const modifiers = action.modifiers ?? [];
            yield* attempt(() => page.keyboard.press([...modifiers, action.key].join("+")));
            return outcome({ key: keptKey(action.key, modifiers) });
          }
          case "scroll": {
            const x = action.deltaX ?? 0;
            const y = action.deltaY ?? 0;
            if (action.locator === undefined) {
              yield* attempt(() => page.evaluate(scrollPage, [x, y] as const));
              return {};
            }
            const target = yield* locate(action.locator);
            const shown = describe(action.locator);
            yield* attempt(() => target.scrollBy(x, y));
            return outcome({ target: shown === undefined ? undefined : actTarget(shown) });
          }
        }
      });

    /**
     * One action, within its time. An action that opens a dialog ends there,
     * for the bot to answer it: the page runs nothing until then. One during
     * which the page opened a window says so, for whoever drives it to wait
     * for that tab.
     */
    const act = (
      action: BrowserAction,
      pointer: PointerReporter = noPointer,
    ): Effect.Effect<BrowserActOutcome, BrowserHostError> =>
      Effect.gen(function* () {
        yield* noDialog;
        const timeoutMs =
          ("timeoutMs" in action ? action.timeoutMs : undefined) ?? DEFAULT_BROWSER_TIMEOUT_MS;
        const deadline = yield* deadlineIn(timeoutMs);
        const openedBefore = windowsOpened;
        return yield* Effect.raceFirst(
          settling.during(runAction(action, deadline, pointer).pipe(Effect.scoped), {
            typing: action.action === "type",
          }),
          dialogOpens.pipe(
            Effect.andThen(
              Effect.suspend(() =>
                waitingForPointer
                  ? Effect.fail(
                      new BrowserHostError({
                        reason: "refused",
                        detail:
                          "A dialog opened on the page before the action, so it did nothing. Answer the dialog first.",
                      }),
                    )
                  : Effect.succeed({}),
              ),
            ),
          ),
        ).pipe(
          Effect.timeoutOrElse({
            duration: timeoutMs + ACTION_GRACE_MS,
            orElse: () =>
              Effect.fail(
                new BrowserHostError({
                  reason: "timeout",
                  detail: `The ${action.action} ran over ${timeoutMs} ms.`,
                }),
              ),
          }),
          Effect.map((done) =>
            windowsOpened === openedBefore ? done : { ...done, opened: true as const },
          ),
        );
      });

    // ---------------------------------------------------------------------
    // Snapshot

    const readFrames = Effect.fn("readFrames")(function* (
      readers: ReadonlyArray<FrameReader>,
      frames: ReadonlyArray<Frame>,
      before?: ReadonlyArray<ReadonlyArray<string> | undefined>,
    ) {
      const now = page.frames();
      if (now.length !== frames.length || now.some((frame, i) => frame !== frames[i]))
        return yield* new SnapshotPageChanged();
      return yield* Effect.forEach(
        readers,
        (reader, i): Effect.Effect<ReadonlyArray<string> | undefined, SnapshotPageChanged> => {
          const read = Effect.tryPromise({
            try: () => reader.read(),
            catch: () => new SnapshotPageChanged(),
          });
          if (i === 0) return read;
          if (before !== undefined && before[i] === undefined) return Effect.undefined;
          // Another frame that does not answer in time is left unread, and checked below.
          return read.pipe(
            Effect.timeoutOption(FRAME_ANSWER_MS),
            Effect.map(Option.getOrUndefined),
            Effect.orElseSucceed(() => undefined),
          );
        },
        { concurrency: "unbounded" },
      );
    });

    /**
     * `tree`, read with boxes, with what each frame holds moved into the
     * viewport: each frame's content starts where its element says, in the
     * frame that holds it. Runs before another read can renumber the refs.
     */
    const boxesInViewport = Effect.fn("boxesInViewport")(function* (tree: string) {
      const origins = yield* Effect.forEach(
        frameRefs(tree),
        (ref) =>
          attempt(() =>
            page.locator(`aria-ref=${ref}`).evaluate(frameOrigin, undefined, { timeout: 2_000 }),
          ).pipe(
            Effect.map((origin) => (isPoint(origin) ? [[ref, origin] as const] : [])),
            // A frame whose place is not known keeps no boxes in it (`placeFrames`).
            Effect.orElseSucceed(() => []),
          ),
        { concurrency: "unbounded" },
      );
      return placeFrames(tree, new Map(origins.flat()));
    });

    /** The viewport in CSS pixels, as the browser lays the page out, not as the page says. */
    const layoutViewport = attempt(() => cdp.send("Page.getLayoutMetrics")).pipe(
      Effect.map(({ cssLayoutViewport }) => ({
        width: Math.round(cssLayoutViewport.clientWidth),
        height: Math.round(cssLayoutViewport.clientHeight),
      })),
      Effect.option,
    );

    /** The page and its whole tree, masked, each ref the bots' own. */
    const capture = Effect.fn("capture")(function* (
      includeImage: boolean,
      boxes: boolean,
      deadline: number,
    ) {
      const taken = generation;
      const { frames, readers } = yield* Effect.tryPromise({
        try: () => openReaders(page, cdp, frameSessions),
        catch: (cause) => (isFramesChanged(cause) ? new SnapshotPageChanged() : hostErrorOf(cause)),
      });
      const before = yield* readFrames(readers, frames);
      const readWithin = (timeout: number) =>
        attempt(() => page.ariaSnapshot({ mode: "ai", boxes, timeout }));
      // Leaves time for the second read of the frames.
      const wholeRead = Effect.flatMap(remaining(deadline), (left) =>
        readWithin(Math.max(1, left - 2_000)),
      );
      const { tree, holding, turn } = yield* refLock.withPermits(1)(
        Effect.gen(function* () {
          const turn = ++treesRead;
          const before = yield* frameDocuments.now;
          // The page's own tree may need longer than that too, and then has its whole time.
          const read = frameDocuments.silent()
            ? readWithin(SILENT_FRAME_TREE_MS).pipe(Effect.catchIf(isTimeoutError, () => wholeRead))
            : wholeRead;
          const tree = yield* boxes ? Effect.flatMap(read, boxesInViewport) : read;
          const behind = yield* frameDocuments.behind(tree);
          const after = yield* frameDocuments.now;
          const holding = new Map(
            [...behind].map(([prefix, frame]): readonly [string, FrameHeld] => {
              const document = frame === undefined ? undefined : after.get(frame);
              // One that took another document meanwhile: a ref may name an element of either.
              if (frame === undefined || document === undefined || before.get(frame) !== document)
                return [prefix, { document: document ?? 0, frame: undefined }];
              return [prefix, { document, frame }];
            }),
          );
          return { tree, holding, turn };
        }),
      );
      const after = yield* readFrames(readers, frames, before);
      // A value that changed between the reads may be in the tree under neither.
      if (after.some((values, i) => values !== undefined && !sameValues(values, before[i])))
        return yield* new SnapshotPageChanged();
      const dotted = dottedPattern(after.flatMap((values) => values ?? []));
      if (dotted._tag === "too-long")
        return yield* new BrowserHostError({
          reason: "too-large",
          detail: "A password field holds a value too long to hide, so no snapshot was taken.",
        });
      // A frame left unread can show a value only if its content is in the tree.
      const unread = readers.flatMap((reader, i) => (after[i] === undefined ? reader.frames : []));
      if (unread.length > 0) {
        for (const [, ref] of tree.matchAll(/^\s*- iframe (?:\[active\] )?\[ref=(\S+?)\].*:$/gm)) {
          const frame = yield* attempt(async () => {
            const element = await page.locator(`aria-ref=${ref}`).elementHandle({ timeout: 2_000 });
            if (element === null) return undefined;
            const content = await element.contentFrame();
            void element.dispose().catch(() => undefined);
            return content ?? undefined;
          });
          if (frame !== undefined && unread.includes(frame))
            return yield* new BrowserHostError({
              reason: "timeout",
              detail:
                "A frame on the page did not answer, so it could not be checked for hidden values. Take the snapshot again.",
            });
        }
      }
      const page_ = yield* state;
      const viewportNow = yield* layoutViewport;
      const image = includeImage ? yield* shoot("png", undefined) : undefined;
      if (generation !== taken) return yield* new SnapshotPageChanged();
      // `data:` payloads go before masking, which could hide the scheme behind a value's dots.
      const redacted = withoutTreeDataPayloads(tree);
      const masked = dotted._tag === "pattern" ? maskTree(redacted, dotted.pattern) : redacted;
      const given = new Set<string>();
      const rewritten = masked.replace(NATIVE_REF, (_match, native: string) => {
        const held = holding.get(prefixOf(native));
        const later = held !== undefined && held.document > 0 ? `.${held.document}` : "";
        const ref = `j3-${taken}-${native}${later}`;
        if (held === undefined) refs.set(ref, { native });
        else if (held.frame !== undefined)
          refs.set(ref, { native, within: { frame: held.frame, document: held.document } });
        given.add(ref);
        return `[ref=${ref}]`;
      });
      for (const [ref, target] of treeTargets(rewritten)) named.set(ref, target);
      // The browser finds a ref in the last tree read alone, so one that is not there names nothing
      // any more. A frame that did not answer in time keeps the tree it was read in before.
      if (turn === treesRead) {
        const read = new Set([...holding.values()].map(({ frame }) => frame));
        for (const [ref, { within }] of refs) {
          if (given.has(ref) || (within !== undefined && !read.has(within.frame))) continue;
          refs.delete(ref);
          named.delete(ref);
        }
      }
      return {
        page: {
          ...page_,
          title: dotted._tag === "pattern" ? maskText(page_.title, dotted.pattern) : page_.title,
        },
        tree: rewritten,
        ...(Option.isSome(viewportNow) ? { viewport: viewportNow.value } : {}),
        ...(image === undefined ? {} : { image }),
      };
    });

    /**
     * The page read whole, once it holds still for it. None when a dialog holds it, or opens
     * meanwhile, as the page answers nothing then.
     */
    const readPage = Effect.fn("readPage")(function* (includeImage: boolean, boxes: boolean) {
      if (openDialog() !== null) return undefined;
      const read = yield* Effect.raceFirst(
        readStill(includeImage, boxes),
        Effect.as(dialogOpens, undefined),
      );
      return openDialog() === null ? read : undefined;
    });
    const readStill = Effect.fn("readStill")(function* (includeImage: boolean, boxes: boolean) {
      const deadline = yield* deadlineIn(SNAPSHOT_TIMEOUT_MS);
      const once = capture(includeImage, boxes, deadline);
      // A page that changed while it was read is read once more, within the same time.
      return yield* once.pipe(
        Effect.catchTag("SnapshotPageChanged", () =>
          once.pipe(Effect.catchTag("SnapshotPageChanged", () => Effect.fail(pageChanged()))),
        ),
        Effect.timeoutOrElse({
          duration: SNAPSHOT_TIMEOUT_MS,
          orElse: () =>
            Effect.fail(
              new BrowserHostError({
                reason: "timeout",
                detail: `The snapshot took over ${SNAPSHOT_TIMEOUT_MS / 1000} seconds. Try it again.`,
              }),
            ),
        }),
      );
    });

    /** Keeps `tree` as what `reader` last read, in place of what they read before. */
    const keepRead = (reader: string, tree: string) => {
      lastRead.delete(reader);
      lastRead.set(reader, tree);
      const [oldest] = lastRead.keys();
      if (lastRead.size > MAX_READERS && oldest !== undefined) lastRead.delete(oldest);
    };

    const snapshot: DriverPage["snapshot"] = Effect.fn("snapshot")(function* (options) {
      const { reader, within, find, from, boxes = false } = options;
      const read = yield* readPage(options.includeImage, boxes);
      if (read === undefined) return yield* dialogWaits();
      const { page: now, tree, ...rest } = read;
      const limit = MAX_BROWSER_SNAPSHOT_LENGTH;
      const part =
        within !== undefined
          ? treeWithin(tree, bareRef(within), limit)
          : find !== undefined
            ? treeFind(tree, find, limit)
            : from !== undefined
              ? treeFrom(tree, bareRef(from), limit)
              : cutTree(tree, limit);
      if (part === undefined) return yield* new BrowserHostError({ reason: "stale-ref" });
      const whole = within === undefined && find === undefined && from === undefined;
      // Who asked for a part has not read the rest: what changed there since they did is news
      // still. A first part counts as their reading once it shows something of the page.
      if (reader !== undefined && (whole || (part.tree !== "" && !lastRead.has(reader))))
        keepRead(reader, boxes ? withoutBoxes(tree) : tree);
      return { ...now, ...part, ...rest };
    });

    const readChanges: DriverPage["readChanges"] = Effect.fn("readChanges")(function* (reader) {
      let ended = yield* settling.settled;
      const before = lastRead.get(reader);
      const readAt = yield* Clock.currentTimeMillis;
      let read = yield* readPage(false, false);
      if (read === undefined) return yield* state;
      const compare = (tree: string) =>
        before === undefined ? undefined : treeChange(before, tree);
      let change = compare(read.tree);
      if (ended === "quiet" && change !== undefined && change.kind !== "changed") {
        const again = yield* settling.settledAgain(readAt);
        if (again !== undefined) {
          ended = again;
          read = yield* readPage(false, false);
          if (read === undefined) return yield* state;
          change = compare(read.tree);
        }
      }
      const { page: shown, tree, ...rest } = read;
      const now = ended === "waiting" ? { ...shown, waiting: true as const } : shown;
      // A document that came while it was read is one they have not read.
      const known = lastRead.get(reader) === before;
      keepRead(reader, tree);
      if (ended === "waiting") settling.saidWaiting();
      const limit = MAX_BROWSER_SNAPSHOT_LENGTH;
      // Most of a page changed is easier read as the page it is now.
      return change !== undefined && known && change.lines.length <= tree.length / 2
        ? { ...now, change: { ...change, ...cutLines(change.lines, limit) } }
        : { ...now, ...cutTree(tree, limit), ...rest };
    });

    // ---------------------------------------------------------------------
    // Pictures

    const shoot = Effect.fn("shoot")(function* (
      format: "png" | "jpeg",
      quality: number | undefined,
    ) {
      const size = yield* viewport;
      const scale = Math.min(1, MAX_SCREENSHOT_WIDTH / (size.width * size.ratio));
      const { data } = yield* attempt(() =>
        cdp.send("Page.captureScreenshot", {
          format,
          ...(format === "jpeg" ? { quality: quality ?? 80 } : {}),
          clip: { x: 0, y: 0, width: size.width, height: size.height, scale },
        }),
      );
      const measured = imageSize(format, data);
      const width = measured?.width ?? Math.round(size.width * size.ratio * scale);
      return {
        mimeType: format === "png" ? ("image/png" as const) : ("image/jpeg" as const),
        data,
        width,
        height: measured?.height ?? Math.round(size.height * size.ratio * scale),
        // The picture is the viewport's `size.width` CSS pixels across.
        ...(width > 0 && size.width > 0
          ? { scale: Math.round((width / size.width) * 1000) / 1000 }
          : {}),
      };
    });

    let screencastFrame = 0;
    /** The frame the subscriber holds, and the newest one waiting behind it. */
    let delivered: { readonly frame: number; readonly session: number } | undefined;
    let waiting: { readonly session: number; readonly value: BrowserScreencastFrame } | undefined;
    /** The stream that runs now: where its pictures go, and what hears them. */
    let watching:
      | {
          readonly queue: Queue.Queue<BrowserScreencastFrame, BrowserHostError | Cause.Done>;
          readonly onFrame: (event: ScreencastFrameEvent) => void;
        }
      | undefined;

    const deliver = (session: number, value: BrowserScreencastFrame) => {
      if (watching === undefined) return;
      delivered = { frame: value.frame, session };
      Queue.offerUnsafe(watching.queue, value);
    };
    /** Lets the page send its next picture without one it sent. */
    const letGo = (session: number) =>
      void cdp.send("Page.screencastFrameAck", { sessionId: session }).catch(() => undefined);

    const screencast = (options: {
      readonly maxWidth: number;
      readonly maxHeight: number;
      readonly quality: number;
    }) =>
      Stream.callback<BrowserScreencastFrame, BrowserHostError>((queue) =>
        Effect.gen(function* () {
          // The stream before ends here: what it holds is let go, and its pictures come here.
          const before = watching;
          if (before !== undefined) {
            cdp.off("Page.screencastFrame", before.onFrame);
            if (delivered !== undefined) letGo(delivered.session);
            if (waiting !== undefined) letGo(waiting.session);
            Queue.endUnsafe(before.queue);
          }
          delivered = undefined;
          waiting = undefined;
          const onFrame = (event: ScreencastFrameEvent) => {
            const jpeg = Base64.decode(event.data);
            if (Result.isFailure(jpeg)) {
              letGo(event.sessionId);
              return;
            }
            const value: BrowserScreencastFrame = {
              frame: ++screencastFrame,
              jpeg: jpeg.success,
              viewport: {
                width: Math.round(event.metadata.deviceWidth),
                height: Math.round(event.metadata.deviceHeight),
              },
            };
            if (delivered === undefined) {
              deliver(event.sessionId, value);
              return;
            }
            // Only the newest waits: the one it replaces is let go at once.
            if (waiting !== undefined) letGo(waiting.session);
            waiting = { session: event.sessionId, value };
          };
          const mine = { queue, onFrame };
          watching = mine;
          cdp.on("Page.screencastFrame", onFrame);
          yield* Effect.addFinalizer(() =>
            Effect.gen(function* () {
              cdp.off("Page.screencastFrame", onFrame);
              // A stream that took this one's place keeps the page's screencast.
              if (watching !== mine) return;
              watching = undefined;
              // What it holds is let go, as when another takes its place: the page owes it nothing.
              if (delivered !== undefined) letGo(delivered.session);
              if (waiting !== undefined) letGo(waiting.session);
              delivered = undefined;
              waiting = undefined;
              yield* attempt(() => cdp.send("Page.stopScreencast")).pipe(Effect.ignore);
            }),
          );
          yield* attempt(() =>
            cdp.send("Page.startScreencast", {
              format: "jpeg",
              quality: options.quality,
              maxWidth: options.maxWidth,
              maxHeight: options.maxHeight,
            }),
          );
        }),
      );

    const screencastAck = Effect.fn("screencastAck")(function* (frame: number) {
      if (delivered === undefined || delivered.frame !== frame) return;
      const session = delivered.session;
      delivered = undefined;
      yield* attempt(() => cdp.send("Page.screencastFrameAck", { sessionId: session })).pipe(
        Effect.ignore,
      );
      const next = waiting;
      waiting = undefined;
      if (next !== undefined) deliver(next.session, next.value);
    });

    // ---------------------------------------------------------------------
    // The rest

    const evaluate = Effect.fn("evaluate")(function* (input: {
      readonly expression: string;
      readonly awaitPromise: boolean;
      readonly timeoutMs?: number | undefined;
    }) {
      yield* noDialog;
      const timeoutMs = input.timeoutMs ?? DEFAULT_BROWSER_TIMEOUT_MS;
      const params = {
        expression: input.expression,
        awaitPromise: input.awaitPromise,
        returnByValue: true,
      };
      const run = attempt(async () => {
        const classic = await cdp.send("Runtime.evaluate", params);
        const failure = classic.exceptionDetails;
        // The console's replMode allows top-level await; it is tried only for what the parser
        // refused: a parse error has a scriptId and no stack, and ran nothing.
        const unparsed =
          failure?.exception?.className === "SyntaxError" &&
          failure.scriptId !== undefined &&
          failure.stackTrace === undefined;
        return unparsed && input.expression.includes("await")
          ? cdp.send("Runtime.evaluate", { ...params, replMode: true })
          : classic;
      });
      const result = yield* run.pipe(
        Effect.timeoutOrElse({
          duration: timeoutMs,
          orElse: () =>
            terminate.pipe(
              Effect.andThen(
                Effect.fail(
                  new BrowserHostError({
                    reason: "timeout",
                    detail: `The script ran over ${timeoutMs} ms and was stopped.`,
                  }),
                ),
              ),
            ),
        }),
      );
      if (result.exceptionDetails !== undefined)
        return yield* new BrowserHostError({
          reason: "page",
          detail: (
            result.exceptionDetails.exception?.description ?? result.exceptionDetails.text
          ).slice(0, 500),
        });
      const raw: unknown =
        "value" in result.result ? result.result.value : (result.result.description ?? null);
      const value = yield* decodeJson(raw ?? null).pipe(
        Effect.orElseSucceed(() => result.result.description ?? null),
      );
      const bytes = jsonBytes(value);
      if (bytes > MAX_BROWSER_EVALUATE_RESULT_BYTES)
        return yield* new BrowserHostError({
          reason: "too-large",
          detail: `It is ${bytes} bytes; the most is ${MAX_BROWSER_EVALUATE_RESULT_BYTES}.`,
        });
      return { value };
    });

    const waitFor = (condition: BrowserWaitCondition) => waitScoped(condition).pipe(Effect.scoped);
    const waitScoped = Effect.fn("waitFor")(function* (condition: BrowserWaitCondition) {
      yield* noDialog;
      const timeoutMs = condition.timeoutMs ?? DEFAULT_BROWSER_TIMEOUT_MS;
      const target = condition.locator === undefined ? undefined : yield* locate(condition.locator);
      const { text, urlIncludes } = condition;
      const holds = Effect.gen(function* () {
        if (target !== undefined && (yield* attempt(() => target.count())) === 0) return false;
        if (text !== undefined) {
          // A navigation can destroy the context mid-check; that counts as not yet.
          const found = yield* attempt(() => page.evaluate(pageHasText, text)).pipe(
            Effect.orElseSucceed(() => false),
          );
          if (found !== true) return false;
        }
        return urlIncludes === undefined || page.url().includes(urlIncludes);
      });
      const poll: Effect.Effect<void, BrowserHostError> = Effect.gen(function* () {
        while (!(yield* holds)) yield* Effect.sleep(WAIT_POLL_MS);
      });
      yield* poll.pipe(
        Effect.timeoutOrElse({
          duration: timeoutMs,
          orElse: () =>
            Effect.fail(
              new BrowserHostError({
                reason: "timeout",
                detail: `Waited ${timeoutMs} ms and not every condition held.`,
              }),
            ),
        }),
      );
    });

    /**
     * Stops a script that keeps the page from answering. A renderer blocked
     * on something else may never acknowledge the stop, so it is not awaited.
     */
    const terminate = Effect.sync(() => {
      void cdp.send("Runtime.terminateExecution").catch(() => undefined);
    });
    const stopStuckScript = Effect.fn("stopStuckScript")(function* (deadline: number) {
      const budget = Math.min(UNRESPONSIVE_SCRIPT_MS, (yield* remaining(deadline)) / 2);
      const answered = yield* attempt(() => cdp.send("Runtime.evaluate", { expression: "0" })).pipe(
        Effect.ignore,
        Effect.timeoutOption(budget),
      );
      if (Option.isNone(answered)) yield* terminate;
    });

    const goTo = Effect.fn("goTo")(function* (
      to: BrowserNavigation,
      options: {
        readonly readiness?: BrowserReadiness | undefined;
        readonly timeoutMs?: number | undefined;
      },
    ) {
      const deadline = yield* deadlineIn(options.timeoutMs);
      const readiness = options.readiness ?? "load";
      const address = to.kind === "url" ? addressOf(to.url) : undefined;
      if (to.kind === "url" && address === undefined)
        return yield* new BrowserHostError({
          reason: "refused",
          detail: "Only http and https addresses open.",
        });
      // A page stuck in a script would hold the navigation until it times out.
      if (dialog === undefined) yield* stopStuckScript(deadline);
      const go = { waitUntil: "commit" as const, timeout: yield* remaining(deadline) };
      const committed = attempt((): Promise<unknown> => {
        switch (to.kind) {
          case "url":
            return page.goto(address ?? to.url, go);
          case "back":
            return page.goBack(go);
          case "forward":
            return page.goForward(go);
          case "reload":
            return page.reload(go);
        }
      });
      const failed = yield* committed.pipe(
        Effect.as(false),
        // A page that failed to load shows the browser's error page, which `loadError` names.
        Effect.catchIf(
          (error) => error.reason === "page" && /net::ERR_/.test(error.detail ?? ""),
          () => Effect.succeed(true),
        ),
      );
      if (failed) {
        // The error page commits after the failure; a navigation started before it would be cut off.
        const timeout = Math.min(2_000, yield* remaining(deadline));
        yield* attempt(() =>
          page.waitForURL((url) => url.protocol === "chrome-error:", {
            waitUntil: "commit",
            timeout,
          }),
        ).pipe(Effect.ignore);
      } else if (readiness !== "none") {
        // Once the page commits, a slow subresource only delays readiness: the page is reported loading.
        const timeout = yield* remaining(deadline);
        yield* attempt(() =>
          page.waitForLoadState(readiness === "load" ? "load" : "domcontentloaded", { timeout }),
        ).pipe(Effect.catchIf(isTimeoutError, () => Effect.void));
      }
    });
    /**
     * Has the page go to `to`. A dialog that opens on the way ends the wait,
     * for the bot to answer it: the page left objects, or the one that came
     * speaks, and neither goes on until then.
     */
    const navigate = (to: BrowserNavigation, options: Parameters<typeof goTo>[1]) =>
      Effect.andThen(settling.during(Effect.raceFirst(goTo(to, options), dialogOpens)), state);

    const answerDialog = Effect.fn("answerDialog")(function* (
      accept: boolean,
      promptText?: string,
    ) {
      if (leaving?.waits() === true) {
        // The page goes on to where it was going only now.
        yield* settling.during(Effect.sync(() => leaving.answer(accept)));
        return {};
      }
      const open = dialog;
      if (open === undefined)
        return yield* new BrowserHostError({
          reason: "invalid-target",
          detail: "No dialog is open.",
        });
      dialog = undefined;
      const openedBefore = windowsOpened;
      yield* settling.during(attempt(() => (accept ? open.accept(promptText) : open.dismiss())));
      // The page's script goes on only now, and may open a window or another dialog. One run after
      // it, on the session that hears of windows, ends once it is done. Leaving the page runs none.
      const wentOn = Effect.suspend(() =>
        dialog === undefined
          ? Effect.raceFirst(
              attempt(() => cdp.send("Runtime.evaluate", { expression: "0" })),
              dialogOpens,
            )
          : Effect.void,
      );
      if (open.type() !== "beforeunload")
        yield* wentOn.pipe(Effect.timeoutOption(UNRESPONSIVE_SCRIPT_MS), Effect.ignore);
      return windowsOpened === openedBefore ? {} : { opened: true as const };
    });

    const MOUSE_TYPE = { move: "mouseMoved", down: "mousePressed", up: "mouseReleased" } as const;

    const input = (given: BrowserPageInput) =>
      attempt(async () => {
        switch (given.type) {
          case "pointer":
            await cdp.send("Input.dispatchMouseEvent", {
              type: MOUSE_TYPE[given.action],
              x: given.x,
              y: given.y,
              button: given.button,
              buttons: given.buttons,
              clickCount: given.clickCount,
              modifiers: given.modifiers,
            });
            return;
          case "wheel":
            await cdp.send("Input.dispatchMouseEvent", {
              type: "mouseWheel",
              x: given.x,
              y: given.y,
              deltaX: given.deltaX,
              deltaY: given.deltaY,
              modifiers: given.modifiers,
            });
            return;
          case "key":
            await cdp.send("Input.dispatchKeyEvent", {
              type:
                given.action === "up"
                  ? "keyUp"
                  : given.text === undefined
                    ? "rawKeyDown"
                    : "keyDown",
              key: given.key,
              code: given.code,
              modifiers: given.modifiers,
              ...(given.text === undefined ? {} : { text: given.text }),
              ...(given.keyCode === undefined ? {} : { windowsVirtualKeyCode: given.keyCode }),
            });
            return;
          case "text":
            await cdp.send("Input.insertText", { text: given.text });
            return;
        }
      });

    const probe = (x: number, y: number) =>
      attempt(() => page.evaluate(editableAt, [x, y] as const)).pipe(
        Effect.map((editable) => editable === true),
      );

    return {
      tab,
      page,
      state,
      changes,
      snapshot,
      readChanges,
      act,
      evaluate,
      waitFor,
      navigate,
      answerDialog,
      documents: Effect.sync(() => documents),
      endPasskey: passkeys.end,
      screenshot: (options) => shoot(options.format, options.quality),
      input,
      probe,
      fill: makeFill({ page, cdp, noDialog, dialogOpens }),
      fillForm: makeFormFill({ cdp, noDialog }),
      emulate: makeEmulation({
        cdp,
        own: options.viewport ?? { kind: "view" },
        lock: yield* Semaphore.make(1),
      }),
      screencast,
      screencastAck,
    } satisfies DriverPage;
  });

const sameValues = (a: ReadonlyArray<string>, b: ReadonlyArray<string> | undefined) =>
  b !== undefined && a.length === b.length && a.every((value, i) => value === b[i]);
