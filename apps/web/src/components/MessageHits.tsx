// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EntryId, EntryTarget, MessageSearchHit } from "@j3-bots/contracts";
import { type HitGroup, snippetRuns } from "@j3-bots/client-runtime/presentation";
import type { MessageSearchView } from "@j3-bots/client-runtime/react";
import { activityTime } from "@j3-bots/client-runtime/wording";
import type { ReactNode } from "react";
import { usePresentation, useRooms } from "../app/context";
import { Button } from "./ui/button";

/**
 * The messages the roster's search found (decision 0153), under the bots and
 * rooms it found by name: one group per place, named by its bot or room, with
 * "Telegram" on a bot's Telegram conversation and "Archived" on an archived
 * room. Each message shows who said it, when, and its words around what was
 * found. Choosing one opens its conversation at that message.
 */
export function MessageHits({
  view,
  onOpen,
  onMore,
  onRetry,
}: {
  view: MessageSearchView;
  onOpen: (target: EntryTarget, entryId: EntryId) => void;
  onMore: () => void;
  onRetry: () => void;
}) {
  const { i18n } = usePresentation();
  const { t } = i18n;
  if (view._tag === "none" || (view._tag === "found" && view.groups.length === 0)) return null;
  return (
    <section aria-labelledby="roster-messages" className="mt-2">
      <h2
        id="roster-messages"
        className="flex h-8 items-center ps-2.5 text-xs font-semibold text-muted-foreground"
      >
        {t("roster.messages")}
      </h2>
      {view._tag === "searching" && (
        <p role="status" className="px-2.5 py-2 text-sm text-muted-foreground">
          {t("roster.messages.searching")}
        </p>
      )}
      {view._tag === "failed" && (
        <div role="alert" className="flex items-center gap-2 px-2.5 py-2">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            {t("roster.messages.failed")}
          </p>
          <Button variant="ghost" size="sm" onClick={onRetry}>
            {t("roster.messages.retry")}
          </Button>
        </div>
      )}
      {view._tag === "found" && (
        <>
          {view.groups.map((group) => (
            <Group key={group.key} group={group} onOpen={onOpen} />
          ))}
          {view.more && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-1 ms-1"
              disabled={view.loadingMore}
              onClick={onMore}
            >
              {t("roster.messages.more")}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

function Group({
  group,
  onOpen,
}: {
  group: HitGroup;
  onOpen: (target: EntryTarget, entryId: EntryId) => void;
}) {
  const ctx = usePresentation();
  const rooms = useRooms();
  const { t } = ctx.i18n;
  const { target } = group;
  let name: string;
  let badge: ReactNode = null;
  if (target._tag === "room") {
    name = ctx.roomName(target.roomId) ?? "";
    if (rooms.get(target.roomId)?.status === "archived") {
      badge = <Badge>{t("room.archivedBadge")}</Badge>;
    }
  } else {
    name = ctx.botName(target.botId) ?? t("bot.unknown");
    if (target._tag === "telegram") badge = <Badge>{t("telegram.name")}</Badge>;
  }
  return (
    <div role="group" aria-label={name} className="mt-1">
      <div className="flex h-7 items-center gap-2 ps-2.5 pe-2">
        <span className="truncate text-sm font-medium">{name}</span>
        {badge}
      </div>
      {group.hits.map((hit) => (
        <Hit key={hit.entryId} hit={hit} onOpen={() => onOpen(target, hit.entryId)} />
      ))}
    </div>
  );
}

function Hit({ hit, onOpen }: { hit: MessageSearchHit; onOpen: () => void }) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const author =
    hit.author._tag === "operator"
      ? t("roster.messages.you")
      : (ctx.botName(hit.author.botId) ?? t("bot.unknown"));
  return (
    <button
      type="button"
      data-roster-row=""
      onClick={onOpen}
      className="pressable pressable-row flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-1.5 text-start hover:bg-row-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
    >
      <span className="flex w-full items-baseline gap-2">
        <span className="truncate text-xs font-medium">{author}</span>
        <span className="ms-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
          {activityTime(hit.saidAt, ctx)}
        </span>
      </span>
      <span className="line-clamp-2 text-sm break-words text-muted-foreground">
        {snippetRuns(hit.snippet).map((run) =>
          run.match ? (
            <mark key={run.at} className="bg-transparent font-semibold text-foreground">
              {run.text}
            </mark>
          ) : (
            <span key={run.at}>{run.text}</span>
          ),
        )}
      </span>
    </button>
  );
}

function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
      {children}
    </span>
  );
}
