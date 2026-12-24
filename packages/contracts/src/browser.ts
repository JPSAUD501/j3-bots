// SPDX-License-Identifier: AGPL-3.0-or-later
import { botColors } from "@j3-bots/design-tokens/names";
import * as Schema from "effect/Schema";
import { BotId, DeviceId, MAX_ID_LENGTH, NonNegativeInt, OpenLiterals } from "./base.ts";

// J3 Bots' browser (decision 0110): tabs J3 Bots runs itself, on a desktop
// app's own browser or on the server's, shared by the person and every bot
// that may browse. A client follows one bot's tabs on the RPC socket
// (`browser.subscribe`), and watches and drives one on the media socket
// (`HTTP_PATHS.browser`). `SharedBrowserTabs` is the shape of the list of
// every tab, which no call serves yet. A page host speaks `browserHost.ts`;
// a bot reaches the tabs through the `browser_*` tools (`browserTools.ts`).

/**
 * One tab, as J3 Bots names it everywhere: to clients, to page hosts and to
 * bots. Opaque.
 */
export const BrowserTabRef = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_ID_LENGTH),
).pipe(Schema.brand("BrowserTabRef"));
export type BrowserTabRef = typeof BrowserTabRef.Type;

/**
 * A login the person sent in a desktop's tab, which the app offers to save
 * (decision 0114). The app names it and keeps its values meanwhile; the
 * name carries none of them.
 */
export const BrowserLoginOffer = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_ID_LENGTH),
).pipe(Schema.brand("BrowserLoginOffer"));
export type BrowserLoginOffer = typeof BrowserLoginOffer.Type;

/**
 * An address the person sent in a form of a desktop's tab, which the app
 * offers to save (decision 0144). The app names it and keeps its values
 * meanwhile; the name carries none of them.
 */
export const BrowserFormOffer = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_ID_LENGTH),
).pipe(Schema.brand("BrowserFormOffer"));
export type BrowserFormOffer = typeof BrowserFormOffer.Type;

/**
 * A browser extension, by the id Chromium gives it: the first 16 bytes of
 * the SHA-256 of its public key, each hex digit written as a letter from
 * `a` to `p`. The Chrome Web Store's id of an extension is this id.
 */
export const BrowserExtensionId = Schema.String.check(Schema.isPattern(/^[a-p]{32}$/)).pipe(
  Schema.brand("BrowserExtensionId"),
);
export type BrowserExtensionId = typeof BrowserExtensionId.Type;

/**
 * A site, as the person names one for extensions' site access: a match
 * pattern for one host, or a host and those under it (`*.`), on `http`,
 * `https` or both (`*`), with a port or any, at any path, as
 * `*://example.com/*` or `https://*.example.com:8443/*`.
 */
export const BrowserExtensionSite = Schema.String.check(
  Schema.isMaxLength(300),
  Schema.isPattern(/^(\*|https?):\/\/(\*\.)?[a-z0-9.\-[\]:]+(:\d{1,5})?\/\*$/),
);
export type BrowserExtensionSite = typeof BrowserExtensionSite.Type;

/** The most sites a list of the person's holds, as Chrome sets none and a list must. */
export const MAX_BROWSER_EXTENSION_SITES = 200;

/**
 * Where the person lets an extension read and change sites, as Chrome's
 * "Site access": on every site it asks for (`all`), or only on those of
 * `sites` it asks for (`specific`), none while the list is empty.
 */
export const BrowserExtensionSiteAccess = Schema.Union([
  Schema.TaggedStruct("all", {}),
  Schema.TaggedStruct("specific", {
    sites: Schema.Array(BrowserExtensionSite).check(
      Schema.isMaxLength(MAX_BROWSER_EXTENSION_SITES),
    ),
  }),
]);
export type BrowserExtensionSiteAccess = typeof BrowserExtensionSiteAccess.Type;

/**
 * An extension's site access, with the sites the person allows no extension
 * on (`blocked`, Chrome's "Don't allow extensions on these sites").
 */
export const BrowserExtensionSites = Schema.Struct({
  access: BrowserExtensionSiteAccess,
  blocked: Schema.Array(BrowserExtensionSite).check(
    Schema.isMaxLength(MAX_BROWSER_EXTENSION_SITES),
  ),
});
export type BrowserExtensionSites = typeof BrowserExtensionSites.Type;

const ExtensionText = (max: number) => Schema.String.check(Schema.isMaxLength(max));

