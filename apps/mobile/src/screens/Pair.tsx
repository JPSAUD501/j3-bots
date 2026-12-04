// SPDX-License-Identifier: AGPL-3.0-or-later
import { pairOrder, pairTitle } from "@j3-bots/client-runtime/wording";
import type { PairBotIds } from "@j3-bots/contracts";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Ellipsis } from "lucide-react-native";
import { type ComponentRef, useRef, useState } from "react";
import { View } from "react-native";
import { AvatarStack } from "../components/avatar/BotAvatar.tsx";
import { Menu, type MenuAnchor } from "../components/Menu.tsx";
import { HeaderButton, ScreenHeader } from "../components/ScreenHeader.tsx";
import { PairView } from "../conversation/PairView.tsx";
import type { Screens } from "../navigation.tsx";
import { useBots, usePresentation } from "../presentation.tsx";
import { usePairMenu } from "./pairMenu.ts";

type Props = NativeStackScreenProps<Screens, "pair">;

/**
 * The teammate conversation of two bots, on its own screen: read here, never
 * written to. Its header names both, and its menu leads to each bot's own
 * conversation and to a room with both.
 */
export function PairScreen({ navigation, route }: Props) {
  const { botIds, at } = route.params;
  return (
    <View className="flex-1 bg-background">
      <PairHeader botIds={botIds} onBack={navigation.goBack} />
      <PairView botIds={botIds} at={at} />
    </View>
  );
}

/** Both bots' faces side by side, their names, and the menu. */
function PairHeader({
  botIds,
  onBack,
}: {
  readonly botIds: PairBotIds;
  readonly onBack: () => void;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const bots = useBots();
  const title = pairTitle(botIds, ctx);
  const members = pairOrder(botIds, ctx).flatMap((id) => {
    const bot = bots.get(id);
    return bot === undefined ? [] : [{ id, avatar: bot.profile.avatar }];
  });
  const entries = usePairMenu(botIds);
  const button = useRef<ComponentRef<typeof View>>(null);
  const [menuAt, setMenuAt] = useState<MenuAnchor | null>(null);
  const menuLabel = t("roster.menu", { name: title });
  return (
    <>
      <ScreenHeader
        title={title}
        picture={<AvatarStack size={32} members={members} />}
        onBack={onBack}
        backLabel={t("pairs.back")}
        actions={
          entries.length > 0 && (
            <HeaderButton
              ref={button}
              icon={Ellipsis}
              label={menuLabel}
              onPress={() =>
                button.current?.measureInWindow((x, y, width, height) =>
                  setMenuAt({ x, y, width, height }),
                )
              }
            />
          )
        }
      />
      <Menu anchor={menuAt} onClose={() => setMenuAt(null)} label={menuLabel} entries={entries} />
    </>
  );
}
