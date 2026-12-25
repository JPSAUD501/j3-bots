// SPDX-License-Identifier: AGPL-3.0-or-later
import { siteOfHost } from "@j3-bots/browser";
import { type BrowserTabRef, loginMayGoTo } from "@j3-bots/contracts";
import type {
  BrowserCapture,
  SiteAnswer,
  SiteChoice,
  SiteDecision,
  SiteDevice,
  AskedPermission,
  SitePermission,
  SitePrompt,
  SiteSettings,
} from "@j3-bots/desktop-bridge";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type Certificate,
  app,
  desktopCapturer,
  nativeImage,
  Notification,
  type Session,
  type WebContents,
  webContents as allWebContents,
  type WebFrameMain,
} from "electron";
import type { CertificateReply } from "../clientCertificates.ts";
import { framesOf } from "./frames.ts";
import type { PageDialogs } from "./pageDialogs.ts";
import { appScheme } from "./policy.ts";
import {
  type AppAsk,
  askOf,
  deviceOf,
  holds,
  keeps,
  keepsApp,
  rule,
  ruleAll,
  ruleApp,
  type Situation,
  siteOrigin,
  type Use,
} from "./permissions.ts";
import { makeMemoryBook, type SiteBook } from "./siteStore.ts";

// What the pages of the desktop's browser ask to use, answered by the rules
// of `permissions.ts` (decision 0115): what the person decided for the site,
// or a prompt under the toolbar while they see the tab and no bot drives
// it. A site's notification is shown by the app, named with the site. What
// a page was given it keeps only while it would be given it again: a page
// that may no longer have it is reloaded, as a bot comes on or the person
// blocks it, since a browser ends what a document holds only with it.

/** What this needs of one of the browser's tabs. */
export interface PermissionTab {
  readonly ref: BrowserTabRef;
  readonly private: boolean;
  readonly contents: WebContents;
  /** A bot is on the tab (decision 0112). */
  readonly automated: () => boolean;
  /** The person used the page or the tab just before, and no bot's hand on it since. */
  readonly personLed: () => boolean;
  /** When the person last used the page or the tab (`performance.now()`). */
  readonly personUsedAt: () => number;
  /** What the page asks before it is left, which the app's own reload passes over. */
  readonly dialogs: Pick<PageDialogs, "reload">;
}

export interface PagePermissions {
  /** Answers what the pages of `session` ask: a private partition's with decisions of its own. */
  readonly prepare: (session: Session, isPrivate: boolean) => void;
  /** The tab closed: its page asks nothing more, and its site's notifications go. */
  readonly closed: (ref: BrowserTabRef) => void;
  /** The tab's page is gone, and the tab is not: the notifications the person has yet to see stay. */
  readonly slept: (ref: BrowserTabRef) => void;
  /**
   * A bot came on the tab, or left it: while one is on, it is asked nothing,
   * and its page holds nothing a bot may not have: one that held some is
   * loaded again, which this waits for.
   */
  readonly automation: (tab: PermissionTab, automated: boolean) => Effect.Effect<void>;
  /** What the person is asked in the tab now: by its site, or by that of a pop-up it opened, on its way. */
  readonly asking: (ref: BrowserTabRef) => SitePrompt | null;
  /** What the tab's page captures. */
  readonly using: (ref: BrowserTabRef) => ReadonlyArray<BrowserCapture>;
  /** Whether the tab's page holds something it was given to go on using, as a capture or a device. */
  readonly holding: (ref: BrowserTabRef) => boolean;
  /** The site the tab shows, and what the person decided for it. */
  readonly siteOf: (tab: PermissionTab) => SiteSettings | null;
  /** Whether the person allows `permission` to the site at `url`, in `tab`'s partition. */
  readonly allows: (
    tab: PermissionTab,
    url: string,
    permission: Exclude<SitePermission, AskedPermission>,
  ) => boolean;
  /** The sites the person decided something for, in the shared tabs. */
  readonly sites: () => ReadonlyArray<SiteSettings>;
  readonly answer: (ref: BrowserTabRef, prompt: string, answer: SiteAnswer) => void;
  /** Decides `permission` for `origin`, in `tab`'s partition, or the shared one with `null`. */
  readonly decide: (
    tab: PermissionTab | null,
    origin: string,
    permission: SitePermission,
    decision: SiteDecision,
  ) => void;
  readonly forget: (tab: PermissionTab | null, origin: string) => void;
  /**
   * The site at `url` asks `tab`'s page for a certificate of the person's
   * among `certificates`: the one they chose for the site this run, or the
   * one they choose now, or none. Its request is cancelled where they never answer.
   */
  readonly chooseCertificate: (
    tab: PermissionTab,
    url: string,
    certificates: ReadonlyArray<Certificate>,
    answer: CertificateAnswer,
  ) => void;
  /** Whether the person chose what the site at `url` is sent this run, in `tab`'s partition. */
  readonly certificateChosen: (tab: PermissionTab, url: string) => boolean;
  /** `origin` asks again before it opens a link of `scheme` in its app, in `tab`'s partition or the shared one. */
  readonly askApp: (tab: PermissionTab | null, origin: string, scheme: string) => void;
}