/** An extension's icon, as its review shows it: a PNG of its own, as a data URL. */
export const BrowserExtensionIcon = Schema.String.check(
  Schema.isStartingWith("data:image/png;base64,"),
  Schema.isMaxLength(200_000),
);

/**
 * What an extension can reach, as its review says it (decision 0129): the
 * APIs it asks for, those it may ask for later among them (`permissions`,
 * by their manifest names), the sites it can read and change (`hosts`, as
 * match patterns), the APIs it asks for that the desktop's browser lacks
 * (`missing`), and of those, the ones the bots' browser on the server has
 * (`onServer`).
 */
export const BrowserExtensionReach = {
  permissions: Schema.Array(ExtensionText(128)).check(Schema.isMaxLength(200)),
  hosts: Schema.Array(ExtensionText(1024)).check(Schema.isMaxLength(200)),
  missing: Schema.Array(ExtensionText(128)).check(Schema.isMaxLength(200)),
  onServer: Schema.Array(ExtensionText(128)).check(Schema.isMaxLength(200)),
};
export type BrowserExtensionReach = Schema.Struct<typeof BrowserExtensionReach>["Type"];

/**
 * An extension a bot asks to add to the person's browsers, or to remove from
 * them, as its card shows it (decision 0129): what the review before an
 * extension is added shows, read from its package: by the server, or, for one to remove, by a desktop that has it. Its name
 * and description are given in each language J3 Bots speaks (`texts`), the
 * first the one a client falls back on, so each client shows its own.
 */
export const BrowserExtensionCard = Schema.Struct({
  id: BrowserExtensionId,
  version: Schema.String.check(Schema.isMaxLength(64)),
  icon: Schema.NullOr(BrowserExtensionIcon),
  texts: Schema.NonEmptyArray(
    Schema.Struct({
      language: Schema.String.check(Schema.isMaxLength(16)),
      name: Schema.String.check(Schema.isMaxLength(256)),
      description: Schema.String.check(Schema.isMaxLength(1024)),
    }),
  ).check(Schema.isMaxLength(8)),
  ...BrowserExtensionReach,
});
export type BrowserExtensionCard = typeof BrowserExtensionCard.Type;

/**
 * An extension from the Chrome Web Store, downloaded and verified, as the
 * person is asked about it before it is added: what it is and what it can
 * reach, read from its own package, never from a page.
 */
export const BrowserExtensionReview = Schema.Struct({
  id: BrowserExtensionId,
  name: ExtensionText(256),
  version: ExtensionText(64),
  description: ExtensionText(1024),
  icon: Schema.NullOr(BrowserExtensionIcon),
  ...BrowserExtensionReach,
});
export type BrowserExtensionReview = typeof BrowserExtensionReview.Type;

/**
 * Who acts on a tab, as the reader of the value sees it.
 *
 * - `bot`: a bot may act on it; no person holds it.
 * - `you`: on the tab list, this device; on the media socket, this socket.
 * - `another-device`: a person on another device, or on another socket of
 *   this one, holds it. Bots cannot act on the tab meanwhile.
 * - `nobody`: no bot and no person.
 */
export const BrowserController = Schema.Literals(["bot", "you", "another-device", "nobody"]);
export type BrowserController = typeof BrowserController.Type;

export const BrowserDialogKind = Schema.Literals(["alert", "confirm", "prompt", "beforeunload"]);
export type BrowserDialogKind = typeof BrowserDialogKind.Type;

/** A dialog the page waits on: it blocks the page until someone answers it. */
export const BrowserDialog = Schema.Struct({
  kind: BrowserDialogKind,
  message: Schema.String,
  defaultValue: Schema.String,
});
export type BrowserDialog = typeof BrowserDialog.Type;

/**
 * A page's request for a passkey or a security key (WebAuthn, decision
 * 0145): to sign in with one (`sign-in`) or to make one (`register`), asked
 * by a frame of `site`, the host name of its origin ("" for none).
 *
 * - `waiting`: the request is open, for the person at that browser to
 *   answer with their passkey or key, or to cancel. The page waits on it.
 * - `refused`: the browser has no passkey to give, and told the page no at
 *   once, as cancelling Chrome's own dialog does. It stays said until the
 *   page's next document.
 */
export const BrowserPasskey = Schema.Struct({
  use: Schema.Literals(["sign-in", "register"]),
  site: Schema.String.check(Schema.isMaxLength(253)),
  status: Schema.Literals(["waiting", "refused"]),
});
export type BrowserPasskey = typeof BrowserPasskey.Type;

