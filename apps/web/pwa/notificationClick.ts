// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The message the service worker posts to a window when the operator clicks
 * a notification it showed: `{ type: NOTIFICATION_CLICK, target, pairing }`,
 * where `target` is the conversation or room it is about and `pairing` the
 * device id that received it.
 */
export const NOTIFICATION_CLICK = "j3:notification-click";

/**
 * The action a message's notification offers where the browser shows actions
 * (Chromium, through the service worker): Mark as read.
 */
export const NOTIFICATION_READ_ACTION = "read";

/**
 * The message the service worker posts to a window, without focusing it, when
 * the operator presses Mark as read on a notification it showed:
 * `{ type: NOTIFICATION_READ, target, pairing, order }`, where `order` is the
 * place of the message the notification showed.
 */
export const NOTIFICATION_READ = "j3:notification-read";
