// SPDX-License-Identifier: AGPL-3.0-or-later
import { Button } from "./ui/button";
import { Icon, type IconGlyph } from "./ui/icon";

/**
 * What a bot offers under its message that only the desktop app does: a
 * button there, and elsewhere, where `onPress` is null, a quiet line saying
 * where it can be done instead of a button that cannot.
 */
export function DesktopOffer({
  icon,
  label,
  elsewhere,
  onPress,
}: {
  readonly icon: IconGlyph;
  readonly label: string;
  readonly elsewhere: string;
  readonly onPress: (() => void) | null;
}) {
  if (onPress !== null) {
    return (
      <Button variant="outline" size="sm" onClick={onPress}>
        <Icon icon={icon} size="sm" />
        {label}
      </Button>
    );
  }
  return (
    <p className="flex max-w-(--layout-bubble-width) items-start gap-1.5 ps-1 text-xs text-muted-foreground">
      <Icon icon={icon} size="sm" className="mt-px" />
      {elsewhere}
    </p>
  );
}