/**
 * Why a parked tab did not open again for the person, or closed as they
 * watched it. No browser could take it: the server's cannot start
 * (`browser-unavailable`) or this server runs none (`browser-app-only`), or
 * it is full (`browser-full`). The one that took it did not open its page: not
 * in time (`browser-page-timeout`), or failing (`browser-page-failed`), or it
 * refuses the address (`browser-address-refused`). Or its page or its browser
 * stopped working (`browser-page-crashed`).
 */
export const BROWSER_TAB_PROBLEMS = [
  "browser-unavailable",
  "browser-app-only",
  "browser-full",
  "browser-page-timeout",
  "browser-page-failed",
  "browser-address-refused",
  "browser-page-crashed",
] as const;
export type BrowserTabProblem = (typeof BROWSER_TAB_PROBLEMS)[number];

/**
 * Where a tab runs now.
 *
 * - `desktop`: in the J3 Bots app on that computer, in its own browser.
 *   `away` while that app's connection is gone: the tab waits 45 seconds
 *   for it to come back, with no new picture and taking no input, and is parked
 *   if it does not. A bot that uses it meanwhile opens it again where a new
 *   tab opens. A server before `away` never sends it, at the same protocol
 *   version. `pointers` when that app's pictures of its tabs show the bots'
 *   pointers already (its host's `pointers`), so a view draws none over them.
 * - `server`: in the server's own browser.
 * - `parked`: its host went away (the app closed, or the server's browser
 *   let an idle tab go). It keeps its address and title, and the next bot
 *   that uses it opens it again where a new tab opens: in the app the person
 *   used last, else on the server. So does the person who watches it, with an
 *   `open` frame, as `opens` says: `now`, as their view shows it; `asked`,
 *   once they press for it, since the computer it last ran on may have it
 *   still (`device`, when known and away now: it closes its own copy when it
 *   comes back), or since it just failed (`problem`); `opening`, a browser is
 *   opening it already. A server before `opens` never sends it: only a bot
 *   opens a parked tab there.
 */
export const BrowserTabWhere = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("desktop"),
    device: DeviceId,
    away: Schema.optionalKey(Schema.Literal(true)),
    pointers: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.Struct({ kind: Schema.Literal("server") }),
  Schema.Struct({
    kind: Schema.Literal("parked"),
    opens: Schema.optionalKey(OpenLiterals(["now", "opening", "asked"])),
    problem: Schema.optionalKey(OpenLiterals(BROWSER_TAB_PROBLEMS)),
    device: Schema.optionalKey(DeviceId),
  }),
]);
export type BrowserTabWhere = typeof BrowserTabWhere.Type;

/**
 * Who opened a tab: the person on a device, a bot, or a page, as a sign-in
 * opens a pop-up. A pop-up stays on the host of the tab that opened it,
 * since the page needs its opener.
 */
export const BrowserTabOpener = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("person"), device: DeviceId }),
  Schema.Struct({ kind: Schema.Literal("bot"), botId: BotId }),
  Schema.Struct({ kind: Schema.Literal("page"), tab: BrowserTabRef }),
]);
export type BrowserTabOpener = typeof BrowserTabOpener.Type;

/**
 * Who holds a tab, so that nobody else acts on it.
 *
 * - `person`: the person used the page from `device`: a click, a key or a
 *   scroll on it, in the app or through a viewer. Moving the pointer,
 *   scrolling the view, finding in the page and zooming do not count. The
 *   hold ends by itself at `until`, 10 seconds after their last input; it
 *   is null while they asked the bots to wait for them, until they say to
 *   go on. Bots' actions fail meanwhile; reading the page still works.
 * - `bot`: a bot's lease. It acts in turn, and others' actions wait behind
 *   it. It lapses at `until`, 5 seconds after its last action ends, or
 *   when its turn ends.
 * - `fill`: the server is typing a saved login.
 */
export const BrowserTabHolder = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("person"),
    device: DeviceId,
    until: Schema.NullOr(Schema.DateTimeUtc),
    /**
     * They asked the bots to wait for them: they use the page from any of their devices meanwhile,
     * and end it from any (`release` with `continue`). Absent from an older server.
     */
    anywhere: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.Struct({ kind: Schema.Literal("bot"), botId: BotId, until: Schema.DateTimeUtc }),
  Schema.Struct({ kind: Schema.Literal("fill") }),
]);
export type BrowserTabHolder = typeof BrowserTabHolder.Type;

