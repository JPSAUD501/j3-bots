// SPDX-License-Identifier: AGPL-3.0-or-later
import { targetKey } from "@j3-bots/client-runtime/presentation";
import type { AppTarget, DeviceId } from "@j3-bots/contracts";
import {
  NotificationActed,
  type NotificationClick,
  type NotificationRequest,
} from "@j3-bots/desktop-bridge";
import * as Schema from "effect/Schema";

// The notifications the app shows on the system's screen, kept by what they
// are about (a bot's messages by their conversation or room, the newest in
// place of the one before, and a card by its entry) and the pairing that
// received them, so a click opens what
// one was about, a reply or Mark as read reaches the page, a pairing that
// ends takes its own off the screen, and a conversation read anywhere takes
// back what it showed of it.

/** A notification on the system's screen. */
interface Displayed {
  readonly close: () => void;
}

/** What the operator did with one of a notification's actions. */
export type Action = { readonly _tag: "reply"; readonly text: string } | { readonly _tag: "read" };

/**
 * Puts `request` on the system's screen, calling `clicked` when the operator
 * clicks it, `acted` when they use one of its actions, and `gone` once it
 * leaves the screen, however it goes. `null` when the system shows none.
 */
export type Display = (
  request: NotificationRequest,
  on: {
    readonly clicked: () => void;
    readonly acted: (action: Action) => void;
    readonly gone: () => void;
  },
) => Displayed | null;

export interface Notifications {
  /** Shows `request`, in place of what was shown for its conversation (a message) or its entry (a card). */
  readonly show: (request: NotificationRequest) => void;
  /** Closes what `pairing`, which ended, received. The page sends nothing more for it. */
  readonly closeOf: (pairing: DeviceId) => void;
  /** Closes what was shown of `target`, which was read. */
  readonly takeBack: (target: AppTarget) => void;
  /** Closes every notification, as the page that showed them goes. */
  readonly closeAll: () => void;
}

/**
 * The app's notifications, shown with `display`. A click closes the one
 * clicked and hands `open` what it was about and the pairing that received
 * it; the page decides whether to open it, as a browser's click does. A
 * reply or Mark as read closes it too and hands `act` what was done, with
 * the place of the message it showed, so the page reads up to there. An
 * action the notification did not offer, or a reply of no words, does
 * nothing but close it.
 */
const isActed = Schema.is(NotificationActed);

/**
 * What a notification is kept under: a message's conversation or room on the
 * pairing that received it, or a card's entry.
 */
const keyOf = (request: NotificationRequest) =>
  request.message
    ? `message:${request.pairing}:${targetKey(request.target)}`
    : `entry:${request.entryId}`;

export const makeNotifications = (
  display: Display,
  open: (click: NotificationClick) => void,
  act: (acted: NotificationActed) => void,
  /**
   * Takes from the system's own list whatever is left of the messages of
   * `target` (a `targetKey`), shown or not still held here (macOS's
   * `Notification.removeGroup`).
   */
  forgetGroup: (target: string) => void = () => undefined,
): Notifications => {
  interface Shown {
    readonly displayed: Displayed;
    readonly pairing: DeviceId;
    readonly target: string;
  }
  const shown = new Map<string, Shown>();

  /** Takes the notification kept under `key` off the screen, if it is still `which`. */
  const remove = (key: string, which?: Shown) => {
    const current = shown.get(key);
    if (current === undefined || (which !== undefined && current !== which)) return;
    shown.delete(key);
    current.displayed.close();
  };
  const closeWhere = (closes: (entry: Shown) => boolean) => {
    for (const [key, entry] of shown) if (closes(entry)) remove(key);
  };

  /**
   * What `action` hands the page, or `null` for one `request` did not offer
   * and for a reply that is no message: blank, or longer than one may be.
   */
  const acted = (request: NotificationRequest, action: Action): NotificationActed | null => {
    const { actions, target, pairing } = request;
    if (actions === null) return null;
    const { readThrough } = actions;
    if (action._tag === "read") return { _tag: "read", target, pairing, readThrough };
    if (actions.reply === null || action.text.trim() === "") return null;
    const reply = { _tag: "reply", target, pairing, readThrough, text: action.text } as const;
    return isActed(reply) ? reply : null;
  };

  return {
    show: (request) => {
      const key = keyOf(request);
      remove(key);
      let entry: Shown | undefined;
      const displayed = display(request, {
        clicked: () => {
          if (entry !== undefined) remove(key, entry);
          open({ target: request.target, pairing: request.pairing });
        },
        acted: (action) => {
          if (entry !== undefined) remove(key, entry);
          const done = acted(request, action);
          if (done !== null) act(done);
        },
        gone: () => {
          if (entry !== undefined && shown.get(key) === entry) shown.delete(key);
        },
      });
      if (displayed === null) return;
      entry = { displayed, pairing: request.pairing, target: targetKey(request.target) };
      shown.set(key, entry);
    },
    closeOf: (pairing) => closeWhere((entry) => entry.pairing === pairing),
    takeBack: (target) => {
      const key = targetKey(target);
      closeWhere((entry) => entry.target === key);
      forgetGroup(key);
    },
    closeAll: () => closeWhere(() => true),
  };
};
