// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LittleOneHistoryState } from "@j3-bots/client-runtime";
import { littleOneState } from "@j3-bots/client-runtime/presentation";
import type { LittleOne } from "@j3-bots/contracts";

/**
 * Whether the little one whose history is open still works: not once its
 * history has ended, whatever its status said last, and not once its status
 * says it ended.
 */
export const stillWorking = (phase: LittleOneHistoryState["phase"], one: LittleOne): boolean =>
  phase !== "ended" && littleOneState(one) === "working";

/**
 * What "What it found" says: what the little one last said, or, before it
 * said anything, that nothing came yet while it works and that it said
 * nothing once it ended. Blank text counts as nothing said.
 */
export type FoundLine =
  | { readonly _tag: "said"; readonly text: string }
  | { readonly _tag: "nothingYet" }
  | { readonly _tag: "saidNothing" };

export const foundLine = (found: string | null, working: boolean): FoundLine => {
  if (found !== null && found.trim() !== "") return { _tag: "said", text: found };
  return working ? { _tag: "nothingYet" } : { _tag: "saidNothing" };
};

/** The task as the bot gave it, or null when the engine kept none. */
export const taskText = (task: string): string | null => (task.trim() === "" ? null : task);
