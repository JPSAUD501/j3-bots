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
import { at, bot, message, preview } from "../../test/fixtures.ts";
import { FILE_MARK } from "../files/placed.ts";
import type { ConversationItem, OutgoingMessage } from "../stores/Conversations.ts";
import { draftTakesReply, offeredReply, takesSuggestion } from "./suggestedReply.ts";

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

const inConversation = { _tag: "bot", bot: scout, lastEntry: null } as const;
const guessing = (text: string) =>
  ({
    _tag: "bot",
    bot: { ...scout, suggestedReply: { text, after: answer.id } },
    lastEntry: null,
  }) as const;
/** What the server answered the conversation holds. */
const holding = (...items: ReadonlyArray<ConversationItem>) => ({
  answered: true,
  stale: false,
  items,
});
const offered = { text: "Yes, move it", after: answer.id };

describe("the reply the composer offers", () => {
  it("is the bot's own, past the work of its answer, and gone once anything newer is said", () => {
    expect(offeredReply(inConversation, holding(question, answer))).toEqual(offered);
    expect(offeredReply(inConversation, holding(question, answer, fold))).toEqual(offered);

    expect(offeredReply(inConversation, holding(question, answer, sending))).toBeNull();
    const later = message("2026-11-20T10:02:00Z", author, "Also, lunch moved.");
    expect(offeredReply(inConversation, holding(question, answer, later))).toBeNull();
  });

  it("waits for whoever is at work to finish, in a conversation and in a room", () => {
    const since = (iso: string, routine?: { readonly said: EntryId | null }) =>
      offeredReply(
        {
          ...inConversation,
          bot: bot("Scout", {
            _tag: "thinking",
            since: at(iso),
            stalled: false,
            typing: false,
            retrying: false,
            ...(routine === undefined ? {} : { routine }),
          }),
        },
        holding(question, answer),
      );
    expect(since("2026-11-20T10:00:01Z")).toBeNull();
    // A turn it started since, as for a room, does not take the reply away and bring it back.
    expect(since("2026-11-20T10:05:00Z")).toEqual(offered);
    // Nor does a routine at work beside the conversation since before the answer, unless it gave it.
    expect(since("2026-11-20T09:50:00Z", { said: null })).toEqual(offered);
    expect(since("2026-11-20T09:50:00Z", { said: answer.id })).toBeNull();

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
      offeredReply({ _tag: "room", room: team(work), lastEntry: null }, holding(question, answer));
    expect(inRoom("running")).toBeNull();
    expect(inRoom("none")).toEqual(offered);
  });

  it("is the harness's guess only after a message that brings none", () => {
    expect(offeredReply(guessing("Thanks"), holding(question, answer))).toEqual(offered);
    expect(
      offeredReply(guessing("Thanks"), holding(question, { ...plain, id: answer.id })),
    ).toEqual({
      text: "Thanks",
      after: answer.id,
    });
    const later = message("2026-11-20T10:02:00Z", author, "Also, lunch moved.");
    expect(offeredReply(guessing("Thanks"), holding(question, answer, later))).toBeNull();
  });

  it("is none after what the device kept, or held offline, once more was said", () => {
    const held = holding(question, answer);
    expect(offeredReply(inConversation, { ...held, answered: false })).toBeNull();

    const listed = (kind: "message" | "notice") => ({
      ...inConversation,
      lastEntry: {
        ...preview("2026-11-20T10:02:00Z", kind, "Also, lunch moved.", author),
        order: EntryOrder.make(answer.order + 1),
      },
    });
    expect(offeredReply(listed("message"), held)).toBeNull();
    expect(offeredReply(listed("notice"), held)).toEqual(offered);
    // Offline, more may have been said before the notice the conversation does not hold.
    expect(offeredReply(listed("notice"), { ...held, stale: true })).toBeNull();
    expect(offeredReply(inConversation, { ...held, stale: true })).toEqual(offered);
  });

  it("goes in a draft that replies to its message, and in none that quotes another", () => {
    const replyingTo = (entry: MessageEntry) => ({
      text: "",
      files: [],
      quotes: [
        {
          entryId: entry.id,
          author,
          saidAt: entry.createdAt,
          quoted: { _tag: "message", opening: entry.text, more: false } as const,
        },
      ],
    });
    expect(draftTakesReply({ text: "", files: [], quotes: [] }, offered)).toBe(true);
    expect(draftTakesReply(replyingTo(answer), offered)).toBe(true);
    expect(draftTakesReply(replyingTo(question), offered)).toBe(false);
  });

  it("never stands for a file in the draft", () => {
    const marked = { ...answer, suggestedReply: `See ${FILE_MARK}` };
    expect(offeredReply(inConversation, holding(question, marked))).toBeNull();
  });

  it("is taken with one space, and with nothing else typed", () => {
    expect([" ", "\u3000"].map(takesSuggestion)).toEqual([true, true]);
    expect(["", "  ", "a", " a", "\n"].map(takesSuggestion)).not.toContain(true);
  });
});
