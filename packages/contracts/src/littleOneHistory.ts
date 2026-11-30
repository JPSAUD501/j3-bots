// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { NonNegativeInt } from "./base.ts";
import { WorkStep } from "./entry.ts";
import { LittleOne, MAX_LITTLE_ONES } from "./work.ts";

/** The most steps a little one's history carries: a longer one keeps its last. */
export const MAX_LITTLE_ONE_STEPS = 200;

/** The longest a little one's task, or what it found, is: a longer one is cut, with an ellipsis. */
export const MAX_LITTLE_ONE_TEXT = 32_768;

const LittleOneText = Schema.String.check(Schema.isMaxLength(MAX_LITTLE_ONE_TEXT));

/**
 * A little one's history, read only (decision 0140): what the bot asked of it,
 * the steps it took, and what it found. It is no conversation: nobody writes
 * to a little one, and what it thought is not kept.
 */
export const LittleOneHistory = Schema.Struct({
  /** The little one as its turn's work shows it now. */
  one: LittleOne,
  /** What the bot asked of it, in the bot's words. Empty when the engine kept none. */
  task: LittleOneText,
  /** Its steps in the order they started, the last `MAX_LITTLE_ONE_STEPS` of them. */
  steps: Schema.Array(WorkStep).check(Schema.isMaxLength(MAX_LITTLE_ONE_STEPS)),
  /** How many steps it took before the first of `steps`. */
  earlier: NonNegativeInt,
  /** What it last said: its result once it ended. Null before it said anything. */
  found: Schema.NullOr(LittleOneText),
  /**
   * The little ones it handed work to, in the order they started, the last
   * `MAX_LITTLE_ONES` of them. Each with `opens` has a history of its own.
   */
  ones: Schema.Array(LittleOne).check(Schema.isMaxLength(MAX_LITTLE_ONES)),
});
export type LittleOneHistory = typeof LittleOneHistory.Type;
