// SPDX-License-Identifier: AGPL-3.0-or-later
import { requireOptionalNativeModule } from "expo";
import type { Appearance } from "@j3-bots/contracts";

/** The app's own module (`modules/app-night-mode`), on Android only. */
const nightMode = requireOptionalNativeModule<{ set(appearance: Appearance): void }>(
  "AppNightMode",
);

/**
 * Tells Android the appearance the phone shows: the app applies it again each
 * time it comes to the front, and Android 12 and later draw the app's next
 * splash screen in it. iOS draws its launch screen in the system's theme.
 */
export const keepNightMode = (appearance: Appearance): void => nightMode?.set(appearance);
