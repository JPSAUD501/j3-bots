// SPDX-License-Identifier: AGPL-3.0-or-later
import { View } from "react-native";
import { PIN_MARGIN } from "./appParts.tsx";
import { useAppStage } from "./AppStage.tsx";
import { FullScreenBotApp, PinnedBotApp } from "./BotAppCard.tsx";
import { FullScreenConnectorApp, PinnedConnectorApp } from "./ConnectorAppCard.tsx";

/**
 * The app shown other than in the reply, a connector's or a bot's, over the
 * conversation's list: full screen, between the conversation's header and
 * its composer, with the bot's new reply over its lower part; or pinned at
 * the top while the conversation scrolls under it.
 */
export function StagedApp({ bottom }: { readonly bottom: number }) {
  const { staged } = useAppStage();
  if (staged === null) return null;
  const key = staged._tag === "connector" ? staged.app.viewId : staged.app.id;
  return staged.mode === "fullscreen" ? (
    <View
      style={{ position: "absolute", top: 0, left: 0, right: 0, bottom }}
      className="bg-background"
    >
      {staged._tag === "connector" ? (
        <FullScreenConnectorApp key={key} app={staged.app} />
      ) : (
        <FullScreenBotApp key={key} app={staged.app} />
      )}
    </View>
  ) : (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", top: PIN_MARGIN, left: PIN_MARGIN, right: PIN_MARGIN }}
      className="items-center"
    >
      {staged._tag === "connector" ? (
        <PinnedConnectorApp key={key} app={staged.app} />
      ) : (
        <PinnedBotApp key={key} app={staged.app} />
      )}
    </View>
  );
}
