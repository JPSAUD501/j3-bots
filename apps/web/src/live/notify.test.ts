// SPDX-License-Identifier: AGPL-3.0-or-later
import { at, bot } from "@j3-bots/client-runtime/testing";
import {
  type AppTarget,
  type Bot,
  DeviceId,
  EntryOrder,
  RoomId,
  type RosterItem,
} from "@j3-bots/contracts";
import type { NotificationActed } from "@j3-bots/desktop-bridge";
import { describe, expect, it } from "vite-plus/test";
import {
  answerNotification,
  closeAbout,
  closeReceivedOutside,
  closeReceivedUnder,
  readSince,
} from "./notify";
import { fromWorker } from "./notificationAnswers";

const ended = DeviceId.make("device-ended");
const newer = DeviceId.make("device-newer");

/** A notification on screen, received under `data`'s pairing, that records whether it closed. */
const shown = (data: unknown) => {
  const notification = {
    data,
    closed: false,
    close: () => {
      notification.closed = true;
    },
  };
  return notification;
};

describe("closeReceivedUnder", () => {
  it("closes what the ended pairing received and leaves a newer pairing's", () => {
    const ofEnded = shown({ target: { _tag: "room", roomId: "launch" }, pairing: ended });
    const ofNewer = shown({ target: { _tag: "room", roomId: "launch" }, pairing: newer });
    const unnamed = shown(null);
    closeReceivedUnder([ofEnded, ofNewer, unnamed], ended);
    expect([ofEnded.closed, ofNewer.closed, unnamed.closed]).toEqual([true, false, false]);
  });
});

describe("closeReceivedOutside", () => {
  it("closes what any other pairing received and leaves the current pairing's", () => {
    const ofEnded = shown({ target: { _tag: "room", roomId: "launch" }, pairing: ended });
    const ofCurrent = shown({ target: { _tag: "room", roomId: "launch" }, pairing: newer });
    const unnamed = shown(null);
    closeReceivedOutside([ofEnded, ofCurrent, unnamed], newer);
    expect([ofEnded.closed, ofCurrent.closed, unnamed.closed]).toEqual([true, false, false]);
  });
});

const wren = bot("Wren");
const scout = bot("Scout");
const wrenChat: AppTarget = { _tag: "conversation", botId: wren.id };
const launch: AppTarget = { _tag: "room", roomId: RoomId.make("room-launch") };

describe("closeAbout", () => {
  it("closes what was shown of a conversation and leaves another's", () => {
    const ofWren = shown({ target: wrenChat, pairing: newer });
    const ofLaunch = shown({ target: launch, pairing: newer });
    const unnamed = shown(null);
    closeAbout([ofWren, ofLaunch, unnamed], wrenChat);
    expect([ofWren.closed, ofLaunch.closed, unnamed.closed]).toEqual([true, false, false]);
  });
});

const botRow = (b: Bot, unread: boolean): RosterItem => ({
  _tag: "bot",
  bot: b,
  lastEntry: null,
  lastActivityAt: at("2026-11-20T14:00:00Z"),
  unread,
});
const roomRow = (unread: boolean): RosterItem => ({
  _tag: "room",
  room: {
    id: RoomId.make("room-launch"),
    name: "Launch",
    status: "active",
    members: [wren.id, scout.id],
    pinned: false,
    hidden: false,
    createdAt: at("2026-11-01T00:00:00Z"),
    work: "none",
    forceStop: false,
    answering: [],
    memberWork: [],
  },
  lastEntry: null,
  lastActivityAt: at("2026-11-20T14:00:00Z"),
  unread,
});

describe("readSince", () => {
  it("names what went from unread to read, and nothing that was read already or still unread", () => {
    const before = [botRow(wren, true), botRow(scout, false), roomRow(true)];
    expect(readSince(before, [botRow(wren, false), botRow(scout, false), roomRow(true)])).toEqual([
      wrenChat,
    ]);
    expect(readSince(before, [botRow(wren, true), botRow(scout, false), roomRow(false)])).toEqual([
      launch,
    ]);
    // A notification can come before the roster says its conversation is unread.
    expect(readSince([botRow(scout, false)], [botRow(scout, false), botRow(wren, false)])).toEqual(
      [],
    );
  });
});

describe("fromWorker", () => {
  it("takes a click, and Mark as read with the place of the message shown", () => {
    expect(fromWorker({ type: "j3:notification-click", target: launch, pairing: newer })).toEqual({
      _tag: "click",
      click: { target: launch, pairing: newer },
    });
    expect(
      fromWorker({ type: "j3:notification-read", target: launch, pairing: newer, order: 12 }),
    ).toEqual({
      _tag: "acted",
      acted: { _tag: "read", target: launch, pairing: newer, readThrough: EntryOrder.make(12) },
    });
    // Mark as read with no place reads nothing.
    expect(fromWorker({ type: "j3:notification-read", target: launch, pairing: newer })).toBe(null);
    expect(fromWorker("j3:notification-read")).toBe(null);
  });
});

describe("answerNotification", () => {
  const readThrough = EntryOrder.make(7);
  /**
   * Answers `done` in a window following `pairing`, with a server that takes
   * a message when `sends` is true, and that a message never reaches when it
   * is `"unreachable"`.
   */
  const answer = async (
    done: NotificationActed,
    pairing: DeviceId | null,
    sends: boolean | "unreachable" = true,
  ) => {
    const calls: Array<string> = [];
    await answerNotification(done, pairing, {
      send: (target, text) => {
        calls.push(`send ${target._tag} ${text}`);
        return sends === "unreachable"
          ? Promise.reject(new Error("The connection closed."))
          : Promise.resolve(sends);
      },
      markRead: (target, through) => {
        calls.push(`read ${target._tag} ${through}`);
        return Promise.resolve();
      },
      unsent: () => calls.push("unsent"),
    });
    return calls;
  };
  const reply: NotificationActed = {
    _tag: "reply",
    target: launch,
    pairing: newer,
    readThrough,
    text: "Ship it",
  };

  it("sends a reply, then reads up to the message the notification showed", async () => {
    expect(await answer(reply, newer)).toEqual(["send room Ship it", "read room 7"]);
    expect(
      await answer({ _tag: "read", target: launch, pairing: newer, readThrough }, newer),
    ).toEqual(["read room 7"]);
  });

  it("says a reply the server did not take, or never got, was not sent, and reads nothing", async () => {
    expect(await answer(reply, newer, false)).toEqual(["send room Ship it", "unsent"]);
    expect(await answer(reply, newer, "unreachable")).toEqual(["send room Ship it", "unsent"]);
  });

  it("does nothing for a notification another pairing received", async () => {
    expect(await answer(reply, ended)).toEqual([]);
    expect(await answer(reply, null)).toEqual([]);
  });
});
