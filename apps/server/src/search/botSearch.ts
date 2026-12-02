// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId, Room, RoomId } from "@j3-bots/contracts";
import {
  type FoundMessage,
  type FoundPlace,
  messageSearchFits,
  type MessageSearchResult,
  renderMessageSearch,
  type TeammateRef,
} from "@j3-bots/prompts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { BotStore } from "../bots/BotStore.ts";
import type { Entries } from "../entries/Entries.ts";
import type { Rooms } from "../rooms/Rooms.ts";
import type { SettingsStore } from "../settings/SettingsStore.ts";
import { longestFitting, operatorZone } from "../turns/envelopes.ts";
import type { MessageSearch } from "./MessageSearch.ts";

/**
 * `search_messages` (decision 0153): a bot searches what it can read, as
 * `read_room` reads, and nothing else: its own conversation and Telegram
 * conversation, and the rooms it is a member of, archived or not. The
 * messages found go as many as fit within `MESSAGE_SEARCH_LIMIT`, best match
 * first, framed as an envelope frames what was said.
 */
export const botSearch = (services: {
  readonly search: MessageSearch["Service"];
  readonly entries: Entries["Service"];
  readonly bots: BotStore["Service"];
  readonly rooms: Rooms["Service"];
  readonly settings: SettingsStore["Service"];
}) => {
  const { search, entries, bots, rooms, settings } = services;

  /** A teammate as an envelope names them, also once they were deleted. */
  const teammateRef = Effect.fn("botSearch.teammateRef")(function* (botId: BotId) {
    return Option.match(yield* bots.find(botId), {
      onNone: (): TeammateRef => ({ id: botId, name: "A former teammate", title: "" }),
      onSome: ({ bot }): TeammateRef => ({
        id: bot.id,
        name: bot.profile.name,
        title: bot.profile.title,
      }),
    });
  });

  return Effect.fn("botSearch")(function* (
    botId: BotId,
    input: { readonly query: string; readonly count: number; readonly skip: number },
  ) {
    const memberOf = (yield* rooms.ofBot(botId)).filter((room) => room.members.includes(botId));
    const byId = new Map<RoomId, Room>(memberOf.map((room) => [room.id, room]));
    const page = yield* search.search({
      query: input.query,
      scope: { _tag: "bot", botId, roomIds: [...byId.keys()] },
      offset: input.skip,
      limit: input.count,
    });
    const { operatorName } = yield* settings.get;
    const found: Array<FoundMessage> = [];
    for (const hit of page.hits) {
      const stored = yield* entries.find(hit.entryId);
      if (Option.isNone(stored) || stored.value.entry._tag !== "message") continue;
      const message = stored.value.entry;
      let place: FoundPlace;
      if (hit.target._tag === "room") {
        const room = byId.get(hit.target.roomId);
        if (room === undefined) continue;
        place = {
          type: "room",
          id: room.id,
          name: room.name,
          archived: room.status === "archived",
        };
      } else {
        place = { type: hit.target._tag };
      }
      const author: FoundMessage["author"] =
        message.author._tag !== "bot"
          ? { type: "user", name: operatorName }
          : message.author.botId === botId
            ? { type: "you" }
            : { type: "teammate", teammate: yield* teammateRef(message.author.botId) };
      found.push({
        place,
        author,
        at: message.createdAt,
        text: message.text,
        files: message.attachments.map((file) => file.name),
        ...(message.forwardedFrom === undefined ? {} : { forwardedFrom: message.forwardedFrom }),
      });
    }
    const base = {
      at: yield* DateTime.now,
      timeZone: yield* operatorZone(settings),
      query: input.query,
      skipped: input.skip,
    };
    const resultOf = (count: number): MessageSearchResult => ({
      ...base,
      messages: found.slice(0, count),
      more: page.more || count < found.length,
    });
    const shown =
      found.length === 0
        ? 0
        : longestFitting(found.length, (count) => messageSearchFits(resultOf(count)));
    return yield* renderMessageSearch(resultOf(shown)).pipe(
      Effect.provide(SecureRandom.layerWebCrypto),
    );
  });
};
