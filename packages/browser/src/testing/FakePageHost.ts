// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AddressFields,
  BROWSER_HOST_PROTOCOL_VERSION,
  type BrowserCardConfirmResult,
  type BrowserCookie,
  type BrowserCookieChanges,
  type BrowserCookieKey,
  BrowserDownloadId,
  type BrowserExtensionCard,
  type BrowserExtensionChanges,
  type BrowserExtensionId,
  type BrowserFillField,
  type BrowserFillResult,
  type BrowserFormFillResult,
  BrowserFormOffer,
  BrowserFormTaken,
  type BrowserFormValues,
  BrowserHostError,
  type BrowserHostEvent,
  type BrowserHostExtension,
  type BrowserHostHello,
  type BrowserLoginFillResult,
  BrowserLoginOffer,
  BrowserLoginTaken,
  BrowserSignInAsked,
  type BrowserOriginStorage,
  type BrowserPageState,
  type BrowserHeldExtension,
  type BrowserTabRef,
  type BrowserTabGroupAsked,
  type CardFields,
  type BrowserViewArea,
  type LoginFillFields,
  MAX_BROWSER_SNAPSHOT_LENGTH,
} from "@j3-bots/contracts";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { addressOf } from "../driver/address.ts";
import { withoutBoxes } from "../driver/frameBoxes.ts";
import { treeChange } from "../driver/treeChange.ts";
import { treeFind, treeWithin } from "../driver/treePart.ts";
import type { PageHost, PageHostPayload } from "../PageHost.ts";

/**
 * What a fake tab shows. `tree` is the page as a snapshot reads it, with
 * refs as the browser gives them (`[ref=e1]`); the fake rewrites them per
 * snapshot as a real host does.
 */
export interface FakePage {
  readonly title: string;
  readonly tree: string;
  /**
   * What has the focus on the page, for `tab.fill`: a field that a login's
   * user name, password or one-time code fits, or something no value fits,
   * as a field inside an embedded frame. Nothing, when absent.
   */
  readonly focus?: BrowserFillField | "other";
  /** The sign-in fields the page shows, for `tab.fillLogin`: none, when absent. */
  readonly signIn?: LoginFillFields;
  /**
   * How many fields an address fills in the form the focus is in, for
   * `tab.fillForm` and `tab.autofill`: the focus is on no such field, when absent.
   */
  readonly addressForm?: number;
  /** How many fields a card fills in the form the focus is in: none, when absent. */
  readonly cardForm?: number;
}

/** A value `tab.fill` typed, as the fake host took it. */
export interface FakeFill {
  readonly tab: BrowserTabRef;
  readonly field: BrowserFillField;
  readonly value: Redacted.Redacted<string>;
  readonly submitted: boolean;
}

/** A login `tab.fillLogin` put into a page, as the fake host took it. */
export interface FakeLoginFill {
  readonly tab: BrowserTabRef;
  readonly url: string;
  readonly username: Redacted.Redacted<string> | null;
  readonly password: Redacted.Redacted<string>;
  readonly fields: LoginFillFields;
}

/** A form `tab.fillForm` (a bot's) or `tab.autofill` (the person's) filled, as the fake host took it. */
export interface FakeFormFill {
  readonly tab: BrowserTabRef;
  readonly by: "bot" | "person";
  readonly url: string;
  readonly values: BrowserFormValues;
  readonly fields: number;
}

/** An address or a card the person sent in a tab, as the host offers it to save. */
export type FakeFormSent = { readonly origin: string } & (
  | { readonly address: AddressFields }
  | { readonly card: CardFields }
);

/** A login the person sent in a tab, as the host offers it to save. */
export interface FakeLoginSent {
  readonly origin: string;
  readonly username: string;
  readonly password: string;
}

/** A login `tab.answerSignIn` answered a site's sign-in with, as the fake host took it. */
interface FakeSignIn {
  readonly tab: BrowserTabRef;
  readonly origin: string;
  readonly username: Redacted.Redacted<string> | null;
  readonly password: Redacted.Redacted<string>;
}

/** A call the fake host was asked, by its name in the protocol. */
export interface FakeHostCall {
  readonly call: string;
  readonly tab?: BrowserTabRef;
  /** For `tab.open` and `tab.automation`: whether a bot is on the tab, as the server said. */
  readonly automated?: boolean;
  /** For `tab.automation`: whether a browser help card waits on the tab, as the server said. */
  readonly helpWaits?: boolean;
  /** For `tab.open`: the group of tabs the bot asked the tab to go in. */
  readonly group?: BrowserTabGroupAsked;
  /** For `tab.screencast`: the size and quality asked for. */
  readonly size?: {
    readonly maxWidth: number;
    readonly maxHeight: number;
    readonly quality: number;
  };
  /** For `tab.emulate`: the viewer's area asked for, or null for the host's own size. */
  readonly view?: BrowserViewArea | null;
}

/**
 * A page host in memory, for tests of what drives one. It keeps tabs,
 * cookies and storage, gives refs per snapshot and refuses a stale one as a
 * real host does, and lets a test act as the host's person or pages.
 */
