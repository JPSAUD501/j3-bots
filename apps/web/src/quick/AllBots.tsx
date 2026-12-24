// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import type { BotItem } from "@j3-bots/client-runtime/presentation";
import { rosterLine } from "@j3-bots/client-runtime/wording";
import type { BotId, RosterItem } from "@j3-bots/contracts";
import { ChevronDownIcon } from "lucide-react";
import { type RefObject, useId, useRef, useState } from "react";
import { useI18n, usePresentation } from "../app/context";
import { BotFace } from "../components/avatar/BotFace";
import { Icon } from "../components/ui/icon";
import { cn } from "../lib/cn";
import { noDrag } from "../skin/skin";
import { foundBots } from "./bots";

/** A face's size in the list, in px. */
const FACE = 28;

/** Has `list`, as it comes in, at its active row, with what is around that. */
const atActive = (list: HTMLElement | null) => {
  const row = list?.querySelector<HTMLElement>("[aria-selected=true]");
  if (list === null || row === null || row === undefined) return;
  list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
};

/**
 * Every bot by its name and its title, behind one button: typing finds one,
 * ↑ and ↓ move, and Enter or a press talks to it.
 */
export function AllBots({
  bots,
  roster,
  chosen,
  onChoose,
  shown,
  within,
  composer,
}: {
  readonly bots: ReadonlyArray<BotItem>;
  readonly roster: ReadonlyArray<RosterItem>;
  readonly chosen: BotId;
  readonly onChoose: (botId: BotId) => void;
  /** Whether quick access shows: the list goes with it. */
  readonly shown: boolean;
  /** Quick access's card, which the list stays in. */
  readonly within: RefObject<HTMLElement | null>;
  /** Where the cursor goes once a bot was chosen. */
  readonly composer: RefObject<HTMLElement | null>;
}) {
  const ctx = usePresentation();
  const { t } = useI18n();
  const field = useRef<HTMLInputElement>(null);
  const list = useId();
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  if (open && !shown) setOpen(false);
  const [room, setRoom] = useState<HTMLElement | null>(null);
  const [query, setQuery] = useState("");
  // The roster as the list opened: what arrives moves no row of a search either.
  const [opened, setOpened] = useState(roster);
  // The bot, not its place: a row that goes or comes leaves Enter on the one highlighted.
  const [active, setActive] = useState<BotId | null>(null);
  const picked = useRef(false);
  const matching = (typed: string) =>
    typed.trim() === "" ? bots : foundBots(roster, typed, bots, opened);
  const listed = matching(query);
  const at = Math.max(
    0,
    listed.findIndex(({ bot }) => bot.id === active),
  );

  const pick = (item: BotItem) => {
    picked.current = true;
    setOpen(false);
    onChoose(item.bot.id);
  };
  const move = (by: 1 | -1) => {
    if (listed.length === 0) return;
    const next = (at + by + listed.length) % listed.length;
    setActive(listed[next]?.bot.id ?? null);
    document.getElementById(`${list}-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  /**
   * Where the focus goes as the list has gone, which is a moment after it
   * closed: nowhere, if the person went on to something else meanwhile.
   */
  const focusAfter = () => {
    const now = document.activeElement;
    const free = now === null || now === document.body || popup.current?.contains(now) === true;
    if (!free) return false;
    return picked.current ? composer.current : true;
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) return;
        picked.current = false;
        setRoom(within.current);
        setQuery("");
        setOpened(roster);
        setActive(chosen);
      }}
    >
      <Popover.Trigger
        className={cn(
          "pressable inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-(--skin-soft) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--skin-ink) data-popup-open:bg-(--skin-soft)",
          noDrag,
        )}
        aria-label={t("quickAccess.allBots")}
        title={t("quickAccess.allBots")}
      >
        <Icon icon={ChevronDownIcon} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="end"
          sideOffset={6}
          collisionBoundary={room ?? "clipping-ancestors"}
          className="z-50"
        >
          <Popover.Popup
            ref={popup}
            initialFocus={field}
            finalFocus={focusAfter}
            className="flex max-h-(--available-height) w-64 max-w-(--available-width) origin-(--transform-origin) flex-col rounded-lg border border-border bg-surface p-1.5 text-sm text-foreground shadow-overlay transition-[opacity,scale] duration-(--duration-pop) ease-pop outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-ending-style:duration-(--duration-fast) data-ending-style:ease-out data-starting-style:scale-90 data-starting-style:opacity-0 motion-reduce:data-starting-style:scale-100 motion-reduce:data-ending-style:scale-100"
          >
            <Popover.Title className="sr-only">{t("quickAccess.allBots")}</Popover.Title>
            <input
              ref={field}
              type="search"
              role="combobox"
              aria-expanded
              aria-controls={listed.length === 0 ? undefined : list}
              aria-activedescendant={listed[at] === undefined ? undefined : `${list}-${at}`}
              aria-label={t("quickAccess.findBot")}
              placeholder={t("quickAccess.findBot")}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(matching(event.target.value)[0]?.bot.id ?? null);
                document.getElementById(list)?.scrollTo({ top: 0 });
              }}
              onKeyDown={(event) => {
                // With Alt they go between bots, as everywhere on quick access.
                if (event.nativeEvent.isComposing || event.altKey) return;
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  move(event.key === "ArrowDown" ? 1 : -1);
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  const item = listed[at];
                  if (item !== undefined) pick(item);
                } else if (event.key === "Escape") {
                  // Its own: quick access under it stays.
                  event.preventDefault();
                  event.stopPropagation();
                  setOpen(false);
                }
              }}
              className="mb-1.5 h-9 w-full shrink-0 rounded-md bg-muted px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-search-cancel-button]:hidden"
            />
            {listed.length === 0 ? (
              <p className="px-2.5 py-2 text-muted-foreground">{t("quickAccess.noBotFound")}</p>
            ) : (
              <div
                ref={atActive}
                id={list}
                role="listbox"
                aria-label={t("quickAccess.bots")}
                className="relative flex max-h-72 min-h-0 flex-col overflow-y-auto"
              >
                {listed.map((item, index) => (
                  <div
                    key={item.bot.id}
                    id={`${list}-${index}`}
                    role="option"
                    aria-selected={index === at}
                    onPointerMove={() => setActive(item.bot.id)}
                    onClick={() => pick(item)}
                    className={cn(
                      "flex min-h-11 shrink-0 cursor-default items-center gap-2.5 rounded-md px-2 py-1 [--avatar-cutout:var(--surface)]",
                      index === at && "bg-muted [--avatar-cutout:var(--muted)]",
                    )}
                  >
                    <span className="relative inline-flex shrink-0">
                      <BotFace item={item} size={FACE} oneMark />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={cn("truncate", item.bot.id === chosen && "font-medium")}>
                        {item.bot.profile.name}
                      </span>
                      {item.bot.profile.title !== "" && (
                        <span className="truncate text-xs text-muted-foreground">
                          {item.bot.profile.title}
                        </span>
                      )}
                      <span className="sr-only">
                        {rosterLine(item, ctx).text}
                        {item.unread && `, ${t("roster.unread")}`}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
