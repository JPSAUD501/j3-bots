// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import {
  type BrowserContextMenu,
  type BrowserMenuRow,
  type DesktopBrowserCommand,
  type DesktopBrowserTab,
  menuRowsInOrder,
} from "@j3-bots/desktop-bridge";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { MenuItem, MenuSeparator, MenuSubmenu } from "../../components/ui/menu";
import { cn } from "../../lib/cn";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { popup } from "./controls";
import { useStillOf } from "./state";

// The menus the app opens over a tab, drawn here in the app's own look: a
// page's menu, for the person's right-click or their menu key, and a tab's
// own. The app says what each row is; the person's pick, or their closing
// it, goes back to the app, which does what the row says. The tab is a still
// picture while one is open, as under any of the browser's menus; a page in
// full screen, which the window's page lies under, has its still drawn across
// the window under the menu, so it stays as large as it was.

export function DrawnMenu({
  bridge,
  tabs,
  command,
  onCover,
}: {
  readonly bridge: DesktopBrowserBridge;
  /** The browser's tabs: a menu over a tab gone since is not drawn. */
  readonly tabs: ReadonlyArray<DesktopBrowserTab>;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** The menu opens or closes, over the page. */
  readonly onCover: (what: string, covers: boolean) => void;
}) {
  const [menu, setMenu] = useState<BrowserContextMenu | null>(null);
  const [open, setOpen] = useState(false);
  /** The menu last answered: each is, once, with the row picked or as closed. */
  const answered = useRef<string | null>(null);
  const answer = (id: string, chosen: number | null) => {
    if (answered.current === id) return;
    answered.current = id;
    command({ _tag: "contextMenu", menu: id, chosen });
  };
  /** The menu open now, which the page answers as closed should it go while open. */
  const shown = useRef<string | null>(null);
  // A newer menu takes the place of one still open, which the app has let go of already. One
  // over a tab gone since is answered as closed, so the app gives the page its keys back.
  const opened = useEffectEvent((next: BrowserContextMenu) => {
    if (!tabs.some((each) => each.ref === next.tab)) {
      answer(next.id, null);
      return;
    }
    shown.current = next.id;
    setMenu(next);
    setOpen(true);
  });
  const dropped = useEffectEvent(() => {
    if (shown.current !== null) answer(shown.current, null);
  });
  useEffect(() => bridge.onContextMenu(opened), [bridge]);
  useEffect(() => () => dropped(), []);
  useEffect(() => {
    onCover("contextMenu", open);
  }, [onCover, open]);
  useEffect(() => () => onCover("contextMenu", false), [onCover]);

  const filled = menu?.fills === true ? (tabs.find((each) => each.ref === menu.tab) ?? null) : null;
  const still = useStillOf(bridge, filled);

  if (menu === null) return null;
  const { x, y } = menu.at;
  // Rows are positional: the app is answered with a row's place, a submenu's rows counted after it.
  const places = new Map(menuRowsInOrder(menu.rows).map((row, place) => [row, place]));
  const placeOf = (row: BrowserMenuRow) => places.get(row) ?? -1;
  // The point the menu opens at, as a box of no size for it to hang from.
  const anchor = { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) };
  return (
    <MenuPrimitive.Root
      // Each menu its own: the next starts with nothing highlighted.
      key={menu.id}
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        answer(menu.id, null);
        shown.current = null;
        setOpen(false);
      }}
    >
      <MenuPrimitive.Portal>
        {menu.fills && open && (
          // Black until the still comes: the page itself covers the window until then.
          <div aria-hidden data-slot="filled-still" className="fixed inset-0 z-50 bg-black">
            {still !== null && (
              <img
                src={still.image}
                alt=""
                draggable={false}
                className="size-full object-contain"
              />
            )}
          </div>
        )}
        <MenuPrimitive.Positioner
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={2}
          collisionPadding={8}
          className="z-50"
        >
          {/* The app gives the keys back, to the page or wherever the row takes the person. */}
          <MenuPrimitive.Popup finalFocus={false} className={cn(popup, "max-w-80 min-w-56")}>
            {menu.rows.map((row) => (
              <Row
                key={placeOf(row)}
                row={row}
                placeOf={placeOf}
                onPick={(place) => answer(menu.id, place)}
              />
            ))}
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

/** A row of a drawn menu, a submenu's with its own rows beside it. */
function Row({
  row,
  placeOf,
  onPick,
}: {
  readonly row: BrowserMenuRow;
  readonly placeOf: (row: BrowserMenuRow) => number;
  readonly onPick: (place: number) => void;
}) {
  switch (row._tag) {
    case "separator":
      return <MenuSeparator />;
    case "note":
      return (
        <MenuItem disabled onClick={() => undefined}>
          <span className="truncate">{row.label}</span>
        </MenuItem>
      );
    case "item":
      return (
        <MenuItem
          disabled={!row.enabled}
          onClick={() => onPick(placeOf(row))}
          {...(row.checked === undefined ? {} : { checked: row.checked })}
          icon={
            row.swatch === undefined ? undefined : (
              // The group's color, as its chip in the strip shows it.
              <span
                className="size-3 rounded-full"
                style={{ background: `var(--bot-${row.swatch})` }}
              />
            )
          }
        >
          <span className="truncate">{row.label}</span>
        </MenuItem>
      );
    case "submenu":
      return (
        <MenuSubmenu label={row.label}>
          {row.rows.map((each) => (
            <Row key={placeOf(each)} row={each} placeOf={placeOf} onPick={onPick} />
          ))}
        </MenuSubmenu>
      );
  }
}
