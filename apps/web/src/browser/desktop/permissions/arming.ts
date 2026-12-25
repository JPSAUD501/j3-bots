// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";

/**
 * How long the buttons that let a site do something wait before they take a
 * click: one meant for the page, as they came in over it or in its place,
 * lands on nothing.
 */
const ARMING_MS = 600;

/** Whether the buttons shown for `id` take clicks yet. */
export function useArmed(id: string) {
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setArmed(id), ARMING_MS);
    return () => clearTimeout(timer);
  }, [id]);
  return armed === id;
}