export interface FakePageHost extends PageHost {
  /** Every call asked of the host so far, in order. */
  readonly calls: Effect.Effect<ReadonlyArray<FakeHostCall>>;
  /** The tabs the host holds now, private ones included. */
  readonly tabs: Effect.Effect<ReadonlyArray<BrowserPageState>>;
  /** Tells whoever listens to `events` what the host would. */
  readonly emit: (event: BrowserHostEvent) => Effect.Effect<void>;
  /** What a page at `url` shows when a tab goes there. */
  readonly serve: (url: string, page: FakePage) => Effect.Effect<void>;
  /**
   * A picture of the tab, to its watcher. As a real host does, it sends the
   * next only after the last is acknowledged, keeping the newest meanwhile.
   */
  readonly paint: (tab: BrowserTabRef) => Effect.Effect<void>;
  /** The tab sleeps: it has no picture for a still, and wakes once it is watched. */
  readonly sleeps: (tab: BrowserTabRef) => Effect.Effect<void>;
  /**
   * The host's sites change its cookies: the fake keeps the change and, as
   * a host with `changeEvents` does, reports it as `cookies.changed`.
   */
  readonly siteCookies: (changes: BrowserCookieChanges) => Effect.Effect<void>;
  /** A site's page writes its origin's storage, reported as `storage.changed` with `changeEvents`. */
  readonly siteStorage: (origin: BrowserOriginStorage) => Effect.Effect<void>;
  /** The cookies the host holds now. */
  readonly cookies: Effect.Effect<ReadonlyArray<BrowserCookie>>;
  /** What the host keeps of each origin now. */
  readonly storage: Effect.Effect<ReadonlyArray<BrowserOriginStorage>>;
  /**
   * The host restarts its browser: session cookies are gone, as a browser
   * without "continue where you left off" drops them, and nothing reports it.
   */
  readonly restart: Effect.Effect<void>;
  /** The host empties its store, under the new id `cookieStore`, as a desktop does when revoked. */
  readonly emptyStore: (cookieStore: string | undefined) => Effect.Effect<void>;
  /**
   * The next call named `call` fails, doing nothing: a sign-ins call
   * (`cookies.write`, `storage.read`, …), `tab.screencast` or `tab.automation`.
   */
  readonly failNext: (call: string) => Effect.Effect<void>;
  /**
   * While `held`, a page of `origin` holds its databases open: a write of
   * them changes nothing of the origin and answers it `waiting`, as a host
   * does for a version change it would have to wait for.
   */
  readonly holdDatabases: (origin: string, held: boolean) => Effect.Effect<void>;
  /**
   * From now on `origin`'s databases hold a value a read cannot carry: the
   * host gives the origin without them.
   */
  readonly databasesUnreadable: (origin: string) => Effect.Effect<void>;
  /**
   * The next sign-ins call named `call`, or `tab.confirmCard`, waits, before
   * it does anything, until the effect this gives runs: a person who takes
   * their time to answer.
   */
  readonly holdNext: (call: string) => Effect.Effect<Effect.Effect<void>>;
  /** Every value `tab.fill` typed, in order. */
  readonly fills: Effect.Effect<ReadonlyArray<FakeFill>>;
  /** The person sends `login` in the tab: the host offers to save it, under the offer this gives. */
  readonly sendLogin: (
    tab: BrowserTabRef,
    login: FakeLoginSent,
  ) => Effect.Effect<BrowserLoginOffer>;
  /** Every login `tab.fillLogin` put into a page, in order. */
  readonly loginFills: Effect.Effect<ReadonlyArray<FakeLoginFill>>;
  /** A site at `origin` asks the person to sign in over HTTP in the tab; `null`: nothing asks. */
  readonly askSignIn: (tab: BrowserTabRef, origin: string | null) => Effect.Effect<void>;
  /** Every login `tab.answerSignIn` answered a site with, in order. */
  readonly signIns: Effect.Effect<ReadonlyArray<FakeSignIn>>;
  /** The person sends a form holding `form` in the tab: the host offers to save it, under the offer this gives. */
  readonly sendForm: (tab: BrowserTabRef, form: FakeFormSent) => Effect.Effect<BrowserFormOffer>;
  /** Every form `tab.fillForm` and `tab.autofill` filled, in order. */
  readonly formFills: Effect.Effect<ReadonlyArray<FakeFormFill>>;
  /** The frames acknowledged so far, by tab. */
  readonly acked: Effect.Effect<
    ReadonlyArray<{ readonly tab: BrowserTabRef; readonly frame: number }>
  >;
  /** A file a bot's action downloaded on the tab: kept, and reported as started, then finished. */
  readonly download: (
    tab: BrowserTabRef,
    name: string,
    bytes: Uint8Array,
  ) => Effect.Effect<BrowserDownloadId>;
  /**
   * A download that starts on the tab now, and finishes, kept, once
   * `finish` runs; or ends without a file once `end` runs.
   */
  readonly startDownload: (
    tab: BrowserTabRef,
    name: string,
    bytes: Uint8Array,
  ) => Effect.Effect<{
    readonly download: BrowserDownloadId;
    readonly finish: Effect.Effect<void>;
    readonly end: (outcome: "cancelled" | "failed") => Effect.Effect<void>;
  }>;
  /** The files given for uploads, by the path the host answered. */
  readonly files: Effect.Effect<ReadonlyMap<string, Uint8Array>>;
  /** The extensions from the store the host has from now on, which `extensions.store` tells. */
  readonly runFromStore: (extensions: ReadonlyArray<BrowserHeldExtension>) => Effect.Effect<void>;
  /** The cards `extensions.card` answers, by extension, from now on. */
  readonly holdCards: (cards: ReadonlyArray<BrowserExtensionCard>) => Effect.Effect<void>;
  /**
   * The extensions the host runs from now on, which `extensions.read`
   * tells: each with a switch for a site, as uBO Lite has, when `switch`.
   */
  readonly runExtensions: (
    extensions: ReadonlyArray<Omit<BrowserHostExtension, "site"> & { readonly switch: boolean }>,
  ) => Effect.Effect<void>;
  /** The sites each extension was turned off for with its switch, as `extension site`. */
  readonly sitesOff: Effect.Effect<ReadonlySet<string>>;
  /** Every change `extensions.change` was given, in order. */
  readonly changesGiven: Effect.Effect<ReadonlyArray<BrowserExtensionChanges>>;
  /** From now on `extensions.change` answers that the store did not answer for these. */
  readonly storeSilentFor: (ids: ReadonlyArray<BrowserExtensionId>) => Effect.Effect<void>;
  /** From now on `extensions.change` answers that the store's version of these asks for more. */
  readonly storeAsksMoreFor: (ids: ReadonlyArray<BrowserExtensionId>) => Effect.Effect<void>;
}