/** The side of a site's icon as hosts report it, in pixels: sharp at twice a 16-pixel tile. */
export const BROWSER_ICON_SIZE = 32;
/** The longest icon a host reports, as its address: a few kilobytes of PNG. */
export const MAX_BROWSER_ICON_LENGTH = 12_000;

/**
 * A site's icon as every client draws it: a PNG of `BROWSER_ICON_SIZE`
 * pixels a side, as a `data:` address. The host fetched the page's own icon
 * and drew it at that size; a client draws it in place of the site's letter.
 */
export const BrowserTabIcon = Schema.String.check(
  Schema.isStartingWith("data:image/png;base64,"),
  Schema.isMaxLength(MAX_BROWSER_ICON_LENGTH),
);
export type BrowserTabIcon = typeof BrowserTabIcon.Type;

/** The longest name a group of tabs takes on a desktop's strip. */
export const MAX_BROWSER_TAB_GROUP_TITLE = 64;

/**
 * The group a tab is in on its desktop's strip ([decision 0183](../../../docs/decisions/0183-a-groups-chip-shows-the-bots-on-its-tabs-not-an-owner.md)),
 * as a phone's list of tabs shows it: the group's id on that desktop, its
 * name, which may be empty, and its color, one of the bots' colors as an
 * avatar's and a saved group's are.
 */
export const BrowserTabGroup = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_ID_LENGTH)),
  title: Schema.String.check(Schema.isMaxLength(MAX_BROWSER_TAB_GROUP_TITLE)),
  color: Schema.Literals(botColors),
});
export type BrowserTabGroup = typeof BrowserTabGroup.Type;

/** The fields every view of a tab shares. */
const sharedTabFields = {
  ref: BrowserTabRef,
  /** Empty for a tab that has not loaded a page yet. */
  url: Schema.String,
  title: Schema.String,
  loading: Schema.Boolean,
  where: BrowserTabWhere,
  openedBy: BrowserTabOpener,
  /** The bots that used the tab recently, the most recent first: the faces on it. */
  onIt: Schema.Array(BotId),
  /** The bot whose action runs on the tab right now, if any. */
  acting: Schema.NullOr(BotId),
  heldBy: Schema.NullOr(BrowserTabHolder),
  dialog: Schema.NullOr(BrowserDialog),
};

/**
 * A tab, as the person's clients see it. Tabs belong to nobody: every bot
 * that may browse sees and may use each one, the person's own included, and
 * several bots may work on one.
 */
export const SharedBrowserTab = Schema.Struct({
  ...sharedTabFields,
  /**
   * A private tab, which only the person sees: no bot lists or uses it, the
   * shared sign-ins never take its cookies, and it is forgotten when closed.
   */
  private: Schema.Boolean,
  /** The site's icon, once its host reported one; a server before icons never sends it. */
  icon: Schema.optionalKey(BrowserTabIcon),
  /**
   * The group its desktop's strip has it in, from a desktop that reports
   * groups; a server or a desktop before groups never sends it.
   */
  group: Schema.optionalKey(BrowserTabGroup),
});
export type SharedBrowserTab = typeof SharedBrowserTab.Type;

/** Every tab, as they are now: the list the person and the bots share. */
export const SharedBrowserTabs = Schema.Struct({ tabs: Schema.Array(SharedBrowserTab) });
export type SharedBrowserTabs = typeof SharedBrowserTabs.Type;

/**
 * A tab in one bot's view (`browser.subscribe`): a tab that bot is on. The
 * fields after `front` come from a server that shares its tabs (decision
 * 0110), and are absent from one before it.
 */
export const BrowserTab = Schema.Struct({
  ref: BrowserTabRef,
  /** The bot whose tabs were asked for. */
  botId: BotId,
  url: Schema.String,
  title: Schema.String,
  loading: Schema.Boolean,
  controller: BrowserController,
  /**
   * The bot's tab that most recently opened or navigated: the one to show
   * first. A pop-up a page opens, as a sign-in does, is a tab of its own and
   * becomes the front tab.
   */
  front: Schema.Boolean,
  where: Schema.optionalKey(sharedTabFields.where),
  openedBy: Schema.optionalKey(sharedTabFields.openedBy),
  onIt: Schema.optionalKey(sharedTabFields.onIt),
  acting: Schema.optionalKey(sharedTabFields.acting),
  heldBy: Schema.optionalKey(sharedTabFields.heldBy),
  /** The site's icon, as on `SharedBrowserTab`. */
  icon: Schema.optionalKey(BrowserTabIcon),
});
export type BrowserTab = typeof BrowserTab.Type;

