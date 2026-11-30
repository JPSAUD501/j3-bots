// SPDX-License-Identifier: AGPL-3.0-or-later

/** A small dot that breathes while something runs; still under reduced motion. */
export function LiveMark() {
  return <span aria-hidden className="live-mark size-1.5 shrink-0 rounded-pill bg-foreground/70" />;
}
