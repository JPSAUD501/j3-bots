// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { BotId, Label, NonNegativeInt } from "./base.ts";
import {
  BrowserActReason,
  BrowserDialog,
  BrowserPasskey,
  BrowserTabRef,
  BrowserTargetName,
  BrowserTargetRole,
} from "./browser.ts";

// The `browser_*` tools a bot uses J3 Bots' browser through (decision 0110),
// and the page work a page host does for them (`browserHost.ts`). Their names
// and arguments mirror the engine's own browser tools, so a model that knows
// one knows the other. This file holds only their shapes: a tool's
// description is prompt text.

/** The tools, in the order a bot reads them. */
export const BROWSER_TOOL_NAMES = [
  "browser_tabs",
  "browser_open",
  "browser_navigate",
  "browser_snapshot",
  "browser_act",
  "browser_batch",
  "browser_evaluate",
  "browser_wait_for",
  "browser_dialog",
  "browser_close",
  "browser_bookmarks",
  "browser_extensions",
] as const;
export type BrowserToolName = (typeof BROWSER_TOOL_NAMES)[number];

/** What a step waits for when the call names no `timeoutMs`. */
export const DEFAULT_BROWSER_TIMEOUT_MS = 15_000;
/** The longest a call may ask one step to wait. */
export const MAX_BROWSER_TIMEOUT_MS = 60_000;
/** The most of an accessibility tree one answer carries, cut after masking. */
export const MAX_BROWSER_SNAPSHOT_LENGTH = 20_000;
/** The most an evaluation may return, as UTF-8 JSON. */
export const MAX_BROWSER_EVALUATE_RESULT_BYTES = 64_000;
/**
 * The longest expression `browser_evaluate` takes: well inside what a tool
 * call may carry through the engine.
 */
export const MAX_BROWSER_EXPRESSION_LENGTH = 10_000;
/** The most steps one `browser_batch` call runs. */
export const MAX_BROWSER_BATCH_STEPS = 25;
/** The longest text one `type` action types. */
export const MAX_BROWSER_TYPE_LENGTH = 10_000;
/** The longest locator or address a call takes. */
const MAX_LOCATOR_LENGTH = 1_024;
const MAX_ADDRESS_LENGTH = 2_048;

/** How long one step may wait, in milliseconds. */
export const BrowserTimeout = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: MAX_BROWSER_TIMEOUT_MS }),
);

/**
 * An element on the page: `aria-ref=<ref>` with a ref from a reading of the
 * page, or any Playwright locator, such as `text=Sign in`. A ref whose element
 * is gone, or that is of another document, is refused.
 */
export const BrowserLocator = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_LOCATOR_LENGTH),
);

/** What a bot looks for in a page's tree. */
export const BrowserFindText = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(200),
);

/** A point on the page, in its CSS pixels. */
export const BrowserCoordinate = Schema.Finite.check(
  Schema.isBetween({ minimum: -100_000, maximum: 100_000 }),
);

/**
 * An address a bot opens: absolute `http:` or `https:`, or a bare host,
 * which opens as `https:` (`http:` on a loopback host). The host refuses
 * any other scheme.
 */
export const BrowserAddress = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_ADDRESS_LENGTH),
);

/** The longest name a bot gives the task its tabs are for. */
export const MAX_BROWSER_TASK_LENGTH = 40;

/**
 * A bot's task in a few words: where the browser groups tabs, the name of
 * the group the tabs it opens for that task go in.
 *
 * Never widen it in place: it goes to the desktop app in `tab.open`, which an
 * older app would refuse whole. A new value needs a new optional field
 * (docs/architecture/clients.md, "Protocol compatibility").
 */
export const BrowserTask = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_BROWSER_TASK_LENGTH),
);

export const BrowserKeyModifier = Schema.Literals(["Alt", "Control", "Meta", "Shift"]);
export type BrowserKeyModifier = typeof BrowserKeyModifier.Type;

/** How long `open` and `navigate` wait: the `load` event (the default), the DOM, or not at all. */
export const BrowserReadiness = Schema.Literals(["load", "domContentLoaded", "none"]);
export type BrowserReadiness = typeof BrowserReadiness.Type;

// ---------------------------------------------------------------------------
// Actions on a page

