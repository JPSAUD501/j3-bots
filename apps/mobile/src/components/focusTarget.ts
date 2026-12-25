// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext } from "react";
import type { HostInstance } from "react-native";

/**
 * Where a screen reader lands when the app brings something on a page to the
 * person, as the setting a search found: whoever does the bringing provides
 * a ref, and the parts of a form that carry a name (a section's title, a
 * switch, a row, a button) hand themselves to it. It keeps the first.
 */
export const FocusTarget = createContext<((node: HostInstance | null) => void) | undefined>(
  undefined,
);
