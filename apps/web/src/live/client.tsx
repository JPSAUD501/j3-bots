// SPDX-License-Identifier: AGPL-3.0-or-later
import { createJ3Client, type J3Client, type Readable } from "@j3-bots/client-runtime";
import { J3ClientProvider } from "@j3-bots/client-runtime/react";
import type { ReactNode } from "react";
import { type Start, startOf, WhenStarted } from "../lib/started";
import { desktop } from "./desktop";
import { makePlatform } from "./platform";

/**
 * The server this page talks to: the one that serves it in a browser, the one
 * the operator named in the desktop app. `null` in the desktop app until they
 * have named one.
 */
export const server = desktop === null ? new URL(window.location.origin) : desktop.server;

let started: Readable<Start<J3Client>> | null = null;

/**
 * `children`, with the page's one client, made on first use; `starting`
 * until it is ready. Its first screen is drawn in one step (`WhenStarted`).
 */
export function StartedClientProvider({
  origin,
  starting,
  children,
}: {
  readonly origin: URL;
  readonly starting: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <WhenStarted
      start={(started ??= startOf(createJ3Client(makePlatform(origin))))}
      starting={starting}
    >
      {(client) => <J3ClientProvider client={client}>{children}</J3ClientProvider>}
    </WhenStarted>
  );
}
