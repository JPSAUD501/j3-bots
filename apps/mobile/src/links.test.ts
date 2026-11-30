// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, DeviceId, PairingCode, RoomId, RoutineId } from "@j3-bots/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { type BotLink, appLink, appLinkOf, pairLinkOf } from "./links.ts";

vi.mock("expo-constants", () => ({ default: { expoConfig: null } }));

const SCHEME = "j3bots-dev";

describe("app links", () => {
  it("open what they were made for, whatever the ids hold", () => {
    const links: ReadonlyArray<BotLink> = [
      { _tag: "bot", botId: BotId.make("scout") },
      { _tag: "bot", botId: BotId.make("a/b c?d#e") },
      { _tag: "routine", botId: BotId.make("scout"), routineId: RoutineId.make("morning/news") },
    ];
    for (const link of links) expect(appLinkOf(SCHEME, appLink(SCHEME, link))).toEqual(link);
  });

  it("open what a notification is about, as the phone's link writes it", () => {
    const pairing = DeviceId.make("device-1");
    expect(appLinkOf(SCHEME, `${SCHEME}://open/notification/device-1/conversation/scout`)).toEqual({
      _tag: "notification",
      opened: { pairing, target: { _tag: "conversation", botId: BotId.make("scout") } },
    });
    expect(appLinkOf(SCHEME, `${SCHEME}://open/notification/device-1/room/a%2Fb%20c`)).toEqual({
      _tag: "notification",
      opened: { pairing, target: { _tag: "room", roomId: RoomId.make("a/b c") } },
    });
  });

  it("open nothing from another scheme, another path or a malformed link", () => {
    const bot = appLink(SCHEME, { _tag: "bot", botId: BotId.make("scout") });
    expect(appLinkOf("j3bots", bot)).toBeNull();
    expect(appLinkOf(SCHEME, `${SCHEME}://pair?code=ABCDE`)).toBeNull();
    expect(appLinkOf(SCHEME, `${SCHEME}://open/bot/`)).toBeNull();
    expect(appLinkOf(SCHEME, `${SCHEME}://open/bot/scout/extra`)).toBeNull();
    expect(appLinkOf(SCHEME, `${SCHEME}://open/routine/scout`)).toBeNull();
    expect(appLinkOf(SCHEME, `${SCHEME}://open/bot/%E0%A4%A`)).toBeNull();
    expect(appLinkOf(SCHEME, `${SCHEME}://open/room/lobby`)).toBeNull();
    expect(appLinkOf(SCHEME, `${SCHEME}://open/notification/device-1/thread/t1`)).toBeNull();
    expect(appLinkOf(SCHEME, `${SCHEME}://open/notification/device-1/room`)).toBeNull();
    expect(appLinkOf(SCHEME, `${SCHEME}://open/notification/conversation/scout`)).toBeNull();
  });
});

describe("pairing links", () => {
  const server = "http://192.0.2.10:3737";
  const link = `${SCHEME}://pair?server=${encodeURIComponent(server)}#7KQ2M9XH4D`;

  it("ask to pair with the server they name, with the code their fragment carries", () => {
    expect(pairLinkOf(SCHEME, link)).toEqual({
      _tag: "pair",
      target: { server, code: PairingCode.make("7KQ2M9XH4D") },
    });
  });

  it("are unreadable when cut short or wrong, so the app can say so", () => {
    for (const broken of [
      `${SCHEME}://pair?server=${encodeURIComponent(server)}`,
      `${SCHEME}://pair?server=${encodeURIComponent(server)}#12345`,
      `${SCHEME}://pair?server=ftp%3A%2F%2F192.0.2.10#7KQ2M9XH4D`,
      `${SCHEME}://pair?server=${encodeURIComponent(server)}&code=7KQ2M9XH4D`,
    ]) {
      expect(pairLinkOf(SCHEME, broken), broken).toEqual({ _tag: "unreadable" });
    }
  });

  it("are not looked for in another build's scheme or the app's other links", () => {
    expect(pairLinkOf("j3bots", link)).toBeNull();
    expect(
      pairLinkOf(SCHEME, appLink(SCHEME, { _tag: "bot", botId: BotId.make("scout") })),
    ).toBeNull();
  });
});
