// SPDX-License-Identifier: AGPL-3.0-or-later

// The errors of the page's own code, for usage data. What reduces and keeps
// one is no part of the first load (./held.ts); the error itself stays on the
// console, where the browser puts it.

let noting = 0;
/** Whether a script asked for now may be what keeps a report, which is not worth loading the page again. */
export const isNotingError = (): boolean => noting > 0;

/** Keeps a report of `error`, which nothing on the page dealt with or a broken screen hides. */
export const noteError = (error: unknown): void => {
  noting += 1;
  import("./held")
    .then(
      ({ holdError }) => holdError(error),
      // Offline, or a build replaced since: the report is lost, and nothing else.
      () => undefined,
    )
    .finally(() => (noting -= 1));
};

/** Notes every error nothing on the page catches. */
export const listenForErrors = (): void => {
  window.addEventListener("error", ({ error }) => noteError(error));
  window.addEventListener("unhandledrejection", ({ reason }) => noteError(reason));
};
