// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReaderLook } from "@j3-bots/desktop-bridge/reader";
import { useSyncExternalStore } from "react";
import { desktopReader } from "../../../live/desktopReader";

// How reader mode's articles look, as the app keeps it: asked for as the
// controls first show, and told again each time a window sets it, so every
// window's controls say the same.

/** The look the app said last; `null` before it answers. */
let current: ReaderLook | null = null;
/** Each look the app tells, so an answer asked for before it does not undo it. */
let told = 0;
const listeners = new Set<() => void>();
let stopListening: (() => void) | null = null;

const changed = (look: ReaderLook) => {
  told += 1;
  current = look;
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (stopListening === null && desktopReader !== null) {
    stopListening = desktopReader.onLook(changed);
    const asked = told;
    void desktopReader.lookNow().then((look) => {
      if (look !== null && told === asked) changed(look);
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || stopListening === null) return;
    stopListening();
    stopListening = null;
  };
};

/** The look the articles have; `null` until the app says. */
export const useReaderLook = (): ReaderLook | null =>
  useSyncExternalStore(subscribe, () => current);

/** Has every article look so, in every window, and the app keep it. */
export function setReaderLook(look: ReaderLook) {
  desktopReader?.look(look);
  changed(look);
}