const exactlyOneTarget = Schema.makeFilter(
  (input: {
    readonly locator?: string | undefined;
    readonly x?: number | undefined;
    readonly y?: number | undefined;
  }) => {
    if ((input.x === undefined) !== (input.y === undefined)) return "x and y go together.";
    return (
      (input.locator === undefined) !== (input.x === undefined) || "Give a locator, or x and y."
    );
  },
);

/** A point, both its axes or none; `false` when only one is given. */
const pointGiven = (x: number | undefined, y: number | undefined): boolean =>
  (x === undefined) === (y === undefined);

const pointerTarget = {
  locator: Schema.optionalKey(BrowserLocator),
  x: Schema.optionalKey(BrowserCoordinate),
  y: Schema.optionalKey(BrowserCoordinate),
  timeoutMs: Schema.optionalKey(BrowserTimeout),
};

/**
 * Why the bot takes an action that points, which its pointer shows while it
 * goes there: never kept, and never what the action does.
 */
const reason = Schema.optionalKey(BrowserActReason);

/**
 * One action on a page, as a page host runs it. `BrowserActInput` is the
 * same in the flat shape a tool's arguments take; decoding those arguments
 * with this schema checks the fields the chosen action needs.
 */
export const BrowserAction = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("click"),
    ...pointerTarget,
    button: Schema.optionalKey(Schema.Literals(["left", "right", "middle"])),
    clickCount: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))),
    /** Held while it clicks: only to a host with `fullActions`. */
    modifiers: Schema.optionalKey(Schema.Array(BrowserKeyModifier)),
    reason,
  }).check(exactlyOneTarget),
  Schema.Struct({
    action: Schema.Literal("type"),
    /** Without one, the text goes to the element that has focus, which must take text. */
    locator: Schema.optionalKey(BrowserLocator),
    text: Schema.String.check(Schema.isMaxLength(MAX_BROWSER_TYPE_LENGTH)),
    /** Replace what the field holds instead of adding to it. */
    clear: Schema.optionalKey(Schema.Boolean),
    timeoutMs: Schema.optionalKey(BrowserTimeout),
    reason,
  }),
  Schema.Struct({ action: Schema.Literal("hover"), ...pointerTarget, reason }).check(
    exactlyOneTarget,
  ),
  Schema.Struct({
    action: Schema.Literal("select"),
    locator: BrowserLocator,
    /** Options of one native `<select>`, by value or label. Empty clears it. */
    values: Schema.Array(Schema.String).check(Schema.isMaxLength(100)),
    timeoutMs: Schema.optionalKey(BrowserTimeout),
  }),
  Schema.Struct({
    action: Schema.Literal("drag"),
    /** What to drag; or the point to start at, `x` and `y`, only to a host with `fullActions`. */
    source: Schema.optionalKey(BrowserLocator),
    x: Schema.optionalKey(BrowserCoordinate),
    y: Schema.optionalKey(BrowserCoordinate),
    /** Where to drop it; or the point to let go at, only to a host with `fullActions`. */
    target: Schema.optionalKey(BrowserLocator),
    toX: Schema.optionalKey(BrowserCoordinate),
    toY: Schema.optionalKey(BrowserCoordinate),
    timeoutMs: Schema.optionalKey(BrowserTimeout),
    reason,
  }).check(
    Schema.makeFilter(({ source, x, y, target, toX, toY }) => {
      if (!pointGiven(x, y)) return "x and y go together.";
      if (!pointGiven(toX, toY)) return "toX and toY go together.";
      if ((source === undefined) === (x === undefined)) return "Give source, or x and y.";
      return (target === undefined) !== (toX === undefined) || "Give target, or toX and toY.";
    }),
  ),
  Schema.Struct({
    action: Schema.Literal("upload"),
    /**
     * Files for the page: paths the host can read. The server turns a
     * bot's workspace paths into these before it asks the host.
     */
    paths: Schema.Array(Schema.String.check(Schema.isMinLength(1))).check(Schema.isMaxLength(20)),
    /**
     * The `<input type=file>` to set, or a label for one. Without one, the files answer the
     * request the page made for some (`filesAsked`): only to a host with `fileRequests`.
     */
    locator: Schema.optionalKey(BrowserLocator),
    timeoutMs: Schema.optionalKey(BrowserTimeout),
  }),
  Schema.Struct({
    action: Schema.Literal("press"),
    /** One key, as `KeyboardEvent.key` names it, such as `Enter`; sent to the element with focus. */
    key: Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1), Schema.isMaxLength(64)),
    modifiers: Schema.optionalKey(Schema.Array(BrowserKeyModifier)),
  }),
  Schema.Struct({
    action: Schema.Literal("scroll"),
    /** A container to scroll, over its middle; without one, over `x` and `y`, or the page's middle. */
    locator: Schema.optionalKey(BrowserLocator),
    /** Only to a host with `fullActions`. */
    x: Schema.optionalKey(BrowserCoordinate),
    y: Schema.optionalKey(BrowserCoordinate),
    deltaX: Schema.optionalKey(BrowserCoordinate),
    deltaY: Schema.optionalKey(BrowserCoordinate),
  }).check(
    Schema.makeFilter((input) => {
      if (!pointGiven(input.x, input.y)) return "x and y go together.";
      if (input.locator !== undefined && input.x !== undefined)
        return "Give a locator, or x and y.";
      return input.deltaX !== undefined || input.deltaY !== undefined || "Give deltaX or deltaY.";
    }),
  ),
]);
export type BrowserAction = typeof BrowserAction.Type;

