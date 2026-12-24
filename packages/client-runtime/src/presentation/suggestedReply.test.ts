// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bot,
  BotId,
  CommandId,
  EntryId,
  EntryOrder,
  type MessageEntry,
  type Room,
  RoomId,
  type WorkFoldEntry,
} from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at, bot, message } from "../../test/fixtures.ts";
import { FILE_MARK } from "../files/placed.ts";
import type { OutgoingMessage } from "../stores/Conversations.ts";
import { offeredReply, takesSuggestion } from "./suggestedReply.ts";

const author = { _tag: "bot", botId: BotId.make("scout") } as const;
const operator = { _tag: "operator" } as const;
const scout: Bot = bot("Scout");
const question = message("2026-11-20T10:00:00Z", operator, "What's on today?");
const plain = message("2026-11-20T10:00:10Z", author, "Two meetings. Move the second?");
const answer: MessageEntry = { ...plain, suggestedReply: "Yes, move it" };
const fold: WorkFoldEntry = {
  _tag: "work-fold",
  id: EntryId.make("fold"),
  order: EntryOrder.make(1000),
  author,
  createdAt: at("2026-11-20T10:00:12Z"),
  turnStartedAt: at("2026-11-20T10:00:01Z"),
  stepCount: 2,
  apps: [],
  work: null,
  status: { _tag: "finished", finishedAt: at("2026-11-20T10:00:12Z"), ending: "completed" },
};
const sending: OutgoingMessage = {
  _tag: "outgoing",
  commandId: CommandId.make("cmd_thanks"),
  target: { _tag: "conversation", botId: author.botId },
  text: "Thanks!",
  attachments: [],
  mentions: null,
  labels: [],
  createdAt: at("2026-11-20T10:01:00Z"),
  status: { _tag: "sending" },
};

const inConversation = { _tag: "bot", bot: scout } as const;
const guessing = (text: string) =>
  ({
    _tag: "bot",
    bot: { ...scout, suggestedReply: { text, after: answer.id } },
  }) as const;
const offered = { text: "Yes, move it", after: answer.id };

describe("the reply the composer offers", () => {
  it("is the bot's own, past the work of its answer, and gone once anything newer is said", () => {
    expect(offeredReply(inConversation, [question, answer])).toEqual(offered);
    expect(offeredReply(inConversation, [question, answer, fold])).toEqual(offered);

    expect(offeredReply(inConversation, [question, answer, sending])).toBeNull();
    const later = message("2026-11-20T10:02:00Z", author, "Also, lunch moved.");
    expect(offeredReply(inConversation, [question, answer, later])).toBeNull();
  });

  it("waits for whoever is at work to finish, in a conversation and in a room", () => {
    const since = at("2026-11-20T10:00:01Z");
    const working = bot("Scout", {
      _tag: "thinking",
      since,
      stalled: false,
      typing: false,
      retrying: false,
    });
    expect(offeredReply({ _tag: "bot", bot: working }, [question, answer])).toBeNull();

    const team = (work: "none" | "running"): Room => ({
      id: RoomId.make("launch"),
      name: "Launch",
      status: "active",
      members: [scout.id, BotId.make("wren")],
      hidden: false,
      botsOnly: false,
      pinned: false,
      createdAt: at("2026-01-01T00:00:00Z"),
      work,
      forceStop: false,
      answering: [],
      memberWork: [],
    });
    const inRoom = (work: "none" | "running") =>
      offeredReply({ _tag: "room", room: team(work) }, [question, answer]);
    expect(inRoom("running")).toBeNull();
    expect(inRoom("none")).toEqual(offered);
  });

  it("is the harness's guess only after a message that brings none", () => {
    expect(offeredReply(guessing("Thanks"), [question, answer])).toEqual(offered);
    expect(offeredReply(guessing("Thanks"), [question, { ...plain, id: answer.id }])).toEqual({
      text: "Thanks",
      after: answer.id,
    });
    const later = message("2026-11-20T10:02:00Z", author, "Also, lunch moved.");
    expect(offeredReply(guessing("Thanks"), [question, answer, later])).toBeNull();
  });

  it("never stands for a file in the draft", () => {
    const marked = { ...answer, suggestedReply: `See ${FILE_MARK}` };
    expect(offeredReply(inConversation, [question, marked])).toBeNull();
  });

  it("is taken with one space, and with nothing else typed", () => {
    expect([" ", "\u3000"].map(takesSuggestion)).toEqual([true, true]);
    expect(["", "  ", "a", " a", "\n"].map(takesSuggestion)).not.toContain(true);
  });
});
