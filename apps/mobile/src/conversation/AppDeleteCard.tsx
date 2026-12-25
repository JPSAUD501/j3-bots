// SPDX-License-Identifier: AGPL-3.0-or-later
import { useJ3Client } from "@j3-bots/client-runtime/react";
import type { BotAppDeleteEntry } from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import { Trash2 } from "lucide-react-native";
import { View } from "react-native";
import { AppTile } from "../apps/parts.tsx";
import { useI18n } from "../i18n.ts";
import { useApps, useBotProfiles } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { Button } from "../ui.tsx";
import { CardFrame, useOutcomeFocus, useSubmitting, useTold } from "./CardFrame.tsx";

/** What a closed card says, by how it closed. */
const CLOSED: Record<Exclude<BotAppDeleteEntry["status"], "pending">, KeyWith<"name">> = {
  deleted: "appDelete.deleted",
  declined: "appDelete.declined",
  withdrawn: "appDelete.withdrawn",
};

/**
 * A bot asks before it deletes an app (decision 0131), in the words the Apps
 * screen asks in: Delete deletes it, its records and every version; Keep it
 * leaves it. Once answered, here or elsewhere, or once the app is deleted
 * another way, the card says how it ended, quietly.
 */

export function AppDeleteCard({ entry }: { readonly entry: BotAppDeleteEntry }) {
  const { t } = useI18n();
  const client = useJ3Client();
  const told = useTold();
  const submitting = useSubmitting(entry.id);
  const pending = entry.status === "pending";
  const { outcome, answered } = useOutcomeFocus(pending);
  const bot = useBotProfiles().get(entry.author.botId)?.profile.name ?? t("bot.unknown");
  const { name } = entry.app;
  // Drawn in its maker's color while the library has it; a bot asks only of the apps it made.
  const madeBy = useApps()?.get(entry.app.appId)?.madeBy ?? entry.author.botId;
  const answer = (remove: boolean) => {
    if (submitting) return;
    answered();
    told(client.answerCard(entry.id, remove ? { _tag: "bot-app-delete" } : { _tag: "dismiss" }));
  };
  return (
    <CardFrame icon={Trash2} title={t("appDelete.title", { name })} attention={pending}>
      <View className="flex-row items-center gap-3">
        <AppTile app={{ icon: entry.app.icon, madeBy }} size={36} />
        <Text numberOfLines={1} className="min-w-0 flex-1 text-base font-medium text-foreground">
          {name}
        </Text>
      </View>
      {pending ? (
        <>
          <Text className="text-sm text-foreground">{t("appDelete.asks", { bot })}</Text>
          <View className="flex-row flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              label={t("appDelete.keep")}
              held={submitting}
              onPress={() => answer(false)}
            />
            <Button
              variant="destructive"
              label={t("appDelete.delete")}
              held={submitting}
              onPress={() => answer(true)}
            />
          </View>
        </>
      ) : (
        <Text ref={outcome} className="text-xs text-muted-foreground">
          {t(CLOSED[entry.status], { name })}
        </Text>
      )}
    </CardFrame>
  );
}