/** How many of a site's notifications the app shows in a minute; a site that sends more loses them. */
const NOTIFICATIONS_PER_MINUTE = 20;

/** How many prompts a tab holds at once; a page that asks for more is refused. */
const MAX_PENDING = 8;

/** How long a bot's work waits for a page's new document, without what the old one held. */
const RELOAD_WAIT = "15 seconds";

const randomId = () => Buffer.from(SecureRandom.randomBytesUnsafe(12)).toString("base64url");

/** The site the person signs out of for `origin`'s data. */
const siteOfOrigin = (origin: string) => siteOfHost(new URL(origin).hostname);

/** `origin` as its settings show it, from `book`. */
const settingsOf = (book: SiteBook, origin: string): SiteSettings => ({
  origin,
  site: siteOfOrigin(origin),
  rules: book.decisions().get(origin) ?? [],
  apps: book.apps().get(origin) ?? [],
});

/**
 * Whether `origin` may be told to open links of `scheme` always: only a
 * secure one, the origins Chromium counts as potentially trustworthy, as
 * Chrome offers it (`MayRememberAllowDecisionsForThisOrigin` in
 * `external_protocol_handler.cc`, read at Chromium b39e1e15); a login's are
 * the same.
 */
const mayKeepApp = (origin: string, scheme: string) =>
  keepsApp(scheme) && loginMayGoTo(new URL(origin));

/**
 * The app the system opens `url` in, by name: Electron gives a Linux
 * desktop entry's file name, `.desktop` and all, for some.
 */
const appName = (url: string) =>
  app
    .getApplicationNameForProtocol(url)
    .replace(/\.desktop$/i, "")
    .trim()
    .slice(0, 256);

// ---------------------------------------------------------------------------
// The page's own objects, read through its debugger

const RemoteObject = Schema.Struct({ result: Schema.Struct({ objectId: Schema.String }) });
const QueriedObjects = Schema.Struct({ objects: Schema.Struct({ objectId: Schema.String }) });
const ReadNotifications = Schema.Struct({
  result: Schema.Struct({
    value: Schema.Array(
      Schema.Struct({
        title: Schema.String,
        body: Schema.String,
        tag: Schema.String,
        timestamp: Schema.Finite,
      }),
    ),
  }),
});
const decodeRemote = Schema.decodeUnknownOption(RemoteObject);
const decodeQueried = Schema.decodeUnknownOption(QueriedObjects);
const decodeNotifications = Schema.decodeUnknownOption(ReadNotifications);

/** A notification a page made, as the app reads it. */
type PageNotification = (typeof ReadNotifications.Type)["result"]["value"][number];

/**
 * Reads with `declaration` every live object of the page's main frame made
 * from `prototype` (an expression), through the tab's debugger, which is
 * attached for the driver. `throwOnSideEffect`: a read that would run any
 * of the page's own code that changes something throws instead, so nothing
 * the page sees changes. Nothing when the debugger is not attached.
 */
const readEvery = async (
  contents: WebContents,
  prototype: string,
  declaration: string,
): Promise<unknown> => {
  if (contents.isDestroyed() || !contents.debugger.isAttached()) return undefined;
  const { debugger: page } = contents;
  const objectGroup = `j3-permissions-${randomId()}`;
  try {
    const found = decodeRemote(
      await page.sendCommand("Runtime.evaluate", {
        expression: prototype,
        objectGroup,
        silent: true,
        throwOnSideEffect: true,
      }),
    );
    if (Option.isNone(found)) return undefined;
    const every = decodeQueried(
      await page.sendCommand("Runtime.queryObjects", {
        prototypeObjectId: found.value.result.objectId,
        objectGroup,
      }),
    );
    if (Option.isNone(every)) return undefined;
    return await page.sendCommand("Runtime.callFunctionOn", {
      objectId: every.value.objects.objectId,
      functionDeclaration: declaration,
      objectGroup,
      silent: true,
      returnByValue: true,
      throwOnSideEffect: true,
    });
  } catch {
    return undefined;
  } finally {
    await page.sendCommand("Runtime.releaseObjectGroup", { objectGroup }).catch(() => undefined);
  }
};

/** The notifications the page's main frame holds, shown or on their way. */
const notificationsOf = async (contents: WebContents) =>
  Option.match(
    decodeNotifications(
      await readEvery(
        contents,
        "Notification.prototype",
        // A plain loop: the array's own methods are the page's to change.
        "function () { const read = []; for (let i = 0; i < this.length; i++) { const n = this[i]; read[i] = { title: n.title, body: n.body, tag: n.tag, timestamp: n.timestamp }; } return read; }",
      ),
    ),
    { onNone: (): ReadonlyArray<PageNotification> => [], onSome: (read) => read.result.value },
  );

// ---------------------------------------------------------------------------