/**
 * The element an action went to, as the page's accessibility tree names it,
 * the bot's snapshot alike: its role and its name, never its value.
 * `checked`, for a box, a switch or a radio a left click went to, is whether
 * it is checked once the click is done.
 */
export const BrowserActTarget = Schema.Struct({
  role: BrowserTargetRole,
  name: BrowserTargetName,
  checked: Schema.optionalKey(Schema.Boolean),
});
export type BrowserActTarget = typeof BrowserActTarget.Type;

/** A key `press` sent, as it names it: kept only for a named key, never for a character. */
export const BrowserActKey = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(2),
  Schema.isMaxLength(64),
);

/**
 * What an action did, in what a person reads in its step: the element it
 * went to (`target`), the option a `select` chose when it chose one
 * (`option`, its label), where a `drag` let go (`to`), and the key a `press`
 * sent when it is a named key or a shortcut (`key`). What a bot types is
 * never kept. Each is left out where the host could not tell it: an action
 * by a point, an element with no name, a host before 0.27.
 */
export const BrowserActDid = Schema.Struct({
  target: Schema.optionalKey(BrowserActTarget),
  option: Schema.optionalKey(BrowserTargetName),
  to: Schema.optionalKey(BrowserActTarget),
  key: Schema.optionalKey(BrowserActKey),
});
export type BrowserActDid = typeof BrowserActDid.Type;

/**
 * What a scroll did. `moved`: whether anything moved: nothing does where the page takes the scroll
 * for itself, as a map does. `end`: whether what it scrolled has nothing more that way, for now: a
 * list may load more there. `outer`: what moved is around the list under the pointer, which could
 * not go on that way itself.
 */
export const BrowserScrolled = Schema.Struct({
  moved: Schema.Boolean,
  end: Schema.Boolean,
  outer: Schema.optionalKey(Schema.Literal(true)),
});
export type BrowserScrolled = typeof BrowserScrolled.Type;

/**
 * What an action did. `scrolled`: what a `scroll` moved. `selected`: what a
 * `select` action leaves selected, the values of the options now chosen.
 * `did`: what its step says it did. `opened`: the page opened a window while
 * the action ran, which the host tells of apart as a tab (`tab.opened`).
 * `document`: the document the page showed as the action ended, by how many it
 * has had. A host from before either never says it.
 */
export const BrowserActOutcome = Schema.Struct({
  selected: Schema.optionalKey(Schema.Array(Schema.String)),
  scrolled: Schema.optionalKey(BrowserScrolled),
  did: Schema.optionalKey(BrowserActDid),
  opened: Schema.optionalKey(Schema.Literal(true)),
  document: Schema.optionalKey(NonNegativeInt),
});
export type BrowserActOutcome = typeof BrowserActOutcome.Type;

/** What came of a dialog's answer. `opened`: the page opened a window as it went on, as for an action. */
export const BrowserDialogOutcome = Schema.Struct({ opened: BrowserActOutcome.fields.opened });
export type BrowserDialogOutcome = typeof BrowserDialogOutcome.Type;

/**
 * What a host waits for: every condition given at once. A locator matching an
 * element the page shows, text it shows, in any of its frames, or the address
 * holding a piece. With `gone`, that the page shows no such element and no
 * such text: only to a host with `fullActions`.
 */
