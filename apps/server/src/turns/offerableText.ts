// SPDX-License-Identifier: AGPL-3.0-or-later
import { defuseTags } from "@j3-bots/prompts";

/**
 * The longest suggested reply offered, in UTF-16 units: a client shows it
 * whole in the empty composer, and one this long takes about six lines at a
 * phone's width. Longer, it is no reply to take at a glance.
 */
export const MAX_OFFERABLE_LENGTH = 120;

/** A suggested reply as the composer would take it, on one line, or null when it cannot be offered. */
export const offerableText = (text: string): string | null => {
  const line = text.trim().replace(/\s+/g, " ");
  if (line.length === 0 || line.length > MAX_OFFERABLE_LENGTH) return null;
  // Something the operator would type never reads as the envelope the bot
  // was woken with: such a text imitates the server, not the operator.
  return defuseTags(line) === line ? line : null;
};
