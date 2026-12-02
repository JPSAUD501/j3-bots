// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, EntryId, EntryOrder, type MessageSearchHit, RoomId } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { groupHits } from "./messageSearch.ts";

const lia = BotId.make("lia");
const launch = RoomId.make("launch");

const hit = (id: string, target: MessageSearchHit["target"]): MessageSearchHit => ({
  target,
  entryId: EntryId.make(id),
  order: EntryOrder.make(0),
  author: { _tag: "operator" },
  saidAt: DateTime.makeUnsafe("2026-11-20T09:00:00Z"),
  snippet: [{ text: id, match: true }],
});

describe("groupHits", () => {
  it("lists each place once, in the order of its best hit, a conversation apart from its Telegram one", () => {
    const groups = groupHits([
      hit("a", { _tag: "room", roomId: launch }),
      hit("b", { _tag: "conversation", botId: lia }),
      hit("c", { _tag: "room", roomId: launch }),
      hit("d", { _tag: "telegram", botId: lia }),
      hit("e", { _tag: "conversation", botId: lia }),
    ]);
    expect(
      groups.map((group) => [group.target._tag, group.hits.map((one) => one.entryId)]),
    ).toEqual([
      ["room", ["a", "c"]],
      ["conversation", ["b", "e"]],
      ["telegram", ["d"]],
    ]);
  });
});