export const BrowserWaitCondition = Schema.Struct({
  locator: Schema.optionalKey(BrowserLocator),
  text: Schema.optionalKey(Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1))),
  urlIncludes: Schema.optionalKey(Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1))),
  gone: Schema.optionalKey(Schema.Boolean),
  timeoutMs: Schema.optionalKey(BrowserTimeout),
}).check(
  Schema.makeFilter((input) => {
    const shown = input.locator !== undefined || input.text !== undefined;
    if (input.gone === true && !shown) return "gone goes with a locator or text.";
    return shown || input.urlIncludes !== undefined || "Give at least one condition.";
  }),
);
export type BrowserWaitCondition = typeof BrowserWaitCondition.Type;

/** Where `navigate` goes: an address, or back, forward or a reload. */
export const BrowserNavigation = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("url"), url: BrowserAddress }),
  Schema.Struct({ kind: Schema.Literals(["back", "forward", "reload"]) }),
]);
export type BrowserNavigation = typeof BrowserNavigation.Type;

// ---------------------------------------------------------------------------
// What a page shows

/** Why the tab shows the browser's error page instead of the page it tried. */
export const BrowserLoadError = Schema.Struct({
  url: Schema.String,
  /** Chromium's net error, such as -105 for a name that did not resolve. */
  code: Schema.Int,
  description: Schema.String,
});
export type BrowserLoadError = typeof BrowserLoadError.Type;

/** A page's viewport in CSS pixels: the space `x` and `y`, and a snapshot's boxes, are in. */
export const BrowserViewport = Schema.Struct({ width: NonNegativeInt, height: NonNegativeInt });
export type BrowserViewport = typeof BrowserViewport.Type;

/** A picture's size in its own pixels, and how they map onto the page's CSS pixels. */
export const BrowserImageSize = Schema.Struct({
  width: NonNegativeInt,
  height: NonNegativeInt,
  /**
   * Its pixels per CSS pixel of the page: the point at (x, y) in it is at
   * (x / scale, y / scale) in the viewport. Left out by a host that does not
   * say.
   */
  scale: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0))),
});
export type BrowserImageSize = typeof BrowserImageSize.Type;

/** A picture of the page's viewport, base64 in `data`. */
export const BrowserImage = Schema.Struct({
  mimeType: Schema.Literals(["image/png", "image/jpeg"]),
  data: Schema.String.check(Schema.isBase64()),
  ...BrowserImageSize.fields,
});
export type BrowserImage = typeof BrowserImage.Type;

/** A tab's page as its host reports it. `url` never holds a `data:` payload. */
export const BrowserPageState = Schema.Struct({
  tab: BrowserTabRef,
  url: Schema.String,
  title: Schema.String,
  loading: Schema.Boolean,
  loadError: Schema.NullOr(BrowserLoadError),
  /**
   * The page came over plain `http:`, from another computer than the browser's: anyone on the
   * way can read or change it. Left out by a host that does not say.
   */
  notSecure: Schema.optionalKey(Schema.Literal(true)),
  dialog: Schema.NullOr(BrowserDialog),
  /** The page's passkey request, from a host that watches them; a host before 0.22 never sends it. */
  passkey: Schema.optionalKey(Schema.NullOr(BrowserPasskey)),
  /**
   * A bot's action made the page ask for files, which `upload` without a locator answers until
   * another action or a new page: from a host with `fileRequests`.
   */
  filesAsked: Schema.optionalKey(Schema.Literals(["one", "several"])),
});
export type BrowserPageState = typeof BrowserPageState.Type;

/**
 * The page as a bot reads it: its accessibility tree, in which each element
 * a bot can act on carries `[ref=…]`, which names it for as long as it is on
 * the page. A password field's value, and any text the page hides
 * behind dots, shows as `••••••••`; a `data:` address keeps only its type.
 * With `boxes`, each element also carries `[box=x,y,width,height]`, in the
 * viewport's CSS pixels, what a frame holds included.
 */
