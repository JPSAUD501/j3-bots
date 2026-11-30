// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotAppId } from "@j3-bots/contracts";
import { createFileRoute, notFound } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { AppWindowLive } from "../appWindow/AppWindowLive";
import { desktop } from "../live/desktop";

const decodeApp = Schema.decodeUnknownSync(BotAppId);

/**
 * A bot app in a window of its own: the page of the desktop app's window
 * that shows one app beside the main window (`appWindowPath`). A browser has
 * no such window, and answers this path with "not found".
 */
export const Route = createFileRoute("/app-window/$appId")({
  params: {
    parse: (raw) => ({ appId: decodeApp(raw.appId) }),
    stringify: ({ appId }) => ({ appId }),
  },
  beforeLoad: () => {
    if (desktop === null) throw notFound();
  },
  component: AppWindowRoute,
});

function AppWindowRoute() {
  const { appId } = Route.useParams();
  return desktop === null ? null : <AppWindowLive app={desktop} appId={appId} />;
}
