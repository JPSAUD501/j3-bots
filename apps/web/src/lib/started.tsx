// SPDX-License-Identifier: AGPL-3.0-or-later
import { Cell, type Readable } from "@j3-bots/client-runtime";
import { useReadable } from "@j3-bots/client-runtime/react";
import type { ReactNode } from "react";

/** Something a page starts once and waits for: on its way, ready, or what stopped it. */
export type Start<A> =
  | { readonly _tag: "starting" }
  | { readonly _tag: "ready"; readonly value: A }
  | { readonly _tag: "failed"; readonly error: unknown };

/** A `Start` that follows `promise`. */
export const startOf = <A,>(promise: Promise<A>): Readable<Start<A>> => {
  const start = new Cell<Start<A>>({ _tag: "starting" });
  promise.then(
    (value) => start.set({ _tag: "ready", value }),
    (error: unknown) => start.set({ _tag: "failed", error }),
  );
  return start;
};

/**
 * What `children` draw with `start`'s value once it is ready, `starting`
 * until then. A start that failed is thrown, for the router's error screen.
 *
 * Read from a store rather than suspended on, so the first screen once it is
 * ready is drawn in one step, however much it holds. A Suspense retry draws it
 * in slices instead, and a store it reads that changes between two of them has
 * React draw it all again before anything shows: on a slow device, the shell
 * drawn from the device's copy of the roster never showed before the server's
 * own, as the socket opened and the server's roster came in while it was
 * being drawn.
 */
export function WhenStarted<A>({
  start,
  starting,
  children,
}: {
  readonly start: Readable<Start<A>>;
  readonly starting: ReactNode;
  readonly children: (value: A) => ReactNode;
}) {
  const now = useReadable(start);
  if (now._tag === "failed") throw now.error;
  return now._tag === "ready" ? children(now.value) : starting;
}
