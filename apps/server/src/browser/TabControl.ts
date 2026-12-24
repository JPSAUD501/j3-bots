// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  BROWSER_PERSON_HOLD_MS,
  type BrowserTabHolder,
  type DeviceId,
} from "@j3-bots/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

// Who acts on one tab now (decision 0110). Reading never takes the tab. An
// action takes the tab's lease: the bot keeps it for a short while after the
// action, so its click, type and Enter are not interleaved with another
// bot's, and others' actions wait in a FIFO queue for a while, then fail. A
// person's input to the page takes the tab at once and holds it until a while
// after their last input: a bot's action waits for that end, and then does not
// run, as it was meant for the page before the person used it. While the
// keyboard of their phone is up on the page, their use of it has no end. When
// they asked the bots to wait for them, actions fail at once, until they give
// it back, and they may use the page from any of their devices. The
// server's fill of a saved login is a holder too, after a person and before
// bots. Each change of hands moves the tab's `epoch`.

/** What `Effect.uninterruptibleMask` gives: makes an effect interruptible again. */
type Restore = <X, Y, Z>(effect: Effect.Effect<X, Y, Z>) => Effect.Effect<X, Y, Z>;

/** How long a bot keeps a tab's lease after its action ends. */
export const BOT_LEASE = Duration.seconds(5);
/** How long a bot's action waits for the tab, another bot's or a person's, before it fails. */
export const QUEUE_WAIT = Duration.seconds(20);
/** How long the person holds a tab after their last input to its page. */
export const PERSON_HOLD = Duration.millis(BROWSER_PERSON_HOLD_MS);

/** Who acts on a tab, and the bot whose action runs there now. */
interface ControlState {
  readonly holder: BrowserTabHolder | null;
  readonly acting: BotId | null;
  /** Grows with each change of hands. */
  readonly epoch: number;
  /** The device a person who holds the tab used its page from last, or asked the bots to wait from. */
  readonly usedFrom: DeviceId | null;
}

/**
 * Why a bot's action did not run: a person still used the tab once the
 * action had waited as long as it could (`person`), used it while the action waited and has
 * stopped (`stopped`), or asked the bots to wait for them (`waiting`); another
 * bot held it for as long as the action could wait (`bot`, which names it);
 * the bot may no longer browse (`withdrawn`); or the tab closed.
 */
export class ActRefused extends Schema.TaggedError<ActRefused>()("ActRefused", {
  reason: Schema.Literals(["person", "stopped", "waiting", "bot", "withdrawn", "closed"]),
  botId: Schema.optionalKey(BotId),
}) {}

/** The server's fill could not hold the tab: a person holds it, or it closed. */
class FillRefused extends Schema.TaggedError<FillRefused>()("FillRefused", {
  reason: Schema.Literals(["person", "closed"]),
}) {}

