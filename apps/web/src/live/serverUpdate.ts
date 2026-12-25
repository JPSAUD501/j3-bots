// SPDX-License-Identifier: AGPL-3.0-or-later
import { isRunning } from "@j3-bots/client-runtime";
import { useJ3Client, useServerUpdate, useServerUpdateEnded } from "@j3-bots/client-runtime/react";
import { channelOf } from "@j3-bots/release";
import * as Option from "effect/Option";
import { useMemo } from "react";
import type { DesktopUpdate, RemoteServerUpdate, UpdateChannelSetting } from "../shell/data";

/**
 * Updating the server this page is connected to, as the shared client
 * follows it: what it says, an update under way through its restart, and
 * how one this device saw ended.
 */
export function useRemoteServerUpdate(): RemoteServerUpdate {
  const { serverUpdate } = useJ3Client();
  const view = useServerUpdate();
  const ended = useServerUpdateEnded();
  return useMemo(
    () => ({
      view,
      ended,
      dismissEnded: serverUpdate.dismissEnded,
      refresh: serverUpdate.refresh,
      check: () => serverUpdate.check().then(() => undefined),
      setChannel: (channel) =>
        serverUpdate.setChannel(channel).then((answer) => (answer === "done" ? channel : null)),
      start: serverUpdate.start,
    }),
    [serverUpdate, view, ended],
  );
}

/**
 * The one release channel Settings shows: the server's, which the desktop
 * app follows too (`followServerChannel`), from what the server said last.
 * It says a nightly version waits for a newer stable release when the
 * server runs one on the stable channel, or this app does. None while the
 * server has not said its channel.
 */
export const channelSetting = (
  server: RemoteServerUpdate,
  app: DesktopUpdate | undefined,
): UpdateChannelSetting | undefined => {
  const { view } = server;
  const status = view._tag === "status" ? view.status : view._tag === "unread" ? null : view.last;
  if (status === null || status.channel === "unknown") return undefined;
  const { channel } = status;
  const appVersion = app?.status.current ?? null;
  const appOnNightly = appVersion !== null && Option.getOrNull(channelOf(appVersion)) === "nightly";
  return {
    channel,
    setChannel: server.setChannel,
    disabled: view._tag !== "status" || isRunning(view.status.state),
    waitingForStable: status.waitingForStable
      ? status.current.version
      : channel === "stable" && appOnNightly
        ? appVersion
        : null,
  };
};