export const BrowserPageSnapshot = Schema.Struct({
  ...BrowserPageState.fields,
  tree: Schema.String.check(Schema.isMaxLength(MAX_BROWSER_SNAPSHOT_LENGTH)),
  /** The tree was longer: a line that starts with `…` stands where some of it is left out. */
  truncated: Schema.Boolean,
  /** With `find`: how many places on the page hold the text, the ones in `tree` or more. */
  found: Schema.optionalKey(NonNegativeInt),
  /** Left out by a host that does not say. */
  viewport: Schema.optionalKey(BrowserViewport),
  /** With `includeImage`: the viewport as it looks, at most 1280 pixels wide. */
  image: Schema.optionalKey(BrowserImage),
});
export type BrowserPageSnapshot = typeof BrowserPageSnapshot.Type;

/**
 * What changed on a page since its reader last read it: nothing (`none`),
 * only where the page's focus is (`focus`), or what `lines` holds, the changed
 * lines of the tree, each after a mark (`treeChange.ts`).
 */
export const BrowserTreeChange = Schema.Struct({
  kind: Schema.Literals(["none", "focus", "changed"]),
  lines: BrowserPageSnapshot.fields.tree,
  truncated: Schema.Boolean,
});
export type BrowserTreeChange = typeof BrowserTreeChange.Type;

/**
 * The page once it is done with an action's work, for a reader who may know
 * it: with what changed since they last read it, or with its tree, for a page
 * they have not read or one that mostly changed. Neither while a dialog waits.
 * `waiting` when the page still waited for its server as it was read, so this
 * may not be all the action does.
 */
export const BrowserPageChanges = Schema.Struct({
  ...BrowserPageState.fields,
  waiting: Schema.optionalKey(Schema.Literal(true)),
  change: Schema.optionalKey(BrowserTreeChange),
  tree: Schema.optionalKey(BrowserPageSnapshot.fields.tree),
  truncated: Schema.optionalKey(Schema.Boolean),
  viewport: BrowserPageSnapshot.fields.viewport,
});
export type BrowserPageChanges = typeof BrowserPageChanges.Type;

/** An evaluation's result: the expression's value, as JSON, or null. */
export const BrowserEvaluation = Schema.Struct({ value: Schema.Json });
export type BrowserEvaluation = typeof BrowserEvaluation.Type;

// ---------------------------------------------------------------------------
// The tools' arguments
//
// Every tool but `browser_tabs` and `browser_open` takes an optional `tab`.
// Without one, it works on the bot's current tab: the one it last opened or
// acted on, or, for a bot that has none, the tab the person looks at.

const tabField = { tab: Schema.optionalKey(BrowserTabRef) };

export const BrowserTabsInput = Schema.Struct({});
export type BrowserTabsInput = typeof BrowserTabsInput.Type;

export const BrowserOpenInput = Schema.Struct({
  /** Omit for a blank tab. */
  url: Schema.optionalKey(BrowserAddress),
  /** Open it without bringing it to the front where the person looks. */
  background: Schema.optionalKey(Schema.Boolean),
  /** The task it is for: the group of tabs it goes in, with the bot's other tabs of that task. */
  group: Schema.optionalKey(BrowserTask),
  readiness: Schema.optionalKey(BrowserReadiness),
  timeoutMs: Schema.optionalKey(BrowserTimeout),
});
export type BrowserOpenInput = typeof BrowserOpenInput.Type;

export const BrowserNavigateInput = Schema.Struct({
  ...tabField,
  url: Schema.optionalKey(BrowserAddress),
  /** Instead of `url`: go back, forward, or reload the page. */
  go: Schema.optionalKey(Schema.Literals(["back", "forward", "reload"])),
  readiness: Schema.optionalKey(BrowserReadiness),
  timeoutMs: Schema.optionalKey(BrowserTimeout),
}).check(
  Schema.makeFilter(
    (input) => (input.url === undefined) !== (input.go === undefined) || "Give url or go.",
  ),
);
export type BrowserNavigateInput = typeof BrowserNavigateInput.Type;

export const BrowserSnapshotInput = Schema.Struct({
  ...tabField,
  /** Also return a picture of the page. */
  includeImage: Schema.optionalKey(Schema.Boolean),
  /** Also give each element's box in the tree. */
  boxes: Schema.optionalKey(Schema.Boolean),
  /** Only this element, by its ref, and what is under it. */
  within: Schema.optionalKey(BrowserLocator),
  /** Only the places that hold this text. */
  find: Schema.optionalKey(BrowserFindText),
  /** The tree from where a `…` line in an earlier answer said. */
  from: Schema.optionalKey(BrowserLocator),
});
export type BrowserSnapshotInput = typeof BrowserSnapshotInput.Type;