/** One frame of `browser.subscribe`: every tab the bot is on, as they are now. */
export const BrowserTabs = Schema.Struct({ tabs: Schema.Array(BrowserTab) });
export type BrowserTabs = typeof BrowserTabs.Type;

// ---------------------------------------------------------------------------
// Sign-ins

/**
 * A site, as the person signs in to it: its registrable domain in ASCII
 * ("example.co.uk", "xn--bcher-kva.example"), without a scheme or a port.
 */
export const BrowserSite = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(253));
export type BrowserSite = typeof BrowserSite.Type;

/**
 * The sites the person is signed in to in J3 Bots' browser, which every bot
 * that may browse uses too: the sites a shared tab showed as its page whose
 * cookies or storage the shared sign-ins hold. With another status the list
 * is empty, and nothing is signed out because of it:
 *
 * - `unreadable`: the sign-ins do not open under the secrets' key (another
 *   key, or a damaged file). Signing out of all sites starts them again.
 * - `locked`: the secrets cannot be read now, so neither can the sign-ins.
 *   Nothing can be signed out until they can.
 */
export const BrowserSignIns = Schema.Struct({
  status: Schema.Literals(["ready", "unreadable", "locked"]),
  sites: Schema.Array(
    Schema.Struct({
      site: BrowserSite,
      /**
       * An origin of the site keeps more in IndexedDB than the sign-ins
       * carry between browsers: its cookies and `localStorage` still go to
       * every browser, its databases stay where they are.
       */
      tooBig: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
});
export type BrowserSignIns = typeof BrowserSignIns.Type;

// ---------------------------------------------------------------------------
// The media socket

/** The largest picture a viewer may ask for, in device pixels. */
export const MAX_BROWSER_VIEW = { width: 3840, height: 2160 } as const;
/** What a viewer gets when it asks for no size. */
export const DEFAULT_BROWSER_VIEW = { width: 1280, height: 800, quality: 70 } as const;
/** The longest text one `text` frame types. */
export const MAX_BROWSER_TEXT_LENGTH = 10_000;
/** The longest address a `navigate` frame takes. */
export const MAX_BROWSER_URL_LENGTH = 2_048;
/**
 * How long a person holds a tab after their last input to its page, in
 * milliseconds: bots act on it again once it passes (`BrowserTabHolder`).
 */
export const BROWSER_PERSON_HOLD_MS = 10_000;

/**
 * How the server closes a media socket, besides a normal close (1000) after
 * a `gone` or `setup-needed` frame.
 *
 * - `invalid` (1008): the request named no tab or a size out of range, or the
 *   device was revoked while the socket was open.
 * - `reconnect` (1012): the browser restarted; open the socket again. Only
 *   from a server before J3 Bots' own browser (no `sharedBrowser` in the
 *   roster): on one with it, a tab whose host goes away keeps its socket and
 *   its last picture, and its pictures resume wherever it opens again.
 * - `unavailable` (1013): the engine is not ready; try again later. Only from
 *   a server before J3 Bots' own browser.
 * - `replaced` (4409): this device opened another socket on the same tab,
 *   which took this one's place, control included.
 */
export const BROWSER_CLOSE_CODES = {
  invalid: 1008,
  reconnect: 1012,
  unavailable: 1013,
  replaced: 4409,
} as const;

/** The query of a media socket's upgrade, besides the credential. */
export const BrowserViewQuery = Schema.Struct({
  ref: BrowserTabRef,
  maxWidth: Schema.optionalKey(
    Schema.NumberFromString.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 64, maximum: MAX_BROWSER_VIEW.width }),
    ),
  ),
  maxHeight: Schema.optionalKey(
    Schema.NumberFromString.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 64, maximum: MAX_BROWSER_VIEW.height }),
    ),
  ),
  /** JPEG quality, 1 to 100. Lower it on a slow link. */
  quality: Schema.optionalKey(
    Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 100 })),
  ),
  /**
   * For one picture, as a list of tabs shows, which wakes no tab: with none to give, the socket
   * closes. An older server wakes the tab.
   */
  still: Schema.optionalKey(Schema.Literal("true")),
});
export type BrowserViewQuery = typeof BrowserViewQuery.Type;