interface FakeTab {
  state: BrowserPageState;
  readonly private: boolean;
  /** How many documents the tab has shown: a ref holds within one. */
  generation: number;
  readonly refs: Set<string>;
  /** The tree each reader last read of this document. */
  readonly read: Map<string, string>;
}

interface Watcher {
  readonly queue: Queue.Queue<number, BrowserHostError | Cause.Done>;
  /** The frame out and not yet acknowledged, and the newest painted since. */
  out: number | undefined;
  next: number | undefined;
}

const BLANK: FakePage = { title: "", tree: "" };

const cookieKey = (cookie: BrowserCookieKey) =>
  [
    cookie.name,
    cookie.domain,
    cookie.hostOnly,
    cookie.path,
    cookie.partition?.topLevelSite ?? "",
    cookie.partition?.hasCrossSiteAncestor ?? "",
  ].join("\u0000");

const NATIVE_REF = /\[ref=((?:f\d+)?e\d+)\]/g;

const decodeTaken = Schema.decodeUnknownEffect(BrowserLoginTaken);
const decodeSignInAsked = Schema.decodeUnknownOption(BrowserSignInAsked);
const decodeFormTaken = Schema.decodeUnknownEffect(BrowserFormTaken);

export const makeFakePageHost = (
  options: {
    readonly host?: BrowserHostHello["host"];
    readonly capabilities?: BrowserHostHello["capabilities"];
    readonly cookieStore?: string;
  } = {},
): Effect.Effect<FakePageHost, never, Scope.Scope> =>
  Effect.gen(function* () {
    const events = yield* PubSub.unbounded<BrowserHostEvent>();
    yield* Effect.addFinalizer(() => PubSub.shutdown(events));
    const tabs = new Map<BrowserTabRef, FakeTab>();
    const pages = new Map<string, FakePage>();
    const cookies = new Map<string, BrowserCookie>();
    const files = new Map<string, Uint8Array>();
    const downloads = new Map<BrowserDownloadId, Uint8Array>();
    const storage = new Map<string, BrowserOriginStorage>();
    const calls: Array<FakeHostCall> = [];
    const acked: Array<{ readonly tab: BrowserTabRef; readonly frame: number }> = [];
    const fills: Array<FakeFill> = [];
    const loginFills: Array<FakeLoginFill> = [];
    const signIns: Array<FakeSignIn> = [];
    const signInsAsked = new Map<BrowserTabRef, string>();
    const formFills: Array<FakeFormFill> = [];
    const formOffers = new Map<
      BrowserFormOffer,
      { readonly tab: BrowserTabRef; readonly form: FakeFormSent }
    >();
    let offersMade = 0;
    const offers = new Map<
      BrowserLoginOffer,
      { readonly tab: BrowserTabRef; readonly login: FakeLoginSent }
    >();
    let cookieStore = options.cookieStore;
    /** This run of its browser: another after each `restart`. */
    let runs = 1;
    const browserRun = () => `fake-browser-run-${runs}`;
    const failing = new Set<string>();
    const heldDatabases = new Set<string>();
    const unreadableDatabases = new Set<string>();
    const holding = new Map<string, Deferred.Deferred<void>>();
    const capabilities = options.capabilities ?? {
      screencast: true,
      input: true,
      cookies: true,
      storage: true,
      files: true,
    };
    const watchers = new Map<BrowserTabRef, Watcher>();
    const asleep = new Set<BrowserTabRef>();
    let frames = 0;
    const fromStore = yield* SubscriptionRef.make<ReadonlyArray<BrowserHeldExtension>>([]);
    let cards: ReadonlyArray<BrowserExtensionCard> = [];
    let asksMoreFor: ReadonlyArray<BrowserExtensionId> = [];
    let running: ReadonlyArray<Omit<BrowserHostExtension, "site"> & { readonly switch: boolean }> =
      [];
    const sitesOff = new Set<string>();
    const changesGiven: Array<BrowserExtensionChanges> = [];
    let silentFor: ReadonlyArray<BrowserExtensionId> = [];
    const unsupported = Effect.fail(new BrowserHostError({ reason: "unsupported" }));

    const applyCookies = (changes: BrowserCookieChanges) => {
      for (const removed of changes.removed) cookies.delete(cookieKey(removed));
      for (const cookie of changes.set) cookies.set(cookieKey(cookie), cookie);
    };

    const record = (call: string, tab?: BrowserTabRef) =>
      Effect.sync(() => {
        calls.push(tab === undefined ? { call } : { call, tab });
      });

    /** The login `tab` offered as `offer`, as the app hands it to the server; `take` ends the offer. */
    const offeredLogin = (
      call: "logins.take" | "logins.read",
      tab: BrowserTabRef,
      offer: BrowserLoginOffer,
      take: boolean,
    ) =>
      record(call, tab).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            const kept = offers.get(offer);
            if (kept === undefined || kept.tab !== tab)
              return Effect.fail(new BrowserHostError({ reason: "invalid-target" }));
            if (take) offers.delete(offer);
            return Effect.succeed(kept.login);
          }),
        ),
        Effect.flatMap((login) =>
          Effect.mapError(
            decodeTaken({
              origin: login.origin,
              username: Redacted.make(login.username),
              password: Redacted.make(login.password),
            }),
            () =>
              new BrowserHostError({ reason: "page", detail: "A test sent an unsavable login." }),
          ),
        ),
      );

    /** The address `tab` offered as `offer`, as the app hands it to the server; `take` ends the offer. */
    const offeredForm = (
      call: "forms.take" | "forms.read",
      tab: BrowserTabRef,
      offer: BrowserFormOffer,
      take: boolean,
    ) =>
      record(call, tab).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            const kept = formOffers.get(offer);
            if (kept === undefined || kept.tab !== tab)
              return Effect.fail(new BrowserHostError({ reason: "invalid-target" }));
            if (take) formOffers.delete(offer);
            return Effect.succeed(kept.form);
          }),
        ),
        Effect.flatMap((form) =>
          Effect.mapError(
            decodeFormTaken({
              origin: form.origin,
              values:
                "card" in form
                  ? { _tag: "card", card: Redacted.make(form.card) }
                  : { _tag: "address", address: Redacted.make(form.address) },
            }),
            () => new BrowserHostError({ reason: "page", detail: "A test sent unsavable values." }),
          ),
        ),
      );

    /** A form's fill, `by` a bot or the person, as `tab.fillForm` and `tab.autofill` answer it. */
    const fillForm =
      (by: FakeFormFill["by"]) =>
      ({ tab, url, values }: PageHostPayload<"tab.fillForm">) =>
        onTab(by === "bot" ? "tab.fillForm" : "tab.autofill", tab, (found) =>
          Effect.sync((): BrowserFormFillResult => {
            if (found.state.url !== url) return { _tag: "refused", reason: "navigated" };
            if (found.state.loading) return { _tag: "refused", reason: "loading" };
            const page = pages.get(url);
            const fields = values._tag === "card" ? page?.cardForm : page?.addressForm;
            if (fields === undefined || fields < 1) return { _tag: "refused", reason: "field" };
            formFills.push({ tab, by, url, values, fields });
            return { _tag: "filled", fields };
          }),
        );

    /** Waits until a test lets `call` go on, when it asked to hold it (`holdNext`). */
    const heldBack = (call: string) =>
      Effect.suspend(() => {
        const held = holding.get(call);
        holding.delete(call);
        return held === undefined ? Effect.void : Deferred.await(held);
      });

    /** A sign-ins call: recorded, then held or failed when a test asked. */
    const signInCall = (call: string): Effect.Effect<void, BrowserHostError> =>
      record(call).pipe(
        Effect.andThen(heldBack(call)),
        Effect.andThen(
          Effect.suspend(() =>
            failing.delete(call)
              ? Effect.fail(new BrowserHostError({ reason: "page", detail: "A test failed it." }))
              : Effect.void,
          ),
        ),
      );

    const find = (tab: BrowserTabRef) =>
      Effect.suspend(() => {
        const found = tabs.get(tab);
        return found === undefined
          ? Effect.fail(new BrowserHostError({ reason: "no-tab" }))
          : Effect.succeed(found);
      });

    /** Takes the tab to `url`, a new document; only web addresses open, as on a real host. */
    const go = (tab: FakeTab, url: string) =>
      Effect.suspend(() => {
        const address = addressOf(url);
        if (address === undefined)
          return Effect.fail(
            new BrowserHostError({
              reason: "refused",
              detail: "Only http and https addresses open.",
            }),
          );
        const page = pages.get(address) ?? BLANK;
        tab.state = {
          ...tab.state,
          url: address,
          title: page.title,
          loading: false,
          loadError: null,
          dialog: null,
        };
        tab.generation += 1;
        tab.refs.clear();
        tab.read.clear();
        return Effect.void;
      });

    const deliver = (watcher: Watcher, frame: number) => {
      watcher.out = frame;
      Queue.offerUnsafe(watcher.queue, frame);
    };

    const changed = (tab: FakeTab) =>
      tab.private
        ? Effect.void
        : PubSub.publish(events, {
            type: "tab.changed",
            page: tab.state,
            document: tab.generation,
          });

    const onTab = <A>(
      call: string,
      tab: BrowserTabRef,
      run: (found: FakeTab) => Effect.Effect<A, BrowserHostError>,
    ) => record(call, tab).pipe(Effect.andThen(find(tab)), Effect.flatMap(run));

    const checkRefs = (found: FakeTab, targets: ReadonlyArray<string | undefined>) =>
      Effect.suspend(() => {
        for (const target of targets) {
          if (target === undefined || !/aria-ref/i.test(target)) continue;
          const ref = /^\s*aria-ref\s*=\s*(\S+)\s*$/.exec(target)?.[1];
          if (ref === undefined)
            return Effect.fail(new BrowserHostError({ reason: "invalid-target" }));
          if (!found.refs.has(ref))
            return Effect.fail(new BrowserHostError({ reason: "stale-ref" }));
        }
        return Effect.void;
      });

    const privateTabs = () =>
      [...tabs.values()].filter((tab) => tab.private).map((tab) => tab.state);

    let downloadsStarted = 0;
    const startDownload: FakePageHost["startDownload"] = (tab, name, bytes) =>
      Effect.gen(function* () {
        downloadsStarted += 1;
        const id = BrowserDownloadId.make(`download-${downloadsStarted}`);
        yield* PubSub.publish(events, { type: "download.started", tab, download: id });
        const finish = Effect.suspend(() => {
          downloads.set(id, bytes);
          return PubSub.publish(events, {
            type: "download.finished",
            tab,
            download: id,
            name,
            size: bytes.length,
          });
        }).pipe(Effect.asVoid);
        const end = (outcome: "cancelled" | "failed") =>
          PubSub.publish(events, {
            type: "download.finished",
            tab,
            download: id,
            name,
            size: 0,
            outcome,
          }).pipe(Effect.asVoid);
        return { download: id, finish, end };
      });
    /** The tab's page as its tree stands now, each ref the fake's own. */
    const treeOf = (tab: FakeTab, boxes: boolean) => {
      const served = (pages.get(tab.state.url) ?? BLANK).tree;
      // A page's tree is served with its boxes, as a host without `snapshotBoxes` always gives them.
      const shown = capabilities.snapshotBoxes === true && !boxes ? withoutBoxes(served) : served;
      return shown.replace(NATIVE_REF, (_match, native: string) => {
        const ref = `fake-${tab.generation}-${native}`;
        tab.refs.add(ref);
        return `[ref=${ref}]`;
      });
    };
    const host: FakePageHost = {
      // Built at each call: the tabs and the store are the host's as they are now.
      hello: record("host.hello").pipe(
        Effect.map(() => ({
          protocol: BROWSER_HOST_PROTOCOL_VERSION,
          host: options.host ?? { kind: "server" },
          platform: { os: "linux", arch: "x64" },
          browser: { version: "1.0.0.0", userAgent: "Mozilla/5.0 (X11; Linux x86_64) Fake" },
          capabilities,
          ...(cookieStore === undefined ? {} : { cookieStore }),
          browserRun: browserRun(),
          tabs: [...tabs.values()].filter((tab) => !tab.private).map((tab) => tab.state),
          ...(privateTabs().length === 0 ? {} : { privateTabs: privateTabs() }),
        })),
      ),
      // Recorded once subscribed, so a test that waits for the call loses no event.
      events: Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(events);
          yield* record("host.events");
          return Stream.fromSubscription(subscription);
        }),
      ),
      open: (input) =>
        Effect.sync(() => {
          calls.push({
            call: "tab.open",
            tab: input.tab,
            ...(input.automated === undefined ? {} : { automated: input.automated }),
            ...(input.group === undefined ? {} : { group: input.group }),
          });
        }).pipe(
          Effect.andThen(
            Effect.suspend(() => {
              const existing = tabs.get(input.tab);
              if (existing !== undefined) return Effect.succeed(existing.state);
              const tab: FakeTab = {
                state: {
                  tab: input.tab,
                  url: "",
                  title: "",
                  loading: false,
                  loadError: null,
                  dialog: null,
                },
                private: input.private,
                generation: 0,
                refs: new Set(),
                read: new Map(),
              };
              return (input.url === undefined ? Effect.void : go(tab, input.url)).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    tabs.set(input.tab, tab);
                    return tab.state;
                  }),
                ),
              );
            }),
          ),
        ),
      close: (tab) =>
        record("tab.close", tab).pipe(
          Effect.andThen(
            Effect.suspend(() => {
              const found = tabs.get(tab);
              if (found === undefined) return Effect.void;
              tabs.delete(tab);
              const watcher = watchers.get(tab);
              if (watcher !== undefined) Queue.endUnsafe(watcher.queue);
              watchers.delete(tab);
              return found.private
                ? Effect.void
                : PubSub.publish(events, { type: "tab.closed", tab, crashed: false });
            }),
          ),
        ),
      navigate: ({ tab, to }) =>
        onTab("tab.navigate", tab, (found) =>
          go(found, to.kind === "url" ? to.url : found.state.url).pipe(
            Effect.andThen(Effect.suspend(() => changed(found))),
            Effect.as(found.state),
          ),
        ),
      snapshot: ({ tab, boxes, reader, within, find: wanted }) =>
        onTab("tab.snapshot", tab, (found) =>
          Effect.suspend(() => {
            const tree = treeOf(found, boxes === true);
            const part =
              wanted !== undefined
                ? treeFind(tree, wanted, MAX_BROWSER_SNAPSHOT_LENGTH)
                : within !== undefined
                  ? treeWithin(tree, within, tree.length)
                  : { tree, truncated: false };
            if (part === undefined)
              return Effect.fail(new BrowserHostError({ reason: "stale-ref" }));
            // As the driver does: a part is a reading only as the first, and once it shows something.
            const whole = wanted === undefined && within === undefined;
            if (reader !== undefined && (whole || (part.tree !== "" && !found.read.has(reader))))
              found.read.set(reader, treeOf(found, false));
            return Effect.succeed({ ...found.state, ...part });
          }),
        ),
      changes: ({ tab, reader }) =>
        onTab("tab.changes", tab, (found) =>
          Effect.sync(() => {
            if (found.state.dialog !== null) return found.state;
            const before = found.read.get(reader);
            const tree = treeOf(found, false);
            found.read.set(reader, tree);
            return before === undefined
              ? { ...found.state, tree, truncated: false }
              : { ...found.state, change: { ...treeChange(before, tree), truncated: false } };
          }),
        ),
      act: ({ tab, action }) =>
        onTab("tab.act", tab, (found) =>
          checkRefs(
            found,
            action.action === "drag"
              ? [action.source, action.target]
              : "locator" in action
                ? [action.locator]
                : [],
          ).pipe(Effect.map(() => ({ document: found.generation }))),
        ),
      evaluate: ({ tab }) => onTab("tab.evaluate", tab, () => Effect.succeed({ value: null })),
      waitFor: ({ tab, condition }) =>
        onTab("tab.waitFor", tab, (found) => checkRefs(found, [condition.locator])),
      dialog: ({ tab }) =>
        onTab("tab.dialog", tab, (found) =>
          Effect.suspend(() => {
            if (found.state.dialog === null)
              return Effect.fail(
                new BrowserHostError({ reason: "invalid-target", detail: "No dialog is open." }),
              );
            found.state = { ...found.state, dialog: null };
            return Effect.as(changed(found), {});
          }),
        ),
      screenshot: ({ tab, format }) =>
        onTab("tab.screenshot", tab, () =>
          Effect.succeed({
            mimeType: format === "png" ? ("image/png" as const) : ("image/jpeg" as const),
            data: "",
            width: 1280,
            height: 800,
          }),
        ),
      screencast: ({ tab, maxWidth, maxHeight, quality, still }) =>
        Stream.unwrap(
          Effect.gen(function* () {
            yield* find(tab);
            if (still === true && asleep.has(tab)) return Stream.empty;
            asleep.delete(tab);
            return Stream.callback<number, BrowserHostError>((queue) =>
              Effect.acquireRelease(
                // Recorded once watching, so a test that waits for the call loses no picture.
                Effect.suspend(() => {
                  if (failing.delete("tab.screencast"))
                    return Effect.fail(
                      new BrowserHostError({ reason: "page", detail: "A test failed it." }),
                    );
                  // As a real host does, the newest takes the place of a screencast that runs.
                  const before = watchers.get(tab);
                  if (before !== undefined) Queue.endUnsafe(before.queue);
                  const mine: Watcher = { queue, out: undefined, next: undefined };
                  watchers.set(tab, mine);
                  return Effect.sync(() => {
                    calls.push({
                      call: "tab.screencast",
                      tab,
                      size: { maxWidth, maxHeight, quality },
                    });
                    return mine;
                  });
                }),
                // One that took this one's place keeps the tab.
                (mine) =>
                  Effect.sync(() => {
                    if (watchers.get(tab) === mine) watchers.delete(tab);
                  }),
              ),
            ).pipe(
              Stream.map((frame) => ({
                frame,
                jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
                viewport: { width: 1280, height: 800 },
              })),
            );
          }),
        ),
      screencastAck: ({ tab, frame }) =>
        onTab("tab.screencastAck", tab, () =>
          Effect.sync(() => {
            acked.push({ tab, frame });
            const watcher = watchers.get(tab);
            if (watcher === undefined || watcher.out !== frame) return;
            const next = watcher.next;
            watcher.out = undefined;
            watcher.next = undefined;
            if (next !== undefined) deliver(watcher, next);
          }),
        ),
      input: ({ tab }) => onTab("tab.input", tab, () => Effect.void),
      automation: ({ tab, automated, helpWaits = false }) =>
        Effect.andThen(
          Effect.sync(() => {
            calls.push({ call: "tab.automation", tab, automated, helpWaits });
          }),
          Effect.suspend(() =>
            failing.delete("tab.automation")
              ? Effect.fail(new BrowserHostError({ reason: "page", detail: "A test failed it." }))
              : Effect.asVoid(find(tab)),
          ),
        ),
      emulate: ({ tab, view }) =>
        Effect.suspend(() =>
          tabs.has(tab)
            ? Effect.sync(() => {
                calls.push({ call: "tab.emulate", tab, view });
              })
            : Effect.fail(new BrowserHostError({ reason: "no-tab" })),
        ),
      probe: ({ tab }) => onTab("tab.probe", tab, () => Effect.succeed({ editable: false })),
      putFile: ({ tab, name, bytes }) =>
        onTab("files.put", tab, () =>
          Effect.sync(() => {
            const path = `/fake/files/${tab}/${files.size}/${name}`;
            files.set(path, bytes);
            return { path };
          }),
        ),
      takeDownload: ({ download }) =>
        record("download.take").pipe(
          Effect.andThen(
            Effect.suspend(() => {
              const bytes = downloads.get(download);
              if (bytes === undefined) {
                return Effect.fail(new BrowserHostError({ reason: "invalid-target" }));
              }
              downloads.delete(download);
              return Effect.succeed({ bytes });
            }),
          ),
        ),
      fill: ({ tab, field, value, url, submit }) =>
        onTab("tab.fill", tab, (found) =>
          Effect.sync((): BrowserFillResult => {
            if (found.state.url !== url) return { _tag: "refused", reason: "navigated" };
            if (found.state.loading) return { _tag: "refused", reason: "loading" };
            if (pages.get(url)?.focus !== field) return { _tag: "refused", reason: "field" };
            const submitted = submit || field === "password";
            fills.push({ tab, field, value, submitted });
            return { _tag: "typed", submitted, cleared: false };
          }),
        ),
      fillLogin: ({ tab, url, username, password }) =>
        onTab("tab.fillLogin", tab, (found) =>
          Effect.sync((): BrowserLoginFillResult => {
            if (found.state.url !== url) return { _tag: "refused", reason: "navigated" };
            if (found.state.loading) return { _tag: "refused", reason: "loading" };
            const shown = pages.get(url)?.signIn;
            if (shown === undefined) return { _tag: "refused", reason: "field" };
            const fields = shown === "password" || username !== null ? shown : "password";
            loginFills.push({ tab, url, username, password, fields });
            return { _tag: "filled", fields };
          }),
        ),
      signInAsked: ({ tab }) =>
        onTab("tab.signInAsked", tab, () =>
          Effect.sync(() => {
            const origin = signInsAsked.get(tab);
            return origin === undefined ? null : Option.getOrNull(decodeSignInAsked({ origin }));
          }),
        ),
      answerSignIn: ({ tab, origin, username, password }) =>
        onTab("tab.answerSignIn", tab, () =>
          Effect.sync(() => {
            if (signInsAsked.get(tab) !== origin) return false;
            signInsAsked.delete(tab);
            signIns.push({ tab, origin, username, password });
            return true;
          }),
        ),
      takeLogin: ({ tab, offer }) => offeredLogin("logins.take", tab, offer, true),
      readLogin: ({ tab, offer }) => offeredLogin("logins.read", tab, offer, false),
      fillForm: fillForm("bot"),
      autofill: fillForm("person"),
      // The person says yes, once a test lets them answer.
      confirmCard: ({ tab }) =>
        onTab("tab.confirmCard", tab, () =>
          heldBack("tab.confirmCard").pipe(
            Effect.as<BrowserCardConfirmResult>({ _tag: "confirmed" }),
          ),
        ),
      takeForm: ({ tab, offer }) => offeredForm("forms.take", tab, offer, true),
      readForm: ({ tab, offer }) => offeredForm("forms.read", tab, offer, false),
      readCookies: signInCall("cookies.read").pipe(
        Effect.andThen(Effect.sync(() => ({ cookies: [...cookies.values()] }))),
      ),
      writeCookies: (changes) =>
        signInCall("cookies.write").pipe(Effect.andThen(Effect.sync(() => applyCookies(changes)))),
      readStorage: (input: PageHostPayload<"storage.read">) =>
        signInCall("storage.read").pipe(
          Effect.andThen(
            Effect.sync(() => ({
              origins: input.origins.flatMap((origin) => {
                const kept = storage.get(origin);
                if (kept === undefined) return [];
                const { indexedDb: databases, ...rest } = kept;
                return input.indexedDb && !unreadableDatabases.has(origin)
                  ? [{ ...rest, indexedDb: databases ?? [] }]
                  : [rest];
              }),
            })),
          ),
        ),
      writeStorage: (origins) =>
        signInCall("storage.write").pipe(
          Effect.andThen(
            Effect.sync(() => {
              const waiting: Array<string> = [];
              for (const origin of origins) {
                if (origin.indexedDb !== undefined && heldDatabases.has(origin.origin)) {
                  waiting.push(origin.origin);
                  continue;
                }
                const kept = storage.get(origin.origin);
                storage.set(origin.origin, {
                  ...origin,
                  ...(origin.indexedDb === undefined && kept?.indexedDb !== undefined
                    ? { indexedDb: kept.indexedDb }
                    : {}),
                });
              }
              return waiting.length === 0 ? {} : { waiting };
            }),
          ),
        ),
      clearStorage: (clear) =>
        signInCall("storage.clear").pipe(
          Effect.andThen(
            Effect.sync(() => {
              if ("all" in clear) storage.clear();
              else for (const origin of clear.origins) storage.delete(origin);
            }),
          ),
        ),
      storeExtensions:
        capabilities.storeExtensions === true
          ? SubscriptionRef.changes(fromStore)
          : Stream.fail(new BrowserHostError({ reason: "unsupported" })),
      runFromStore: (extensions) => SubscriptionRef.set(fromStore, extensions),
      changeExtensions: (changes) =>
        capabilities.extensionChanges !== true
          ? unsupported
          : record("extensions.change").pipe(
              Effect.andThen(
                Effect.sync(() => {
                  changesGiven.push(changes);
                  return {
                    retry: changes.add.flatMap((each) =>
                      silentFor.includes(each.id) ? [each.id] : [],
                    ),
                    refused: changes.add.flatMap((each) =>
                      asksMoreFor.includes(each.id) ? [each.id] : [],
                    ),
                  };
                }),
              ),
            ),
      extensionCard: (id) => {
        const card = cards.find((each) => each.id === id);
        return capabilities.extensionChanges !== true || card === undefined
          ? unsupported
          : record("extensions.card").pipe(Effect.as(card));
      },
      holdCards: (held) =>
        Effect.sync(() => {
          cards = held;
        }),
      readExtensions: ({ site }) =>
        capabilities.extensionSites !== true
          ? unsupported
          : Effect.sync(() =>
              running.map(({ switch: switched, ...extension }) => ({
                ...extension,
                site: !switched || site === null ? null : !sitesOff.has(`${extension.id} ${site}`),
              })),
            ),
      extensionSite: ({ extension, site, on }) =>
        capabilities.extensionSites !== true ||
        !running.some((each) => each.id === extension && each.switch)
          ? unsupported
          : record("extensions.site").pipe(
              Effect.andThen(
                Effect.sync(() => {
                  if (on) sitesOff.delete(`${extension} ${site}`);
                  else sitesOff.add(`${extension} ${site}`);
                }),
              ),
            ),
      runExtensions: (extensions) =>
        Effect.sync(() => {
          running = extensions;
        }),
      sitesOff: Effect.sync(() => new Set(sitesOff)),
      changesGiven: Effect.sync(() => [...changesGiven]),
      storeSilentFor: (ids) =>
        Effect.sync(() => {
          silentFor = ids;
        }),
      storeAsksMoreFor: (ids) =>
        Effect.sync(() => {
          asksMoreFor = ids;
        }),
      calls: Effect.sync(() => [...calls]),
      tabs: Effect.sync(() => [...tabs.values()].map((tab) => tab.state)),
      emit: (event) => PubSub.publish(events, event).pipe(Effect.asVoid),
      serve: (url, page) =>
        Effect.sync(() => {
          pages.set(url, page);
        }),
      sleeps: (tab) =>
        Effect.sync(() => {
          asleep.add(tab);
        }),
      paint: (tab) =>
        Effect.sync(() => {
          frames += 1;
          const watcher = watchers.get(tab);
          if (watcher === undefined) return;
          if (watcher.out === undefined) deliver(watcher, frames);
          else watcher.next = frames;
        }),
      siteCookies: (changes) =>
        Effect.suspend(() => {
          applyCookies(changes);
          return capabilities.changeEvents === true
            ? PubSub.publish(events, { type: "cookies.changed", changes }).pipe(Effect.asVoid)
            : Effect.void;
        }),
      siteStorage: (origin) =>
        Effect.suspend(() => {
          storage.set(origin.origin, origin);
          return capabilities.changeEvents === true
            ? PubSub.publish(events, { type: "storage.changed", origins: [origin.origin] }).pipe(
                Effect.asVoid,
              )
            : Effect.void;
        }),
      cookies: Effect.sync(() => [...cookies.values()]),
      storage: Effect.sync(() => [...storage.values()]),
      restart: Effect.sync(() => {
        for (const [key, cookie] of cookies) if (cookie.expires === undefined) cookies.delete(key);
        runs += 1;
      }),
      emptyStore: (next) =>
        Effect.sync(() => {
          cookies.clear();
          storage.clear();
          cookieStore = next;
        }),
      holdDatabases: (origin, held) =>
        Effect.sync(() => {
          if (held) heldDatabases.add(origin);
          else heldDatabases.delete(origin);
        }),
      databasesUnreadable: (origin) => Effect.sync(() => unreadableDatabases.add(origin)),
      failNext: (call) =>
        Effect.sync(() => {
          failing.add(call);
        }),
      holdNext: (call) =>
        Effect.map(Deferred.make<void>(), (held) => {
          holding.set(call, held);
          return Deferred.succeed(held, undefined).pipe(Effect.asVoid);
        }),
      fills: Effect.sync(() => [...fills]),
      sendLogin: (tab, login) =>
        Effect.sync(() => {
          const offer = BrowserLoginOffer.make(`fake-offer-${(offersMade += 1)}`);
          offers.set(offer, { tab, login });
          return offer;
        }),
      loginFills: Effect.sync(() => [...loginFills]),
      askSignIn: (tab, origin) =>
        Effect.sync(() => {
          if (origin === null) signInsAsked.delete(tab);
          else signInsAsked.set(tab, origin);
        }),
      signIns: Effect.sync(() => [...signIns]),
      sendForm: (tab, form) =>
        Effect.sync(() => {
          const offer = BrowserFormOffer.make(`fake-form-offer-${(offersMade += 1)}`);
          formOffers.set(offer, { tab, form });
          return offer;
        }),
      formFills: Effect.sync(() => [...formFills]),
      acked: Effect.sync(() => [...acked]),
      startDownload,
      download: (tab, name, bytes) =>
        Effect.gen(function* () {
          const started = yield* startDownload(tab, name, bytes);
          yield* started.finish;
          return started.download;
        }),
      files: Effect.sync(() => new Map(files)),
    };
    return host;
  });
