// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReadingListClient } from "@j3-bots/client-runtime";
import { siteOf } from "@j3-bots/client-runtime/presentation";
import { useReadable } from "@j3-bots/client-runtime/react";
import type { ReadingListEntry } from "@j3-bots/contracts";
import type { DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import { CheckIcon, type LucideIcon, RotateCcwIcon, XIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { Icon } from "../../../components/ui/icon";
import { canBookmark } from "../bookmarks/library";
import { SiteTile } from "../SiteTile";

// The reading list in the side panel, as Chrome's: the pages to read first,
// then the ones read, each opened in the tab with a click (in a new one with
// Ctrl or the middle button) and marked read as it opens. At the foot, the
// tab in front is added.

export function ReadingListPanel({
  client,
  tab,
  addFailed,
  onAdd,
  onOpen,
}: {
  readonly client: ReadingListClient;
  readonly tab: DesktopBrowserTab | null;
  readonly addFailed: boolean;
  readonly onAdd: () => void;
  readonly onOpen: (url: string, inNewTab: boolean) => void;
}) {
  const { t } = useI18n();
  const state = useReadable(client.state);
  const entries = state._tag === "ready" ? state.value.entries : null;
  const unread = entries?.filter((entry) => entry.readAt === null) ?? [];
  const read = entries?.filter((entry) => entry.readAt !== null) ?? [];
  // A page already to read is not added again.
  const canAdd =
    tab !== null &&
    canBookmark(tab.url) &&
    entries !== null &&
    !unread.some((entry) => entry.url === tab.url);

  const open = (entry: ReadingListEntry, inNewTab: boolean) => {
    onOpen(entry.url, inNewTab);
    if (entry.readAt === null) void client.mark(entry.id, true);
  };

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {entries !== null && entries.length === 0 && (
          <p className="px-4 py-8 text-center text-muted-foreground">
            {t("desktopBrowser.readingList.empty")}
          </p>
        )}
        <Section
          title={t("desktopBrowser.readingList.unread")}
          entries={unread}
          client={client}
          onOpen={open}
        />
        <Section
          title={t("desktopBrowser.readingList.read")}
          entries={read}
          client={client}
          onOpen={open}
        />
      </div>
      <div className="shrink-0 border-t border-border p-3">
        <Button className="w-full" disabled={!canAdd} onClick={onAdd}>
          {t("desktopBrowser.readingList.addCurrent")}
        </Button>
        {addFailed && (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {t("desktopBrowser.readingList.failed")}
          </p>
        )}
      </div>
    </>
  );
}

function Section({
  title,
  entries,
  client,
  onOpen,
}: {
  readonly title: string;
  readonly entries: ReadonlyArray<ReadingListEntry>;
  readonly client: ReadingListClient;
  readonly onOpen: (entry: ReadingListEntry, inNewTab: boolean) => void;
}) {
  const { t } = useI18n();
  if (entries.length === 0) return null;
  return (
    <section className="pt-2">
      <h3 className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">{title}</h3>
      <ul>
        {entries.map((entry) => {
          const done = entry.readAt !== null;
          const site = siteOf(entry.url);
          const name = entry.title || site;
          const clicked = (event: MouseEvent) => {
            event.preventDefault();
            onOpen(entry, event.ctrlKey || event.metaKey || event.button === 1);
          };
          return (
            <li key={entry.id} className="group relative">
              <button
                type="button"
                title={name}
                onClick={clicked}
                onAuxClick={(event) => {
                  if (event.button === 1) clicked(event);
                }}
                className="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-start outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent"
              >
                <SiteTile url={entry.url} title={name} className="size-4 rounded text-[0.5rem]" />
                <span className="min-w-0 flex-1">
                  <span
                    className={done ? "block truncate text-muted-foreground" : "block truncate"}
                  >
                    {name}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{site}</span>
                </span>
              </button>
              <span className="absolute inset-y-0 end-1.5 hidden items-center gap-0.5 group-focus-within:flex group-hover:flex">
                <EntryAction
                  icon={done ? RotateCcwIcon : CheckIcon}
                  label={t(
                    done
                      ? "desktopBrowser.readingList.markUnread"
                      : "desktopBrowser.readingList.markRead",
                  )}
                  onClick={() => void client.mark(entry.id, !done)}
                />
                <EntryAction
                  icon={XIcon}
                  label={t("desktopBrowser.readingList.remove")}
                  onClick={() => void client.remove(entry.id)}
                />
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function EntryAction({
  icon,
  label,
  onClick,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="pressable-round inline-flex size-7 items-center justify-center rounded-full bg-muted text-muted-foreground outline-none hover:bg-muted-strong hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
    >
      <Icon icon={icon} size="sm" />
    </button>
  );
}
