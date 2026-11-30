// SPDX-License-Identifier: AGPL-3.0-or-later
import { miniAppPlaceOf } from "@j3-bots/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { useI18n } from "../app/context";
import { MiniAppLive } from "../miniApp/MiniAppLive";
import { MiniAppNotice } from "../miniApp/MiniAppPanel";

/**
 * A Mini App (decision 0136): the page Telegram opens in a bot's Telegram
 * conversation, a bot's panel or one of the apps it made, as its query says
 * (`MINI_APP_PAGE`).
 */
export const Route = createFileRoute("/telegram/mini-app")({
  component: MiniAppRoute,
});

function MiniAppRoute() {
  const { t } = useI18n();
  const place = miniAppPlaceOf(new URLSearchParams(window.location.search));
  return place === null ? (
    <MiniAppNotice text={t("miniApp.fromTelegram")} />
  ) : (
    <MiniAppLive place={place} />
  );
}
