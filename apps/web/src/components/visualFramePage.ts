// SPDX-License-Identifier: AGPL-3.0-or-later
import { VISUAL_FRAME_PATH } from "@j3-bots/contracts";
import { createContext } from "react";

/**
 * The page a visual's frame loads, empty until its document is posted: the
 * client's, unless the window draws visuals under a policy of its own, as a
 * Mini App's page does (`MINI_APP_VISUAL_FRAME_PATH`).
 */
export const VisualFramePage = createContext<string>(VISUAL_FRAME_PATH);
