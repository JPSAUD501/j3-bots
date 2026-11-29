// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppChannel,
  followCurrentServer,
  type Readable,
  type ServerUpdateView,
} from "@j3-bots/client-runtime";
import type { UpdateChannel } from "@j3-bots/contracts";
import type { Session } from "../session.ts";
import { type AppUpdate, type AppUpdateState, appUpdate } from "./appUpdate.ts";

// The phone updates on the channel of the server it speaks with. Only the
// client the session has open is followed, so a server the phone left (whose
// client keeps its last status after it is let go of) never pulls it back.

/**
 * Whether a version of the phone's current channel is on its way or being
 * installed, so a move now would install the other channel's build anyway.
 */
const underWay = (state: AppUpdateState): boolean =>
  state._tag === "downloading" || state._tag === "verifying" || state._tag === "installing";

/** The phone's channel as following the server sees it: null while a version is under way. */
const phoneChannel = (app: AppUpdate): AppChannel => {
  const channel: Readable<UpdateChannel | null> = {
    get: () => (underWay(app.state.get()) ? null : app.channel.get()),
    subscribe: (listener) => {
      const stopState = app.state.subscribe(listener);
      const stopChannel = app.channel.subscribe(listener);
      return () => {
        stopState();
        stopChannel();
      };
    },
  };
  return { channel, setChannel: app.setChannel };
};

/** Keeps the phone, where it updates itself, on its server's channel for as long as the app runs. */
export const keepServerChannel = (session: Session): void => {
  if (appUpdate === null) return;
  const server: Readable<Readable<ServerUpdateView> | null> = {
    get: () => {
      const state = session.state.get();
      return state._tag === "open" ? state.client.serverUpdate.view : null;
    },
    subscribe: session.state.subscribe,
  };
  followCurrentServer(server, phoneChannel(appUpdate));
};
