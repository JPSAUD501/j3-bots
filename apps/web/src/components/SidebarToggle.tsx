// SPDX-License-Identifier: AGPL-3.0-or-later
import { PanelLeftCloseIcon, PanelLeftOpenIcon } from "lucide-react";
import { useI18n } from "../app/context";
import { shellShortcuts } from "../shell/shortcuts";
import { Button } from "./ui/button";
import { Hint } from "./ui/tooltip";
import { Icon } from "./ui/icon";

/**
 * Folds the roster to its rail of faces, or unfolds it: at the end of the
 * roster's top row, and at the top of the rail. A phone, which shows the
 * roster alone, has no rail and no such button.
 */
export function SidebarToggle({
  collapsed,
  onToggle,
  focused,
  onFocused,
}: {
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  /** It takes focus as it shows: the person pressed the one it takes the place of. */
  readonly focused: boolean;
  /** It took that focus, which is not to be taken again. */
  readonly onFocused: () => void;
}) {
  const { t } = useI18n();
  const { sidebar } = shellShortcuts();
  const label = collapsed ? t("roster.expand") : t("roster.collapse");
  return (
    <Hint label={label} shortcut={sidebar.label} side={collapsed ? "inline-end" : "bottom"}>
      <Button
        variant="ghost-muted"
        size="icon"
        aria-label={label}
        aria-keyshortcuts={sidebar.aria}
        ref={(element: HTMLButtonElement | null) => {
          if (element === null || !focused) return;
          element.focus();
          onFocused();
        }}
        onClick={onToggle}
      >
        <Icon
          icon={collapsed ? PanelLeftOpenIcon : PanelLeftCloseIcon}
          className="rtl:-scale-x-100"
        />
      </Button>
    </Hint>
  );
}
