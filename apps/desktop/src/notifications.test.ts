// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { type AppTarget, BotId, DeviceId, EntryId, EntryOrder, RoomId } from "@j3-bots/contracts";
import type {
  NotificationActed,
  NotificationActions,
  NotificationClick,
  NotificationRequest,
} from "@j3-bots/desktop-bridge";
import { type Action, makeNotifications } from "./notifications.ts";

const first = DeviceId.make("device-first");
const second = DeviceId.make("device-second");
const conversation: AppTarget = { _tag: "conversation", botId: BotId.make("bot-wren") };
const room: AppTarget = { _tag: "room", roomId: RoomId.make("room-launch") };

const readThrough = EntryOrder.make(7);
/** A message's actions, with Reply as while previews are on. */
const offered: NotificationActions = {
  readThrough,
  markRead: "Mark as read",
  reply: { placeholder: "Reply to Wren" },
};

/** A bot's message, `entry`, that `pairing` received. */
const message = (
  entry: string,
  pairing: DeviceId,
  target: AppTarget = conversation,
  actions: NotificationActions | null = null,
): NotificationRequest => ({
  entryId: EntryId.make(entry),
  message: true,
  title: "Wren",
  body: "The draft is ready.",
  icon: null,
  target,
  pairing,
  actions,
});

/** A card, `entry`, that `pairing` received. */
const card = (
  entry: string,
  pairing: DeviceId,
  target: AppTarget = conversation,
): NotificationRequest => ({ ...message(entry, pairing, target), message: false });

/**
 * The app's notifications over a fake system screen. `onScreen` lists the
 * entries shown; `clickOf(n)` is the click of the n-th notification ever
 * shown, which the system can still deliver after it left the screen, and
 * `actOn(n, action)` its reply or Mark as read; `opened` and `acted` are what
 * the page was handed, and `forgotten` the groups taken from the system's list.
 */
const setUp = () => {
  const screen = new Set<string>();
  const shown: Array<{ readonly clicked: () => void; readonly acted: (action: Action) => void }> =
    [];
  const opened: Array<NotificationClick> = [];
  const acted: Array<NotificationActed> = [];
  const forgotten: Array<string> = [];
  const notifications = makeNotifications(
    (request, on) => {
      const key = `${request.entryId} #${shown.length}`;
      screen.add(key);
      shown.push(on);
      return {
        close: () => {
          if (screen.delete(key)) on.gone();
        },
      };
    },
    (click) => opened.push(click),
    (done) => acted.push(done),
    (group) => forgotten.push(group),
  );
  const onScreen = () => [...screen].toSorted();
  const clickOf = (index: number) => shown[index]?.clicked();
  const actOn = (index: number, action: Action) => shown[index]?.acted(action);
  return { notifications, onScreen, clickOf, actOn, opened, acted, forgotten };
};

describe("the desktop app's notifications", () => {
  it("closes a clicked notification and hands the page what it was about and its pairing", () => {
    const { notifications, onScreen, clickOf, opened } = setUp();
    notifications.show(message("entry-1", first, room));
    clickOf(0);
    assert.deepStrictEqual(opened, [{ target: room, pairing: first }]);
    assert.deepStrictEqual(onScreen(), []);
  });

  it("closes what a pairing that ended received, and only that", () => {
    const { notifications, onScreen } = setUp();
    notifications.show(message("entry-1", first));
    notifications.show(message("entry-2", second));
    // The same conversation on two servers: each keeps its own.
    assert.deepStrictEqual(onScreen(), ["entry-1 #0", "entry-2 #1"]);
    notifications.closeOf(first);
    assert.deepStrictEqual(onScreen(), ["entry-2 #1"]);
  });

  it("keeps one notification per conversation, the newest message's, beside its cards", () => {
    const { notifications, onScreen, clickOf, actOn, acted, opened } = setUp();
    const newest = EntryOrder.make(9);
    notifications.show(message("entry-1", first, conversation, offered));
    notifications.show(card("entry-2", first));
    notifications.show(message("entry-3", first, room, offered));
    notifications.show(
      message("entry-4", first, conversation, { ...offered, readThrough: newest }),
    );
    assert.deepStrictEqual(onScreen(), ["entry-2 #1", "entry-3 #2", "entry-4 #3"]);
    // The click of the one replaced, which the system can still deliver, closes nothing else.
    clickOf(0);
    assert.deepStrictEqual(onScreen(), ["entry-2 #1", "entry-3 #2", "entry-4 #3"]);
    actOn(3, { _tag: "read" });
    assert.deepStrictEqual(acted, [
      { _tag: "read", target: conversation, pairing: first, readThrough: newest },
    ]);
    assert.deepStrictEqual(opened, [{ target: conversation, pairing: first }]);
  });

  it("keeps one card per entry, the latest", () => {
    const { notifications, onScreen, clickOf, opened } = setUp();
    notifications.show(card("entry-1", first, conversation));
    notifications.show(card("entry-2", first, conversation));
    notifications.show(card("entry-1", first, room));
    assert.deepStrictEqual(onScreen(), ["entry-1 #2", "entry-2 #1"]);
    clickOf(2);
    assert.deepStrictEqual(opened, [{ target: room, pairing: first }]);
  });

  it("hands the page a reply and Mark as read with the place of the message shown, and closes it", () => {
    const { notifications, onScreen, actOn, acted, opened } = setUp();
    notifications.show(message("entry-1", first, room, offered));
    notifications.show(message("entry-2", first, conversation, offered));
    actOn(0, { _tag: "reply", text: "Ship it" });
    actOn(1, { _tag: "read" });
    assert.deepStrictEqual(acted, [
      { _tag: "reply", target: room, pairing: first, readThrough, text: "Ship it" },
      { _tag: "read", target: conversation, pairing: first, readThrough },
    ]);
    assert.deepStrictEqual(onScreen(), []);
    assert.deepStrictEqual(opened, []);
  });

  it("hands the page no reply it did not offer, and none of no words", () => {
    const { notifications, actOn, acted } = setUp();
    // Previews off: Mark as read only.
    notifications.show(message("entry-1", first, conversation, { ...offered, reply: null }));
    notifications.show(message("entry-2", first, room, offered));
    // A card: no actions at all.
    notifications.show(card("entry-3", first));
    actOn(0, { _tag: "reply", text: "Ship it" });
    actOn(1, { _tag: "reply", text: "  " });
    actOn(2, { _tag: "read" });
    assert.deepStrictEqual(acted, []);
  });

  it("takes back what it showed of a conversation that was read, and only that", () => {
    const { notifications, onScreen, forgotten } = setUp();
    notifications.show(message("entry-1", first, conversation));
    notifications.show(message("entry-2", first, room));
    notifications.show(card("entry-3", first, conversation));
    notifications.takeBack({ _tag: "conversation", botId: BotId.make("bot-wren") });
    assert.deepStrictEqual(onScreen(), ["entry-2 #1"]);
    assert.deepStrictEqual(forgotten, ["conversation:bot-wren"]);
  });

  it("closes everything as the page goes, and shows the next page's pairing's", () => {
    const { notifications, onScreen } = setUp();
    notifications.show(message("entry-1", first));
    notifications.show(message("entry-2", second));
    notifications.closeAll();
    assert.deepStrictEqual(onScreen(), []);
    notifications.show(message("entry-3", first));
    assert.deepStrictEqual(onScreen(), ["entry-3 #2"]);
  });
});
