// SPDX-License-Identifier: AGPL-3.0-or-later
import { MAX_SUGGESTED_REPLY_LENGTH } from "@j3-bots/contracts";
import { defuseTags } from "@j3-bots/prompts";

/** A suggested reply as the composer would take it, on one line, or null when it cannot be offered. */
export const offerableText = (text: string): string | null => {
  const line = text.trim().replace(/\s+/g, " ");
  if (line.length === 0 || line.length > MAX_SUGGESTED_REPLY_LENGTH) return null;
  // Something the operator would type never reads as the envelope the bot
  // was woken with: such a text imitates the server, not the operator.
  return defuseTags(line) === line ? line : null;
};