/** A point on the page, in the page's CSS pixels (see `viewport`), never the picture's. */
const Coordinate = Schema.Finite.check(Schema.isBetween({ minimum: -100_000, maximum: 100_000 }));

/** The longest name of an element, or of an option, an action's step keeps: a longer one is cut, with an ellipsis. */
export const MAX_BROWSER_TARGET_NAME = 80;

/** An element's accessible name, as a step and a bot's pointer show it. */
export const BrowserTargetName = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_BROWSER_TARGET_NAME),
);

/** An element's WAI-ARIA role, as the accessibility tree gives it: `button`, `checkbox`, `textbox`. */
export const BrowserTargetRole = Schema.String.check(Schema.isPattern(/^[a-z]{1,32}$/));

/** The longest reason a bot gives for an action, which its pointer shows. */
export const MAX_BROWSER_ACT_REASON = 120;

/** Why a bot takes an action, in its own few words, for the person who watches. */
export const BrowserActReason = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_BROWSER_ACT_REASON),
);

/**
 * What a bot's pointer is about to do where it goes, which its label says
 * as a verb: click, check or uncheck a box, turn a switch on or off, choose
 * a radio, type into a field, point at something, drag it.
 */
export const BrowserAimVerb = Schema.Literals([
  "click",
  "check",
  "uncheck",
  "switchOn",
  "switchOff",
  "choose",
  "type",
  "hover",
  "drag",
]);
export type BrowserAimVerb = typeof BrowserAimVerb.Type;

/**
 * Where a bot's pointer goes and what it does there, while it goes: the
 * element's box in the page's CSS pixels, as the pointer's own point, which
 * the pointer marks at its corners; what it is to do there (`verb`); the
 * element's accessible name, as its snapshot read it, when the bot named the
 * element by a ref; and why, when the bot said (`reason`). Never on a
 * private tab, where no bot acts.
 */
export const BrowserPointerAim = Schema.Struct({
  verb: BrowserAimVerb,
  box: Schema.Struct({
    x: Coordinate,
    y: Coordinate,
    width: Coordinate.check(Schema.isGreaterThanOrEqualTo(0)),
    height: Coordinate.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  name: Schema.optionalKey(BrowserTargetName),
  reason: Schema.optionalKey(BrowserActReason),
});
export type BrowserPointerAim = typeof BrowserPointerAim.Type;

/** Alt 1, Control 2, Meta 4, Shift 8, combined. */
const Modifiers = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15 }));

/** An `http:` or `https:` address: a client never opens a local file or a browser page. */
export const BrowserWebAddress = Schema.String.check(
  Schema.isMaxLength(MAX_BROWSER_URL_LENGTH),
  Schema.makeFilter((value: string) => {
    if (!URL.canParse(value)) return "an absolute address";
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:" || "an http or https address";
  }),
);

/**
 * What the server sends as JSON text. Every frame of the page itself is a
 * binary message holding one JPEG, which the client answers with `ack` once
 * it has drawn it: the server sends nothing newer until then, and only the
 * newest picture waits behind it.
 *
 * A client passes over a `type` it does not know.
 */
