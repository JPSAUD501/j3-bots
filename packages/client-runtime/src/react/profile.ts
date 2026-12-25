// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useEffectEvent, useState } from "react";
import type { ProfileChanges, SettingsSaves } from "../stores/Settings.ts";

/** The name's field, in Settings of every client. */
export interface NameField {
  readonly text: string;
  /** The name shown is one the server did not take. */
  readonly refused: boolean;
  readonly type: (text: string) => void;
  /** The operator left the field. */
  readonly leave: () => void;
  /** The operator pressed Enter. */
  readonly commit: () => void;
}

/** The name a save sent and the server did not take, "" where it cleared it; null while there is none. */
const refusedName = (save: SettingsSaves["profile"]): string | null =>
  save._tag === "failed" && save.changes.operatorName !== undefined
    ? (save.changes.operatorName ?? "")
    : null;

/**
 * The name, saved as the operator leaves the field, presses Enter or closes
 * Settings. One that was not saved stays in the field, or is there again as
 * Settings opens, and goes again only once it is changed or with Enter: left
 * alone, it never takes the place of a name set since.
 */
export function useNameField({
  saved,
  save,
  onSave,
}: {
  readonly saved: string;
  readonly save: SettingsSaves["profile"];
  readonly onSave: (changes: ProfileChanges) => void;
}): NameField {
  const refused = refusedName(save);
  /** What the field holds in place of the saved name; null while it shows that one. */
  const [held, setHeld] = useState<{ readonly text: string; readonly typed: boolean } | null>(
    refused === null ? null : { text: refused, typed: false },
  );
  const [lastSave, setLastSave] = useState(save);
  if (lastSave !== save) {
    setLastSave(save);
    // What is being typed meanwhile is newer than what failed.
    if (refused !== null && held === null) setHeld({ text: refused, typed: false });
  }
  const commit = () => {
    if (held === null) return;
    // A tab or a line break pasted with it is a space: a name is one line.
    const name = held.text.replace(/\s+/gu, " ").trim();
    setHeld(null);
    // The name as it was, sent over one that was refused, gives that one up.
    if (name !== saved || refused !== null) onSave({ operatorName: name === "" ? null : name });
  };
  const leave = () => {
    if (held?.typed === true) commit();
  };
  // Settings can close with the field still in focus, which leaves it without a blur.
  const commitOnLeaving = useEffectEvent(leave);
  useEffect(() => () => commitOnLeaving(), []);
  return {
    text: held?.text ?? saved,
    refused: held?.typed === false,
    type: (text) => setHeld({ text, typed: true }),
    leave,
    commit,
  };
}
