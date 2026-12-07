// SPDX-License-Identifier: AGPL-3.0-or-later
import { Popover } from "@base-ui/react/popover";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { botColorText } from "@j3-bots/client-runtime/wording";
import { botColors } from "@j3-bots/design-tokens";
import type { BrowserTabRef } from "@j3-bots/contracts";
import {
  type DesktopBrowserCommand,
  type DesktopTabGroup,
  MAX_TAB_GROUP_TITLE,
  TabGroupColor,
} from "@j3-bots/desktop-bridge";
import * as Schema from "effect/Schema";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../app/context";
import { lineField } from "../../components/ui/field";
import { Switch } from "../../components/ui/switch";
import { cn } from "../../lib/cn";
import { popup } from "./controls";
import type { GroupSaving } from "./savedGroups";

// A group of tabs in the strip, as Chrome's: a chip before its tabs, in the
// group's color and with its name, which collapses the group or opens it
// again, and dragged, moves the group whole; its right-click, or the menu
// key, opens a small editor of its name and color, which also opens on a
// group the person just made.

const isColor = Schema.is(TabGroupColor);

/** The widest a chip gets: a longer name is cut short. */
const CHIP_WIDEST = 160;

/** The group's colors, for a chip and its tabs' line: `--group`, and `--group-soft` behind a name. */
export const groupTint = (
  group: Pick<DesktopTabGroup, "color">,
): CSSProperties & Record<"--group" | "--group-soft", string> => ({
  "--group": `var(--bot-${group.color})`,
  "--group-soft": `var(--bot-bubble-${group.color})`,
});

/** A row of the editor's actions, as a menu's. */
const row =
  "ink flex h-8 items-center rounded-md px-2 text-start text-sm outline-none hover:bg-muted focus-visible:bg-muted disabled:text-muted-foreground disabled:hover:bg-transparent";

/** A chip's look, which `ChipMeasure` shares so the strip knows how wide each is. */
const chip =
  "inline-flex h-6 max-w-40 items-center justify-center rounded-md px-2 text-xs font-medium whitespace-nowrap";

/** What a group is called, for a chip with no name and the tab menu: its color. */
export const useGroupName = () => {
  const i18n = useI18n();
  return (group: Pick<DesktopTabGroup, "title" | "color">) =>
    group.title === ""
      ? i18n.t("desktopBrowser.tabGroups.unnamed", { color: botColorText(group.color, i18n) })
      : group.title;
};

/**
 * Each group's chip, drawn out of sight at its natural width, so the strip
 * lays the chips out at it; `onMeasured` hears the widths whenever they change.
 */
export function ChipMeasure({
  groups,
  onMeasured,
}: {
  readonly groups: ReadonlyArray<DesktopTabGroup>;
  readonly onMeasured: (widths: ReadonlyMap<string, number>) => void;
}) {
  const measure = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = measure.current;
    if (element === null) return;
    // One measured chip per group, in their order.
    const widths = new Map<string, number>();
    groups.forEach((group, index) => {
      const each = element.children.item(index);
      if (each instanceof HTMLElement) {
        widths.set(group.id, Math.min(CHIP_WIDEST, Math.ceil(each.offsetWidth)));
      }
    });
    onMeasured(widths);
  }, [groups, onMeasured]);
  return (
    <div
      ref={measure}
      aria-hidden
      className="pointer-events-none invisible absolute start-0 top-0 flex"
    >
      {groups.map((group) => (
        <span key={group.id} className={cn(chip, group.title === "" && "w-6 px-0")}>
          {group.title}
        </span>
      ))}
    </div>
  );
}

export function GroupChip({
  group,
  count,
  raised,
  ref,
  onPointerDown,
  onToggle,
  onEdit,
}: {
  readonly group: DesktopTabGroup;
  /** How many tabs it holds. */
  readonly count: number;
  /** Dragged with its group: it lies over the tabs it passes. */
  readonly raised: boolean;
  readonly ref: (element: HTMLDivElement | null) => void;
  /** A press, which may become the group's drag. */
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onToggle: () => void;
  /** Opens its editor, under it. */
  readonly onEdit: () => void;
}) {
  const { t, plural } = useI18n();
  const name = useGroupName()(group);
  return (
    <div
      ref={ref}
      style={groupTint(group)}
      className={cn(
        "absolute start-0 top-0 flex h-8.5 items-center justify-center overflow-hidden",
        raised && "z-10",
      )}
      onContextMenu={(event) => {
        event.preventDefault();
        onEdit();
      }}
    >
      <button
        type="button"
        aria-expanded={!group.collapsed}
        aria-label={`${name} · ${plural("desktopBrowser.tabGroups.count", count)}`}
        title={t(
          group.collapsed ? "desktopBrowser.tabGroups.expand" : "desktopBrowser.tabGroups.collapse",
        )}
        onClick={onToggle}
        onPointerDown={onPointerDown}
        onKeyDown={(event) => {
          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
            event.preventDefault();
            onEdit();
          }
        }}
        className={cn(
          chip,
          "ink touch-none outline-none select-none focus-visible:outline-2 focus-visible:outline-accent",
          group.title === ""
            ? "w-6 px-0"
            : "bg-(--group-soft) text-foreground ring-1 ring-(--group) ring-inset",
        )}
      >
        {group.title === "" ? (
          <span aria-hidden className="size-3 rounded-full bg-(--group)" />
        ) : (
          <span className="truncate">{group.title}</span>
        )}
      </button>
    </div>
  );
}

