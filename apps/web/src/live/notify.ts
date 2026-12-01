// SPDX-License-Identifier: AGPL-3.0-or-later
import { type OpenedNotification, targetKey } from "@j3-bots/client-runtime/presentation";
import {
  AppTarget,
  DeviceId,
  type EntryId,
  type EntryOrder,
  type NotificationKind,
  type RosterItem,
} from "@j3-bots/contracts";
import type { NotificationActed, NotificationActions } from "@j3-bots/desktop-bridge";
import type { NotificationText } from "@j3-bots/i18n";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { NOTIFICATION_READ_ACTION } from "../../pwa/notificationClick";
import type { Desktop } from "./desktop";
import { clicked } from "./notificationAnswers";
import { iconUrl } from "./notificationIcon";

interface ShownNotification extends NotificationText, OpenedNotification {
  /** The entry it is about. */
  readonly entryId: EntryId;
  /**
   * What kind of entry it is about. A bot's messages show as one notification
   * per conversation or room, the newest in place of the older; every other
   * kind shows one per entry.
   */
  readonly kind: NotificationKind;
  /** The still avatar of the bot that wrote as a PNG, or `null` for the app's icon (`notificationIcon`). */
  readonly icon: Uint8Array | null;
  /**
   * What a message's notification offers beside a click, or `null` for a card
   * and for a message whose place the server did not say. The desktop app
   * shows them where the system's notifications take them; a browser shows
   * Mark as read where it shows actions, through the service worker.
   */
  readonly actions: NotificationActions | null;
}

/**
 * `showNotification`'s options with what TypeScript's DOM library leaves out:
 * `actions`, which a service worker's notification takes in Chromium, and
 * `renotify`, which alerts again when a notification replaces one of its tag.
 */
interface WorkerNotificationOptions extends NotificationOptions {
  readonly actions?: ReadonlyArray<{ readonly action: string; readonly title: string }>;
  readonly renotify?: boolean;
}

/**
 * The service worker that keeps the installed app, once it is active.
 * Development has none, and neither does a page outside a secure context.
 */
async function activeServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return registration?.active ? registration : null;
}

/**
 * Notifications this page showed itself, where there is no service worker,
 * by their tag. One that takes the place of another of its tag fires no
 * `close` for the one before, so it takes its place here too.
 */
const shownByPage = new Map<
  string,
  {
    readonly notification: Notification;
    readonly pairing: DeviceId;
    readonly target: string;
  }
>();

const decodeReceived = Schema.decodeUnknownOption(
  Schema.Struct({ target: AppTarget, pairing: DeviceId }),
);

/** A notification the browser shows: what it carries, and how it leaves the screen. */
type Shown = Pick<Notification, "data" | "close">;

/** Whether `notification` was received under `pairing`, as its data says. */
const receivedUnder = (notification: Shown, pairing: DeviceId) => {
  const from = decodeReceived(notification.data);
  return Option.isSome(from) && from.value.pairing === pairing;
};

/**
 * Closes those of `notifications` received under `pairing`, and only those:
 * one another pairing received, or that names none, stays.
 */
export function closeReceivedUnder(notifications: Iterable<Shown>, pairing: DeviceId): void {
  for (const notification of notifications) {
    if (receivedUnder(notification, pairing)) notification.close();
  }
}

/**
 * Closes those of `notifications` received under a pairing other than
 * `pairing`: `pairing`'s, and one that names none, stay.
 */
export function closeReceivedOutside(notifications: Iterable<Shown>, pairing: DeviceId): void {
  for (const notification of notifications) {
    const from = decodeReceived(notification.data);
    if (Option.isSome(from) && from.value.pairing !== pairing) notification.close();
  }
}

/** Closes those of `notifications` about `target`, and only those. */
export function closeAbout(notifications: Iterable<Shown>, target: AppTarget): void {
  const key = targetKey(target);
  for (const notification of notifications) {
    const about = decodeReceived(notification.data);
    if (Option.isSome(about) && targetKey(about.value.target) === key) notification.close();
  }
}

/**
 * The conversations and rooms read between `before` and `after`, two of the
 * roster's states: unread in the one, listed and read in the other. A read
 * mark that moves on any device clears `unread`, so this is when what the app
 * showed of one is taken back. A row that only appears, or was read already,
 * is none: a notification can arrive before the roster says its conversation
 * is unread, and stays.
 */
export function readSince(
  before: ReadonlyArray<RosterItem>,
  after: ReadonlyArray<RosterItem>,
): ReadonlyArray<AppTarget> {
  const keyOf = (row: RosterItem): AppTarget =>
    row._tag === "bot"
      ? { _tag: "conversation", botId: row.bot.id }
      : { _tag: "room", roomId: row.room.id };
  const unread = new Set(before.filter((row) => row.unread).map((row) => targetKey(keyOf(row))));
  return after
    .filter((row) => !row.unread && unread.has(targetKey(keyOf(row))))
    .map((row) => keyOf(row));
}

/**
 * Shows a notification. The desktop app (`app`) shows it with the system's
 * own notifications, and hands a click, a reply or Mark as read back to this
 * window. Elsewhere it goes through the service worker where there is one,
 * since some browsers (Android's) show none otherwise, and from the page where
 * there is not. A click focuses a window of the app and hands it the click:
 * the service worker's window through its message, this one directly.
 *
 * `currentPairing` is the pairing the page follows now. Showing takes a while,
 * and a pairing that ends meanwhile closes what it received before this one
 * shows, so the pairing is checked again before showing and once shown. The
 * desktop app takes requests in the order they are sent, so one sent before
 * the pairing ended is closed by the request that closes that pairing's.
 */
