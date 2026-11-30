// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";
import type { Readable } from "../Store.ts";

// Reading a `Readable` in React, apart from the rest of the hooks so a page
// that needs only this, as a Telegram Mini App does, imports nothing else of
// them.

export const useReadable = <A>(readable: Readable<A>): A =>
  useSyncExternalStore(readable.subscribe, readable.get, readable.get);

/** Part of a `Readable`. `select` must return a value already held, never a new object. */
export const useSelected = <A, B>(readable: Readable<A>, select: (value: A) => B): B => {
  const get = () => select(readable.get());
  return useSyncExternalStore(readable.subscribe, get, get);
};