export const BrowserServerFrame = Schema.Union([
  /** The page's size in CSS pixels: input coordinates are in this space. */
  Schema.Struct({
    type: Schema.Literal("viewport"),
    width: NonNegativeInt,
    height: NonNegativeInt,
  }),
  /**
   * Who acts on the tab, from this socket's point of view, and the dialog the
   * page waits on, if any. `generation` grows with each change of hands.
   */
  Schema.Struct({
    type: Schema.Literal("control"),
    controller: BrowserController,
    generation: NonNegativeInt,
    dialog: Schema.NullOr(BrowserDialog),
  }),
  /** The answer to a `probe`: whether a tap there lands in a field that takes text. */
  Schema.Struct({
    type: Schema.Literal("probe"),
    x: Coordinate,
    y: Coordinate,
    editable: Schema.Boolean,
  }),
  /**
   * Where a bot points while it acts on the tab, and when it clicks: sent
   * only while a bot acts, never for a person's input. `botId` names the
   * bot, since several may work on one tab; a server from before shared
   * tabs leaves it out, and the pointer is then the tab's one bot's. `aim`:
   * what the pointer is about to do there, on the element it marks, from a
   * server and a host since 0.27.
   */
  Schema.Struct({
    type: Schema.Literal("cursor"),
    action: Schema.Literals(["move", "click"]),
    x: Coordinate,
    y: Coordinate,
    botId: Schema.optionalKey(BotId),
    aim: Schema.optionalKey(BrowserPointerAim),
  }),
  /**
   * The engine's browser cannot start until the host is set up; `j3-bots
   * doctor` says how. Only from a server before J3 Bots' own browser (no
   * `sharedBrowser` in the roster): on one with it, the engine status's
   * `browser` says whether the server's own browser can run.
   */
  Schema.Struct({
    type: Schema.Literal("setup-needed"),
    need: Schema.Literals(["sandbox", "libraries"]),
  }),
  /**
   * The person's input was not applied: the tab runs in no browser now, so
   * nothing took it, and it holds the tab for nobody. `away`: the app it
   * runs in lost its connection, and the tab waits for it (`BrowserTabWhere`
   * `away`); `parked`: it runs nowhere until it is opened again. One for
   * each input to the page or answer to its dialog, never for moving the
   * pointer. Only from a server that shares its tabs.
   */
  Schema.Struct({
    type: Schema.Literal("refused"),
    reason: Schema.Literals(["away", "parked"]),
  }),
  /** Where the tab runs, as the list of tabs says it, as the socket opens and on every change. */
  Schema.Struct({ type: Schema.Literal("where"), where: BrowserTabWhere }),
  /** The tab is closed, or never existed. */
  Schema.Struct({ type: Schema.Literal("gone") }),
  /** Sent every 15 s; answer with `pong`. A socket silent for 45 s is taken for dropped. */
  Schema.Struct({ type: Schema.Literal("ping") }),
]);
export type BrowserServerFrame = typeof BrowserServerFrame.Type;

/**
 * Input a person gives the page itself, through a viewer or a page host's
 * own view: all but moving the pointer and the wheel make them hold the tab
 * (`BrowserTabHolder`), as scrolling a page is reading it.
 */
const pageInputFrames = [
  Schema.Struct({
    type: Schema.Literal("pointer"),
    action: Schema.Literals(["move", "down", "up"]),
    x: Coordinate,
    y: Coordinate,
    button: Schema.Literals(["none", "left", "middle", "right"]),
    /** The buttons held, as a bit set: left 1, right 2, middle 4. */
    buttons: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 })),
    clickCount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
    modifiers: Modifiers,
  }),
  Schema.Struct({
    type: Schema.Literal("wheel"),
    x: Coordinate,
    y: Coordinate,
    deltaX: Coordinate,
    deltaY: Coordinate,
    modifiers: Modifiers,
  }),
  /** One key, as `KeyboardEvent` names it. Typed text goes as `text`. */
  Schema.Struct({
    type: Schema.Literal("key"),
    action: Schema.Literals(["down", "up"]),
    key: Schema.String.check(Schema.isMaxLength(64)),
    code: Schema.String.check(Schema.isMaxLength(64)),
    text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(16))),
    keyCode: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))),
    modifiers: Modifiers,
  }),
  /** Text typed where the page has focus, as a keyboard's committed text. */
  Schema.Struct({
    type: Schema.Literal("text"),
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_BROWSER_TEXT_LENGTH)),
  }),
] as const;

/** The page input of `BrowserClientFrame`, which a page host applies (`tab.input`). */
export const BrowserPageInput = Schema.Union(pageInputFrames);
export type BrowserPageInput = typeof BrowserPageInput.Type;

/** The smallest side of a viewer's area a page is laid out at. */
export const MIN_BROWSER_AREA_SIDE = 200;
/** The most pixels to each CSS pixel a viewer's area has. */
export const MAX_BROWSER_AREA_SCALE = 4;

/**
 * Where a viewer draws a tab's page: the area's size in the viewer's CSS
 * pixels, its pixels to each of them, and whether the person there touches
 * the screen rather than pointing. While that person holds a tab that runs on
 * another device, the tab's page lays out at this size, as a page opened on
 * their own screen would (`tab.emulate`).
 */
export const BrowserViewArea = Schema.Struct({
  width: Schema.Int.check(
    Schema.isBetween({ minimum: MIN_BROWSER_AREA_SIDE, maximum: MAX_BROWSER_VIEW.width }),
  ),
  height: Schema.Int.check(
    Schema.isBetween({ minimum: MIN_BROWSER_AREA_SIDE, maximum: MAX_BROWSER_VIEW.height }),
  ),
  scale: Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: MAX_BROWSER_AREA_SCALE })),
  touch: Schema.Boolean,
});
export type BrowserViewArea = typeof BrowserViewArea.Type;

