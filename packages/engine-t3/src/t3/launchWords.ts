// SPDX-License-Identifier: AGPL-3.0-or-later

/** What parts two words of a launch line. */
const SPACE = /[ \t\n\r\f\v]/;
/** What a backslash keeps as it is, outside quotes and inside double ones; before anything else it is itself. */
const ESCAPED = /[\s'"]/;
const ESCAPED_IN_QUOTES = /["\\$`]/;

/**
 * The words of an operator's launch arguments, one line, as the engine
 * splits it for the harnesses it starts: spaces part them, single and double
 * quotes hold them together, and a backslash is itself except before a space
 * or a quote, so a Windows path needs no doubling. **Read** at `64fe9a6`,
 * `packages/shared/src/cliArgs.ts` (`tokenizeCliArgs`).
 */
export const launchWords = (line: string): ReadonlyArray<string> => {
  const words: Array<string> = [];
  /** The word being read; null between two, since quotes may hold an empty one. */
  let word: string | null = null;
  let quote: string | null = null;
  for (let at = 0; at < line.length; at++) {
    const char = line.charAt(at);
    const next = line.charAt(at + 1);
    if (quote !== null && char === quote) {
      quote = null;
    } else if (
      char === "\\" &&
      quote !== "'" &&
      (quote === null ? ESCAPED : ESCAPED_IN_QUOTES).test(next)
    ) {
      word = (word ?? "") + next;
      at++;
    } else if (quote !== null) {
      word = (word ?? "") + char;
    } else if (char === "'" || char === '"') {
      quote = char;
      word ??= "";
    } else if (!SPACE.test(char)) {
      word = (word ?? "") + char;
    } else if (word !== null) {
      words.push(word);
      word = null;
    }
  }
  if (word !== null) words.push(word);
  return words;
};
