// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";

// Which passwords Password Checkup calls weak (decision 0176), as Chrome
// does: zxcvbn's score of how many guesses a password takes, 0 to 4, scored
// on its first 40 characters, past which zxcvbn's time grows sharply, and
// weak at 2 or below (`weak_check_utility.cc` in Chromium, **Read** at main
// in December 2026). zxcvbn-ts and its common and English dictionaries load
// on the first check: they are about 2 MB, which no other request needs.

/** A password at this score or below is weak. */
const WEAK_AT_MOST = 2;

/** How much of a password is scored. */
const SCORED_LENGTH = 40;

/** Whether a password is weak; the scorer is loaded once, on the first call. */
export type WeakCheck = (password: string) => boolean;

/** Loads zxcvbn-ts with Chrome's measure: every call after the first gets the same check. */
export const loadWeakCheck: Effect.Effect<WeakCheck> = Effect.promise(async () => {
  const [{ ZxcvbnFactory }, common, english] = await Promise.all([
    import("@zxcvbn-ts/core"),
    import("@zxcvbn-ts/language-common"),
    import("@zxcvbn-ts/language-en"),
  ]);
  const zxcvbn = new ZxcvbnFactory({
    dictionary: { ...common.dictionary, ...english.dictionary },
    graphs: common.adjacencyGraphs,
    translations: english.translations,
    maxLength: SCORED_LENGTH,
  });
  return (password: string) => zxcvbn.check(password).score <= WEAK_AT_MOST;
});
