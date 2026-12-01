// SPDX-License-Identifier: AGPL-3.0-or-later
import type { OpenedNotification } from "@j3-bots/client-runtime/presentation";
import { AppTarget, DeviceId, EntryOrder } from "@j3-bots/contracts";
import type { NotificationActed } from "@j3-bots/desktop-bridge";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { NOTIFICATION_CLICK, NOTIFICATION_READ } from "../../pwa/notificationClick";
import type { Desktop } from "./desktop";

// What the operator does with a notification, from wherever it was shown: a
// click, a reply or Mark as read, handed to this window by the service worker,
// the desktop app or the page itself. Loaded as the page starts, in every
// window, so a click that opened one is heard before the app is ready to act
// on it; it holds nothing more, since every window loads it.

const clickHandlers = new Set<(click: OpenedNotification) => void>();
const actionHandlers = new Set<(acted: NotificationActed) => void>();
/** A click no window handled yet, as in a window opened for it that is still starting. */
let pendingClick: OpenedNotification | null = null;
/** Actions no window handled yet, as in a window that is still starting. */
const pendingActions: Array<NotificationActed> = [];

export function clicked(click: OpenedNotification) {
  if (clickHandlers.size === 0) {
    pendingClick = click;
    return;
  }
  for (const handle of clickHandlers) handle(click);
}

function acted(done: NotificationActed) {
  if (actionHandlers.size === 0) {
    pendingActions.push(done);
    return;
  }
  for (const handle of actionHandlers) handle(done);
}

const decodeFromWorker = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.Struct({
      type: Schema.Literal(NOTIFICATION_CLICK),
      target: AppTarget,
      pairing: DeviceId,
    }),
    Schema.Struct({
      type: Schema.Literal(NOTIFICATION_READ),
      target: AppTarget,
      pairing: DeviceId,
      order: EntryOrder,
    }),
  ]),
);

/** What the service worker hands a window: a click, or Mark as read. */
export type FromWorker =
  | { readonly _tag: "click"; readonly click: OpenedNotification }
  | { readonly _tag: "acted"; readonly acted: NotificationActed };

/** What `data`, a message the service worker posted, asks of this window; `null` for anything else. */
export function fromWorker(data: unknown): FromWorker | null {
  const heard = decodeFromWorker(data);
  if (Option.isNone(heard)) return null;
  const { target, pairing } = heard.value;
  if (heard.value.type === NOTIFICATION_CLICK) return { _tag: "click", click: { target, pairing } };
  return {
    _tag: "acted",
    acted: { _tag: "read", target, pairing, readThrough: heard.value.order },
  };
}

/**
 * Listens for the notification clicks and actions the service worker, or
 * the desktop app (`app`), hands to this window. Called once, as the page
 * starts: a window the service worker opens for a click gets the click as
 * soon as it loads, before the app is ready to act on it, and it waits until
 * then.
 */
export function listenForNotificationClicks(app: Desktop | null): void {
  app?.onNotificationClick(clicked);
  app?.onNotificationAction(acted);
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", (event: MessageEvent<unknown>) => {
    const heard = fromWorker(event.data);
    if (heard?._tag === "click") clicked(heard.click);
    if (heard?._tag === "acted") acted(heard.acted);
  });
}

/**
 * Calls `handle` with each notification click, starting with one that
 * arrived before anything handled it. Returns the function that stops.
 */
export function onNotificationClick(handle: (click: OpenedNotification) => void): () => void {
  clickHandlers.add(handle);
  if (pendingClick !== null) {
    const click = pendingClick;
    pendingClick = null;
    handle(click);
  }
  return () => clickHandlers.delete(handle);
}

/**
 * Calls `handle` with each reply or Mark as read from a notification,
 * starting with those that arrived before anything handled them. Returns the
 * function that stops.
 */
export function onNotificationAction(handle: (done: NotificationActed) => void): () => void {
  actionHandlers.add(handle);
  for (const done of pendingActions.splice(0)) handle(done);
  return () => actionHandlers.delete(handle);
}
