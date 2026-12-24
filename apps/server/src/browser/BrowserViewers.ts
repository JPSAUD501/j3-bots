// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PageHost } from "@j3-bots/browser";
import {
  BROWSER_CLOSE_CODES,
  type BrowserClientFrame,
  type BrowserController,
  type BrowserHostError,
  type BrowserScreencastFrame,
  type BrowserServerFrame,
  type BrowserTabRef,
  BrowserTabWhere,
  type BrowserViewArea,
  DEFAULT_BROWSER_VIEW,
  type DeviceId,
  type SharedBrowserTab,
} from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { Browser, type WatchedTab } from "./Browser.ts";

// What the server does between clients' media sockets and J3 Bots' tabs
// (decision 0110). Every socket on a tab shares one screencast of it, from
// the host the tab runs on now, which follows the tab when it moves; while
// the tab has no host its sockets stay open with the last picture. The host
// is asked for its next picture once the fastest socket drew the last, and
// each socket gets the newest picture whenever it is free. A device has one
// socket per tab: its next takes the place of the one before. A socket for a
// still, one picture for a list of tabs, wakes no tab that sleeps. Pictures are
// held in memory only, never written anywhere, logged or kept once the last
// socket on the tab closes.

/** How often the server pings a socket, and how long a silent socket lasts. */
const PING_EVERY = Duration.seconds(15);
export const SILENT_LIMIT = Duration.seconds(45);

/** The client's socket stopped taking messages, or was closed. */
export class LinkClosed extends Schema.TaggedError<LinkClosed>()("LinkClosed", {}) {}

/** The client's end of one media socket, as the route made it. */
export interface ClientLink {
  /** A picture, as one binary message, or a frame as JSON text. */
  readonly send: (message: Uint8Array | BrowserServerFrame) => Effect.Effect<void, LinkClosed>;
  readonly close: (code: number, reason: string) => Effect.Effect<void>;
  /** What the client sends, decoded; ends when the socket closes. */
  readonly incoming: Stream.Stream<BrowserClientFrame>;
}

/** The size and quality a socket asks for. */
interface ViewSize {
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly quality: number;
}

/**
 * Whether a host's screencast failed for a reason that can pass: it was
 * refused (a host from before let only one run a tab), its call failed or
 * took too long, or the page failed.
 */
const passing = (error: BrowserHostError): boolean => {
  switch (error.reason) {
    case "refused":
    case "closed":
    case "timeout":
    case "page":
      return true;
    case "no-tab":
    case "stale-ref":
    case "invalid-target":
    case "not-editable":
    case "too-large":
    case "unsupported":
      return false;
  }
};

/**
 * How a feed asks a host again for a screencast that failed for a reason
 * that can pass: soon, then less often, at most every 5 s, while it lives.
 */
const SCREENCAST_RETRY = Schedule.min([
  Schedule.exponential(Duration.millis(250)),
  Schedule.spaced(Duration.seconds(5)),
]);

/** How long a host may take to lay a page out for a viewer. */
const AREA_ASK_MS = Duration.seconds(5);

export const DEFAULT_VIEW_SIZE: ViewSize = {
  maxWidth: DEFAULT_BROWSER_VIEW.width,
  maxHeight: DEFAULT_BROWSER_VIEW.height,
  quality: DEFAULT_BROWSER_VIEW.quality,
};

export class BrowserViewers extends Context.Service<
  BrowserViewers,
  {
    /**
     * Serves one media socket of `deviceId` on the tab `ref` names, until the
     * socket closes or goes silent, another socket of the device on the tab
     * takes its place, the tab closes, or the device is revoked. `still`: it
     * is only for one picture, and closes when the tab, asleep, has none.
     */
    readonly connect: (input: {
      readonly deviceId: DeviceId;
      readonly ref: BrowserTabRef;
      readonly size: ViewSize;
      readonly still: boolean;
      readonly link: ClientLink;
    }) => Effect.Effect<void>;
  }
>()("@j3-bots/server/browser/BrowserViewers") {}

/** One picture of the tab, numbered in the order the feed got them. */
interface Picture {
  readonly seq: number;
  readonly jpeg: Uint8Array;
}

