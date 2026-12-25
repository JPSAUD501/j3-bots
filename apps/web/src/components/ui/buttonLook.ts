// SPDX-License-Identifier: AGPL-3.0-or-later
import { touchTarget } from "../../lib/touchTarget";

// What every button is drawn with, apart from the component (./button.tsx):
// the screen a broken page leaves draws a button without its code (../Broke.tsx).

export const buttonLook = `inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-pill border font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 ${touchTarget}`;

/** Every action but the one a surface exists for: quiet and filled. */
export const secondaryLook = "border-transparent bg-muted text-foreground hover:bg-muted-strong";
