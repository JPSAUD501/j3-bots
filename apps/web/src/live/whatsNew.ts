// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type J3Client,
  makeWhatsNew,
  type Readable,
  updatesItself,
  type WhatsNew,
  whatsNewStore,
} from "@j3-bots/client-runtime";
import { useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import { loadReleaseNotes, RELEASE_NOTES_VERSIONS } from "@j3-bots/i18n/release-notes";
import type { WhatsNewIntents } from "../components/WhatsNew";
import { desktopUpdateStatus } from "./appUpdate";
import { desktop } from "./desktop";

// "What's new" on the web and in the desktop app: one per client, kept in
// this browser's storage, as the update prompt's "Later" is, with whether it
// opens by itself after an update.

/**
 * Whether updates come by themselves, so What's new leaves the update to its
 * quiet line instead of opening (decision 0158): the server's own, or, for
 * the server the desktop app runs in local mode, the app's.
 */
const quietOf = (j3: J3Client): Readable<boolean> => ({
  get: () =>
    desktop?.mode === "local"
      ? desktopUpdateStatus.get()?.automatic === true
      : updatesItself(j3.serverUpdate.view.get()),
  subscribe: (listener) => {
    const stopServer = j3.serverUpdate.view.subscribe(listener);
    const stopApp = desktopUpdateStatus.subscribe(listener);
    return () => {
      stopServer();
      stopApp();
    };
  },
});

const SEEN_KEY = "j3:whatsNewSeen";

const made = new WeakMap<J3Client, WhatsNew>();

const whatsNewOf = (j3: J3Client): WhatsNew => {
  const found = made.get(j3);
  if (found !== undefined) return found;
  const whatsNew = makeWhatsNew({
    server: j3.serverUpdate.view,
    quiet: quietOf(j3),
    versions: RELEASE_NOTES_VERSIONS,
    load: loadReleaseNotes,
    store: whatsNewStore({
      get: () => window.localStorage.getItem(SEEN_KEY),
      set: (value) => window.localStorage.setItem(SEEN_KEY, value),
    }),
  });
  made.set(j3, whatsNew);
  return whatsNew;
};

export function useWhatsNew(): WhatsNewIntents {
  const j3 = useJ3Client();
  const whatsNew = whatsNewOf(j3);
  return {
    view: useReadable(whatsNew.view),
    open: () => {
      whatsNew.open();
      j3.recordUsage({ event: "feature.used", properties: { feature: "whats-new" } });
    },
    openedItself: whatsNew.open,
    setOpenAfterUpdate: whatsNew.setOpenAfterUpdate,
  };
}