/** How a socket is closed: the last frame it gets, and the code it closes with. */
interface Closing {
  readonly frame: BrowserServerFrame | null;
  readonly code: number;
  readonly reason: string;
}

const GONE: Closing = { frame: { type: "gone" }, code: 1000, reason: "gone" };
const NO_PICTURE: Closing = { frame: null, code: 1000, reason: "no-picture" };
const REVOKED: Closing = { frame: null, code: BROWSER_CLOSE_CODES.invalid, reason: "revoked" };
const REPLACED: Closing = {
  frame: null,
  code: BROWSER_CLOSE_CODES.replaced,
  reason: "replaced",
};

/** One socket on a tab. */
interface Viewer {
  readonly deviceId: DeviceId;
  /** It is only for one picture. */
  readonly still: boolean;
  readonly link: ClientLink;
  /** Completed to end the socket: with how it closes, or null when it already left. */
  readonly ended: Deferred.Deferred<Closing | null>;
  /** Sent, not acknowledged yet. */
  inFlight: Picture | null;
  /** The newest picture, waiting for the one in flight. */
  pending: Picture | null;
  /** Where its viewer draws the page, as it last said: null from one that did not say. */
  area: BrowserViewArea | null;
  /** The keyboard of its device is up on a field of the page. */
  typing: boolean;
  /** Its person holds a button, or a finger, down on the page. */
  pressing: boolean;
}

const sameWhere = Schema.toEquivalence(BrowserTabWhere);

/** What a feed asks its host for: the size its first socket that looks at the tab asked for. */
interface Asked {
  readonly size: ViewSize;
  readonly still: boolean;
}

/** Every socket on one tab, and the screencast they share. */
interface Feed {
  readonly ref: BrowserTabRef;
  readonly watched: WatchedTab;
  readonly scope: Scope.Closeable;
  readonly lock: Semaphore.Semaphore;
  readonly viewers: Set<Viewer>;
  /** What its host is asked to show: for a still, until someone looks at the tab. */
  readonly asked: SubscriptionRef.SubscriptionRef<Asked>;
  /** Its host, asked for a still, had no picture to give. */
  pictureless: boolean;
  /** The host the tab runs on now, for the people's input. */
  host: Option.Option<PageHost>;
  latest: Picture | null;
  /** The host's picture not acknowledged yet: the host sends the next only after it is. */
  owed: { readonly seq: number; readonly host: PageHost; readonly frame: number } | null;
  viewport: { readonly width: number; readonly height: number } | null;
  tab: SharedBrowserTab | null;
  /** Where the tab runs, as its sockets were last told. */
  where: BrowserTabWhere | null;
  generation: number;
  nextSeq: number;
  /** The viewer's area the tab's host lays the page out at now, and which host: none at its own size. */
  emulated: { readonly host: PageHost; readonly area: BrowserViewArea } | null;
  /**
   * The latest ask of the page's size not yet made, apart from the feed's
   * lock: one a newer passed is never made. `areaWake` tells its asker.
   */
  areaAsk: Effect.Effect<void> | null;
  readonly areaWake: Queue.Queue<void>;
  /** Open while the page has the size last asked for, no ask left or running. */
  readonly areaSettled: Latch.Latch;
  /**
   * The device whose view the page is laid out for: the one its person last used it from, also
   * once their hold lapses, so the page never changes its size as they go on reading it. Until a
   * person uses it from another, or a bot is to act: it works on the page at its own size.
   */
  laidFor: DeviceId | null;
  /** The feed is closing: its asker makes the ask left, then ends. */
  closing: boolean;
}

const sameArea = (one: BrowserViewArea, other: BrowserViewArea) =>
  one.width === other.width &&
  one.height === other.height &&
  one.scale === other.scale &&
  one.touch === other.touch;

/**
 * The area a tab's page lays out at now: that of the device it is laid out for
 * (`laidFor`), while it watches the tab on a socket that said where it draws
 * it. Never of the desktop it runs on, whose own view of the page must not
 * change under its person.
 */
const wantedArea = (feed: Feed): BrowserViewArea | null => {
  const { laidFor, tab } = feed;
  if (laidFor === null) return null;
  if (tab?.where.kind === "desktop" && tab.where.device === laidFor) return null;
  for (const viewer of feed.viewers)
    if (viewer.deviceId === laidFor && viewer.area !== null) return viewer.area;
  return null;
};

