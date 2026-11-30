// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Avatar, LittleOne } from "@j3-bots/contracts";
import { createContext, use } from "react";

/** Shows what `one`, a little one of the bot whose look is `avatar`, did (decision 0140). */
export type LittleOneOpener = (one: LittleOne, avatar: Avatar) => void;

/**
 * Where a little one whose history can be read opens, from the conversation
 * shown. Without one, as in quick access, no little one opens.
 */
export const LittleOneOpenerContext = createContext<LittleOneOpener | null>(null);

export const useLittleOneOpener = (): LittleOneOpener | null => use(LittleOneOpenerContext);
