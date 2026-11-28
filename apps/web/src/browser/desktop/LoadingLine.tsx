// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import { useState } from "react";

/**
 * The thin line under the bar while the tab in front loads. Chromium tells
 * no progress, so the line eases toward most of the way while the page
 * loads, runs to the end as it stops, and fades. Each load, and each tab
 * brought in front, starts a line of its own. Under reduced motion it only
 * shows and goes.
 */
export function LoadingLine({ tab }: { readonly tab: DesktopBrowserTab | null }) {
  const ref = tab?.ref ?? null;
  const loading = tab?.loading === true;
  const [seen, setSeen] = useState({ ref, loading, run: 0 });
  if (seen.ref !== ref || seen.loading !== loading) {
    setSeen({ ref, loading, run: seen.ref !== ref || loading ? seen.run + 1 : seen.run });
  }
  return (
    <span
      key={seen.run}
      aria-hidden
      data-state={loading ? "loading" : "done"}
      className="loading-line pointer-events-none absolute inset-x-0 -bottom-px h-0.5 bg-accent"
    />
  );
}