const clamped = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, Number.isFinite(value) ? value : minimum));

/** A view's area as a device measures it, kept to what `BrowserViewArea` allows. */
export const browserViewArea = (measured: {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly touch: boolean;
}): BrowserViewArea => ({
  width: Math.round(clamped(measured.width, MIN_BROWSER_AREA_SIDE, MAX_BROWSER_VIEW.width)),
  height: Math.round(clamped(measured.height, MIN_BROWSER_AREA_SIDE, MAX_BROWSER_VIEW.height)),
  scale: clamped(measured.scale, 1, MAX_BROWSER_AREA_SCALE),
  touch: measured.touch,
});

/**
 * What a client sends, as JSON text.
 *
 * On a server that shares its tabs (the roster's `sharedBrowser`), using the
 * page is taking it: page input holds the tab for this socket's person until
 * `BROWSER_PERSON_HOLD_MS` after the last, and is dropped while they use it
 * from another device. Moving the pointer and the wheel take nothing.
 * While the tab runs in no browser it is refused, with a `refused` frame
 * saying why. On a server from before, input is dropped unless this socket
 * holds the tab (`take`). `ack`, `pong`, `take` and `probe` work
 * either way.
 */
export const BrowserClientFrame = Schema.Union([
  /** The last picture is drawn: send the next. */
  Schema.Struct({ type: Schema.Literal("ack") }),
  Schema.Struct({ type: Schema.Literal("pong") }),
  /**
   * Where this socket's viewer draws the page, sent once it opens and again
   * as the area changes. A server before it drops the frame unread.
   */
  Schema.Struct({ type: Schema.Literal("view"), ...BrowserViewArea.fields }),
  /**
   * "Wait for me": hold the tab until `release`, with no end of its own
   * (`until` null). On a server from before shared tabs, take it from the
   * bot. Fails, and changes nothing, while another device holds it. With
   * `typing`, the keyboard of a phone rose on a field of the page: a use of it
   * that lasts until the keyboard goes down or the socket closes, and asks
   * nothing of the bots. A server from before it takes that for a "Wait for me".
   */
  Schema.Struct({
    type: Schema.Literal("take"),
    typing: Schema.optionalKey(Schema.Literal(true)),
  }),
  /**
   * Give the tab back to the bots now. With `idle`, stop holding it with no
   * end but keep the hold `BROWSER_PERSON_HOLD_MS` from now, as after any
   * input. With `typing` too, as a phone's keyboard goes down, only what its
   * `take` with `typing` began ends so. A server
   * from before shared tabs gives it back at once either way. With `continue`,
   * the person said the bots may go on, which ends an open hold asked from
   * another device too, where the holder says so (`anywhere`): leaving a view
   * ends only what this device holds.
   */
  Schema.Struct({
    type: Schema.Literal("release"),
    idle: Schema.optionalKey(Schema.Literal(true)),
    typing: Schema.optionalKey(Schema.Literal(true)),
    continue: Schema.optionalKey(Schema.Literal(true)),
  }),
  /**
   * Open the tab again, parked: the person is looking at its page. Never sent
   * for a picture alone, as a list of tabs takes, which starts no browser. Does
   * nothing while the tab runs, or a browser is opening it. How it goes is the
   * tab's `where`.
   */
  Schema.Struct({ type: Schema.Literal("open") }),
  ...pageInputFrames,
  Schema.Struct({ type: Schema.Literal("navigate"), url: BrowserWebAddress }),
  Schema.Struct({ type: Schema.Literal("back") }),
  Schema.Struct({ type: Schema.Literal("forward") }),
  Schema.Struct({ type: Schema.Literal("reload") }),
  /** Whether the point lands in a field that takes text; answered with `probe`. */
  Schema.Struct({ type: Schema.Literal("probe"), x: Coordinate, y: Coordinate }),
  /** Answer the dialog the page waits on. */
  Schema.Struct({
    type: Schema.Literal("dialog"),
    accept: Schema.Boolean,
    promptText: Schema.optionalKey(
      Schema.String.check(Schema.isMaxLength(MAX_BROWSER_TEXT_LENGTH)),
    ),
  }),
]);
export type BrowserClientFrame = typeof BrowserClientFrame.Type;

/** What a client sends that acts on the page or its control, rather than the socket. */
export type BrowserInput = Exclude<BrowserClientFrame, { readonly type: "ack" | "pong" | "view" }>;
