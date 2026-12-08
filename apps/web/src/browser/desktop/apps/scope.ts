// SPDX-License-Identifier: AGPL-3.0-or-later

/** Whether `url` is among an installed app's addresses, its `scope`: of its origin, and under its path. */
export const inAppScope = (url: string, scope: string): boolean => {
  const at = URL.parse(url);
  const of = URL.parse(scope);
  return (
    at !== null && of !== null && at.origin === of.origin && at.pathname.startsWith(of.pathname)
  );
};