export async function showNotification(
  shown: ShownNotification,
  currentPairing: () => DeviceId | null,
  app: Desktop | null,
): Promise<void> {
  const ended = () => currentPairing() !== shown.pairing;
  if (app !== null) {
    if (ended()) return;
    app.notify({
      entryId: shown.entryId,
      title: shown.title,
      body: shown.body,
      icon: shown.icon,
      target: shown.target,
      pairing: shown.pairing,
      message: shown.kind === "message",
      actions: shown.actions,
    });
    return;
  }
  // A conversation's messages share its tag, so the newest takes the place
  // of the one before and alerts again; a card keeps its own.
  const message = shown.kind === "message";
  const tag = message ? targetKey(shown.target) : shown.entryId;
  const options: WorkerNotificationOptions = {
    body: shown.body,
    tag,
    icon: iconUrl(shown.icon),
    data: {
      target: shown.target,
      pairing: shown.pairing,
      ...(shown.actions === null ? {} : { order: shown.actions.readThrough }),
    },
    ...(message ? { renotify: true } : {}),
  };
  const registration = await activeServiceWorker();
  if (ended()) return;
  if (registration !== null) {
    await registration.showNotification(
      shown.title,
      shown.actions === null
        ? options
        : {
            ...options,
            actions: [{ action: NOTIFICATION_READ_ACTION, title: shown.actions.markRead }],
          },
    );
    if (!ended()) return;
    closeReceivedUnder(await registration.getNotifications({ tag }), shown.pairing);
    return;
  }
  // Shown from the page at once, and listed before a pairing that ends could look.
  const notification = new Notification(shown.title, options);
  const entry = { notification, pairing: shown.pairing, target: targetKey(shown.target) };
  shownByPage.set(tag, entry);
  notification.addEventListener("close", () => {
    if (shownByPage.get(tag) === entry) shownByPage.delete(tag);
  });
  notification.addEventListener("click", () => {
    window.focus();
    clicked({ target: shown.target, pairing: shown.pairing });
    notification.close();
  });
}

/**
 * Closes every notification the pairing `ended` received, so none outlives
 * the pairing it belongs to: once it ends, its bots' names and words leave
 * the screen too. Only that pairing's: a pairing never comes back, so this is
 * right however late it runs, and a newer pairing keeps what it showed, even
 * one this window has not heard of yet, as when another tab pairs again.
 */
export async function closeNotificationsOf(ended: DeviceId, app: Desktop | null): Promise<void> {
  app?.closeNotifications(ended);
  for (const entry of shownByPage.values()) {
    if (entry.pairing === ended) entry.notification.close();
  }
  const registration = await activeServiceWorker();
  if (registration !== null) closeReceivedUnder(await registration.getNotifications(), ended);
}

/**
 * Takes back what was shown of `target`, which was read: on any device, since
 * the roster follows every read mark. What another pairing received is gone
 * already, closed as that pairing ended.
 */
export async function takeBackNotifications(target: AppTarget, app: Desktop | null): Promise<void> {
  if (app !== null) {
    app.takeBackNotifications(target);
    return;
  }
  const key = targetKey(target);
  for (const entry of shownByPage.values()) {
    if (entry.target === key) entry.notification.close();
  }
  const registration = await activeServiceWorker();
  if (registration !== null) closeAbout(await registration.getNotifications(), target);
}

/**
 * Closes every notification another pairing received, once a window first
 * knows the pairing it follows, `first`. A window that was closed while it
 * swept a pairing that ended leaves that pairing's on screen; the next window
 * to start closes them. Safe then, and only then: `first` is the newest
 * pairing the browser keeps, so any other has ended. A pairing that replaces
 * `first` while the browser lists them is newer, so the sweep stops and
 * leaves the change of pairing to close what `first` received.
 */
export async function closeNotificationsOutside(
  first: DeviceId,
  currentPairing: () => DeviceId | null,
): Promise<void> {
  const registration = await activeServiceWorker();
  if (registration === null) return;
  const shown = await registration.getNotifications();
  if (currentPairing() === first) closeReceivedOutside(shown, first);
}

/** What answering a notification does with the server. */
export interface NotificationAnswering {
  /** Sends `text` to `target` as a message written in the app; whether the server took it. */
  readonly send: (target: AppTarget, text: string) => Promise<boolean>;
  /** Reads `target` up to `through`: the read mark never moves back. */
  readonly markRead: (target: AppTarget, through: EntryOrder) => Promise<void>;
  /** Tells the operator their reply was not sent. */
  readonly unsent: () => void;
}

/**
 * Does what the operator did from a notification, in a window that follows
 * `pairing`: only one received under that pairing, since an action of one
 * that ended belongs to nobody here. A reply is sent, with a fresh command
 * id, and once the server took it the conversation is read up to the message
 * the notification showed, never past it, so one the bot wrote meanwhile
 * stays unread; a reply the server did not take, or never got, reads nothing
 * and is said not to have been sent. Mark as read reads up to the same place.
 */
export async function answerNotification(
  done: NotificationActed,
  pairing: DeviceId | null,
  answering: NotificationAnswering,
): Promise<void> {
  if (pairing === null || done.pairing !== pairing) return;
  if (done._tag === "reply") {
    // One that never reached the server was not sent either.
    const sent = await answering.send(done.target, done.text).catch(() => false);
    if (!sent) {
      answering.unsent();
      return;
    }
  }
  await answering.markRead(done.target, done.readThrough);
}
