// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  groupFaces,
  siteOf,
  type TabGridCard,
  tabFaces,
  tabGridOf,
  type ViewerTab,
} from "@j3-bots/client-runtime/presentation";
import { tabGroupName } from "@j3-bots/client-runtime/wording";
import type { BotId, BrowserTabGroup, BrowserTabRef } from "@j3-bots/contracts";
import { ChevronLeftIcon, PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { TabBadge } from "../desktop/presence/bar";
import { SiteTile } from "../desktop/SiteTile";
import { Faces } from "../Faces";
import { GroupLabel } from "../GroupLabel";
import { useBoxOf, useStill } from "../still";
import { TabPlaceholder } from "../TabPlaceholder";
import { Sheet } from "./Sheet";
import { useSideSwipe } from "./swipe";
import { Icon } from "../../components/ui/icon";

/** The tiles a group's card shows; past them, the last says how many more. */
const GROUP_TILES = 4;

/**
 * Every tab, two to a row, as on the phone: each with the last picture of
 * its page, or its title and site until there is one, its name and the
 * faces of the bots on it. A group of tabs on a desktop's strip is one card,
 * as in Chrome: its first tabs' icons, then its mark and name as its chip
 * shows them, and how many tabs it has; a press opens its tabs in the same
 * sheet, and ‹ goes back to them all (decision 0183). A still of each is
 * taken as the list opens, one after another. A press shows a tab; a swipe
 * sideways or its × closes it, with Undo under the list rather than a
 * question. New opens a tab at an address. A server from before shared tabs
 * opens and closes none.
 */
export function TabGrid({
  open,
  tabs,
  shown,
  canChange,
  waitsForPerson,
  undo,
  onClose,
  onShow,
  onCloseTab,
  onNew,
}: {
  readonly open: boolean;
  readonly tabs: ReadonlyArray<ViewerTab>;
  readonly shown: BrowserTabRef | null;
  /** The person may open and close tabs. */
  readonly canChange: boolean;
  readonly waitsForPerson: ReadonlySet<BotId>;
  /** What Undo says and does, while it can. */
  readonly undo: ReactNode;
  readonly onClose: () => void;
  readonly onShow: (ref: BrowserTabRef) => void;
  readonly onCloseTab: (tab: ViewerTab) => void;
  readonly onNew: () => void;
}) {
  const i18n = useI18n();
  const { t, plural } = i18n;
  const cards = tabGridOf(tabs);
  // The group whose tabs the sheet shows: gone with its last tab.
  const [opened, setOpened] = useState<string | null>(null);
  const group = cards.find(
    (card): card is Extract<TabGridCard, { readonly kind: "group" }> =>
      card.kind === "group" && card.group.id === opened,
  );
  return (
    <Sheet
      open={open}
      title={
        group === undefined
          ? plural("browser.live.tabs", tabs.length)
          : tabGroupName(group.group, i18n)
      }
      lead={
        group !== undefined && (
          <Button
            variant="ghost-muted"
            size="icon"
            aria-label={t("browser.grid.allTabs")}
            onClick={() => setOpened(null)}
            className="-ms-2"
          >
            <Icon icon={ChevronLeftIcon} />
          </Button>
        )
      }
      onClose={() => {
        setOpened(null);
        onClose();
      }}
      footer={undo}
    >
      {canChange && group === undefined && (
        <div className="mb-3 flex justify-end">
          <Button variant="outline" size="sm" onClick={onNew}>
            <Icon icon={PlusIcon} size="sm" />
            {t("browser.grid.new")}
          </Button>
        </div>
      )}
      <TabGridList
        cards={group === undefined ? cards : group.tabs.map((tab) => ({ kind: "tab", tab }))}
        open={open}
        shown={shown}
        canClose={canChange}
        waitsForPerson={waitsForPerson}
        onShow={onShow}
        onCloseTab={onCloseTab}
        onOpenGroup={setOpened}
      />
    </Sheet>
  );
}

/** The grid's cards, two to a row: each tab alone, and each group as one card. */
export function TabGridList({
  cards,
  open,
  shown,
  canClose,
  waitsForPerson,
  onShow,
  onCloseTab,
  onOpenGroup,
}: {
  readonly cards: ReadonlyArray<TabGridCard>;
  /** The list is open: only then are stills taken. */
  readonly open: boolean;
  readonly shown: BrowserTabRef | null;
  readonly canClose: boolean;
  readonly waitsForPerson: ReadonlySet<BotId>;
  readonly onShow: (ref: BrowserTabRef) => void;
  readonly onCloseTab: (tab: ViewerTab) => void;
  readonly onOpenGroup: (group: string) => void;
}) {
  return (
    <ul className="grid grid-cols-2 gap-3">
      {cards.map((card) =>
        card.kind === "tab" ? (
          <TabCard
            key={card.tab.ref}
            tab={card.tab}
            open={open}
            current={card.tab.ref === shown}
            canClose={canClose}
            waitsForPerson={waitsForPerson}
            onShow={() => onShow(card.tab.ref)}
            onClose={() => onCloseTab(card.tab)}
          />
        ) : (
          <GroupCard
            key={card.group.id}
            group={card.group}
            tabs={card.tabs}
            current={card.tabs.some((tab) => tab.ref === shown)}
            waitsForPerson={waitsForPerson}
            onOpen={() => onOpenGroup(card.group.id)}
          />
        ),
      )}
    </ul>
  );
}

/** A group of tabs as one card: its first tabs' icons, each with the badge of a bot on it, over its chip. */
function GroupCard({
  group,
  tabs,
  current,
  waitsForPerson,
  onOpen,
}: {
  readonly group: BrowserTabGroup;
  readonly tabs: ReadonlyArray<ViewerTab>;
  /** The tab shown is one of its tabs. */
  readonly current: boolean;
  readonly waitsForPerson: ReadonlySet<BotId>;
  readonly onOpen: () => void;
}) {
  const i18n = useI18n();
  const name = tabGroupName(group, i18n);
  const more = tabs.length > GROUP_TILES ? tabs.length - (GROUP_TILES - 1) : 0;
  const tiles = tabs.slice(0, more === 0 ? GROUP_TILES : GROUP_TILES - 1);
  return (
    <li>
      <button
        type="button"
        aria-current={current ? "page" : undefined}
        aria-label={`${name} · ${i18n.plural("desktopBrowser.tabGroups.count", tabs.length)}`}
        onClick={onOpen}
        className={cn(
          "block w-full overflow-hidden rounded-lg border bg-background text-start focus-visible:outline-2 focus-visible:outline-accent",
          current ? "border-foreground" : "border-border",
        )}
      >
        <span className="grid aspect-[4/5] w-full grid-cols-2 grid-rows-2 gap-1.5 p-1.5 [--avatar-cutout:var(--muted)]">
          {tiles.map((tab) => {
            const face = tabFaces(tab, waitsForPerson)[0];
            return (
              <span key={tab.ref} className="flex items-center justify-center rounded-md bg-muted">
                <span className="relative flex">
                  <SiteTile url={tab.url} title={tab.title} icon={tab.icon} />
                  {face !== undefined && (
                    <TabBadge face={face} narrow={false} className="-end-1.5 -bottom-1.5" />
                  )}
                </span>
              </span>
            );
          })}
          {more > 0 && (
            <span className="flex items-center justify-center rounded-md bg-muted text-sm font-medium text-muted-foreground tabular-nums">
              +{more}
            </span>
          )}
        </span>
        <span className="flex min-h-11 items-center gap-1.5 px-2 py-1.5 text-sm [--avatar-cutout:var(--background)]">
          <GroupLabel
            title={name}
            color={group.color}
            faces={groupFaces(tabs.map((tab) => tabFaces(tab, waitsForPerson)))}
          />
          <span className="ms-auto shrink-0 ps-1 text-muted-foreground tabular-nums">
            {tabs.length}
          </span>
        </span>
      </button>
    </li>
  );
}

function TabCard({
  tab,
  open,
  current,
  canClose,
  waitsForPerson,
  onShow,
  onClose,
}: {
  readonly tab: ViewerTab;
  /** The list is open: only then are stills taken. */
  readonly open: boolean;
  readonly current: boolean;
  readonly canClose: boolean;
  readonly waitsForPerson: ReadonlySet<BotId>;
  readonly onShow: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const picture = useStill(
    {
      ref: tab.ref,
      url: tab.url,
      loading: tab.loading,
      heldHere: tab.holder._tag === "you" || tab.holder._tag === "taken",
    },
    useBoxOf(frame),
    open,
  );
  const name = tab.title === "" ? siteOf(tab.url) || t("browser.panel.newTab") : tab.title;
  const [offset, setOffset] = useState(0);
  const swipe = useSideSwipe({
    onMove: (dx) => {
      if (canClose) setOffset(dx);
    },
    onSwipe: (direction) => {
      setOffset(0);
      if (canClose && direction !== null) onClose();
    },
  });
  return (
    <li
      {...swipe}
      className={cn(
        "relative touch-pan-y",
        offset === 0 && "transition-[translate,opacity] duration-(--duration-state) ease-out",
      )}
      style={{
        translate: `${offset}px 0`,
        opacity: 1 - Math.min(Math.abs(offset) / 240, 0.6),
      }}
    >
      <button
        type="button"
        aria-current={current ? "page" : undefined}
        aria-label={name}
        onClick={onShow}
        className={cn(
          "block w-full overflow-hidden rounded-lg border bg-background text-start focus-visible:outline-2 focus-visible:outline-accent",
          current ? "border-foreground" : "border-border",
        )}
      >
        <span ref={setFrame} className="relative block aspect-[4/5] w-full bg-muted">
          {picture === null ? (
            <TabPlaceholder title={tab.title} url={tab.url} />
          ) : (
            <img
              src={picture.url}
              alt=""
              className="absolute inset-0 size-full object-cover object-top"
            />
          )}
        </span>
        <span className="flex min-h-11 items-center gap-1.5 px-2 py-1.5">
          <SiteTile url={tab.url} title={tab.title} icon={tab.icon} className="size-4" />
          <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
          <Faces faces={tabFaces(tab, waitsForPerson)} size={18} />
        </span>
      </button>
      {canClose && (
        <Button
          variant="ghost-muted"
          size="icon"
          aria-label={t("browser.grid.close", { title: name })}
          onClick={onClose}
          className="absolute end-1 top-1"
        >
          <span className="flex size-6 items-center justify-center rounded-pill bg-surface/90">
            <Icon icon={XIcon} size="sm" />
          </span>
        </Button>
      )}
    </li>
  );
}
