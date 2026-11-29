// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { BrowserContextMenu, DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { MenuItem, MenuSeparator } from "../../components/ui/menu";
import { cn } from "../../lib/cn";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { popup } from "./controls";

// The menus the app opens over a tab, drawn here in the app's own look: a
// page's menu, for the person's right-click or their menu key, and a tab's
// own. The app says what each row is; the person's pick, or their closing
// it, goes back to the app, which does what the row says. The tab is a still
// picture while one is open, as under any of the browser's menus.

export function DrawnMenu({
  bridge,
  tabs,
  command,
  onCover,
}: {
  readonly bridge: DesktopBrowserBridge;
  /** The tabs of this place: a menu over another place's tab is not this window's. */
  readonly tabs: ReadonlyArray<BrowserTabRef>;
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
  // over a tab not of this place is answered as closed, so the app gives the page its keys back.
  const opened = useEffectEvent((next: BrowserContextMenu) => {
    if (!tabs.includes(next.tab)) {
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

  if (menu === null) return null;
  const { x, y } = menu.at;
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
            {menu.rows.map((row, index) =>
              row._tag === "separator" ? (
                // oxlint-disable-next-line react/no-array-index-key -- rows are positional: the app is answered with a row's place
                <MenuSeparator key={index} />
              ) : (
                <MenuItem
                  // oxlint-disable-next-line react/no-array-index-key -- see above
                  key={index}
                  disabled={row._tag === "note" || !row.enabled}
                  onClick={() => answer(menu.id, index)}
                >
                  <span className="truncate">{row.label}</span>
                </MenuItem>
              ),
            )}
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}
