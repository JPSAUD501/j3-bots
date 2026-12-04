// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type J3Client,
  makeWhatsNew,
  type Readable,
  updatesItself,
  type WhatsNew,
  type WhatsNewView,
  whatsNewStore,
} from "@j3-bots/client-runtime";
import { useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import { loadReleaseNotes, RELEASE_NOTES_VERSIONS } from "@j3-bots/i18n/release-notes";
import { Storage } from "expo-sqlite/kv-store";

// "What's new" on the phone: one per client, kept in the app's storage, as
// the update prompt's "Later" is, with whether it opens by itself.

const SEEN_KEY = "j3:whatsNewSeen";

const made = new WeakMap<J3Client, WhatsNew>();

/**
 * Whether the server updates itself, so What's new leaves its update to the
 * quiet line rather than open by itself (decision 0158).
 */
const quietOf = (client: J3Client): Readable<boolean> => ({
  get: () => updatesItself(client.serverUpdate.view.get()),
  subscribe: client.serverUpdate.view.subscribe,
});

const whatsNewOf = (client: J3Client): WhatsNew => {
  const found = made.get(client);
  if (found !== undefined) return found;
  const whatsNew = makeWhatsNew({
    server: client.serverUpdate.view,
    quiet: quietOf(client),
    versions: RELEASE_NOTES_VERSIONS,
    load: loadReleaseNotes,
    store: whatsNewStore({
      get: () => Storage.getItemSync(SEEN_KEY),
      set: (value) => Storage.setItemSync(SEEN_KEY, value),
    }),
  });
  made.set(client, whatsNew);
  return whatsNew;
};

export function useWhatsNew(): {
  readonly view: WhatsNewView;
  /** The screen showed it, by itself or because the person opened it. */
  readonly open: () => void;
  readonly setOpenAfterUpdate: (on: boolean) => void;
  /** The person opened it, which opening by itself after an update is not. */
  readonly recordUse: () => void;
} {
  const client = useJ3Client();
  const whatsNew = whatsNewOf(client);
  return {
    view: useReadable(whatsNew.view),
    open: whatsNew.open,
    setOpenAfterUpdate: whatsNew.setOpenAfterUpdate,
    recordUse: () =>
      client.recordUsage({ event: "feature.used", properties: { feature: "whats-new" } }),
  };
}