/**
 * `browser_act`'s arguments: one flat shape for every action, as the
 * engine's own tool takes them. The bridge decodes the same arguments with
 * `BrowserAction` for the fields the action needs.
 */
export const BrowserActInput = Schema.Struct({
  ...tabField,
  action: Schema.Literals([
    "click",
    "type",
    "hover",
    "select",
    "drag",
    "upload",
    "press",
    "scroll",
  ]),
  locator: Schema.optionalKey(BrowserLocator),
  x: Schema.optionalKey(BrowserCoordinate),
  y: Schema.optionalKey(BrowserCoordinate),
  button: Schema.optionalKey(Schema.Literals(["left", "right", "middle"])),
  clickCount: Schema.optionalKey(Schema.Int),
  text: Schema.optionalKey(Schema.String),
  clear: Schema.optionalKey(Schema.Boolean),
  values: Schema.optionalKey(Schema.Array(Schema.String)),
  source: Schema.optionalKey(BrowserLocator),
  target: Schema.optionalKey(BrowserLocator),
  toX: Schema.optionalKey(BrowserCoordinate),
  toY: Schema.optionalKey(BrowserCoordinate),
  /** Files in the bot's workspace. */
  paths: Schema.optionalKey(Schema.Array(Schema.String)),
  key: Schema.optionalKey(Schema.String),
  modifiers: Schema.optionalKey(Schema.Array(BrowserKeyModifier)),
  deltaX: Schema.optionalKey(BrowserCoordinate),
  deltaY: Schema.optionalKey(BrowserCoordinate),
  timeoutMs: Schema.optionalKey(BrowserTimeout),
  reason: Schema.optionalKey(Schema.String),
});
export type BrowserActInput = typeof BrowserActInput.Type;

export const BrowserEvaluateInput = Schema.Struct({
  ...tabField,
  expression: Schema.String.check(
    Schema.isTrimmed(),
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_BROWSER_EXPRESSION_LENGTH),
  ),
  /** Wait for a promise the expression returns. Default true. */
  awaitPromise: Schema.optionalKey(Schema.Boolean),
});
export type BrowserEvaluateInput = typeof BrowserEvaluateInput.Type;

export const BrowserWaitForInput = Schema.Struct({
  ...tabField,
  ...BrowserWaitCondition.fields,
  /** Instead of a condition of the page: until a file downloading from the tab ends, saved or not. */
  download: Schema.optionalKey(Schema.Boolean),
});
export type BrowserWaitForInput = typeof BrowserWaitForInput.Type;

export const BrowserDialogInput = Schema.Struct({
  ...tabField,
  accept: Schema.Boolean,
  /** The text to answer a prompt with. */
  promptText: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(MAX_BROWSER_TYPE_LENGTH))),
});
export type BrowserDialogInput = typeof BrowserDialogInput.Type;

export const BrowserCloseInput = Schema.Struct(tabField);
export type BrowserCloseInput = typeof BrowserCloseInput.Type;

// ---------------------------------------------------------------------------
// The tools' results

/** A bot, as another bot reads it in a tool's result. */
export const BrowserBotName = Schema.Struct({ bot: BotId, name: Label });
export type BrowserBotName = typeof BrowserBotName.Type;

/**
 * A tab as `browser_tabs` lists it to a bot. A private tab is never listed.
 *
 * - `where`: `app` on the person's computer (`computer` names it), `server`,
 *   or `parked`, which the next use opens again.
 * - `looking`: the tab the person has in front of them in the app now.
 * - `current`: this bot's current tab.
 * - `using`: who holds the tab now. A bot that is not this one, or the
 *   person, means this bot's actions there wait or fail; reading never does.
 */
export const BrowserToolTab = Schema.Struct({
  tab: BrowserTabRef,
  url: Schema.String,
  title: Schema.String,
  loading: Schema.Boolean,
  where: Schema.Literals(["app", "server", "parked"]),
  computer: Schema.optionalKey(Label),
  looking: Schema.Boolean,
  current: Schema.Boolean,
  openedBy: Schema.Union([Schema.Literals(["person", "page"]), BrowserBotName]),
  onIt: Schema.Array(BrowserBotName),
  using: Schema.Union([Schema.Literals(["nobody", "person", "server"]), BrowserBotName]),
  dialog: Schema.NullOr(BrowserDialog),
  passkey: Schema.NullOr(BrowserPasskey),
});
export type BrowserToolTab = typeof BrowserToolTab.Type;

