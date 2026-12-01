// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  CloseNotificationsRequest,
  IPC_CHANNELS,
  NotificationActed,
  NotificationClick,
  NotificationRequest,
  TakeBackNotificationsRequest,
} from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  app,
  type BrowserWindow,
  ipcMain,
  type IpcMainEvent,
  nativeImage,
  Notification,
} from "electron";
import { targetKey } from "@j3-bots/client-runtime/presentation";
import { type Display, makeNotifications } from "./notifications.ts";

// Native notifications: the page decides what to show, as in a browser, and
// the main process shows it with the system's own notifications rather than
// Chromium's web `Notification`, so a click can restore a minimized window
// and bring it forward wherever it is, and a bot's message can take a reply
// or Mark as read where the system's notifications have actions.

const decodeRequest = Schema.decodeUnknownOption(NotificationRequest);
const decodeClose = Schema.decodeUnknownOption(CloseNotificationsRequest);
const decodeTakeBack = Schema.decodeUnknownOption(TakeBackNotificationsRequest);
const encodeClick = Schema.encodeSync(NotificationClick);
const encodeActed = Schema.encodeSync(NotificationActed);

/**
 * Whether the system's notifications here take actions and a reply: Electron
 * offers `actions` and `hasReply` on macOS and Windows, and neither on Linux
 * (**Read** in Electron 44's `NotificationConstructorOptions`, `@platform
 * darwin,win32`).
 */
const withActions = process.platform === "darwin" || process.platform === "win32";

/** The options that show what a notification offers beside a click, where the system has them. */
const actionsOf = ({ actions }: NotificationRequest) =>
  !withActions || actions === null
    ? {}
    : {
        actions: [{ type: "button" as const, text: actions.markRead }],
        ...(actions.reply === null
          ? {}
          : { hasReply: true, replyPlaceholder: actions.reply.placeholder }),
      };

/**
 * macOS keeps a bot's messages in one thread of Notification Center per
 * conversation or room, by their `groupId`, so a conversation read anywhere
 * takes back with `Notification.removeGroup` whatever is left of it there,
 * including what the app no longer holds (**Read** in Electron 44:
 * `groupId` maps to `threadIdentifier`, `removeGroup` is `@platform darwin`).
 */
const groups = process.platform === "darwin";

/** The options that keep a bot's messages together, where the system groups them. */
const groupOf = (request: NotificationRequest) =>
  groups && request.message ? { groupId: targetKey(request.target) } : {};

interface Options {
  readonly window: BrowserWindow;
  /** Whether an IPC message comes from the top frame of one of the app's own pages. */
  readonly fromApp: (event: IpcMainEvent) => boolean;
  /** Restores, shows and focuses the window. */
  readonly bringForward: () => void;
  /** The PNG file a notification with no avatar of its own shows: the app's icon. */
  readonly appIcon: string;
}

/**
 * Shows the notifications the window's page asks for, for as long as the
 * scope lasts. They live with the page that showed them: every one closes as
 * the page is replaced (a reload, or the server forgotten) and as the app
 * quits, since only that page knows when its pairing ends, and once it is gone
 * a click would open nothing.
 */
export const listen = ({ window, fromApp, bringForward, appIcon }: Options) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const fallback = nativeImage.createFromPath(appIcon);
      const display: Display = (request, on) => {
        if (!Notification.isSupported()) return null;
        const avatar =
          request.icon === null
            ? null
            : nativeImage.createFromBuffer(
                Buffer.from(request.icon.buffer, request.icon.byteOffset, request.icon.byteLength),
              );
        const notification = new Notification({
          title: request.title,
          body: request.body,
          icon: avatar === null || avatar.isEmpty() ? fallback : avatar,
          ...actionsOf(request),
          ...groupOf(request),
        });
        notification.on("click", on.clicked);
        // Mark as read is the one action, so its index is 0.
        notification.on("action", (details) => {
          if (details.actionIndex === 0) on.acted({ _tag: "read" });
        });
        notification.on("reply", (details) => on.acted({ _tag: "reply", text: details.reply }));
        // A toast that times out on Windows moves to the Action Center, where
        // it can still be clicked or answered: the app keeps it, to take it
        // back from there and to hear what is done with it. It is gone once
        // the operator dismisses it or the system takes it away.
        notification.on("close", (details) => {
          if (details.reason !== "timedOut") on.gone();
        });
        notification.on("failed", on.gone);
        notification.show();
        return notification;
      };
      const notifications = makeNotifications(
        display,
        (click) => {
          if (window.isDestroyed()) return;
          bringForward();
          window.webContents.send(IPC_CHANNELS.notificationClicked, encodeClick(click));
        },
        // Handed to the page where it is, without bringing it forward: the
        // operator answered from the notification to stay where they were.
        (acted) => {
          if (window.isDestroyed()) return;
          window.webContents.send(IPC_CHANNELS.notificationActed, encodeActed(acted));
        },
        (target) => {
          if (groups) Notification.removeGroup(target);
        },
      );
      // Only a page that actually loads in the window's main frame replaces
      // it: a navigation the window refuses, such as a file dropped outside
      // the composer, leaves the page and its notifications as they were.
      const pageReplaced = () => notifications.closeAll();
      window.webContents.on("did-navigate", pageReplaced);
      app.on("will-quit", notifications.closeAll);
      ipcMain.on(IPC_CHANNELS.notify, (event, request: unknown) => {
        const decoded = decodeRequest(request);
        if (fromApp(event) && Option.isSome(decoded)) notifications.show(decoded.value);
      });
      ipcMain.on(IPC_CHANNELS.closeNotifications, (event, request: unknown) => {
        const decoded = decodeClose(request);
        if (fromApp(event) && Option.isSome(decoded)) notifications.closeOf(decoded.value.pairing);
      });
      ipcMain.on(IPC_CHANNELS.takeBackNotifications, (event, request: unknown) => {
        const decoded = decodeTakeBack(request);
        if (fromApp(event) && Option.isSome(decoded)) notifications.takeBack(decoded.value.target);
      });
      return { notifications, pageReplaced };
    }),
    ({ notifications, pageReplaced }) =>
      Effect.sync(() => {
        ipcMain.removeAllListeners(IPC_CHANNELS.notify);
        ipcMain.removeAllListeners(IPC_CHANNELS.closeNotifications);
        ipcMain.removeAllListeners(IPC_CHANNELS.takeBackNotifications);
        app.off("will-quit", notifications.closeAll);
        if (!window.isDestroyed()) window.webContents.off("did-navigate", pageReplaced);
        notifications.closeAll();
      }),
  ).pipe(Effect.asVoid);