/**
 * The editor of a group, under its chip: its name, which changes as it is
 * typed, its color, whether it is saved, and a new tab in it, ungrouping it,
 * closing it or moving it to a new window, as Chrome's.
 */
export function GroupEditor({
  group,
  last,
  alone,
  saving,
  anchor,
  onClose,
  command,
}: {
  readonly group: DesktopTabGroup;
  /** The group's last tab, beside which a new tab of the group opens. */
  readonly last: BrowserTabRef;
  /** It holds every tab of its window, which a new window would only repeat. */
  readonly alone: boolean;
  /** Its switch to save it, or `null` where the server keeps no saved groups. */
  readonly saving: GroupSaving | null;
  readonly anchor: Element;
  readonly onClose: () => void;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const nameId = useId();
  const saveId = useId();
  // Typed here, so the field never waits on the app to say what it holds.
  const [title, setTitle] = useState(group.title);
  // Turned on or off, the switch shows it at once, and goes back if the server says no.
  const [asked, setAsked] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const toggle = (on: boolean) => {
    if (saving === null || asked !== null) return;
    setAsked(on);
    setFailed(false);
    void saving.toggle().then((done) => {
      setAsked(null);
      setFailed(!done);
    });
  };
  const act = (asked: DesktopBrowserCommand) => {
    command(asked);
    onClose();
  };
  return (
    <Popover.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={6}
          className="z-50"
        >
          <Popover.Popup className={cn(popup, "flex w-72 flex-col gap-3 p-3")}>
            <form
              className="flex flex-col gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                onClose();
              }}
            >
              <label htmlFor={nameId} className="sr-only">
                {t("desktopBrowser.tabGroups.name")}
              </label>
              <input
                id={nameId}
                className={lineField}
                value={title}
                maxLength={MAX_TAB_GROUP_TITLE}
                placeholder={t("desktopBrowser.tabGroups.name")}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  setTitle(next);
                  command({ _tag: "editGroup", group: group.id, title: next });
                }}
                // The name is what a new group needs first: the editor starts there.
                autoFocus
                onFocus={(event) => event.currentTarget.select()}
              />
            </form>
            <RadioGroup
              aria-label={t("desktopBrowser.tabGroups.color")}
              value={group.color}
              onValueChange={(color: unknown) => {
                if (isColor(color)) command({ _tag: "editGroup", group: group.id, color });
              }}
              className="grid grid-cols-6 gap-1"
            >
              {botColors.map((color) => (
                <Radio.Root
                  key={color}
                  value={color}
                  aria-label={botColorText(color, i18n)}
                  className="ink flex aspect-square items-center justify-center rounded-md outline-offset-1 hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent data-checked:bg-muted data-checked:ring-1 data-checked:ring-foreground/60"
                >
                  <span
                    aria-hidden
                    className="size-5 rounded-pill"
                    style={{ background: `var(--bot-${color})` }}
                  />
                </Radio.Root>
              ))}
            </RadioGroup>
            {saving !== null && (
              <div className="flex flex-col gap-1 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor={saveId} className="text-sm">
                    {t("desktopBrowser.tabGroups.save")}
                  </label>
                  <Switch
                    id={saveId}
                    checked={asked ?? saving.saved}
                    disabled={!saving.canSave || asked !== null}
                    onCheckedChange={toggle}
                  />
                </div>
                {failed && (
                  <p role="alert" className="text-xs text-blocked">
                    {t("desktopBrowser.tabGroups.saveFailed")}
                  </p>
                )}
              </div>
            )}
            <div className="-mx-1.5 flex flex-col border-t border-border pt-1.5">
              <button
                type="button"
                className={row}
                onClick={() => act({ _tag: "open", beside: last })}
              >
                {t("desktopBrowser.tabGroups.newTab")}
              </button>
              <button
                type="button"
                className={row}
                onClick={() => act({ _tag: "ungroup", group: group.id })}
              >
                {t("desktopBrowser.tabGroups.ungroup")}
              </button>
              <button
                type="button"
                className={row}
                onClick={() => act({ _tag: "closeGroup", group: group.id })}
              >
                {t("desktopBrowser.tabGroups.close")}
              </button>
              <button
                type="button"
                className={row}
                disabled={alone}
                onClick={() => act({ _tag: "moveGroup", group: group.id, to: null })}
              >
                {t("desktopBrowser.tabGroups.toNewWindow")}
              </button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
