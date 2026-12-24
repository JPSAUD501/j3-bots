// SPDX-License-Identifier: AGPL-3.0-or-later
import type { WebContents, WebFrameMain } from "electron";

/**
 * The frames `contents`' page has now, the page itself among them. One whose process crashed stays
 * in Electron's own list, where any reading of it throws (**Verified** on Linux, Electron 44): it
 * shows nothing, and is left out. A crashed page has none.
 */
export const framesOf = (contents: WebContents): ReadonlyArray<WebFrameMain> =>
  contents.isDestroyed() || contents.isCrashed()
    ? []
    : contents.mainFrame.framesInSubtree.filter((frame) => !frame.isDestroyed());
