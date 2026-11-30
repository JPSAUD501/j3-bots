// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Whether extension version `version` is older than `than`, as a browser
 * orders them: up to four dot-separated numbers, a missing one counting as
 * 0. A version that is not one never counts as older.
 */
export const isOlder = (version: string, than: string): boolean => {
  const parts = (text: string) => {
    const split = text.split(".");
    return split.length <= 4 && split.every((part) => /^\d{1,9}$/.test(part))
      ? split.map(Number)
      : undefined;
  };
  const a = parts(version);
  const b = parts(than);
  if (a === undefined || b === undefined) return false;
  for (let at = 0; at < 4; at++) {
    const difference = (a[at] ?? 0) - (b[at] ?? 0);
    if (difference !== 0) return difference < 0;
  }
  return false;
};
