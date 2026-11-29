// SPDX-License-Identifier: AGPL-3.0-or-later
import { DeviceId, type EntryTarget, RoomId, type RosterItem } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at, bot } from "../../test/fixtures.ts";
import type { Synced } from "../stores/synced.ts";
import { notificationOpening } from "./notificationOpening.ts";

const phone = DeviceId.make("device-phone");
const pairedAgain = DeviceId.make("device-phone-again");

const scout = bot("Scout");
const archivist = bot("Archivist", { _tag: "idle" }, { hidden: true });
const launch = RoomId.make("launch");

const botRow = (listed: typeof scout): RosterItem => ({
  _tag: "bot",
  bot: listed,
  lastEntry: null,
  lastActivityAt: null,
  unread: true,
});
const roster: Synced<ReadonlyArray<RosterItem>> = {
  _tag: "ready",
  stale: false,
  value: [
    botRow(scout),
    botRow(archivist),
    {
      _tag: "room",
      room: {
        id: launch,
        name: "Launch",
        status: "active",
        members: [scout.id, archivist.id],
        pinned: false,
        hidden: false,
        createdAt: at("2026-11-01T00:00:00Z"),
        work: "none",
        forceStop: false,
        answering: [],
        memberWork: [],
      },
      lastEntry: null,
      lastActivityAt: null,
      unread: true,
    },
  ],
};
const loading: Synced<ReadonlyArray<RosterItem>> = { _tag: "loading" };

const about = (target: EntryTarget) => ({ target, pairing: phone });

describe("notificationOpening", () => {
  it("opens the conversation or room the notification is about, a hidden bot's included", () => {
    expect(
      notificationOpening(about({ _tag: "conversation", botId: scout.id }), phone, roster),
    ).toEqual({
      _tag: "open",
      target: { _tag: "conversation", botId: scout.id },
    });
    expect(notificationOpening(about({ _tag: "room", roomId: launch }), phone, roster)).toEqual({
      _tag: "open",
      target: { _tag: "room", roomId: launch },
    });
    expect(
      notificationOpening(about({ _tag: "conversation", botId: archivist.id }), phone, roster)._tag,
    ).toBe("open");
  });

  it("drops a notification sent to a pairing this device no longer follows", () => {
    const toScout = about({ _tag: "conversation", botId: scout.id });
    expect(notificationOpening(toScout, pairedAgain, roster)).toEqual({ _tag: "drop" });
    expect(notificationOpening(toScout, null, roster)).toEqual({ _tag: "drop" });
    // Whatever the roster: it is not this pairing's to open.
    expect(notificationOpening(toScout, pairedAgain, loading)).toEqual({ _tag: "drop" });
  });

  it("drops a notification about a bot or room the roster no longer lists", () => {
    const gone = bot("Gone");
    expect(
      notificationOpening(about({ _tag: "conversation", botId: gone.id }), phone, roster),
    ).toEqual({
      _tag: "drop",
    });
    expect(
      notificationOpening(about({ _tag: "room", roomId: RoomId.make("archive") }), phone, roster),
    ).toEqual({ _tag: "drop" });
  });

  it("waits for the roster when the tap comes before it loaded", () => {
    const toScout = about({ _tag: "conversation", botId: scout.id });
    expect(notificationOpening(toScout, phone, loading)).toEqual({ _tag: "wait" });
    expect(notificationOpening(toScout, phone, roster)._tag).toBe("open");
  });
});
