// SPDX-License-Identifier: AGPL-3.0-or-later
import { type HitGroup, snippetRuns } from "@j3-bots/client-runtime/presentation";
import type { MessageSearchView } from "@j3-bots/client-runtime/react";
import { activityTime } from "@j3-bots/client-runtime/wording";
import type { EntryId, EntryTarget, MessageSearchHit } from "@j3-bots/contracts";
import { Fragment } from "react";
import { View } from "react-native";
import { useI18n } from "../i18n.ts";
import { PressScale } from "../press.tsx";
import { usePresentation, useRooms } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { Button } from "../ui.tsx";

/**
 * The messages the roster's search found (decision 0153), under the bots and
 * rooms it found by name, as the web lists them: one group per place, named
 * by its bot or room, with "Telegram" on a bot's Telegram conversation and
 * "Archived" on an archived room. Each message shows who said it, when, and
 * its words around what was found. A press opens its conversation at it.
 */
export function MessageHits({
  view,
  onOpen,
  onMore,
  onRetry,
}: {
  readonly view: MessageSearchView;
  readonly onOpen: (target: EntryTarget, entryId: EntryId) => void;
  readonly onMore: () => void;
  readonly onRetry: () => void;
}) {
  const { t } = useI18n();
  if (view._tag === "none" || (view._tag === "found" && view.groups.length === 0)) return null;
  return (
    <View className="pt-2 pb-4">
      <View className="mx-2 px-3 pt-3 pb-2">
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          className="text-sm font-semibold text-muted-foreground"
        >
          {t("roster.messages")}
        </Text>
      </View>
      {view._tag === "searching" && (
        <Text
          accessibilityLiveRegion="polite"
          className="mx-2 px-3 py-2 text-base text-muted-foreground"
        >
          {t("roster.messages.searching")}
        </Text>
      )}
      {view._tag === "failed" && (
        <View className="mx-2 flex-row items-center gap-2 px-3 py-2">
          <Text
            accessibilityLiveRegion="polite"
            className="min-w-0 flex-1 text-base text-muted-foreground"
          >
            {t("roster.messages.failed")}
          </Text>
          <Button label={t("roster.messages.retry")} onPress={onRetry} />
        </View>
      )}
      {view._tag === "found" && (
        <>
          {view.groups.map((group) => (
            <Group key={group.key} group={group} onOpen={onOpen} />
          ))}
          {view.more && (
            <View className="mx-2 mt-1 items-start">
              <Button label={t("roster.messages.more")} onPress={onMore} held={view.loadingMore} />
            </View>
          )}
        </>
      )}
    </View>
  );
}

function Group({
  group,
  onOpen,
}: {
  readonly group: HitGroup;
  readonly onOpen: (target: EntryTarget, entryId: EntryId) => void;
}) {
  const ctx = usePresentation();
  const rooms = useRooms();
  const { t } = useI18n();
  const { target } = group;
  let name: string;
  let badge: string | null = null;
  if (target._tag === "room") {
    name = ctx.roomName(target.roomId) ?? "";
    if (rooms.get(target.roomId)?.status === "archived") badge = t("room.archivedBadge");
  } else {
    name = ctx.botName(target.botId) ?? t("bot.unknown");
    if (target._tag === "telegram") badge = t("telegram.name");
  }
  return (
    <View className="mt-1">
      <View className="mx-2 min-h-8 flex-row items-center gap-2 px-3">
        <Text numberOfLines={1} className="min-w-0 shrink text-base font-medium text-foreground">
          {name}
        </Text>
        {badge !== null && (
          <Text className="rounded-sm bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
            {badge}
          </Text>
        )}
      </View>
      {group.hits.map((hit) => (
        <Hit
          key={hit.entryId}
          hit={hit}
          place={badge === null ? name : `${name}, ${badge}`}
          onOpen={() => onOpen(target, hit.entryId)}
        />
      ))}
    </View>
  );
}

function Hit({
  hit,
  place,
  onOpen,
}: {
  readonly hit: MessageSearchHit;
  /** Where it was said, for a screen reader, which reads the hit apart from its group. */
  readonly place: string;
  readonly onOpen: () => void;
}) {
  const ctx = usePresentation();
  const { t } = useI18n();
  const author =
    hit.author._tag === "operator"
      ? t("roster.messages.you")
      : (ctx.botName(hit.author.botId) ?? t("bot.unknown"));
  const time = activityTime(hit.saidAt, ctx);
  const words = hit.snippet.map((part) => part.text).join("");
  return (
    <PressScale
      depth="row"
      accessibilityRole="button"
      accessibilityLabel={[place, author, time, words].join(", ")}
      onPress={onOpen}
      className="mx-2 gap-0.5 rounded-lg px-3 py-2 active:bg-muted"
    >
      <View className="flex-row items-baseline gap-2">
        <Text numberOfLines={1} className="min-w-0 shrink text-sm font-medium text-foreground">
          {author}
        </Text>
        <Text className="ms-auto text-xs text-muted-foreground">{time}</Text>
      </View>
      <Text numberOfLines={2} className="text-base text-muted-foreground">
        {snippetRuns(hit.snippet).map((run) =>
          run.match ? (
            <Text key={run.at} className="font-semibold text-foreground">
              {run.text}
            </Text>
          ) : (
            <Fragment key={run.at}>{run.text}</Fragment>
          ),
        )}
      </Text>
    </PressScale>
  );
}
