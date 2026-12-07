// SPDX-License-Identifier: AGPL-3.0-or-later
import { addressOf } from "@j3-bots/browser";
import { searchUrl } from "@j3-bots/desktop-bridge";

// What the person typed in the address bar: an address to open, or words to
// search for, as an ordinary browser reads it.

/** Hosts that need no dot to be an address: this machine's own. */
const LOOPBACK = /^(?:localhost|.+\.localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/** The search for `text` with the engine whose search's address is `engine`, `%s` for the words. */
export const searchFor = (engine: string, text: string): string => searchUrl(engine, text.trim());

/**
 * The address typed in `input`, as an ordinary browser reads it: an `http:`
 * or `https:` address as typed, and a host with a dot (or this machine's)
 * with its scheme added. Null for anything else, words with spaces or a
 * single word, which are searched for.
 */
export const addressTyped = (input: string): string | null => {
  const text = input.trim();
  const address = /\s/.test(text) ? undefined : addressOf(text);
  if (address === undefined) return null;
  const typedScheme = /^https?:\/\//i.test(text);
  const { hostname } = new URL(address);
  return typedScheme || hostname.includes(".") || LOOPBACK.test(hostname) ? address : null;
};

/** The address a tab opens for `input`: the address typed, or the search for it with `engine`. */
export const typedAddress = (input: string, engine: string): string =>
  addressTyped(input) ?? searchFor(engine, input);
