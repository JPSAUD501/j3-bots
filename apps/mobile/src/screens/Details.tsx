// SPDX-License-Identifier: AGPL-3.0-or-later
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useLayoutEffect } from "react";
import { View } from "react-native";
import { Connecting } from "../components/ConnectionLine.tsx";
import { Gone } from "../conversation/ConversationView.tsx";
import { BotDetails } from "../details/BotDetails.tsx";
import { RoomDetails } from "../details/RoomDetails.tsx";
import { useI18n } from "../i18n.ts";
import type { DetailsPlace, Screens } from "../navigation.tsx";
import { useRosterItem } from "./rosterItem.ts";

/** What each page of a bot's details is titled. */
const detailsTitles = {
  main: "conversation.details",
  settings: "details.settings",
  routines: "details.routines",
  apps: "details.apps",
  teammates: "pairs.teammates",
  files: "details.files",
  members: "room.membersTitle",
} as const satisfies Record<DetailsPlace | "main", string>;

/**
 * A bot's or room's details, titled "Details": the profile under the title
 * names who. A page of a bot's under the first is titled by what it shows.
 */
export function DetailsScreen({ navigation, route }: NativeStackScreenProps<Screens, "details">) {
  const { t } = useI18n();
  const found = useRosterItem(route.params.item);
  const page = route.params.page ?? "main";
  const title = t(detailsTitles[page]);
  useLayoutEffect(() => {
    navigation.setOptions({ title });
  }, [navigation, title]);
  if (found._tag === "loading") return <Connecting />;
  if (found._tag === "gone") {
    return (
      <View className="flex-1 bg-background">
        <Gone onBack={() => navigation.popTo("roster")} />
      </View>
    );
  }
  if (found.item._tag === "room") {
    return <RoomDetails room={found.item.room} members={page === "members"} />;
  }
  // A bot has no members' page: one asked for shows its details' first page.
  return (
    <BotDetails
      bot={found.item.bot}
      telegram={found.item.telegram}
      page={page === "members" ? "main" : page}
    />
  );
}
