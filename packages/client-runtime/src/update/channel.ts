// SPDX-License-Identifier: AGPL-3.0-or-later
import type { UpdateChannel } from "@j3-bots/contracts";
import type { Readable } from "../Store.ts";
import type { ServerUpdateView } from "./ServerUpdate.ts";

// One release channel for a server and the apps paired with it. The server
// keeps it (`Settings.updateChannel`), and each app follows it: whenever the
// server says which channel it is on, an app on another one moves to it. An
// app keeps the channel it followed last for when it cannot ask, as while
// it checks for its own update before it reaches the server. Only an app
// the server cannot say a channel to (one that is not paired, or a server
// that predates channels) stays where it is.

/** An app's own update channel, as following the server's sees it. */
export interface AppChannel {
  /**
   * The channel the app follows now; null while it cannot change it, as
   * while a version of its current channel is on its way or installing.
   */
  readonly channel: Readable<UpdateChannel | null>;
  /** Moves the app to `channel`; `channel` reads the change once it holds. */
  readonly setChannel: (channel: UpdateChannel) => void;
}

/** The channel the server says it is on, when it has said one. */
export const serverChannel = (view: ServerUpdateView): UpdateChannel | null =>
  view._tag === "status" && view.status.channel !== "unknown" ? view.status.channel : null;

/**
 * Keeps `app` on the channel `server` says, from now and as either changes,
 * until the function it answers is called. An app that cannot change its
 * channel now moves once it can. A move the app did not take is asked again
 * only once the app's channel reads otherwise, so an app that keeps refusing
 * is not asked over and over.
 */
export const followServerChannel = (
  server: Readable<ServerUpdateView>,
  app: AppChannel,
): (() => void) => {
  let asked: { readonly wanted: UpdateChannel; readonly from: UpdateChannel } | null = null;
  const align = () => {
    const wanted = serverChannel(server.get());
    const now = app.channel.get();
    if (wanted === null || now === null || wanted === now) {
      asked = null;
      return;
    }
    if (asked !== null && asked.wanted === wanted && asked.from === now) return;
    asked = { wanted, from: now };
    app.setChannel(wanted);
  };
  const stopServer = server.subscribe(align);
  const stopApp = app.channel.subscribe(align);
  align();
  return () => {
    stopServer();
    stopApp();
  };
};

/**
 * Keeps `app` on the channel of the server `current` names, from now and
 * as it changes, until the function it answers is called. `current` is the
 * update view of the server the app speaks with now, or null while it
 * speaks with none. Only that server is followed: one the app has left is
 * let go of, so its last word can never pull the app back to its channel.
 */
export const followCurrentServer = (
  current: Readable<Readable<ServerUpdateView> | null>,
  app: AppChannel,
): (() => void) => {
  let followed: { readonly server: Readable<ServerUpdateView>; readonly stop: () => void } | null =
    null;
  const look = () => {
    const server = current.get();
    if (followed?.server === server) return;
    followed?.stop();
    followed = server === null ? null : { server, stop: followServerChannel(server, app) };
  };
  const stopCurrent = current.subscribe(look);
  look();
  return () => {
    stopCurrent();
    followed?.stop();
    followed = null;
  };
};