/** One tab's control. Every method is safe to call from any fiber. */
export interface TabControl {
  /** Who acts now, with any hold that has lapsed taken off. */
  readonly state: Effect.Effect<ControlState>;
  /** `state`, now and after every change, a hold lapsing included. */
  readonly changes: Stream.Stream<ControlState>;
  /**
   * Runs `run` as `botId`'s action once the tab's lease is the bot's. Fails
   * with `ActRefused`, without running it, once a person who used the tab
   * while it waited stops (`stopped`), at once when they asked the bots to
   * wait, or when another holder kept the tab for all of `QUEUE_WAIT`: a
   * person's hold is then waited out, unless they use the page once more. A
   * person who takes the tab while it runs lets the running step finish.
   */
  readonly act: <A, E, R>(
    botId: BotId,
    run: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | ActRefused, R>;
  /**
   * Runs `run`, a reading of the page between two of `botId`'s actions. Like
   * any reading it takes nothing and waits for nobody, but a lease the bot
   * holds as it begins lasts through it, and `BOT_LEASE` from its end.
   */
  readonly readBetween: <A, E, R>(
    botId: BotId,
    run: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  /**
   * The person used the page from `device`: they hold it until
   * `PERSON_HOLD` from now, or keep the hold with no end they have, one they
   * asked for from another device included. False, changing nothing, while
   * they use the tab from another device: their input is then not applied.
   */
  readonly personInput: (device: DeviceId) => Effect.Effect<boolean>;
  /**
   * The keyboard of `device` rose on a field of the page (`up`), which is a
   * use of it that lasts until the keyboard goes down: `PERSON_HOLD` from
   * then. Neither changes a "Wait for me". False as `personInput` says.
   */
  readonly typing: (device: DeviceId, up: boolean) => Effect.Effect<boolean>;
  /**
   * "Wait for me": the person on `device` holds the tab until they give it
   * back. Queued actions fail. One asked for before stands as it is. False,
   * changing nothing, while they use the tab from another device.
   */
  readonly waitForMe: (device: DeviceId) => Effect.Effect<boolean>;
  /**
   * The person on `device` gives the tab back: at once, or, with `idle`,
   * `PERSON_HOLD` from now. Nothing when another holds it.
   */
  readonly release: (device: DeviceId, idle: boolean) => Effect.Effect<void>;
  /**
   * The person on `device` says the bots may go on: `release`, now, and it
   * ends an open hold asked from another of their devices too, which may be
   * off, or far away. A device's use of the page is not ended from another.
   */
  readonly goOn: (device: DeviceId) => Effect.Effect<void>;
  /**
   * Runs `run` while the server holds the tab to type a saved login. It
   * waits for a bot's running action to finish, and goes before queued
   * ones. `stillHeld` fails once a person took the tab meanwhile.
   */
  /**
   * Returns once no fill's work runs on the tab. What a person does reaches
   * the page only after it: their input takes the tab at once, but the host
   * is not typing a login while their click moves the focus.
   */
  readonly afterFill: Effect.Effect<void>;
  readonly fill: <A, E, R>(
    run: (stillHeld: Effect.Effect<void, FillRefused>) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | FillRefused, R>;
  /**
   * `botId` may browse no more: its lease ends and its queued actions fail
   * as `withdrawn`. A running action finishes its step.
   */
  readonly withdraw: (botId: BotId) => Effect.Effect<void>;
  /** The tab closed: every queued action fails as `closed`, and none runs again. */
  readonly close: Effect.Effect<void>;
}

type Holder =
  | {
      readonly kind: "person";
      readonly device: DeviceId;
      readonly usedFrom: DeviceId;
      /** When it ends, or what keeps it with no end: their keyboard, or their "Wait for me". */
      readonly until: number | "typing" | "asked";
    }
  | { readonly kind: "bot"; readonly botId: BotId; readonly until: number }
  | { readonly kind: "fill" };

interface Waiter {
  readonly kind: "bot" | "fill";
  readonly botId: BotId | null;
  /** A person used the tab while it waited: it does not run, whatever comes. */
  metPerson: boolean;
  /**
   * The end of the hold a person had as its time ran out: it waits that long
   * more, as they may have stopped already, but no longer once they go on.
   */
  lastHold: number | null;
  /** Completed at every change, or failed when the waiter is refused. */
  wake: Deferred.Deferred<void, ActRefused>;
  /**
   * Its refusal, kept apart from `wake`: a wake already completed by a
   * change cannot fail, and the waiter must still not be granted.
   */
  refused: ActRefused | null;
}

/** A fill's refusal for the refusal its waiter was given. */
const fillRefusalOf = (refused: ActRefused): FillRefused =>
  new FillRefused({ reason: refused.reason === "closed" ? "closed" : "person" });

const toHolder = (holder: Holder): BrowserTabHolder => {
  switch (holder.kind) {
    case "person":
      return {
        kind: "person",
        device: holder.device,
        until: typeof holder.until === "number" ? DateTime.makeUnsafe(holder.until) : null,
        ...(holder.until === "asked" ? { anywhere: true as const } : {}),
      };
    case "bot":
      return {
        kind: "bot",
        botId: holder.botId,
        until: DateTime.makeUnsafe(holder.until),
      };
    case "fill":
      return { kind: "fill" };
  }
};

const sameHands = (left: Holder | null, right: Holder | null): boolean => {
  if (left === null || right === null) return left === right;
  if (left.kind === "person" && right.kind === "person") return left.device === right.device;
  if (left.kind === "bot" && right.kind === "bot") return left.botId === right.botId;
  return left.kind === right.kind;
};

/** One tab's control, for as long as the scope lives. */
export const makeTabControl: Effect.Effect<TabControl, never, Scope.Scope> = Effect.gen(
  function* () {
    let holder: Holder | null = null;
    /** The fill whose work runs now, done once it ends. */
    let filling: Deferred.Deferred<void> | null = null;
    let acting: BotId | null = null;
    /** Whether the acting bot was withdrawn while its action ran: it keeps no lease after it. */
    let actingWithdrawn = false;
    let epoch = 0;
    let closed = false;
    const queue: Array<Waiter> = [];
    /** The readings that keep the lease of their bot, which held it as they began. */
    const readings = new Set<{ readonly botId: BotId }>();
    /** Woken at every change: the fiber that publishes a hold's end. */
    let watcher = Deferred.makeUnsafe<void, ActRefused>();
    const published = yield* SubscriptionRef.make<ControlState>({
      holder: null,
      acting: null,
      epoch: 0,
      usedFrom: null,
    });

    const snapshot = (): ControlState => ({
      holder: holder === null ? null : toHolder(holder),
      acting,
      epoch,
      usedFrom: holder?.kind === "person" ? holder.usedFrom : null,
    });

    const setHolder = (next: Holder | null) => {
      if (!sameHands(holder, next)) epoch++;
      holder = next;
    };

    /** Whether the lease of `botId` lasts for now, whatever its time: its action runs, or a reading. */
    const lasts = (botId: BotId) =>
      botId === acting || [...readings].some((reading) => reading.botId === botId);

    /** A hold whose time passed is no hold. */
    const lapse = (now: number) => {
      if (holder === null || holder.kind === "fill" || typeof holder.until !== "number") return;
      if (holder.kind === "bot" && lasts(holder.botId)) return;
      if (holder.until <= now) setHolder(null);
    };

    /** Publishes the state, and wakes every waiter to look again. */
    const changed = Effect.suspend(() => {
      for (const waiter of queue) Deferred.doneUnsafe(waiter.wake, Effect.void);
      Deferred.doneUnsafe(watcher, Effect.void);
      return SubscriptionRef.set(published, snapshot());
    });

    /** Fails and dequeues each waiter `refuse` names a refusal for. */
    const refuseWaiting = (refuse: (waiter: Waiter) => ActRefused | null) => {
      for (let index = queue.length - 1; index >= 0; index--) {
        const waiter = queue[index];
        if (waiter === undefined) continue;
        const refusal = refuse(waiter);
        if (refusal === null) continue;
        queue.splice(index, 1);
        waiter.refused = refusal;
        Deferred.doneUnsafe(waiter.wake, Effect.fail(refusal));
      }
    };

    const dequeue = (waiter: Waiter | null) => {
      if (waiter === null) return;
      const index = queue.indexOf(waiter);
      if (index >= 0) queue.splice(index, 1);
    };

    const now = Clock.currentTimeMillis;

    /**
     * Waits for the next change, or until `at + millis`. A refusal of the
     * waiter while it waits fails this.
     */
    const awaitChange = (waiter: Waiter, millis: number) =>
      Deferred.await(waiter.wake).pipe(
        Effect.timeoutOption(Duration.millis(Math.max(0, millis))),
        Effect.asVoid,
      );

    const act = Effect.fn("TabControl.act")(function* <A, E, R>(
      botId: BotId,
      run: Effect.Effect<A, E, R>,
    ) {
      const deadline = (yield* now) + Duration.toMillis(QUEUE_WAIT);
      let waiter: Waiter | null = null;
      // The lease is granted and its release installed in one step that
      // cannot be interrupted, so no interruption leaves the tab held. Only
      // the waits and the action itself can be.
      const entered = Effect.fnUntraced(
        function* (restore: Restore) {
          for (;;) {
            const at = yield* now;
            lapse(at);
            // The decision and the queueing happen in one step, so no change
            // can slip between them unseen.
            const decision = ((): ActRefused | "go" | number => {
              if (waiter?.refused) return waiter.refused;
              if (closed) return new ActRefused({ reason: "closed" });
              const hold = holder?.kind === "person" ? holder.until : undefined;
              if (hold === "asked") return new ActRefused({ reason: "waiting" });
              const heldUntil = hold === "typing" ? Number.POSITIVE_INFINITY : hold;
              if (heldUntil === undefined && waiter?.metPerson === true)
                return new ActRefused({ reason: "stopped" });
              const fillAhead = queue.some((queued) => queued.kind === "fill");
              const firstBot = queue.find((queued) => queued.kind === "bot");
              // The lease's bot goes on during it; the next turn is the queue's first.
              const leased = holder?.kind === "bot" && holder.botId === botId;
              const ownTurn = leased || firstBot === undefined || firstBot === waiter;
              const free = acting === null && !fillAhead && ownTurn && (holder === null || leased);
              if (free) return "go";
              if (heldUntil !== undefined && waiter !== null && at >= deadline) {
                waiter.lastHold ??= heldUntil;
                if (hold === "typing" || heldUntil > waiter.lastHold)
                  return new ActRefused({ reason: "person" });
                waiter.wake = Deferred.makeUnsafe();
                return heldUntil - at;
              }
              const blocker =
                acting ?? (holder?.kind === "bot" ? holder.botId : null) ?? firstBot?.botId ?? null;
              if (at >= deadline)
                return new ActRefused(
                  blocker === null ? { reason: "bot" } : { reason: "bot", botId: blocker },
                );
              if (waiter === null) {
                waiter = {
                  kind: "bot",
                  botId,
                  metPerson: heldUntil !== undefined,
                  lastHold: null,
                  wake: Deferred.makeUnsafe(),
                  refused: null,
                };
                queue.push(waiter);
              } else {
                waiter.wake = Deferred.makeUnsafe();
              }
              const lapsesAt =
                heldUntil ??
                (holder?.kind === "bot" && !lasts(holder.botId) ? holder.until : deadline);
              return Math.min(deadline, lapsesAt) - at;
            })();
            if (decision === "go") {
              dequeue(waiter);
              setHolder({ kind: "bot", botId, until: at + Duration.toMillis(BOT_LEASE) });
              acting = botId;
              actingWithdrawn = false;
              yield* changed;
              return;
            }
            if (typeof decision !== "number") {
              dequeue(waiter);
              yield* changed;
              return yield* decision;
            }
            if (waiter !== null) yield* restore(awaitChange(waiter, decision));
          }
        },
        // The queue changed: the next waiter looks again.
        Effect.onInterrupt(() =>
          Effect.suspend(() => {
            dequeue(waiter);
            return changed;
          }),
        ),
      );
      const ended = Effect.gen(function* () {
        acting = null;
        if (holder?.kind === "bot" && holder.botId === botId) {
          // A bot withdrawn while it acted keeps no lease after.
          setHolder(
            actingWithdrawn
              ? null
              : { kind: "bot", botId, until: (yield* now) + Duration.toMillis(BOT_LEASE) },
          );
        }
        actingWithdrawn = false;
        yield* changed;
      });
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.andThen(entered(restore), restore(run).pipe(Effect.ensuring(ended))),
      );
    });

    const readBetween = <A, E, R>(botId: BotId, run: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.map(now, (at) => {
          lapse(at);
          const reading = { botId };
          if (holder?.kind === "bot" && holder.botId === botId) readings.add(reading);
          return reading;
        }),
        () => run,
        Effect.fnUntraced(function* (reading) {
          const at = yield* now;
          // Someone may have taken the tab meanwhile, as the person does with any input.
          if (!readings.delete(reading) || holder?.kind !== "bot" || holder.botId !== botId) return;
          setHolder({ kind: "bot", botId, until: at + Duration.toMillis(BOT_LEASE) });
          yield* changed;
        }),
      );

    /** Whether a person uses the tab from a device other than `device` now. */
    const usedElsewhere = (device: DeviceId) =>
      holder?.kind === "person" && holder.until !== "asked" && holder.device !== device;

    /** The person uses the page from `device`, and holds it as they do, or for longer if they did. */
    const uses = Effect.fnUntraced(function* (device: DeviceId, keyboard: boolean) {
      const at = yield* now;
      lapse(at);
      if (usedElsewhere(device)) return false;
      const open = holder?.kind === "person" && typeof holder.until !== "number" ? holder : null;
      setHolder(
        open?.until === "asked"
          ? { ...open, usedFrom: device }
          : {
              kind: "person",
              device,
              usedFrom: device,
              until: keyboard || open !== null ? "typing" : at + Duration.toMillis(PERSON_HOLD),
            },
      );
      // A bot's action waits for them to stop; the server's fill does not.
      for (const waiter of queue) waiter.metPerson = true;
      refuseWaiting((waiter) =>
        waiter.kind === "fill" ? new ActRefused({ reason: "person" }) : null,
      );
      yield* changed;
      return true;
    });
    const personInput = (device: DeviceId) => uses(device, false);

    const typing = Effect.fn("TabControl.typing")(function* (device: DeviceId, up: boolean) {
      if (up) return yield* uses(device, true);
      const at = yield* now;
      lapse(at);
      if (usedElsewhere(device)) return false;
      if (holder?.kind !== "person" || holder.until !== "typing") return true;
      setHolder({ ...holder, until: at + Duration.toMillis(PERSON_HOLD) });
      yield* changed;
      return true;
    });

    const waitForMe = Effect.fn("TabControl.waitForMe")(function* (device: DeviceId) {
      lapse(yield* now);
      if (usedElsewhere(device)) return false;
      if (holder?.kind === "person" && holder.until === "asked") return true;
      setHolder({ kind: "person", device, usedFrom: device, until: "asked" });
      refuseWaiting(() => new ActRefused({ reason: "waiting" }));
      yield* changed;
      return true;
    });

    const release = Effect.fn("TabControl.release")(function* (device: DeviceId, idle: boolean) {
      const at = yield* now;
      lapse(at);
      if (holder?.kind !== "person" || holder.device !== device) return yield* changed;
      setHolder(idle ? { ...holder, until: at + Duration.toMillis(PERSON_HOLD) } : null);
      yield* changed;
    });

    const goOn = (device: DeviceId) =>
      Effect.suspend(() => {
        if (holder?.kind !== "person" || holder.until !== "asked") return release(device, false);
        setHolder(null);
        return changed;
      });

    const fill = Effect.fn("TabControl.fill")(function* <A, E, R>(
      run: (stillHeld: Effect.Effect<void, FillRefused>) => Effect.Effect<A, E, R>,
    ) {
      let waiter: Waiter | null = null;
      // Granted, and its release installed, in one step, as a bot's lease is.
      const entered = Effect.fnUntraced(
        function* (restore: Restore) {
          for (;;) {
            lapse(yield* now);
            const decision = ((): FillRefused | "go" | "wait" => {
              if (waiter?.refused) return fillRefusalOf(waiter.refused);
              if (closed) return new FillRefused({ reason: "closed" });
              if (holder?.kind === "person") return new FillRefused({ reason: "person" });
              if (acting === null && holder?.kind !== "fill") return "go";
              if (waiter === null) {
                waiter = {
                  kind: "fill",
                  botId: null,
                  metPerson: false,
                  lastHold: null,
                  wake: Deferred.makeUnsafe(),
                  refused: null,
                };
                queue.unshift(waiter);
              } else {
                waiter.wake = Deferred.makeUnsafe();
              }
              return "wait";
            })();
            if (decision === "go") {
              dequeue(waiter);
              setHolder({ kind: "fill" });
              yield* changed;
              return;
            }
            if (decision !== "wait") {
              dequeue(waiter);
              yield* changed;
              return yield* decision;
            }
            if (waiter !== null)
              yield* restore(Deferred.await(waiter.wake)).pipe(
                Effect.catchTag("ActRefused", (refused) => Effect.fail(fillRefusalOf(refused))),
              );
          }
        },
        // The queue changed: the next waiter looks again.
        Effect.onInterrupt(() =>
          Effect.suspend(() => {
            dequeue(waiter);
            return changed;
          }),
        ),
      );
      const stillHeld = Effect.suspend(() =>
        holder?.kind === "fill"
          ? Effect.void
          : Effect.fail(new FillRefused({ reason: closed ? "closed" : "person" })),
      );
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          yield* entered(restore);
          const done = Deferred.makeUnsafe<void>();
          filling = done;
          return yield* restore(run(stillHeld)).pipe(
            Effect.ensuring(
              Effect.suspend(() => {
                if (filling === done) filling = null;
                Deferred.doneUnsafe(done, Exit.void);
                if (holder?.kind === "fill") setHolder(null);
                return changed;
              }),
            ),
          );
        }),
      );
    });