/**
 * One short line the server adds to a result when something the bot did
 * not cause changed the tab: another bot acted on it, the person is using
 * it, or it moved between browsers.
 */
const noticeField = { notice: Schema.optionalKey(Schema.String) };

export const BrowserTabsResult = Schema.Struct({ tabs: Schema.Array(BrowserToolTab) });
export type BrowserTabsResult = typeof BrowserTabsResult.Type;

/** What `browser_open` and `browser_navigate` return: the page now. */
export const BrowserTabResult = Schema.Struct({ ...BrowserPageState.fields, ...noticeField });
export type BrowserTabResult = typeof BrowserTabResult.Type;

/** What `browser_snapshot` returns: the page, and the picture's size, which goes beside it. */
export const BrowserSnapshotResult = Schema.Struct({
  ...BrowserPageSnapshot.fields,
  image: Schema.optionalKey(BrowserImageSize),
  ...noticeField,
});
export type BrowserSnapshotResult = typeof BrowserSnapshotResult.Type;

/** A tab a page opened, which is now the bot's current tab. */
export const BrowserOpenedTab = Schema.Struct({
  tab: BrowserTabRef,
  url: Schema.String,
  title: Schema.String,
});
export type BrowserOpenedTab = typeof BrowserOpenedTab.Type;

/**
 * A tab's page as an action, a dialog's answer or a batch leaves it: the page,
 * with what changed since the bot last read it (`change`) or its tree
 * (`tree`, `truncated`), or why there is neither (`unread`). `waiting` says
 * that the page may not show all that was done to it yet.
 */
export const BrowserPageAfter = Schema.Struct({
  ...BrowserPageState.fields,
  waiting: Schema.optionalKey(Schema.String),
  change: Schema.optionalKey(Schema.String),
  tree: Schema.optionalKey(BrowserPageSnapshot.fields.tree),
  truncated: Schema.optionalKey(Schema.Boolean),
  viewport: BrowserPageSnapshot.fields.viewport,
  unread: Schema.optionalKey(Schema.String),
});
export type BrowserPageAfter = typeof BrowserPageAfter.Type;

/**
 * What `browser_dialog` returns: the page after the answer, and `opened`, the
 * tab the page then opened, whose page it is.
 */
export const BrowserDialogResult = Schema.Struct({
  ...BrowserPageAfter.fields,
  opened: Schema.optionalKey(BrowserOpenedTab),
  ...noticeField,
});
export type BrowserDialogResult = typeof BrowserDialogResult.Type;

/**
 * What `browser_act` returns: the page after the action, and `opened`, the tab
 * the action made the page open, whose page it is. What its step says it did
 * goes to the conversation, not to the bot.
 */
export const BrowserActResult = Schema.Struct({
  selected: BrowserActOutcome.fields.selected,
  scrolled: BrowserActOutcome.fields.scrolled,
  opened: Schema.optionalKey(BrowserOpenedTab),
  ...BrowserPageAfter.fields,
  ...noticeField,
});
export type BrowserActResult = typeof BrowserActResult.Type;

export const BrowserEvaluateResult = Schema.Struct({
  ...BrowserEvaluation.fields,
  ...noticeField,
});
export type BrowserEvaluateResult = typeof BrowserEvaluateResult.Type;

/** What `browser_wait_for` and `browser_close` return. */
export const BrowserDoneResult = Schema.Struct(noticeField);
export type BrowserDoneResult = typeof BrowserDoneResult.Type;

/**
 * What `browser_batch` returns: a line for each step that ran, in order;
 * where it stopped and why, when it stopped short; the page after each step
 * that asked for it (`after`, the step's number from 1); and the page at the
 * end. The page of a step that asked for a window is the one at the end while
 * no tab has come of it, and is among `snapshots`, asked for or not, when the
 * tab came as that page was read.
 */
export const BrowserBatchResult = Schema.Struct({
  steps: Schema.Array(Schema.String),
  stopped: Schema.optionalKey(Schema.String),
  snapshots: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        after: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_BROWSER_BATCH_STEPS })),
        ...BrowserPageAfter.fields,
      }),
    ),
  ),
  page: BrowserPageAfter,
  ...noticeField,
});
export type BrowserBatchResult = typeof BrowserBatchResult.Type;
