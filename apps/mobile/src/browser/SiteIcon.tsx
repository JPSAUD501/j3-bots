// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabIcon } from "@j3-bots/contracts";
import { type ReactNode, useState } from "react";
import { Image } from "react-native";

/** A tab's site icon, at `size` points a side, or `fallback` where the browser has none of it. */
export function SiteIcon({
  icon,
  size,
  fallback = null,
}: {
  readonly icon: BrowserTabIcon | null;
  readonly size: number;
  readonly fallback?: ReactNode;
}) {
  // The icon that could not be drawn, so a new one is tried and the same one is not.
  const [broken, setBroken] = useState<string | null>(null);
  if (icon === null || icon === broken) return fallback;
  return (
    <Image
      source={{ uri: icon }}
      accessible={false}
      resizeMode="contain"
      onError={() => setBroken(icon)}
      style={{ width: size, height: size }}
    />
  );
}