    const withdraw = (botId: BotId) =>
      Effect.suspend(() => {
        if (holder?.kind === "bot" && holder.botId === botId && acting !== botId) setHolder(null);
        if (acting === botId) actingWithdrawn = true;
        refuseWaiting((waiter) =>
          waiter.botId === botId ? new ActRefused({ reason: "withdrawn" }) : null,
        );
        return changed;
      });

    const close = Effect.suspend(() => {
      closed = true;
      refuseWaiting(() => new ActRefused({ reason: "closed" }));
      return changed;
    });

    // Publishes a hold's end when its time passes, so the tab list and the
    // viewers show it without anyone asking.
    yield* Effect.gen(function* () {
      for (;;) {
        const at = yield* now;
        const before = epoch;
        lapse(at);
        if (epoch !== before) yield* changed;
        watcher = Deferred.makeUnsafe<void, ActRefused>();
        const until =
          holder === null ||
          holder.kind === "fill" ||
          typeof holder.until !== "number" ||
          (holder.kind === "bot" && lasts(holder.botId))
            ? null
            : holder.until;
        const woken = Deferred.await(watcher).pipe(Effect.ignore);
        yield* until === null
          ? woken
          : woken.pipe(Effect.timeoutOption(Duration.millis(Math.max(0, until - at))));
      }
    }).pipe(Effect.forkScoped);

    return {
      state: Effect.map(now, (at) => {
        lapse(at);
        return snapshot();
      }),
      changes: SubscriptionRef.changes(published),
      act,
      readBetween,
      personInput,
      typing,
      waitForMe,
      release,
      goOn,
      afterFill: Effect.suspend(() => (filling === null ? Effect.void : Deferred.await(filling))),
      fill,
      withdraw,
      close,
    } satisfies TabControl;
  },
);
