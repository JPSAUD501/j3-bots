// SPDX-License-Identifier: AGPL-3.0-or-later
import { noteError } from "./held.ts";

// The errors nothing in the app handled. In a release React Native ends the
// app on one, whatever the person was doing. A press or a timer that failed
// leaves the rest as it was, as it does in a web page, and what fails to draw
// has its own boundary (Broke.tsx): so once a screen is up, the error is noted
// and the app goes on. Before that nothing would ever show, and the app ends.

let up = false;
/** A screen is drawn: from now on an error no longer ends the app. */
export const appIsUp = (): void => {
  up = true;
};

interface RejectionTracker {
  readonly enablePromiseRejectionTracker: (options: {
    readonly allRejections: boolean;
    readonly onUnhandled: (id: number, error: unknown) => void;
  }) => void;
}
/** Hermes' own, which React Native turns on only in development and types as an empty object. */
const tracksRejections = (hermes: unknown): hermes is RejectionTracker =>
  typeof hermes === "object" &&
  hermes !== null &&
  "enablePromiseRejectionTracker" in hermes &&
  typeof hermes.enablePromiseRejectionTracker === "function";

// In development React Native shows each one over the app.
if (!__DEV__) {
  const endApp = ErrorUtils.getGlobalHandler();
  ErrorUtils.setGlobalHandler((error: unknown, isFatal) => {
    const ends = isFatal === true && !up;
    noteError(error, ends ? "fatal" : "defect");
    if (ends) endApp(error, isFatal);
    else {
      // @effect-diagnostics-next-line globalConsole:off
      console.warn("J3 Bots met an error it goes on from", error);
    }
  });
  const hermes: unknown = HermesInternal;
  if (tracksRejections(hermes)) {
    hermes.enablePromiseRejectionTracker({
      allRejections: true,
      onUnhandled: (_id, error) => noteError(error, "defect"),
    });
  }
}