/** Who acts on the tab, as a socket of `device` sees it. */
const controllerFor = (tab: SharedBrowserTab, device: DeviceId): BrowserController => {
  const holder = tab.heldBy;
  if (holder?.kind === "person") return holder.device === device ? "you" : "another-device";
  if (holder !== null || tab.acting !== null || tab.onIt.length > 0) return "bot";
  return "nobody";
};

const controlFrame = (feed: Feed, device: DeviceId): BrowserServerFrame | null =>
  feed.tab === null
    ? null
    : {
        type: "control",
        controller: controllerFor(feed.tab, device),
        generation: feed.generation,
        dialog: feed.tab.dialog,
      };

/** Closes `link` as `closing` says. */
const closeAs = Effect.fnUntraced(function* (link: ClientLink, closing: Closing) {
  if (closing.frame !== null) yield* link.send(closing.frame).pipe(Effect.ignore);
  yield* link.close(closing.code, closing.reason);
});

export const layer = Layer.effect(
  BrowserViewers,
  Effect.gen(function* () {
    const browser = yield* Browser;
    const auth = yield* DeviceAuth;
    const feeds = new Map<BrowserTabRef, Feed>();
    /** Feeds open and close one at a time, so two sockets never open two feeds of one tab. */
    const feedLock = yield* Semaphore.make(1);

    /** Sends to a viewer; one whose socket cannot take it is ended. */
    const sendTo = (viewer: Viewer, message: Uint8Array | BrowserServerFrame) =>
      viewer.link
        .send(message)
        .pipe(Effect.catch(() => Deferred.succeed(viewer.ended, null).pipe(Effect.asVoid)));

    const sendPicture = (viewer: Viewer, picture: Picture) =>
      Effect.suspend(() => {
        viewer.inFlight = picture;
        return sendTo(viewer, picture.jpeg);
      });

    const sendAll = (feed: Feed, frame: (viewer: Viewer) => BrowserServerFrame | null) =>
      Effect.forEach(
        [...feed.viewers],
        (viewer) => {
          const message = frame(viewer);
          return message === null ? Effect.void : sendTo(viewer, message);
        },
        { discard: true },
      );

    /** A picture from the host: each free socket gets it, the others get it next. */
    const received = (feed: Feed, host: PageHost, frame: BrowserScreencastFrame) =>
      feed.lock.withPermits(1)(
        Effect.gen(function* () {
          const picture: Picture = { seq: feed.nextSeq++, jpeg: frame.jpeg };
          feed.latest = picture;
          feed.owed = { seq: picture.seq, host, frame: frame.frame };
          const { width, height } = frame.viewport;
          if (feed.viewport?.width !== width || feed.viewport.height !== height) {
            feed.viewport = { width, height };
            yield* sendAll(feed, () => ({ type: "viewport", width, height }));
          }
          for (const viewer of feed.viewers) {
            if (viewer.inFlight === null) yield* sendPicture(viewer, picture);
            else viewer.pending = picture;
          }
        }),
      );

    /** Gives the host the acknowledgement it waits on, if it waits on one. */
    const payOwed = (feed: Feed) =>
      Effect.suspend(() => {
        const owed = feed.owed;
        if (owed === null) return Effect.void;
        feed.owed = null;
        return owed.host.screencastAck({ tab: feed.ref, frame: owed.frame }).pipe(Effect.ignore);
      });

    /** Gives the host its acknowledgement once a socket drew its newest picture. */
    const settle = (feed: Feed, drawn: Picture) =>
      feed.owed?.seq === drawn.seq ? payOwed(feed) : Effect.void;

    /** Ends the sockets for a still: the feed's host has no picture to give them. */
    const endStills = (feed: Feed) =>
      feed.lock.withPermits(1)(
        Effect.suspend(() => {
          feed.pictureless = true;
          return Effect.forEach(
            [...feed.viewers].filter(({ still }) => still),
            ({ ended }) => Deferred.succeed(ended, NO_PICTURE),
            { discard: true },
          );
        }),
      );

    /**
     * The tab's screencast, from each host it runs on in turn, as the feed
     * asks for it (`Asked`). A host that fails or refuses it is
     * asked again while the feed lives (`SCREENCAST_RETRY`), for a reason
     * that can pass (`passing`). Any other leaves the sockets with the last
     * picture until the tab moves. The same host told again changes nothing.
     * One with no picture for a still ends the sockets that wait for one.
     */
    const screencast = (feed: Feed) =>
      feed.watched.host.pipe(
        Stream.changesWith((one, other) =>
          Option.isNone(one)
            ? Option.isNone(other)
            : Option.isSome(other) && one.value === other.value,
        ),
        Stream.tap((host) =>
          feed.lock.withPermits(1)(
            Effect.suspend(() => {
              feed.host = host;
              feed.owed = null;
              return fitArea(feed);
            }),
          ),
        ),
        Stream.zipLatest(SubscriptionRef.changes(feed.asked)),
        Stream.switchMap(([host, { size, still }]) =>
          Option.match(host, {
            onNone: () => Stream.empty,
            onSome: (current) => {
              // Said once for each run of failures: a picture that comes ends the run.
              let failing = false;
              return Stream.unwrap(
                Effect.sync(() => {
                  // A screencast starts over: nothing of one before is owed.
                  feed.owed = null;
                  feed.pictureless = false;
                  return current.screencast({
                    tab: feed.ref,
                    ...size,
                    ...(still ? { still } : {}),
                  });
                }),
              ).pipe(
                Stream.tapError((error) => {
                  if (failing) return Effect.void;
                  failing = true;
                  // The reason only: a host's detail may name the page's address.
                  return Effect.logWarning("A tab's screencast failed", { reason: error.reason });
                }),
                Stream.catchIf(
                  (error) => !passing(error),
                  () => Stream.empty,
                ),
                Stream.retry(SCREENCAST_RETRY),
                Stream.tap(() =>
                  Effect.sync(() => {
                    failing = false;
                  }),
                ),
                Stream.mapEffect((frame) => received(feed, current, frame)),
                Stream.catchCause(() => Stream.empty),
                Stream.onEnd(still ? endStills(feed) : Effect.void),
              );
            },
          }),
        ),
        Stream.runDrain,
      );

    /**
     * Asks the tab's host to lay its page out at the area it should have now
     * (`wantedArea`), or at its own size again, when that changed. A host
     * that does not lay pages out (`emulation`) is never asked. Under the
     * feed's lock.
     */
    const fitArea = (feed: Feed, now: "now" | "after-press" = "after-press") =>
      Effect.suspend(() => {
        // What they press must not move from under them: the page is laid out once they let go.
        if (now === "after-press" && [...feed.viewers].some((viewer) => viewer.pressing))
          return Effect.void;
        const host = Option.getOrNull(feed.host);
        const wanted = host !== null && feed.watched.emulates(host) ? wantedArea(feed) : null;
        const had = feed.emulated;
        if (had !== null && had.host === host && wanted !== null && sameArea(had.area, wanted))
          return Effect.void;
        if (had === null && wanted === null) return Effect.void;
        feed.emulated = host !== null && wanted !== null ? { host, area: wanted } : null;
        // A host the tab left keeps no page of it to lay out.
        const back = had !== null && had.host === host && wanted === null;
        const ask =
          host === null || (wanted === null && !back)
            ? Effect.void
            : host.emulate({ tab: feed.ref, view: wanted });
        feed.areaAsk = ask.pipe(
          Effect.timeoutOption(AREA_ASK_MS),
          Effect.catch((error) =>
            Effect.logWarning("A tab's page was not laid out for its viewer", {
              reason: error.reason,
            }),
          ),
          Effect.asVoid,
        );
        Latch.closeUnsafe(feed.areaSettled);
        return Queue.offer(feed.areaWake, undefined).pipe(Effect.asVoid);
      });

    /** Gives the page its own size back, and waits until it has it: a bot is to act there. */
    const ownSize = (feed: Feed) =>
      feed.lock
        .withPermits(1)(
          Effect.suspend(() => {
            feed.laidFor = null;
            return fitArea(feed, "now");
          }),
        )
        .pipe(
          Effect.andThen(Latch.await(feed.areaSettled)),
          Effect.timeoutOption(Duration.times(AREA_ASK_MS, 2)),
          Effect.asVoid,
        );

    /** Makes each latest ask of the page's size, one at a time, until the feed closes. */
    const askAreas = Effect.fn("BrowserViewers.askAreas")(function* (feed: Feed) {
      for (;;) {
        yield* Queue.take(feed.areaWake);
        for (let ask = feed.areaAsk; ask !== null; ask = feed.areaAsk) {
          feed.areaAsk = null;
          yield* ask;
          yield* feed.watched.shifted;
        }
        Latch.openUnsafe(feed.areaSettled);
        if (feed.closing) return;
      }
    });

    /** Who acts on the tab, and its dialog, for every socket as it changes. */
    const control = (feed: Feed) =>
      feed.watched.tab.pipe(
        Stream.runForEach((tab) =>
          feed.lock.withPermits(1)(
            Effect.gen(function* () {
              feed.tab = tab;
              feed.generation = (yield* feed.watched.control.state).epoch;
              if (feed.where === null || !sameWhere(feed.where, tab.where)) {
                feed.where = tab.where;
                yield* sendAll(feed, () => ({ type: "where", where: tab.where }));
              }
              yield* sendAll(feed, (viewer) => controlFrame(feed, viewer.deviceId));
              yield* fitArea(feed);
            }),
          ),
        ),
      );

    /** Lays the page out for the view of `device`, from now on. */
    const layFor = (feed: Feed, device: DeviceId) =>
      feed.lock.withPermits(1)(
        Effect.suspend(() => {
          feed.laidFor = device;
          return fitArea(feed);
        }),
      );

    /** Lays the page out for the device its person uses it from, as that changes. */
    const usedFrom = (feed: Feed) =>
      feed.watched.control.changes.pipe(
        Stream.map((state) => state.usedFrom),
        Stream.changes,
        Stream.runForEach((device) => (device === null ? Effect.void : layFor(feed, device))),
      );

    /** Where bots point on the tab as they act. */
    const cursors = (feed: Feed) =>
      browser.pointers.pipe(
        Stream.filter((pointer) => pointer.tab === feed.ref),
        Stream.runForEach((pointer) =>
          feed.lock.withPermits(1)(
            sendAll(feed, () => ({
              type: "cursor",
              action: pointer.action,
              x: pointer.x,
              y: pointer.y,
              ...(pointer.botId === null ? {} : { botId: pointer.botId }),
              ...(pointer.aim === undefined ? {} : { aim: pointer.aim }),
            })),
          ),
        ),
      );

    /** The feed of `ref`, opened for its first socket; none once the tab is gone. Under `feedLock`. */
    const feedOf = Effect.fnUntraced(function* (ref: BrowserTabRef, asked: Asked) {
      const existing = feeds.get(ref);
      if (existing !== undefined) return Option.some(existing);
      const scope = yield* Scope.make();
      const watched = yield* browser.watch(ref).pipe(Scope.provide(scope));
      if (Option.isNone(watched)) {
        yield* Scope.close(scope, Exit.void);
        return Option.none<Feed>();
      }
      const feed: Feed = {
        ref,
        watched: watched.value,
        scope,
        lock: yield* Semaphore.make(1),
        viewers: new Set(),
        asked: yield* SubscriptionRef.make(asked),
        pictureless: false,
        // Known before its first socket joins, which may send what the person typed at once.
        host: Option.flatten(yield* Stream.runHead(watched.value.host)),
        latest: null,
        owed: null,
        viewport: null,
        tab: null,
        where: null,
        generation: 0,
        nextSeq: 0,
        emulated: null,
        areaAsk: null,
        areaWake: yield* Queue.sliding<void>(1),
        areaSettled: yield* Latch.make(true),
        laidFor: null,
        closing: false,
      };
      feeds.set(ref, feed);
      const background = <A, E>(effect: Effect.Effect<A, E>) =>
        Effect.forkIn(Effect.ignore(effect), scope);
      yield* background(screencast(feed));
      yield* background(control(feed));
      yield* background(usedFrom(feed));
      yield* background(cursors(feed));
      const asker = yield* Effect.forkIn(askAreas(feed), scope);
      yield* feed.watched.beforeActs(ownSize(feed));
      // A page laid out for a viewer has its own size again as the feed closes, its last socket
      // gone: the asker finishes the ask it is making and makes the one left, uncut, then ends.
      yield* Scope.addFinalizer(
        scope,
        Effect.suspend(() => {
          feed.closing = true;
          return Queue.offer(feed.areaWake, undefined);
        }).pipe(
          Effect.andThen(Fiber.await(asker)),
          Effect.timeoutOption(Duration.times(AREA_ASK_MS, 2)),
          Effect.ignore,
        ),
      );
      yield* background(
        feed.watched.closed.pipe(
          Effect.andThen(
            // The sockets on the tab when it closes, not when the feed opened.
            feed.lock.withPermits(1)(
              Effect.suspend(() =>
                Effect.forEach(
                  [...feed.viewers],
                  (viewer) => Deferred.succeed(viewer.ended, GONE),
                  { discard: true },
                ),
              ),
            ),
          ),
        ),
      );
      return Option.some(feed);
    });

    /**
     * The socket left: the feed closes with its last socket. It leaves under
     * the feed's own lock, so the host's acknowledgement waits on no other
     * tab's feed; a socket that joins before the feed closes keeps it open.
     * A keyboard it left up on the page types nothing more there.
     */
    const leave = Effect.fnUntraced(function* (feed: Feed, viewer: Viewer) {
      yield* feed.lock.withPermits(1)(
        Effect.gen(function* () {
          feed.viewers.delete(viewer);
          if (viewer.area !== null) yield* feed.watched.looked(false);
          // Unless the device's next socket, which took its place, said that it is up still.
          const stillUp = [...feed.viewers].some(
            (other) => other.deviceId === viewer.deviceId && other.typing,
          );
          if (viewer.typing && !stillUp) yield* feed.watched.control.typing(viewer.deviceId, false);
          yield* fitArea(feed);
          // With no socket left to draw it, the host's newest picture is not waited on,
          // whichever picture the last socket was drawing.
          if (feed.viewers.size === 0) yield* payOwed(feed);
        }),
      );
      yield* feedLock.withPermits(1)(
        Effect.gen(function* () {
          // Sockets join under `feedLock` too, so none joins between this look and the close.
          if (feed.viewers.size > 0 || feeds.get(feed.ref) !== feed) return;
          feeds.delete(feed.ref);
          yield* Scope.close(feed.scope, Exit.void);
        }),
      );
    });

    /**
     * Joins the feed, in place of the device's socket before it on the tab. The first that looks
     * at a tab until then asked for a still has its host asked anew, which wakes one that sleeps.
     */
    const join = (feed: Feed, viewer: Viewer, size: ViewSize) =>
      feed.lock.withPermits(1)(
        Effect.gen(function* () {
          for (const other of feed.viewers) {
            if (other.deviceId === viewer.deviceId) yield* Deferred.succeed(other.ended, REPLACED);
          }
          feed.viewers.add(viewer);
          if (viewer.still) {
            if (feed.pictureless) yield* Deferred.succeed(viewer.ended, NO_PICTURE);
          } else if ((yield* SubscriptionRef.get(feed.asked)).still) {
            yield* SubscriptionRef.set(feed.asked, { size, still: false });
          }
          if (feed.viewport !== null) {
            yield* sendTo(viewer, { type: "viewport", ...feed.viewport });
          }
          if (feed.where !== null) yield* sendTo(viewer, { type: "where", where: feed.where });
          const frame = controlFrame(feed, viewer.deviceId);
          if (frame !== null) yield* sendTo(viewer, frame);
          if (feed.latest !== null) yield* sendPicture(viewer, feed.latest);
        }),
      );

    /** Tells a socket its input was not applied: the tab has no host. */
    const refuse = (feed: Feed, viewer: Viewer) =>
      // A desktop's tab with no host waits for its app; any other runs nowhere.
      sendTo(viewer, {
        type: "refused",
        reason: feed.tab?.where.kind === "desktop" ? "away" : "parked",
      });

    /**
     * A person's input to the page: applied only once it holds the tab for
     * them. With no host to take it, refused, saying why, and holding nothing.
     */
    const used = Effect.fnUntraced(function* (
      feed: Feed,
      viewer: Viewer,
      apply: (host: PageHost) => Effect.Effect<unknown>,
    ) {
      if (Option.isNone(feed.host)) return yield* refuse(feed, viewer);
      if (!(yield* browser.personUsed(feed.ref, viewer.deviceId))) return;
      if (feed.laidFor !== viewer.deviceId) yield* layFor(feed, viewer.deviceId);
      // Their input takes the tab at once, and reaches the page once a fill's typing ended.
      yield* feed.watched.control.afterFill;
      // Read again: the host may have gone while the input waited.
      const host = feed.host;
      if (Option.isNone(host)) return yield* refuse(feed, viewer);
      yield* apply(host.value);
    });

    /** Whether a person uses the tab from another device now. Bots asked to wait do so for them all. */
    const usedElsewhere = (feed: Feed, viewer: Viewer) =>
      Effect.map(
        feed.watched.control.state,
        ({ holder }) =>
          holder?.kind === "person" &&
          holder.anywhere !== true &&
          holder.device !== viewer.deviceId,
      );

    /** The person let go of what they pressed, which reached the page: it is laid out for them now. */
    const letGo = (feed: Feed, viewer: Viewer) =>
      feed.lock.withPermits(1)(
        Effect.suspend(() => {
          viewer.pressing = false;
          return fitArea(feed);
        }),
      );

    /** One message from the client. */
    const receive = (feed: Feed, viewer: Viewer, frame: BrowserClientFrame) => {
      const tab = feed.ref;
      switch (frame.type) {
        case "pong":
          return Effect.void;
        case "view": {
          const { type: _view, ...area } = frame;
          return feed.lock.withPermits(1)(
            Effect.gen(function* () {
              // Only a live view says where it draws the page: a still never does.
              if (viewer.area === null) yield* feed.watched.looked(true);
              viewer.area = area;
              yield* fitArea(feed);
            }),
          );
        }
        case "ack":
          return feed.lock.withPermits(1)(
            Effect.gen(function* () {
              const drawn = viewer.inFlight;
              if (drawn === null) return;
              viewer.inFlight = null;
              yield* settle(feed, drawn);
              const next = viewer.pending;
              viewer.pending = null;
              if (next !== null) yield* sendPicture(viewer, next);
            }),
          );
        case "take":
          if (frame.typing !== true) return feed.watched.control.waitForMe(viewer.deviceId);
          viewer.typing = true;
          return feed.watched.control.typing(viewer.deviceId, true);
        case "open":
          return feed.watched.open;
        case "release":
          viewer.typing = false;
          if (frame.typing === true) return feed.watched.control.typing(viewer.deviceId, false);
          return frame.continue === true
            ? feed.watched.control.goOn(viewer.deviceId)
            : feed.watched.control.release(viewer.deviceId, frame.idle === true);
        case "pointer":
          // Moving the pointer is no use of the page: it hovers for whoever
          // holds the tab, unless that is a person on another device.
          if (frame.action === "move") {
            return Effect.gen(function* () {
              // Its release was lost, as when the system cut the press short.
              if (viewer.pressing && frame.buttons === 0) yield* letGo(feed, viewer);
              if (yield* usedElsewhere(feed, viewer)) return;
              const host = feed.host;
              if (Option.isNone(host)) return;
              yield* host.value.input({ tab, input: frame }).pipe(Effect.ignore);
            });
          }
          if (frame.action === "down") viewer.pressing = true;
          return used(feed, viewer, (host) =>
            host.input({ tab, input: frame }).pipe(Effect.ignore),
          ).pipe(Effect.ensuring(frame.action === "up" ? letGo(feed, viewer) : Effect.void));
        // Scrolling is reading: it takes the tab from nobody, and stays out of what a person on
        // another device does there.
        case "wheel":
          return Effect.gen(function* () {
            if (Option.isNone(feed.host)) return yield* refuse(feed, viewer);
            if (yield* usedElsewhere(feed, viewer)) return;
            yield* feed.watched.control.afterFill;
            const host = feed.host;
            if (Option.isNone(host)) return yield* refuse(feed, viewer);
            // Someone reads the page here, and no bot works on it: it fits their view.
            if (feed.tab?.onIt.length === 0 && feed.laidFor !== viewer.deviceId)
              yield* layFor(feed, viewer.deviceId);
            yield* host.value.input({ tab, input: frame }).pipe(Effect.ignore);
            yield* feed.watched.shifted;
          });
        case "key":
        case "text":
          return used(feed, viewer, (host) =>
            Effect.andThen(
              // A key that types carries its text: Tab or an arrow leaves nothing on the page, and
              // Enter most often sends what is there.
              frame.text === undefined || frame.text === "\r" ? Effect.void : browser.typedIn(tab),
              host.input({ tab, input: frame }).pipe(Effect.ignore),
            ),
          );
        case "navigate":
        case "back":
        case "forward":
        case "reload": {
          const to =
            frame.type === "navigate"
              ? { kind: "url" as const, url: frame.url }
              : { kind: frame.type };
          // In the background: the socket keeps taking input while the page loads.
          return used(feed, viewer, (host) =>
            Effect.forkIn(host.navigate({ tab, to }).pipe(Effect.ignore), feed.scope),
          );
        }
        case "dialog":
          return used(feed, viewer, (host) =>
            host
              .dialog({
                tab,
                accept: frame.accept,
                ...(frame.promptText === undefined ? {} : { promptText: frame.promptText }),
              })
              .pipe(Effect.ignore),
          );
        case "probe":
          return Option.match(feed.host, {
            onNone: () => Effect.void,
            onSome: (host) =>
              host.probe({ tab, x: frame.x, y: frame.y }).pipe(
                Effect.flatMap(({ editable }) =>
                  sendTo(viewer, { type: "probe", x: frame.x, y: frame.y, editable }),
                ),
                Effect.ignore,
              ),
          });
      }
    };

    /** Serves one socket on its feed until it closes, goes silent, or is ended. */
    const serve = Effect.fnUntraced(function* (feed: Feed, viewer: Viewer) {
      const link = viewer.link;
      let heardAt = yield* Clock.currentTimeMillis;
      const listen = link.incoming.pipe(
        Stream.runForEach((frame) =>
          Clock.currentTimeMillis.pipe(
            Effect.tap((now) =>
              Effect.sync(() => {
                heardAt = now;
              }),
            ),
            Effect.andThen(receive(feed, viewer, frame)),
          ),
        ),
        Effect.as(null),
      );
      const keepAlive = Effect.gen(function* () {
        while (true) {
          yield* Effect.sleep(PING_EVERY);
          const now = yield* Clock.currentTimeMillis;
          if (now - heardAt >= Duration.toMillis(SILENT_LIMIT)) return null;
          yield* link.send({ type: "ping" }).pipe(Effect.ignore);
        }
      });
      const revoked = auth.revoked(viewer.deviceId).pipe(Effect.as(REVOKED));
      // The socket's request ends with the socket: it may be interrupted
      // here, and the feed must still learn the socket left.
      const closing = yield* Effect.raceAll([
        listen,
        keepAlive,
        revoked,
        Deferred.await(viewer.ended),
      ]);
      if (closing !== null) yield* closeAs(link, closing);
    });

    const connect = Effect.fn("BrowserViewers.connect")(function* (input: {
      readonly deviceId: DeviceId;
      readonly ref: BrowserTabRef;
      readonly size: ViewSize;
      readonly still: boolean;
      readonly link: ClientLink;
    }) {
      const viewer: Viewer = {
        deviceId: input.deviceId,
        still: input.still,
        link: input.link,
        ended: yield* Deferred.make<Closing | null>(),
        inFlight: null,
        pending: null,
        area: null,
        typing: false,
        pressing: false,
      };
      // Found or opened, and joined, in one step: the last socket's leave
      // cannot close the feed between the two.
      const entered = feedLock.withPermits(1)(
        Effect.gen(function* () {
          const feed = yield* feedOf(input.ref, { size: input.size, still: input.still });
          if (Option.isSome(feed)) yield* join(feed.value, viewer, input.size);
          return feed;
        }),
      );
      yield* Effect.acquireUseRelease(
        entered,
        (feed) => (Option.isNone(feed) ? closeAs(input.link, GONE) : serve(feed.value, viewer)),
        (feed) => (Option.isNone(feed) ? Effect.void : leave(feed.value, viewer)),
      );
    });

    return BrowserViewers.of({ connect });
  }),
);
