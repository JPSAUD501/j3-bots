// SPDX-License-Identifier: AGPL-3.0-or-later

/** An option as it is written, alone or with its value; a value that begins with a dash is not one. */
const OPTION = /^--?[A-Za-z][\w.-]*(=|$)/;

/**
 * The operator's launch arguments a driver takes: all but `refused`, the ones
 * its own could not take back. Each of those goes with the values after it, up
 * to the next option, whether it takes one, several or none.
 */
export const takenArguments = (
  words: ReadonlyArray<string>,
  refused: ReadonlySet<string>,
): ReadonlyArray<string> => {
  let refusing = false;
  return words.filter((word) => {
    if (OPTION.test(word)) refusing = refused.has(word.replace(/=.*$/s, ""));
    return !refusing;
  });
};