/** Sends a site what the person chose for it, or cancels its request, unanswered. */
type CertificateAnswer = (reply: CertificateReply) => void;

/** A prompt waiting for the person, with what its answer does. */
interface Pending {
  readonly prompt: SitePrompt;
  /** Its turn among all the prompts: the tab shows its first until it is answered. */
  readonly turn: number;
  /** What it asks of the site, for a page asking the same again meanwhile: it waits for this answer. */
  readonly asks?: string;
  /** Has a request asking the same wait for this answer too. */
  readonly join?: (granted: (granted: boolean) => void) => void;
  /** The same, for a site's certificate. */
  readonly joinCertificate?: (answer: CertificateAnswer) => void;
  readonly settle: (answer: SiteAnswer) => void;
  /**
   * For a site's permissions, and its certificate: settles it as what the
   * person decided now says, once that changed elsewhere. Whether it did.
   */
  readonly recheck?: () => boolean;
  /** Stays as a bot comes on the tab: only the person answers it, on any tab (a certificate). */
  readonly forPerson?: boolean;
}

/** What follows a tab. */
interface Followed {
  readonly tab: PermissionTab;
  readonly pending: Array<Pending>;
  /** What its page was given that it may go on using: a capture, the location, MIDI, a device. */
  readonly held: Set<Use>;
  /** The page is loading again without what it held, until its new document comes. */
  ending: boolean;
  /** The page's notifications the app showed or let go, by `noteKey`. */
  readonly noted: Set<string>;
  /** Reads of its page's notifications, one after another. */
  reading: Promise<void>;
  /** The read waiting to start, if one is: it reads what any later one would. */
  nextRead: Promise<void> | null;
  /** The person's use the page last handed a link to an app on, or asked to (`personUsedAt`). */
  appAt: number;
}

const CAPTURES: ReadonlySet<Use> = new Set<Use>(["camera", "microphone", "screen"]);
const isCapture = (use: Use): use is BrowserCapture => CAPTURES.has(use);

const noteKey = (note: PageNotification) => `${note.timestamp} ${note.tag} ${note.title}`;

