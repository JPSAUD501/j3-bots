// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MessageOrigin, RoomId } from "@j3-bots/contracts";
import type { SecureRandom } from "effect/crypto";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import {
  type Attributes,
  EnvelopeWriter,
  originAttributes,
  titleOf,
  type WriterClock,
} from "./envelope.ts";
import { NONCE_BYTES, withFreshNonce } from "./nonce.ts";
import type { RoomReadAuthor } from "./roomRead.ts";

/**
 * The result of `search_messages` (decision 0153), framed as an envelope
 * frames what was said: the operator's words in `<message from="user">`,
 * words they forwarded from elsewhere on Telegram and every bot's in a
 * nonce-tagged `data-` block (`docs/prompts/architecture.md#searching-messages`).
 */

/** The most characters a search's result renders to, as a room read's. */
export const MESSAGE_SEARCH_LIMIT = 50_000;

/** Where a message the search found was said. */
export type FoundPlace =
  | { readonly type: "conversation" }
  | { readonly type: "telegram" }
  | {
      readonly type: "room";
      readonly id: RoomId;
      readonly name: string;
      readonly archived: boolean;
    };

/** A message the search found: no file is carried, so files are named only. */
export interface FoundMessage {
  readonly place: FoundPlace;
  readonly author: RoomReadAuthor;
  readonly at: DateTime.Utc;
  readonly text: string;
  readonly files: ReadonlyArray<string>;
  /** Who first wrote the words the operator forwarded on Telegram: they are theirs. */
  readonly forwardedFrom?: MessageOrigin;
}

/** The result of `search_messages`. Its times are given in the operator's zone, as an envelope's. */
export interface MessageSearchResult extends WriterClock {
  readonly query: string;
  /** Best match first. */
  readonly messages: ReadonlyArray<FoundMessage>;
  /** How many better matches the bot skipped (`skip`). */
  readonly skipped: number;
  /** More messages match after those shown. */
  readonly more: boolean;
}

const placeAttributes = (place: FoundPlace): Attributes =>
  place.type === "room"
    ? [
        ["in", "room"],
        ["room", place.id],
        ["room-name", place.name],
        ["archived", place.archived ? "true" : null],
      ]
    : [["in", place.type]];

const writeMessage = (w: EnvelopeWriter, message: FoundMessage): void => {
  const common: Attributes = [
    ...placeAttributes(message.place),
    ["at", w.time(message.at)],
    // One attribute per file: a name may hold any character, a comma too.
    ...message.files.map((name, index): readonly [string, string] => [`file-${index + 1}`, name]),
  ];
  const { author } = message;
  switch (author.type) {
    case "user":
      if (message.forwardedFrom !== undefined) {
        w.data(
          [["source", "forwarded"], ...originAttributes(message.forwardedFrom), ...common],
          message.text,
        );
        return;
      }
      w.block("message", [["from", "user"], ["name", author.name], ...common], message.text);
      return;
    case "you":
      w.data([["source", "search"], ["from", "you"], ...common], message.text);
      return;
    case "teammate":
      w.data(
        [
          ["source", "search"],
          ["from", author.teammate.name],
          ["from-id", author.teammate.id],
          ["title", titleOf(author.teammate)],
          ...common,
        ],
        message.text,
      );
      return;
  }
};

const write = (result: MessageSearchResult, nonce: string) => {
  const w = new EnvelopeWriter(nonce, result);
  w.empty("search", [["query", result.query]]);
  if (result.messages.length === 0) {
    w.line(result.skipped === 0 ? "No message matches." : "No more messages match.");
  } else {
    w.line(
      'The messages that match, best match first; yours are from="you". `in` says where each was said: your conversation with your user, your Telegram conversation with them, or a room.',
    );
    for (const message of result.messages) writeMessage(w, message);
    if (result.more) {
      w.line(
        `More messages match: call again with \`skip\` ${result.skipped + result.messages.length} for the next ones.`,
      );
    }
  }
  return { text: `${w.lines.join("\n")}\n`, nonceUses: w.dataBlocks * 2 };
};

const SIZING_NONCE = "0".repeat(NONCE_BYTES * 2);

/** Whether a result renders within {@link MESSAGE_SEARCH_LIMIT}. */
export const messageSearchFits = (result: MessageSearchResult): boolean =>
  write(result, SIZING_NONCE).text.length <= MESSAGE_SEARCH_LIMIT;

/** A result with a given nonce, twelve lowercase hex characters: for fixed renders only. */
export const renderMessageSearchWithNonce = (result: MessageSearchResult, nonce: string): string =>
  write(result, nonce).text;

/** A result as the bot reads it, with a nonce no content quotes. */
export const renderMessageSearch = (
  result: MessageSearchResult,
): Effect.Effect<string, never, SecureRandom.SecureRandom> =>
  withFreshNonce((nonce) => write(result, nonce));
