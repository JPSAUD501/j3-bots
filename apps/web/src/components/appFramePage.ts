// SPDX-License-Identifier: AGPL-3.0-or-later
import { CONNECTOR_APP_FRAME_PATH } from "@j3-bots/contracts";
import { createContext } from "react";

/**
 * The page an app's frame loads, empty until its document is posted: a
 * connector app's, unless the window draws apps under a policy of its own,
 * as a Mini App's page does (`MINI_APP_FRAME_PATH`). Apart from the frame,
 * which loads only once an app is drawn.
 */
export const AppFramePage = createContext<string>(CONNECTOR_APP_FRAME_PATH);
