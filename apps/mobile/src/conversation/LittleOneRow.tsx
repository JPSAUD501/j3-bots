// SPDX-License-Identifier: AGPL-3.0-or-later
import { littleOneState } from "@j3-bots/client-runtime/presentation";
import { littleOneText } from "@j3-bots/client-runtime/wording";
import type { Avatar, BotId, LittleOne } from "@j3-bots/contracts";
import { useNavigation } from "@react-navigation/native";
import { ChevronRight } from "lucide-react-native";
import { View } from "react-native";
import { Icon } from "../components/Icon.tsx";
import { useI18n } from "../i18n.ts";
import type { Navigation } from "../navigation.tsx";
import { PressScale } from "../press.tsx";
import { Text } from "../text.tsx";
import { StillLittle } from "./LittleOnes.tsx";
import { LiveMark } from "./LiveMark.tsx";

/**
 * A little one in a list, still: its face, grey for one that failed, its few
 * words and how it stands. One whose history can be read opens it. A turn's
 * steps list its little ones so, and a history the ones it handed work to.
 */
export function LittleOneRow({
  one,
  avatar,
  botId,
}: {
  readonly one: LittleOne;
  readonly avatar: Avatar | null;
  readonly botId: BotId;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const navigation = useNavigation<Navigation>();
  const text = littleOneText(one, i18n);
  const state = littleOneState(one);
  const drawn = (
    <>
      {avatar !== null && <StillLittle avatar={avatar} failed={state === "failed"} />}
      <View className="min-w-0 flex-1">
        <Text
          numberOfLines={2}
          className={`text-sm ${state === "failed" ? "text-muted-foreground" : "text-foreground"}`}
        >
          {text}
        </Text>
        {state === "failed" && (
          <Text className="text-xs text-muted-foreground">{t("littleOnes.failed")}</Text>
        )}
      </View>
      {state === "working" && <LiveMark />}
    </>
  );
  if (one.opens !== true) {
    return (
      <View accessible className="min-h-11 flex-row items-center gap-2.5 py-1.5">
        {drawn}
      </View>
    );
  }
  return (
    <PressScale
      depth="row"
      accessibilityRole="button"
      accessibilityLabel={t("littleOne.open", { label: text })}
      onPress={() => navigation.push("littleOne", { littleOneId: one.id, botId, label: one.label })}
      className="-mx-2 min-h-11 flex-row items-center gap-2.5 rounded-md px-2 py-1.5 active:bg-muted"
    >
      {drawn}
      <Icon icon={ChevronRight} size={14} color="accent-muted-foreground" />
    </PressScale>
  );
}