export const makePagePermissions = (options: {
  /** The shared tabs' decisions. */
  readonly shared: SiteBook;
  /** The tab whose page `contents` is, if it is one of the browser's. */
  readonly tabOf: (contents: WebContents) => PermissionTab | undefined;
  /**
   * The tab the person answers the page of `ref` in: its own, or the one a pop-up no window draws
   * yet opened from, `null` once that closed.
   */
  readonly askedIn: (ref: BrowserTabRef) => BrowserTabRef | null;
  /** Whether the person has the tab in front of them, on screen. */
  readonly inSight: (ref: BrowserTabRef) => boolean;
  /** What the windows show changed. */
  readonly changed: () => void;
  /** Brings the tab in front of the person: a click on its site's notification. */
  readonly toTab: (ref: BrowserTabRef) => void;
  /** The app's icon, which a site's notification carries: the site is named in its title. */
  readonly appIcon: string;
}): PagePermissions => {
  const { shared, changed } = options;
  const books = new WeakMap<Session, SiteBook>();
  const followed = new Map<BrowserTabRef, Followed>();
  /** The app's notifications of each tab, by the page's tag: they outlast a page that sleeps. */
  const notes = new Map<BrowserTabRef, Map<string, Notification>>();
  /** Pages whose notifications check just passed, until the turn it was in ends: see `request`. */
  const checking = new Set<WebContents>();
  /** The devices the person chose for each origin this run, by partition and `deviceKey`. */
  const devices = new WeakMap<Session, Set<string>>();
  /**
   * The certificate the person chose for each site this run, by partition and
   * the site's origin, as Chromium keeps one by its host and port: its
   * fingerprint, or `null` for none.
   */
  const certificates = new WeakMap<Session, Map<string, string | null>>();
  let turns = 0;
  /** When the app showed each site's latest notifications. */
  const shownAt = new Map<string, Array<number>>();
  const icon = nativeImage.createFromPath(options.appIcon);

  const bookOf = (tab: PermissionTab) => books.get(tab.contents.session) ?? shared;
  const situationOf = (tab: PermissionTab): Situation => ({
    botOn: tab.automated(),
    inSight: options.inSight(tab.ref),
    private: tab.private,
  });
  const decisionIn = (book: SiteBook, origin: string) => (use: Use | SitePermission) =>
    book
      .decisions()
      .get(origin)
      ?.find((rule) => rule.permission === use)?.decision;
  /** What follows `tab`, from the first thing its page asks. */
  const follow = (tab: PermissionTab): Followed => {
    const known = followed.get(tab.ref);
    if (known?.tab.contents === tab.contents) return known;
    forgetPage(tab.ref);
    const entry: Followed = {
      tab,
      pending: [],
      held: new Set(),
      ending: false,
      noted: new Set(),
      reading: Promise.resolve(),
      nextRead: null,
      appAt: Number.NEGATIVE_INFINITY,
    };
    followed.set(tab.ref, entry);
    // A new document asks anew, and holds nothing yet.
    tab.contents.on("did-navigate", () => {
      dismissAll(entry);
      entry.noted.clear();
      entry.ending = false;
      const captured = [...entry.held].some(isCapture);
      entry.held.clear();
      if (captured) changed();
    });
    // A page let go as its tab woke, for another, is told as neither slept nor closed.
    tab.contents.once("destroyed", () => {
      if (followed.get(tab.ref) === entry) forgetPage(tab.ref);
    });
    return entry;
  };

  /**
   * The origin a request of `contents` is for: its page's, from the page
   * itself or a frame of the same origin. A frame of another origin asks for
   * nothing, nor does a page of no site.
   */
  const originFor = (contents: WebContents, frameUrl: string, mainFrame: boolean) => {
    const page = siteOrigin(contents.getURL());
    if (page === null) return null;
    return mainFrame || siteOrigin(frameUrl) === page ? page : null;
  };

  /** Queues `pending` for the person; whether the tab had room for it. */
  const queue = (entry: Followed, pending: Omit<Pending, "turn">) => {
    if (entry.pending.length >= MAX_PENDING) return false;
    entry.pending.push({ ...pending, turn: turns++ });
    changed();
    return true;
  };
  /**
   * Ends every prompt of the tab as not answered: the page went, or the tab
   * closed; or, but for those only the person answers, a bot came.
   */
  const dismissAll = (entry: Followed, botCame = false) => {
    const waiting = entry.pending.filter((pending) => !botCame || pending.forPerson !== true);
    if (waiting.length === 0) return;
    entry.pending.splice(
      0,
      entry.pending.length,
      ...entry.pending.filter((pending) => !waiting.includes(pending)),
    );
    for (const pending of waiting) pending.settle({ _tag: "dismiss" });
    changed();
  };
  /** Settles the prompts the decisions for `origin` now answer. */
  const recheck = (origin: string) => {
    for (const entry of followed.values()) {
      const settled = entry.pending.filter(
        (pending) => pending.prompt.origin === origin && pending.recheck?.() === true,
      );
      if (settled.length === 0) continue;
      entry.pending.splice(
        0,
        entry.pending.length,
        ...entry.pending.filter((p) => !settled.includes(p)),
      );
    }
    changed();
  };
  /** What the page was given that it goes on using, as it keeps it: notifications and the clipboard are asked each time they are used. */
  const hold = (entry: Followed, uses: ReadonlyArray<Use>) => {
    const kept = uses.filter((use) => use !== "notifications" && use !== "clipboard");
    for (const use of kept) entry.held.add(use);
    if (kept.some(isCapture)) changed();
  };
  /**
   * Whether the tab's page holds what it may no longer have: a page keeps
   * what it was given, a capture or a location it watches, until its
   * document goes.
   */
  const overHolds = (entry: Followed) => {
    const { contents } = entry.tab;
    const origin = siteOrigin(contents.getURL());
    if (contents.isDestroyed() || origin === null) return false;
    const decided = decisionIn(bookOf(entry.tab), origin);
    const botOn = entry.tab.automated();
    return [...entry.held].some((use) => !keeps(use, decided(use), botOn));
  };
  /** Loads the tab's page again, once, so its document goes with what it held. */
  const end = (entry: Followed) => {
    if (entry.ending) return;
    entry.ending = true;
    const { contents } = entry.tab;
    const over = () => {
      entry.ending = false;
      contents.off("did-navigate", over);
      contents.off("did-fail-load", over);
    };
    contents.on("did-navigate", over);
    contents.on("did-fail-load", over);
    // A browser's own reload: the page's `beforeunload` does not keep it.
    entry.tab.dialogs.reload();
  };
  /** Loads again the site's pages in `book`'s tabs that hold what it may no longer have. */
  const enforceSite = (book: SiteBook, origin: string) => {
    for (const entry of followed.values()) {
      if (
        bookOf(entry.tab) === book &&
        siteOrigin(entry.tab.contents.getURL()) === origin &&
        overHolds(entry)
      )
        end(entry);
    }
  };
  /** Whether a bot is on a tab of `session` with a frame of `origin` in it. */
  const botOnSite = (session: Session, origin: string) =>
    allWebContents
      .getAllWebContents()
      .some(
        (contents) =>
          contents.session === session &&
          options.tabOf(contents)?.automated() === true &&
          framesOf(contents).some((frame) => siteOrigin(frame.url) === origin),
      );

  // -------------------------------------------------------------------------
  // A site's notifications

  /**
   * Shows the page's notifications the app has not shown yet: read from the
   * page itself as Chromium is about to show one, since Electron shows only
   * its own words under the app's name, and never says what site it is from.
   */
  const notify = (entry: Followed, origin: string): Promise<void> => {
    if (entry.nextRead !== null) return entry.nextRead;
    const read = entry.reading
      .then(async () => {
        entry.nextRead = null;
        const { ref } = entry.tab;
        const current = await notificationsOf(entry.tab.contents);
        const fresh = current
          .filter((note) => !entry.noted.has(noteKey(note)))
          .toSorted((a, b) => a.timestamp - b.timestamp);
        const now = performance.now();
        const times = shownAt.get(origin) ?? [];
        shownAt.set(origin, times);
        for (const note of fresh) {
          entry.noted.add(noteKey(note));
          while (times.length > 0 && now - (times[0] ?? now) > 60_000) times.shift();
          if (times.length >= NOTIFICATIONS_PER_MINUTE || !Notification.isSupported()) continue;
          times.push(now);
          const words = [note.title, note.body].filter((part) => part.trim() !== "").join("\n");
          const shown = new Notification({
            // The site is the title: a page names what it says, never who says it.
            title: new URL(origin).host,
            body: words.slice(0, 2000),
            icon,
          });
          if (note.tag !== "") {
            const ofTab = notes.get(ref) ?? new Map<string, Notification>();
            notes.set(ref, ofTab);
            ofTab.get(note.tag)?.close();
            ofTab.set(note.tag, shown);
          }
          shown.on("click", () => options.toTab(ref));
          shown.on("close", () => {
            if (notes.get(ref)?.get(note.tag) === shown) notes.get(ref)?.delete(note.tag);
          });
          shown.show();
        }
        // The page's own list holds only what is alive: what it let go is forgotten here too.
        const alive = new Set(current.map(noteKey));
        for (const key of entry.noted) if (!alive.has(key)) entry.noted.delete(key);
      })
      // A notification the system would not take leaves the next read to go on.
      .catch(() => undefined);
    entry.nextRead = read;
    entry.reading = read;
    return read;
  };

  // -------------------------------------------------------------------------
  // A link for another app (decision 0166)

  /**
   * A page asks to open a link in another app, as Electron asks once a frame
   * goes to a scheme no page shows (verified on Electron 44, clicked or not,
   * from the top frame or one inside it). Granted, Electron hands it to the
   * system. Only the person's own use of the page, once per use, and never
   * while a bot is on the tab; the person is asked first, but for a site
   * they told to open such links always, and for `mailto:`. A frame of
   * another site than the page's asks nothing.
   */
  const openApp = (
    contents: WebContents,
    grant: (granted: boolean) => void,
    details: Electron.PermissionRequest | Electron.OpenExternalPermissionRequest,
  ) => {
    const url = "externalURL" in details ? details.externalURL : undefined;
    const scheme = url === undefined ? null : appScheme(url);
    const tab = options.tabOf(contents);
    const origin = originFor(contents, details.requestingUrl, details.isMainFrame);
    if (url === undefined || scheme === null || tab === undefined || origin === null)
      return grant(false);
    const entry = follow(tab);
    const book = bookOf(tab);
    let name = "";
    const ask: AppAsk = {
      scheme,
      app: () => (name = appName(url)),
      ours: () => app.isDefaultProtocolClient(scheme),
      botOn: tab.automated(),
      personLed: tab.personLed(),
      freshUse: tab.personUsedAt() > entry.appAt,
      always: book.apps().get(origin)?.includes(scheme) === true,
    };
    const ruling = ruleApp(ask);
    if (ruling === "refuse") return grant(false);
    entry.appAt = tab.personUsedAt();
    if (ruling === "open") return grant(true);
    // One at a time: a page asking for another while the person decides is refused.
    if (entry.pending.some((pending) => pending.prompt.ask._tag === "app")) return grant(false);
    let settled = false;
    const queued = queue(entry, {
      prompt: {
        id: randomId(),
        origin,
        ask: {
          _tag: "app",
          app: name,
          scheme: scheme.slice(0, 256),
          always: mayKeepApp(origin, scheme),
        },
      },
      settle: (answer) => {
        if (settled) return;
        settled = true;
        // Opened only while no bot came on meanwhile.
        const open = answer._tag === "open" && !tab.automated();
        if (open && answer.always && mayKeepApp(origin, scheme)) book.keepApp(origin, scheme);
        grant(open);
      },
    });
    if (!queued) grant(false);
  };

  // -------------------------------------------------------------------------
  // What pages ask

  const request = (
    contents: WebContents,
    permission: string,
    grant: (granted: boolean) => void,
    details:
      | Electron.PermissionRequest
      | Electron.MediaAccessPermissionRequest
      | Electron.OpenExternalPermissionRequest,
  ) => {
    if (permission === "openExternal" && !("mediaTypes" in details))
      return openApp(contents, grant, details);
    const ask = askOf(permission, "mediaTypes" in details ? details.mediaTypes : undefined);
    if (ask._tag === "page") return grant(true);
    const tab = options.tabOf(contents);
    const entry = tab === undefined ? undefined : follow(tab);
    const origin = originFor(contents, details.requestingUrl, details.isMainFrame);
    if (ask._tag === "never" || tab === undefined || entry === undefined || origin === null)
      return grant(false);
    // Chromium shows a page's notification by asking again, in the very turn its check
    // passed (verified on Linux, Electron 44): that one the app shows instead of Electron,
    // which would show the page's own words as the app's. `requestPermission` comes
    // in a turn of its own. Refused only once read: until then the page's notification
    // waits for the answer, alive though the page kept no hold of it.
    if (permission === "notifications" && checking.has(contents)) {
      void notify(entry, origin).finally(() => grant(false));
      return;
    }
    const book = bookOf(tab);
    const decided = decisionIn(book, origin);
    const ruling = ruleAll(ask.permissions, decided, situationOf(tab));
    if (ruling !== "ask") {
      if (ruling === "grant") hold(entry, ask.permissions);
      return grant(ruling === "grant");
    }
    const undecided = ask.permissions.filter((permission) => decided(permission) === undefined);
    const [first, ...rest] = undecided;
    if (first === undefined) return grant(false);
    // The page asking the same again before the person answered waits for that answer.
    const asks = `${origin} ${ask.permissions.join(" ")}`;
    const same = entry.pending.find((pending) => pending.asks === asks);
    if (same?.join !== undefined) return same.join(grant);
    const waiting = [grant];
    let settled = false;
    const settle = (granted: boolean) => {
      if (settled) return;
      settled = true;
      if (granted) hold(entry, ask.permissions);
      for (const answer of waiting) answer(granted);
    };
    const queued = queue(entry, {
      prompt: { id: randomId(), origin, ask: { _tag: "use", permissions: [first, ...rest] } },
      asks,
      join: (granted) => waiting.push(granted),
      settle: (answer) => {
        if (answer._tag === "allow" || answer._tag === "block") {
          const decision = answer._tag;
          for (const permission of undecided) book.decide(origin, permission, decision);
          settle(decision === "allow");
          recheck(origin);
          return;
        }
        settle(false);
      },
      recheck: () => {
        const now = ruleAll(ask.permissions, decided, situationOf(tab));
        if (now === "ask") return false;
        settle(now === "grant");
        return true;
      },
    });
    if (!queued) grant(false);
  };

  const check = (
    contents: WebContents | null,
    permission: string,
    requestingOrigin: string,
    details: Electron.PermissionCheckHandlerHandlerDetails,
  ) => {
    const ask = askOf(
      permission,
      details.mediaType === undefined ? undefined : [details.mediaType],
    );
    if (ask._tag === "page") return true;
    const tab = contents === null ? undefined : options.tabOf(contents);
    if (contents === null || tab === undefined) return false;
    const origin = originFor(
      contents,
      details.requestingUrl ?? requestingOrigin,
      details.isMainFrame,
    );
    if (origin === null || siteOrigin(requestingOrigin) !== origin) return false;
    const situation = situationOf(tab);
    const device = deviceOf(permission);
    // A device's own chooser asks; the API is there while no bot drives the tab.
    if (device !== null) return !situation.botOn;
    if (ask._tag === "never") return false;
    const decided = decisionIn(bookOf(tab), origin);
    const held = ask.permissions.every((use) => holds(use, decided(use), situation));
    if (held && permission === "notifications") {
      checking.add(contents);
      queueMicrotask(() => checking.delete(contents));
    }
    return held;
  };

  /** The tab, its follower and its origin for a chooser asked by `frame`. */
  const chooserFor = (frame: WebFrameMain | null) => {
    if (frame === null) return undefined;
    const contents = allWebContents.fromFrame(frame);
    if (contents === undefined) return undefined;
    const tab = options.tabOf(contents);
    const entry = tab === undefined ? undefined : follow(tab);
    const origin = originFor(contents, frame.url, frame === contents.mainFrame);
    return tab === undefined || entry === undefined || origin === null
      ? undefined
      : { tab, entry, origin };
  };

  /** Asks the person to choose one of `choices` for `origin`, or none. */
  const choose = (
    found: { readonly tab: PermissionTab; readonly entry: Followed; readonly origin: string },
    ask: SitePrompt["ask"],
    use: Use,
    chosen: (choice: string | null) => void,
  ) => {
    if (rule(use, undefined, situationOf(found.tab)) !== "ask") return chosen(null);
    let settled = false;
    const queued = queue(found.entry, {
      prompt: { id: randomId(), origin: found.origin, ask },
      settle: (answer) => {
        if (settled) return;
        settled = true;
        const choice = answer._tag === "choose" ? answer.choice : null;
        // Chosen while the person still sees the tab, with no bot come on meanwhile.
        chosen(
          choice !== null && rule(use, undefined, situationOf(found.tab)) === "ask" ? choice : null,
        );
      },
    });
    if (!queued) chosen(null);
  };

  const deviceKey = (origin: string, device: SiteDevice, id: string) => `${origin} ${device} ${id}`;
  const chooseDevice = (
    device: SiteDevice,
    frame: WebFrameMain | null,
    list: ReadonlyArray<SiteChoice>,
    answer: (id: string | null) => void,
  ) => {
    const found = chooserFor(frame);
    if (found === undefined) return answer(null);
    choose(found, { _tag: "device", device, choices: list.slice(0, 100) }, device, (choice) => {
      const picked = list.find((item) => item.id === choice);
      if (picked !== undefined) {
        hold(found.entry, [device]);
        const { session } = found.tab.contents;
        const chosen = devices.get(session) ?? new Set<string>();
        devices.set(session, chosen.add(deviceKey(found.origin, device, picked.id)));
      }
      answer(picked?.id ?? null);
    });
  };
  const deviceName = (
    name: string | undefined,
    vendor: number | string | undefined,
    product: number | string | undefined,
  ) => (name ?? "").trim().slice(0, 256) || `${String(vendor ?? "?")}:${String(product ?? "?")}`;

  const prepare = (session: Session, isPrivate: boolean) => {
    books.set(session, isPrivate ? makeMemoryBook() : shared);
    session.setPermissionRequestHandler(request);
    session.setPermissionCheckHandler(check);
    // A device the person chose for the site in this partition, this run, while no bot is
    // on a tab of the site: Electron does not say which tab asks.
    session.setDevicePermissionHandler((details) => {
      const origin = siteOrigin(details.origin);
      const { device } = details;
      const id = "portId" in device ? device.portId : device.deviceId;
      return (
        origin !== null &&
        devices.get(session)?.has(deviceKey(origin, details.deviceType, id)) === true &&
        !botOnSite(session, origin)
      );
    });
    session.setDisplayMediaRequestHandler((request, answer) => {
      const deny = () => answer({});
      const found = chooserFor(request.frame);
      if (found === undefined || !request.videoRequested) return deny();
      if (rule("screen", undefined, situationOf(found.tab)) !== "ask") return deny();
      void desktopCapturer
        .getSources({ types: ["screen", "window"], thumbnailSize: { width: 0, height: 0 } })
        .then(
          (sources) =>
            choose(
              found,
              {
                _tag: "screen",
                choices: sources.slice(0, 100).map((source) => ({
                  id: source.id.slice(0, 256),
                  name: source.name.slice(0, 256),
                  kind: source.id.startsWith("screen:") ? "screen" : "window",
                })),
              },
              "screen",
              (choice) => {
                const source = sources.find((source) => source.id === choice);
                if (source === undefined || found.tab.contents.isDestroyed()) return deny();
                try {
                  answer({ video: { id: source.id, name: source.name } });
                  hold(found.entry, ["screen"]);
                } catch {
                  deny();
                }
              },
            ),
          deny,
        );
    });
    session.on("select-hid-device", (event, details, callback) => {
      event.preventDefault();
      chooseDevice(
        "hid",
        details.frame,
        details.deviceList.map((device) => ({
          id: device.deviceId,
          name: deviceName(device.name, device.vendorId, device.productId),
        })),
        (id) => (id === null ? callback() : callback(id)),
      );
    });
    session.on("select-usb-device", (event, details, callback) => {
      event.preventDefault();
      chooseDevice(
        "usb",
        details.frame,
        details.deviceList.map((device) => ({
          id: device.deviceId,
          name: deviceName(device.productName, device.vendorId, device.productId),
        })),
        (id) => (id === null ? callback() : callback(id)),
      );
    });
    session.on("select-serial-port", (event, ports, contents, callback) => {
      event.preventDefault();
      chooseDevice(
        "serial",
        contents.mainFrame,
        ports.map((port) => ({
          id: port.portId,
          name: deviceName(port.displayName ?? port.portName, port.vendorId, port.productId),
        })),
        (id) => callback(id ?? ""),
      );
    });
  };

  /** The pages that ask in the tab `ref`: its own, and those of the pop-ups on their way from it. */
  const askersIn = (ref: BrowserTabRef) =>
    [...followed.values()].filter(({ tab }) => options.askedIn(tab.ref) === ref);

  /** The page of `ref` is gone, with what it asked. */
  const forgetPage = (ref: BrowserTabRef) => {
    const entry = followed.get(ref);
    if (entry === undefined) return;
    followed.delete(ref);
    dismissAll(entry);
  };

  return {
    prepare,
    closed: (ref) => {
      forgetPage(ref);
      for (const note of notes.get(ref)?.values() ?? []) note.close();
      notes.delete(ref);
      // A pop-up that asked in it has nowhere left to ask: it goes with it.
      for (const { tab, pending } of followed.values())
        if (pending.length > 0 && options.askedIn(tab.ref) === null) tab.contents.close();
    },
    slept: forgetPage,
    automation: (tab, automated) =>
      Effect.callback<void>((resume) => {
        // What the site info says of the bot changes with it.
        changed();
        const entry = followed.get(tab.ref);
        if (!automated || entry === undefined) return resume(Effect.void);
        dismissAll(entry, true);
        if (!overHolds(entry)) return resume(Effect.void);
        const { contents } = entry.tab;
        const done = () => resume(Effect.void);
        contents.once("did-navigate", done);
        contents.once("destroyed", done);
        end(entry);
        return Effect.sync(() => {
          contents.off("did-navigate", done);
          contents.off("destroyed", done);
        });
      }).pipe(Effect.timeoutOption(RELOAD_WAIT), Effect.asVoid),
    asking: (ref) =>
      askersIn(ref)
        .flatMap(({ pending }) => pending)
        .toSorted((a, b) => a.turn - b.turn)[0]?.prompt ?? null,
    using: (ref) => [...(followed.get(ref)?.held ?? [])].filter(isCapture),
    holding: (ref) => (followed.get(ref)?.held.size ?? 0) > 0,
    siteOf: (tab) => {
      const origin = siteOrigin(tab.contents.getURL());
      return origin === null ? null : settingsOf(bookOf(tab), origin);
    },
    allows: (tab, url, permission) => {
      const origin = siteOrigin(url);
      return origin !== null && decisionIn(bookOf(tab), origin)(permission) === "allow";
    },
    sites: () =>
      [...new Set([...shared.decisions().keys(), ...shared.apps().keys()])]
        .map((origin) => settingsOf(shared, origin))
        .toSorted((a, b) => a.origin.localeCompare(b.origin)),
    answer: (ref, prompt, answer) => {
      for (const { pending } of askersIn(ref)) {
        const at = pending.findIndex((each) => each.prompt.id === prompt);
        if (at === -1) continue;
        const [answered] = pending.splice(at, 1);
        answered?.settle(answer);
        changed();
        return;
      }
    },
    decide: (tab, origin, permission, decision) => {
      if (siteOrigin(origin) !== origin) return;
      const book = tab === null ? shared : bookOf(tab);
      book.decide(origin, permission, decision);
      // Taken back, it goes from the site's pages that hold it.
      enforceSite(book, origin);
      recheck(origin);
    },
    chooseCertificate: (tab, url, offered, answer) => {
      const origin = siteOrigin(url);
      if (origin === null || offered.length === 0) return answer("none");
      const { session } = tab.contents;
      const kept = certificates.get(session) ?? new Map<string, string | null>();
      certificates.set(session, kept);
      const byId = (id: string) => offered.find((certificate) => certificate.fingerprint === id);
      /** What the person chose for the site: none, or a certificate this takes; else they are asked. */
      const chosen = () => {
        const id = kept.get(origin);
        return typeof id === "string" ? byId(id) : id;
      };
      const already = chosen();
      if (already !== undefined) return answer(already ?? "none");
      // The pop-up is on its way from a tab that closed: nowhere to ask, and none is sent unasked.
      if (options.askedIn(tab.ref) === null) return tab.contents.close();
      const entry = follow(tab);
      // A page makes several connections to its site at a time: they wait for one answer.
      const asks = `certificate ${origin} ${offered.map(({ fingerprint }) => fingerprint).join(" ")}`;
      const same = entry.pending.find((pending) => pending.asks === asks);
      if (same?.joinCertificate !== undefined) return same.joinCertificate(answer);
      const waiting = [answer];
      const settle = (reply: CertificateReply) => {
        for (const each of waiting.splice(0)) each(reply);
      };
      const queued = queue(entry, {
        prompt: {
          id: randomId(),
          origin,
          ask: {
            _tag: "certificate",
            choices: offered.slice(0, 100).map((certificate) => ({
              id: certificate.fingerprint.slice(0, 256),
              subject: (certificate.subject.commonName || certificate.subjectName).slice(0, 256),
              issuer: (certificate.issuer.commonName || certificate.issuerName).slice(0, 256),
              expires: Math.round(certificate.validExpiry * 1000),
            })),
          },
        },
        asks,
        joinCertificate: (another) => waiting.push(another),
        forPerson: true,
        settle: (given) => {
          const picked = given._tag === "choose" ? (byId(given.choice) ?? null) : null;
          // Not answered, nothing is kept for the site, here or by Chromium.
          if (picked === null && given._tag !== "block") return settle("cancel");
          settle(picked ?? "none");
          // Chosen or turned down by the person, it holds for the site until the app quits, and
          // answers what the site asks on the other tabs.
          kept.set(origin, picked?.fingerprint ?? null);
          recheck(origin);
        },
        recheck: () => {
          const now = chosen();
          if (now === undefined) return false;
          settle(now ?? "none");
          return true;
        },
      });
      if (!queued) answer("cancel");
    },
    certificateChosen: (tab, url) => {
      const origin = siteOrigin(url);
      return origin !== null && certificates.get(tab.contents.session)?.has(origin) === true;
    },
    forget: (tab, origin) => {
      if (siteOrigin(origin) !== origin) return;
      const book = tab === null ? shared : bookOf(tab);
      book.forget(origin);
      enforceSite(book, origin);
      recheck(origin);
    },
    askApp: (tab, origin, scheme) => {
      (tab === null ? shared : bookOf(tab)).dropApp(origin, scheme);
      changed();
    },
  };
};
