// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import type { SettingsSave } from "../stores/Settings.ts";

/**
 * Whether the latest save of a section of Settings failed and carried one of
 * `fields`, or any field when none is named, for the reason under their controls. One that had failed before
 * the control showed is not said: opening Settings again clears it.
 */
export function useSaveFailed<Changes extends object>(
  save: SettingsSave<Changes>,
  ...fields: ReadonlyArray<keyof Changes>
): boolean {
  const [before] = useState(save);
  return (
    save !== before &&
    save._tag === "failed" &&
    (fields.length === 0 || fields.some((field) => field in save.changes))
  );
}
